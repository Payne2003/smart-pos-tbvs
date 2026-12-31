export interface MigrationDef {
  version: number;
  name: string;
  sql: string;
}

export const MIGRATION_001: MigrationDef = {
  version: 1,
  name: 'initial_smartpos_schema',
  sql: `
-- ============================================================
-- 1. SETTINGS, ROLES, USERS, SESSIONS, AUDIT LOGS
-- ============================================================
CREATE TABLE IF NOT EXISTS settings (
  key TEXT PRIMARY KEY,
  value_json TEXT NOT NULL,
  updated_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime'))
);

CREATE TABLE IF NOT EXISTS roles (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  code TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  is_system INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime'))
);

CREATE TABLE IF NOT EXISTS role_permissions (
  role_id INTEGER NOT NULL REFERENCES roles(id) ON DELETE CASCADE,
  permission_code TEXT NOT NULL,
  PRIMARY KEY (role_id, permission_code)
);

CREATE TABLE IF NOT EXISTS users (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  username TEXT NOT NULL UNIQUE,
  password_hash TEXT NOT NULL,
  approval_pin_hash TEXT,
  full_name TEXT NOT NULL,
  phone TEXT,
  email TEXT,
  role_id INTEGER NOT NULL REFERENCES roles(id),
  is_active INTEGER NOT NULL DEFAULT 1,
  last_login_at TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime'))
);

CREATE TABLE IF NOT EXISTS user_sessions (
  token TEXT PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  terminal_name TEXT NOT NULL DEFAULT 'POS-01',
  created_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime')),
  expires_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS audit_logs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER REFERENCES users(id),
  user_name TEXT,
  action TEXT NOT NULL,
  entity_type TEXT NOT NULL,
  entity_id TEXT,
  before_json TEXT,
  after_json TEXT,
  reason TEXT,
  approved_by INTEGER REFERENCES users(id),
  created_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime'))
);

-- ============================================================
-- 2. CATEGORIES, BRANDS, SUPPLIERS, WAREHOUSES
-- ============================================================
CREATE TABLE IF NOT EXISTS categories (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  code TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  spec_group TEXT NOT NULL DEFAULT 'general',
  parent_id INTEGER REFERENCES categories(id),
  sort_order INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime'))
);

CREATE TABLE IF NOT EXISTS brands (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  code TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  country TEXT DEFAULT '',
  warranty_default_months INTEGER NOT NULL DEFAULT 24,
  notes TEXT DEFAULT '',
  created_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime'))
);

CREATE TABLE IF NOT EXISTS suppliers (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  code TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  name_unsigned TEXT NOT NULL,
  phone TEXT DEFAULT '',
  email TEXT DEFAULT '',
  address TEXT DEFAULT '',
  tax_code TEXT DEFAULT '',
  contact_person TEXT DEFAULT '',
  payment_terms_days INTEGER NOT NULL DEFAULT 0,
  breakage_policy TEXT DEFAULT '',
  debt_balance INTEGER NOT NULL DEFAULT 0,
  advance_balance INTEGER NOT NULL DEFAULT 0,
  notes TEXT DEFAULT '',
  is_active INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime'))
);

CREATE TABLE IF NOT EXISTS warehouses (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  code TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  type TEXT NOT NULL DEFAULT 'sellable', -- showroom | sellable | display | defective | warranty
  address TEXT DEFAULT '',
  is_default INTEGER NOT NULL DEFAULT 0,
  is_active INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime'))
);

CREATE TABLE IF NOT EXISTS warehouse_locations (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  warehouse_id INTEGER NOT NULL REFERENCES warehouses(id) ON DELETE CASCADE,
  zone TEXT NOT NULL DEFAULT 'A',
  aisle TEXT NOT NULL DEFAULT '01',
  rack TEXT NOT NULL DEFAULT '01',
  bin TEXT NOT NULL DEFAULT '01',
  location_code TEXT NOT NULL UNIQUE,
  description TEXT DEFAULT ''
);

-- ============================================================
-- 3. PRODUCTS, VARIANTS, COMBOS, ACCESSORIES, SERIALS
-- ============================================================
CREATE TABLE IF NOT EXISTS products (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  sku TEXT NOT NULL UNIQUE,
  barcode TEXT,
  manufacturer_code TEXT DEFAULT '',
  name TEXT NOT NULL,
  name_unsigned TEXT NOT NULL,
  category_id INTEGER REFERENCES categories(id),
  brand_id INTEGER REFERENCES brands(id),
  supplier_id INTEGER REFERENCES suppliers(id),
  product_type TEXT NOT NULL DEFAULT 'standard', -- standard | variant | combo_bundled | combo_assembled | service
  parent_product_id INTEGER REFERENCES products(id),
  color TEXT DEFAULT '',
  material TEXT DEFAULT '',
  dimensions TEXT DEFAULT '',
  unit TEXT NOT NULL DEFAULT 'Cái',
  spec_json TEXT NOT NULL DEFAULT '{}',
  tech_drawing_url TEXT DEFAULT '',
  guide_url TEXT DEFAULT '',
  replacement_sku TEXT DEFAULT '',
  image_path TEXT DEFAULT '',
  thumbnail_path TEXT DEFAULT '',
  purchase_price INTEGER NOT NULL DEFAULT 0,
  cost_price INTEGER NOT NULL DEFAULT 0,
  retail_price INTEGER NOT NULL DEFAULT 0,
  floor_price INTEGER NOT NULL DEFAULT 0,
  min_stock INTEGER NOT NULL DEFAULT 0,
  target_stock INTEGER NOT NULL DEFAULT 0,
  default_location_code TEXT DEFAULT '',
  warranty_months INTEGER NOT NULL DEFAULT 24,
  track_serial INTEGER NOT NULL DEFAULT 0,
  is_active INTEGER NOT NULL DEFAULT 1,
  notes TEXT DEFAULT '',
  created_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime'))
);

CREATE TABLE IF NOT EXISTS product_combo_items (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  combo_product_id INTEGER NOT NULL REFERENCES products(id) ON DELETE CASCADE,
  component_product_id INTEGER NOT NULL REFERENCES products(id),
  quantity INTEGER NOT NULL DEFAULT 1 CHECK (quantity > 0),
  is_included_in_box INTEGER NOT NULL DEFAULT 1,
  UNIQUE(combo_product_id, component_product_id)
);

CREATE TABLE IF NOT EXISTS product_accessories (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  product_id INTEGER NOT NULL REFERENCES products(id) ON DELETE CASCADE,
  accessory_product_id INTEGER NOT NULL REFERENCES products(id),
  relation_type TEXT NOT NULL DEFAULT 'recommended', -- included | recommended | compatible
  default_qty INTEGER NOT NULL DEFAULT 1,
  note TEXT DEFAULT '',
  UNIQUE(product_id, accessory_product_id)
);

CREATE TABLE IF NOT EXISTS product_serials (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  product_id INTEGER NOT NULL REFERENCES products(id),
  serial_number TEXT NOT NULL UNIQUE,
  warehouse_id INTEGER REFERENCES warehouses(id),
  status TEXT NOT NULL DEFAULT 'in_stock', -- in_stock | reserved | sold | returned | warranty | defective
  order_id INTEGER,
  customer_id INTEGER,
  warranty_start_date TEXT,
  warranty_end_date TEXT,
  activation_doc TEXT DEFAULT '',
  created_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime'))
);

-- ============================================================
-- 4. PRICING ENGINE & HISTORY
-- ============================================================
CREATE TABLE IF NOT EXISTS price_lists (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  code TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  type TEXT NOT NULL DEFAULT 'retail', -- listed | retail | wholesale | dealer | plumber | contractor | project | vip | promo
  customer_group TEXT,
  priority INTEGER NOT NULL DEFAULT 20,
  allow_stacking INTEGER NOT NULL DEFAULT 0,
  effective_from TEXT,
  effective_to TEXT,
  is_active INTEGER NOT NULL DEFAULT 1,
  version INTEGER NOT NULL DEFAULT 1,
  notes TEXT DEFAULT '',
  created_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime'))
);

CREATE TABLE IF NOT EXISTS price_list_items (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  price_list_id INTEGER NOT NULL REFERENCES price_lists(id) ON DELETE CASCADE,
  product_id INTEGER NOT NULL REFERENCES products(id) ON DELETE CASCADE,
  price INTEGER NOT NULL CHECK (price >= 0),
  effective_from TEXT,
  effective_to TEXT,
  updated_by INTEGER REFERENCES users(id),
  updated_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime')),
  UNIQUE(price_list_id, product_id)
);

CREATE TABLE IF NOT EXISTS price_change_history (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  batch_id TEXT NOT NULL,
  price_list_id INTEGER REFERENCES price_lists(id),
  product_id INTEGER NOT NULL REFERENCES products(id),
  old_price INTEGER NOT NULL,
  new_price INTEGER NOT NULL,
  old_floor_price INTEGER,
  new_floor_price INTEGER,
  reason TEXT DEFAULT '',
  effective_at TEXT,
  changed_by INTEGER REFERENCES users(id),
  created_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime'))
);

-- ============================================================
-- 5. INVENTORY BALANCES, MOVEMENTS, TRANSFERS, COUNTS, WRITEOFFS
-- ============================================================
CREATE TABLE IF NOT EXISTS inventory_balances (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  product_id INTEGER NOT NULL REFERENCES products(id) ON DELETE CASCADE,
  warehouse_id INTEGER NOT NULL REFERENCES warehouses(id) ON DELETE CASCADE,
  location_code TEXT DEFAULT '',
  qty_sellable INTEGER NOT NULL DEFAULT 0,
  qty_display INTEGER NOT NULL DEFAULT 0,
  qty_defective INTEGER NOT NULL DEFAULT 0,
  qty_inspection INTEGER NOT NULL DEFAULT 0,
  qty_warranty INTEGER NOT NULL DEFAULT 0,
  qty_reserved INTEGER NOT NULL DEFAULT 0,
  qty_incoming INTEGER NOT NULL DEFAULT 0,
  qty_in_transit INTEGER NOT NULL DEFAULT 0,
  last_movement_at TEXT DEFAULT (datetime('now', 'localtime')),
  UNIQUE(product_id, warehouse_id)
);

CREATE TABLE IF NOT EXISTS inventory_movements (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  voucher_type TEXT NOT NULL, -- goods_receipt | sale_delivery | pos_sale | reserve | release | transfer_out | transfer_in | stock_count | writeoff | return_in | display_approve | initial_import | void_reversal
  voucher_id INTEGER,
  voucher_code TEXT NOT NULL,
  product_id INTEGER NOT NULL REFERENCES products(id),
  warehouse_id INTEGER NOT NULL REFERENCES warehouses(id),
  bucket TEXT NOT NULL DEFAULT 'sellable', -- sellable | display | defective | inspection | warranty | reserved | incoming | in_transit
  qty_delta INTEGER NOT NULL,
  balance_after INTEGER NOT NULL,
  unit_cost INTEGER NOT NULL DEFAULT 0,
  reason TEXT DEFAULT '',
  created_by INTEGER REFERENCES users(id),
  approved_by INTEGER REFERENCES users(id),
  created_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime'))
);

CREATE TABLE IF NOT EXISTS stock_transfers (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  code TEXT NOT NULL UNIQUE,
  from_warehouse_id INTEGER NOT NULL REFERENCES warehouses(id),
  to_warehouse_id INTEGER NOT NULL REFERENCES warehouses(id),
  status TEXT NOT NULL DEFAULT 'sent', -- sent | received | discrepancy | cancelled
  sent_by INTEGER REFERENCES users(id),
  sent_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime')),
  received_by INTEGER REFERENCES users(id),
  received_at TEXT,
  discrepancy_note TEXT DEFAULT '',
  notes TEXT DEFAULT ''
);

CREATE TABLE IF NOT EXISTS stock_transfer_items (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  transfer_id INTEGER NOT NULL REFERENCES stock_transfers(id) ON DELETE CASCADE,
  product_id INTEGER NOT NULL REFERENCES products(id),
  qty_sent INTEGER NOT NULL CHECK (qty_sent > 0),
  qty_received INTEGER NOT NULL DEFAULT 0,
  qty_discrepancy INTEGER NOT NULL DEFAULT 0,
  note TEXT DEFAULT ''
);

CREATE TABLE IF NOT EXISTS stock_counts (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  code TEXT NOT NULL UNIQUE,
  warehouse_id INTEGER NOT NULL REFERENCES warehouses(id),
  zone_filter TEXT DEFAULT '',
  status TEXT NOT NULL DEFAULT 'draft', -- draft | recount | approved | cancelled
  notes TEXT DEFAULT '',
  created_by INTEGER REFERENCES users(id),
  approved_by INTEGER REFERENCES users(id),
  created_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime')),
  approved_at TEXT
);

CREATE TABLE IF NOT EXISTS stock_count_items (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  stock_count_id INTEGER NOT NULL REFERENCES stock_counts(id) ON DELETE CASCADE,
  product_id INTEGER NOT NULL REFERENCES products(id),
  bucket TEXT NOT NULL DEFAULT 'sellable',
  system_qty INTEGER NOT NULL,
  counted_qty INTEGER NOT NULL,
  recount_qty INTEGER,
  diff_qty INTEGER NOT NULL,
  unit_cost INTEGER NOT NULL DEFAULT 0,
  reason TEXT DEFAULT '',
  evidence_image TEXT DEFAULT ''
);

CREATE TABLE IF NOT EXISTS stock_writeoffs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  code TEXT NOT NULL UNIQUE,
  warehouse_id INTEGER NOT NULL REFERENCES warehouses(id),
  writeoff_type TEXT NOT NULL DEFAULT 'breakage', -- breakage | defect | expired | other
  reason TEXT NOT NULL,
  evidence_image TEXT DEFAULT '',
  total_value INTEGER NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'approved', -- pending | approved | rejected
  created_by INTEGER REFERENCES users(id),
  approved_by INTEGER REFERENCES users(id),
  created_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime'))
);

CREATE TABLE IF NOT EXISTS stock_writeoff_items (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  writeoff_id INTEGER NOT NULL REFERENCES stock_writeoffs(id) ON DELETE CASCADE,
  product_id INTEGER NOT NULL REFERENCES products(id),
  bucket TEXT NOT NULL DEFAULT 'sellable',
  quantity INTEGER NOT NULL CHECK (quantity > 0),
  unit_cost INTEGER NOT NULL DEFAULT 0,
  line_value INTEGER NOT NULL DEFAULT 0,
  note TEXT DEFAULT ''
);

-- ============================================================
-- 6. PURCHASING & GOODS RECEIPTS
-- ============================================================
CREATE TABLE IF NOT EXISTS purchase_orders (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  code TEXT NOT NULL UNIQUE,
  supplier_id INTEGER NOT NULL REFERENCES suppliers(id),
  warehouse_id INTEGER NOT NULL REFERENCES warehouses(id),
  status TEXT NOT NULL DEFAULT 'draft', -- draft | approved | partial_received | received | cancelled
  expected_date TEXT,
  subtotal INTEGER NOT NULL DEFAULT 0,
  discount_amount INTEGER NOT NULL DEFAULT 0,
  freight_cost INTEGER NOT NULL DEFAULT 0,
  total_amount INTEGER NOT NULL DEFAULT 0,
  advance_paid INTEGER NOT NULL DEFAULT 0,
  paid_amount INTEGER NOT NULL DEFAULT 0,
  due_date TEXT,
  breakage_terms TEXT DEFAULT '',
  notes TEXT DEFAULT '',
  created_by INTEGER REFERENCES users(id),
  approved_by INTEGER REFERENCES users(id),
  created_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime'))
);

CREATE TABLE IF NOT EXISTS purchase_order_items (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  purchase_order_id INTEGER NOT NULL REFERENCES purchase_orders(id) ON DELETE CASCADE,
  product_id INTEGER NOT NULL REFERENCES products(id),
  qty_ordered INTEGER NOT NULL CHECK (qty_ordered > 0),
  qty_received_good INTEGER NOT NULL DEFAULT 0,
  qty_received_defective INTEGER NOT NULL DEFAULT 0,
  unit_price INTEGER NOT NULL CHECK (unit_price >= 0),
  discount_amount INTEGER NOT NULL DEFAULT 0,
  line_total INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS goods_receipts (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  code TEXT NOT NULL UNIQUE,
  purchase_order_id INTEGER REFERENCES purchase_orders(id),
  supplier_id INTEGER NOT NULL REFERENCES suppliers(id),
  warehouse_id INTEGER NOT NULL REFERENCES warehouses(id),
  supplier_invoice_no TEXT DEFAULT '',
  freight_cost INTEGER NOT NULL DEFAULT 0,
  discount_amount INTEGER NOT NULL DEFAULT 0,
  goods_total INTEGER NOT NULL DEFAULT 0,
  net_payable INTEGER NOT NULL DEFAULT 0,
  paid_now INTEGER NOT NULL DEFAULT 0,
  payment_method TEXT DEFAULT 'cash',
  notes TEXT DEFAULT '',
  created_by INTEGER REFERENCES users(id),
  created_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime'))
);

CREATE TABLE IF NOT EXISTS goods_receipt_items (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  goods_receipt_id INTEGER NOT NULL REFERENCES goods_receipts(id) ON DELETE CASCADE,
  purchase_order_item_id INTEGER REFERENCES purchase_order_items(id),
  product_id INTEGER NOT NULL REFERENCES products(id),
  qty_good INTEGER NOT NULL DEFAULT 0,
  qty_defective INTEGER NOT NULL DEFAULT 0,
  unit_price INTEGER NOT NULL DEFAULT 0,
  allocated_freight INTEGER NOT NULL DEFAULT 0,
  allocated_discount INTEGER NOT NULL DEFAULT 0,
  landed_unit_cost INTEGER NOT NULL DEFAULT 0,
  serials_json TEXT DEFAULT '[]',
  defect_claim_note TEXT DEFAULT ''
);

-- ============================================================
-- 7. CUSTOMERS, PROJECTS, QUOTATIONS, CUSTOMER PRICE OVERRIDES
-- ============================================================
CREATE TABLE IF NOT EXISTS customers (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  code TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  name_unsigned TEXT NOT NULL,
  phone TEXT NOT NULL DEFAULT '',
  email TEXT DEFAULT '',
  address TEXT DEFAULT '',
  tax_code TEXT DEFAULT '',
  invoice_company_name TEXT DEFAULT '',
  invoice_address TEXT DEFAULT '',
  customer_group TEXT NOT NULL DEFAULT 'retail', -- retail | plumber | contractor | dealer | vip
  price_list_id INTEGER REFERENCES price_lists(id),
  debt_limit INTEGER NOT NULL DEFAULT 0,
  debt_balance INTEGER NOT NULL DEFAULT 0,
  deposit_balance INTEGER NOT NULL DEFAULT 0,
  total_spent INTEGER NOT NULL DEFAULT 0,
  notes TEXT DEFAULT '',
  is_active INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime'))
);

CREATE TABLE IF NOT EXISTS customer_price_overrides (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  customer_id INTEGER NOT NULL REFERENCES customers(id) ON DELETE CASCADE,
  product_id INTEGER NOT NULL REFERENCES products(id) ON DELETE CASCADE,
  price INTEGER NOT NULL CHECK (price >= 0),
  effective_from TEXT,
  effective_to TEXT,
  updated_by INTEGER REFERENCES users(id),
  updated_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime')),
  UNIQUE(customer_id, product_id)
);

CREATE TABLE IF NOT EXISTS projects (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  code TEXT NOT NULL UNIQUE,
  customer_id INTEGER NOT NULL REFERENCES customers(id),
  name TEXT NOT NULL,
  address TEXT DEFAULT '',
  receiver_name TEXT DEFAULT '',
  receiver_phone TEXT DEFAULT '',
  price_list_id INTEGER REFERENCES price_lists(id),
  status TEXT NOT NULL DEFAULT 'quoting', -- quoting | confirmed | in_progress | completed | cancelled
  estimated_shipping_fee INTEGER NOT NULL DEFAULT 0,
  estimated_install_fee INTEGER NOT NULL DEFAULT 0,
  notes TEXT DEFAULT '',
  created_by INTEGER REFERENCES users(id),
  created_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime'))
);

CREATE TABLE IF NOT EXISTS quotations (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  code TEXT NOT NULL UNIQUE,
  version INTEGER NOT NULL DEFAULT 1,
  parent_quotation_id INTEGER REFERENCES quotations(id),
  customer_id INTEGER REFERENCES customers(id),
  project_id INTEGER REFERENCES projects(id),
  price_list_id INTEGER REFERENCES price_lists(id),
  warehouse_id INTEGER REFERENCES warehouses(id),
  valid_until TEXT,
  deposit_terms TEXT DEFAULT 'Đặt cọc 30% khi xác nhận đơn hàng',
  install_scope TEXT DEFAULT 'Lắp đặt hoàn thiện tại công trình theo điểm chờ tiêu chuẩn',
  subtotal INTEGER NOT NULL DEFAULT 0,
  discount_amount INTEGER NOT NULL DEFAULT 0,
  tax_rate REAL NOT NULL DEFAULT 0,
  tax_amount INTEGER NOT NULL DEFAULT 0,
  shipping_fee INTEGER NOT NULL DEFAULT 0,
  install_fee INTEGER NOT NULL DEFAULT 0,
  total_amount INTEGER NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'draft', -- draft | sent | approved | converted | expired
  converted_order_id INTEGER,
  notes TEXT DEFAULT '',
  created_by INTEGER REFERENCES users(id),
  created_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime'))
);

CREATE TABLE IF NOT EXISTS quotation_items (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  quotation_id INTEGER NOT NULL REFERENCES quotations(id) ON DELETE CASCADE,
  room_name TEXT NOT NULL DEFAULT 'Chung',
  product_id INTEGER NOT NULL REFERENCES products(id),
  product_sku TEXT NOT NULL,
  product_name TEXT NOT NULL,
  unit TEXT NOT NULL DEFAULT 'Cái',
  quantity INTEGER NOT NULL CHECK (quantity > 0),
  unit_price INTEGER NOT NULL DEFAULT 0,
  discount_amount INTEGER NOT NULL DEFAULT 0,
  line_total INTEGER NOT NULL DEFAULT 0,
  specs_warning TEXT DEFAULT '',
  note TEXT DEFAULT ''
);

-- ============================================================
-- 8. SHIFTS, SALES ORDERS / INVOICES, POS DRAFT CARTS
-- ============================================================
CREATE TABLE IF NOT EXISTS shifts (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  code TEXT NOT NULL UNIQUE,
  user_id INTEGER NOT NULL REFERENCES users(id),
  terminal_name TEXT NOT NULL DEFAULT 'POS-01',
  warehouse_id INTEGER NOT NULL REFERENCES warehouses(id),
  opened_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime')),
  closed_at TEXT,
  opening_cash INTEGER NOT NULL DEFAULT 0,
  cash_in_total INTEGER NOT NULL DEFAULT 0,
  cash_out_total INTEGER NOT NULL DEFAULT 0,
  cash_safe_drop INTEGER NOT NULL DEFAULT 0,
  expected_cash INTEGER NOT NULL DEFAULT 0,
  actual_cash INTEGER,
  variance INTEGER NOT NULL DEFAULT 0,
  variance_note TEXT DEFAULT '',
  bank_total INTEGER NOT NULL DEFAULT 0,
  card_total INTEGER NOT NULL DEFAULT 0,
  bank_reconciled INTEGER,
  card_reconciled INTEGER,
  handover_note TEXT DEFAULT '',
  status TEXT NOT NULL DEFAULT 'open' -- open | closed
);

CREATE TABLE IF NOT EXISTS sales_orders (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  code TEXT NOT NULL UNIQUE,
  doc_type TEXT NOT NULL DEFAULT 'pos_invoice', -- pos_invoice | sales_order
  doc_category TEXT NOT NULL DEFAULT 'internal_receipt', -- internal_receipt | einvoice_linked
  status TEXT NOT NULL DEFAULT 'confirmed', -- draft | confirmed | partial_delivered | delivered | completed | cancelled
  delivery_status TEXT NOT NULL DEFAULT 'pending', -- pending | partial | delivered
  payment_status TEXT NOT NULL DEFAULT 'unpaid', -- unpaid | deposit_paid | partial | paid
  install_status TEXT NOT NULL DEFAULT 'none', -- none | scheduled | in_progress | accepted
  customer_id INTEGER REFERENCES customers(id),
  project_id INTEGER REFERENCES projects(id),
  quotation_id INTEGER REFERENCES quotations(id),
  warehouse_id INTEGER NOT NULL REFERENCES warehouses(id),
  price_list_id INTEGER REFERENCES price_lists(id),
  shift_id INTEGER REFERENCES shifts(id),
  subtotal INTEGER NOT NULL DEFAULT 0,
  item_discount_total INTEGER NOT NULL DEFAULT 0,
  order_discount_type TEXT NOT NULL DEFAULT 'amount', -- amount | percent
  order_discount_value REAL NOT NULL DEFAULT 0,
  order_discount_amount INTEGER NOT NULL DEFAULT 0,
  tax_rate REAL NOT NULL DEFAULT 0,
  tax_amount INTEGER NOT NULL DEFAULT 0,
  shipping_fee INTEGER NOT NULL DEFAULT 0,
  install_fee INTEGER NOT NULL DEFAULT 0,
  grand_total INTEGER NOT NULL DEFAULT 0,
  delivered_goods_total INTEGER NOT NULL DEFAULT 0,
  confirmed_service_total INTEGER NOT NULL DEFAULT 0,
  deposit_received INTEGER NOT NULL DEFAULT 0,
  deposit_applied INTEGER NOT NULL DEFAULT 0,
  paid_total INTEGER NOT NULL DEFAULT 0,
  debt_amount INTEGER NOT NULL DEFAULT 0,
  due_date TEXT,
  cost_total INTEGER NOT NULL DEFAULT 0,
  gross_profit INTEGER NOT NULL DEFAULT 0,
  einvoice_status TEXT NOT NULL DEFAULT 'not_issued', -- not_issued | pending | issued | error
  einvoice_number TEXT DEFAULT '',
  einvoice_lookup_code TEXT DEFAULT '',
  einvoice_error TEXT DEFAULT '',
  print_count INTEGER NOT NULL DEFAULT 0,
  idempotency_key TEXT UNIQUE,
  override_approved_by INTEGER REFERENCES users(id),
  override_reason TEXT DEFAULT '',
  notes TEXT DEFAULT '',
  created_by INTEGER REFERENCES users(id),
  created_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime'))
);

CREATE TABLE IF NOT EXISTS sales_order_items (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  order_id INTEGER NOT NULL REFERENCES sales_orders(id) ON DELETE CASCADE,
  room_name TEXT NOT NULL DEFAULT 'Chung',
  product_id INTEGER NOT NULL REFERENCES products(id),
  product_sku TEXT NOT NULL,
  product_name TEXT NOT NULL,
  product_type TEXT NOT NULL DEFAULT 'standard',
  unit TEXT NOT NULL DEFAULT 'Cái',
  qty_ordered INTEGER NOT NULL CHECK (qty_ordered > 0),
  qty_reserved INTEGER NOT NULL DEFAULT 0,
  qty_delivered INTEGER NOT NULL DEFAULT 0,
  qty_returned INTEGER NOT NULL DEFAULT 0,
  list_price INTEGER NOT NULL DEFAULT 0,
  unit_price INTEGER NOT NULL DEFAULT 0,
  floor_price INTEGER NOT NULL DEFAULT 0,
  cost_price_snapshot INTEGER NOT NULL DEFAULT 0,
  discount_amount INTEGER NOT NULL DEFAULT 0,
  allocated_order_discount INTEGER NOT NULL DEFAULT 0,
  net_unit_price INTEGER NOT NULL DEFAULT 0,
  line_total INTEGER NOT NULL DEFAULT 0,
  serial_numbers_json TEXT DEFAULT '[]',
  linked_po_id INTEGER REFERENCES purchase_orders(id),
  expected_arrival_date TEXT,
  note TEXT DEFAULT ''
);

CREATE TABLE IF NOT EXISTS pos_draft_carts (
  id TEXT PRIMARY KEY,
  user_id INTEGER REFERENCES users(id),
  label TEXT NOT NULL,
  customer_id INTEGER REFERENCES customers(id),
  customer_phone TEXT DEFAULT '',
  project_id INTEGER REFERENCES projects(id),
  price_list_id INTEGER REFERENCES price_lists(id),
  warehouse_id INTEGER REFERENCES warehouses(id),
  payload_json TEXT NOT NULL,
  updated_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime'))
);

-- ============================================================
-- 9. DELIVERIES, INSTALLATIONS, RETURNS, WARRANTIES
-- ============================================================
CREATE TABLE IF NOT EXISTS deliveries (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  code TEXT NOT NULL UNIQUE,
  order_id INTEGER NOT NULL REFERENCES sales_orders(id),
  warehouse_id INTEGER NOT NULL REFERENCES warehouses(id),
  trip_code TEXT DEFAULT '',
  driver_id INTEGER REFERENCES users(id),
  scheduled_date TEXT,
  time_slot TEXT DEFAULT '',
  address TEXT DEFAULT '',
  receiver_name TEXT DEFAULT '',
  receiver_phone TEXT DEFAULT '',
  package_count INTEGER NOT NULL DEFAULT 1,
  pre_delivery_photo TEXT DEFAULT '',
  proof_photo TEXT DEFAULT '',
  receiver_signature TEXT DEFAULT '',
  goods_value INTEGER NOT NULL DEFAULT 0,
  shipping_fee_applied INTEGER NOT NULL DEFAULT 0,
  deposit_applied INTEGER NOT NULL DEFAULT 0,
  cod_expected INTEGER NOT NULL DEFAULT 0,
  cod_collected INTEGER NOT NULL DEFAULT 0,
  cod_reconciled INTEGER NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'preparing', -- preparing | in_transit | delivered | failed | rescheduled
  failed_reason TEXT DEFAULT '',
  notes TEXT DEFAULT '',
  created_by INTEGER REFERENCES users(id),
  delivered_at TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime'))
);

CREATE TABLE IF NOT EXISTS delivery_items (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  delivery_id INTEGER NOT NULL REFERENCES deliveries(id) ON DELETE CASCADE,
  order_item_id INTEGER NOT NULL REFERENCES sales_order_items(id),
  product_id INTEGER NOT NULL REFERENCES products(id),
  location_code TEXT DEFAULT '',
  qty_planned INTEGER NOT NULL CHECK (qty_planned > 0),
  qty_delivered INTEGER NOT NULL DEFAULT 0,
  package_count INTEGER NOT NULL DEFAULT 1,
  unit_net_price INTEGER NOT NULL DEFAULT 0,
  line_value INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS installations (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  code TEXT NOT NULL UNIQUE,
  order_id INTEGER NOT NULL REFERENCES sales_orders(id),
  project_id INTEGER REFERENCES projects(id),
  technician_id INTEGER REFERENCES users(id),
  scheduled_date TEXT,
  site_ready_checked INTEGER NOT NULL DEFAULT 0,
  water_points_checked INTEGER NOT NULL DEFAULT 0,
  leak_test_passed INTEGER NOT NULL DEFAULT 0,
  extra_materials_json TEXT NOT NULL DEFAULT '[]',
  extra_material_total INTEGER NOT NULL DEFAULT 0,
  customer_approved_extra INTEGER NOT NULL DEFAULT 0,
  install_fee_confirmed INTEGER NOT NULL DEFAULT 0,
  technician_labor_cost INTEGER NOT NULL DEFAULT 0,
  acceptance_notes TEXT DEFAULT '',
  acceptance_photo TEXT DEFAULT '',
  status TEXT NOT NULL DEFAULT 'scheduled', -- scheduled | in_progress | accepted | issue
  accepted_at TEXT,
  created_by INTEGER REFERENCES users(id),
  created_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime'))
);

CREATE TABLE IF NOT EXISTS returns (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  code TEXT NOT NULL UNIQUE,
  original_order_id INTEGER NOT NULL REFERENCES sales_orders(id),
  customer_id INTEGER REFERENCES customers(id),
  warehouse_id INTEGER NOT NULL REFERENCES warehouses(id),
  return_type TEXT NOT NULL DEFAULT 'return', -- return | exchange
  refund_method TEXT NOT NULL DEFAULT 'cash', -- cash | bank_qr | reduce_debt | exchange_offset
  total_return_value INTEGER NOT NULL DEFAULT 0,
  refund_amount INTEGER NOT NULL DEFAULT 0,
  debt_reduced_amount INTEGER NOT NULL DEFAULT 0,
  exchange_order_id INTEGER REFERENCES sales_orders(id),
  reason TEXT NOT NULL DEFAULT '',
  approved_by INTEGER REFERENCES users(id),
  created_by INTEGER REFERENCES users(id),
  created_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime'))
);

CREATE TABLE IF NOT EXISTS return_items (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  return_id INTEGER NOT NULL REFERENCES returns(id) ON DELETE CASCADE,
  order_item_id INTEGER NOT NULL REFERENCES sales_order_items(id),
  product_id INTEGER NOT NULL REFERENCES products(id),
  quantity INTEGER NOT NULL CHECK (quantity > 0),
  unit_refund_price INTEGER NOT NULL DEFAULT 0,
  line_refund_total INTEGER NOT NULL DEFAULT 0,
  condition TEXT NOT NULL DEFAULT 'sellable', -- sellable | defective | inspection
  note TEXT DEFAULT ''
);

CREATE TABLE IF NOT EXISTS warranties (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  code TEXT NOT NULL UNIQUE,
  customer_id INTEGER REFERENCES customers(id),
  customer_name TEXT NOT NULL DEFAULT '',
  customer_phone TEXT NOT NULL DEFAULT '',
  product_id INTEGER REFERENCES products(id),
  product_name TEXT NOT NULL DEFAULT '',
  serial_number TEXT DEFAULT '',
  original_order_id INTEGER REFERENCES sales_orders(id),
  purchase_date TEXT,
  brand_warranty_until TEXT,
  component_warranty_notes TEXT DEFAULT '',
  activation_doc TEXT DEFAULT '',
  issue_description TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'received', -- received | sent_to_brand | assigned_tech | ready | closed
  assigned_to INTEGER REFERENCES users(id),
  brand_ticket_no TEXT DEFAULT '',
  promised_return_date TEXT,
  repair_cost INTEGER NOT NULL DEFAULT 0,
  customer_fee INTEGER NOT NULL DEFAULT 0,
  resolution_notes TEXT DEFAULT '',
  created_by INTEGER REFERENCES users(id),
  created_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime'))
);

CREATE TABLE IF NOT EXISTS warranty_logs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  warranty_id INTEGER NOT NULL REFERENCES warranties(id) ON DELETE CASCADE,
  status_from TEXT,
  status_to TEXT NOT NULL,
  note TEXT DEFAULT '',
  cost_delta INTEGER NOT NULL DEFAULT 0,
  created_by INTEGER REFERENCES users(id),
  created_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime'))
);

-- ============================================================
-- 10. PAYMENTS, ALLOCATIONS, CASHBOOK, DEBT LEDGER, BACKUPS
-- ============================================================
CREATE TABLE IF NOT EXISTS payments (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  code TEXT NOT NULL UNIQUE,
  payment_type TEXT NOT NULL, -- sale_payment | deposit | debt_collection | refund | supplier_payment | supplier_advance | other_income | operating_expense | safe_drop
  direction TEXT NOT NULL DEFAULT 'in', -- in | out
  method TEXT NOT NULL DEFAULT 'cash', -- cash | bank_qr | card | mixed
  cash_amount INTEGER NOT NULL DEFAULT 0,
  bank_amount INTEGER NOT NULL DEFAULT 0,
  card_amount INTEGER NOT NULL DEFAULT 0,
  amount INTEGER NOT NULL CHECK (amount >= 0),
  tendered_amount INTEGER NOT NULL DEFAULT 0,
  change_amount INTEGER NOT NULL DEFAULT 0,
  customer_id INTEGER REFERENCES customers(id),
  supplier_id INTEGER REFERENCES suppliers(id),
  project_id INTEGER REFERENCES projects(id),
  order_id INTEGER REFERENCES sales_orders(id),
  purchase_order_id INTEGER REFERENCES purchase_orders(id),
  shift_id INTEGER REFERENCES shifts(id),
  reference_code TEXT DEFAULT '',
  idempotency_key TEXT UNIQUE,
  bank_confirmed_by INTEGER REFERENCES users(id),
  bank_confirmed_at TEXT,
  category TEXT DEFAULT '',
  note TEXT DEFAULT '',
  created_by INTEGER REFERENCES users(id),
  created_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime'))
);

CREATE TABLE IF NOT EXISTS payment_allocations (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  payment_id INTEGER NOT NULL REFERENCES payments(id) ON DELETE CASCADE,
  order_id INTEGER REFERENCES sales_orders(id),
  project_id INTEGER REFERENCES projects(id),
  purchase_order_id INTEGER REFERENCES purchase_orders(id),
  allocated_amount INTEGER NOT NULL CHECK (allocated_amount > 0),
  allocation_type TEXT NOT NULL DEFAULT 'order_payment' -- order_payment | deposit | debt_collection | supplier_payment
);

CREATE TABLE IF NOT EXISTS cashbook_entries (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  code TEXT NOT NULL UNIQUE,
  account TEXT NOT NULL DEFAULT 'cash', -- cash | bank | card
  direction TEXT NOT NULL, -- in | out
  amount INTEGER NOT NULL CHECK (amount >= 0),
  category TEXT NOT NULL DEFAULT 'Bán hàng',
  payment_id INTEGER REFERENCES payments(id),
  shift_id INTEGER REFERENCES shifts(id),
  reference_code TEXT DEFAULT '',
  note TEXT DEFAULT '',
  created_by INTEGER REFERENCES users(id),
  created_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime'))
);

CREATE TABLE IF NOT EXISTS debt_ledger (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  entity_type TEXT NOT NULL, -- customer | supplier
  entity_id INTEGER NOT NULL,
  project_id INTEGER REFERENCES projects(id),
  order_id INTEGER REFERENCES sales_orders(id),
  purchase_order_id INTEGER REFERENCES purchase_orders(id),
  payment_id INTEGER REFERENCES payments(id),
  entry_type TEXT NOT NULL, -- delivery_charge | service_charge | deposit_received | deposit_applied | payment_received | return_credit | purchase_charge | supplier_payment | supplier_advance | adjustment | void_reversal
  debt_delta INTEGER NOT NULL DEFAULT 0,
  deposit_delta INTEGER NOT NULL DEFAULT 0,
  debt_balance_after INTEGER NOT NULL DEFAULT 0,
  deposit_balance_after INTEGER NOT NULL DEFAULT 0,
  due_date TEXT,
  note TEXT DEFAULT '',
  created_by INTEGER REFERENCES users(id),
  created_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime'))
);

CREATE TABLE IF NOT EXISTS backup_logs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  filename TEXT NOT NULL,
  file_path TEXT NOT NULL,
  destination_type TEXT NOT NULL DEFAULT 'local', -- local | usb | drive_d | pre_upgrade | shift_close | auto_daily | pre_restore
  size_bytes INTEGER NOT NULL DEFAULT 0,
  integrity_ok INTEGER NOT NULL DEFAULT 1,
  includes_media INTEGER NOT NULL DEFAULT 1,
  created_by INTEGER REFERENCES users(id),
  created_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime'))
);

-- ============================================================
-- 11. PERFORMANCE INDEXES (FOR 50K PRODUCTS, 100K INVOICES, 20K CUSTOMERS)
-- ============================================================
CREATE INDEX IF NOT EXISTS idx_products_sku ON products(sku);
CREATE INDEX IF NOT EXISTS idx_products_barcode ON products(barcode);
CREATE INDEX IF NOT EXISTS idx_products_mfg ON products(manufacturer_code);
CREATE INDEX IF NOT EXISTS idx_products_name_unsigned ON products(name_unsigned);
CREATE INDEX IF NOT EXISTS idx_products_cat_brand ON products(category_id, brand_id, is_active);
CREATE INDEX IF NOT EXISTS idx_products_active_updated ON products(is_active, updated_at DESC);

CREATE INDEX IF NOT EXISTS idx_inv_bal_product_wh ON inventory_balances(product_id, warehouse_id);
CREATE INDEX IF NOT EXISTS idx_inv_bal_wh ON inventory_balances(warehouse_id);
CREATE INDEX IF NOT EXISTS idx_inv_mov_product_date ON inventory_movements(product_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_inv_mov_voucher ON inventory_movements(voucher_code);

CREATE INDEX IF NOT EXISTS idx_customers_phone ON customers(phone);
CREATE INDEX IF NOT EXISTS idx_customers_name_unsigned ON customers(name_unsigned);
CREATE INDEX IF NOT EXISTS idx_customers_group ON customers(customer_group);

CREATE INDEX IF NOT EXISTS idx_sales_orders_created ON sales_orders(created_at DESC);
CREATE INDEX IF NOT EXISTS idx_sales_orders_customer ON sales_orders(customer_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_sales_orders_project ON sales_orders(project_id);
CREATE INDEX IF NOT EXISTS idx_sales_orders_status ON sales_orders(doc_type, status, payment_status, delivery_status);
CREATE INDEX IF NOT EXISTS idx_sales_orders_shift ON sales_orders(shift_id);
CREATE INDEX IF NOT EXISTS idx_sales_order_items_order ON sales_order_items(order_id);
CREATE INDEX IF NOT EXISTS idx_sales_order_items_product ON sales_order_items(product_id);

CREATE INDEX IF NOT EXISTS idx_payments_created ON payments(created_at DESC);
CREATE INDEX IF NOT EXISTS idx_payments_order ON payments(order_id);
CREATE INDEX IF NOT EXISTS idx_payments_shift ON payments(shift_id);
CREATE INDEX IF NOT EXISTS idx_cashbook_created ON cashbook_entries(created_at DESC);
CREATE INDEX IF NOT EXISTS idx_debt_ledger_entity ON debt_ledger(entity_type, entity_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_deliveries_order ON deliveries(order_id);
CREATE INDEX IF NOT EXISTS idx_deliveries_status ON deliveries(status, scheduled_date);
CREATE INDEX IF NOT EXISTS idx_installations_order ON installations(order_id);
CREATE INDEX IF NOT EXISTS idx_warranties_phone ON warranties(customer_phone);
CREATE INDEX IF NOT EXISTS idx_warranties_serial ON warranties(serial_number);
CREATE INDEX IF NOT EXISTS idx_audit_logs_created ON audit_logs(created_at DESC);
CREATE INDEX IF NOT EXISTS idx_price_list_items_lookup ON price_list_items(price_list_id, product_id);
`,
};
