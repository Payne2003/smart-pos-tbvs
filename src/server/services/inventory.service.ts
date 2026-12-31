import type Database from 'better-sqlite3';
import { calculateAvailableStock, toIntVND } from '@shared/utils/vietnamese';
import { getAllSettings } from '../db/connection';

export type InventoryBucket =
  | 'sellable'
  | 'display'
  | 'defective'
  | 'inspection'
  | 'warranty'
  | 'reserved'
  | 'incoming'
  | 'in_transit';

const BUCKET_COLUMN: Record<InventoryBucket, string> = {
  sellable: 'qty_sellable',
  display: 'qty_display',
  defective: 'qty_defective',
  inspection: 'qty_inspection',
  warranty: 'qty_warranty',
  reserved: 'qty_reserved',
  incoming: 'qty_incoming',
  in_transit: 'qty_in_transit',
};

export interface BalanceRow {
  id: number;
  product_id: number;
  warehouse_id: number;
  location_code: string;
  qty_sellable: number;
  qty_display: number;
  qty_defective: number;
  qty_inspection: number;
  qty_warranty: number;
  qty_reserved: number;
  qty_incoming: number;
  qty_in_transit: number;
}

export function ensureBalanceRow(
  db: Database.Database,
  productId: number,
  warehouseId: number
): BalanceRow {
  let row = db
    .prepare('SELECT * FROM inventory_balances WHERE product_id = ? AND warehouse_id = ?')
    .get(productId, warehouseId) as BalanceRow | undefined;

  if (!row) {
    const prod = db
      .prepare('SELECT default_location_code FROM products WHERE id = ?')
      .get(productId) as { default_location_code: string } | undefined;
    db.prepare(
      `INSERT INTO inventory_balances (product_id, warehouse_id, location_code)
       VALUES (?, ?, ?)`
    ).run(productId, warehouseId, prod?.default_location_code ?? '');
    row = db
      .prepare('SELECT * FROM inventory_balances WHERE product_id = ? AND warehouse_id = ?')
      .get(productId, warehouseId) as BalanceRow;
  }
  return row;
}

export interface ExpandedStockItem {
  productId: number;
  sku: string;
  name: string;
  qty: number;
  costPrice: number;
  isFromCombo: boolean;
  parentComboName?: string;
}

/**
 * Expands combo_assembled into its individual component SKUs so stock is deducted
 * accurately per component (and NEVER double-deducted).
 * combo_bundled (nguyên hộp) deducts its own SKU directly.
 * service products do not affect physical inventory.
 */
export function expandProductForStock(
  db: Database.Database,
  productId: number,
  qty: number
): ExpandedStockItem[] {
  const prod = db
    .prepare('SELECT id, sku, name, product_type, cost_price FROM products WHERE id = ?')
    .get(productId) as
    | { id: number; sku: string; name: string; product_type: string; cost_price: number }
    | undefined;
  if (!prod) {
    throw new Error(`Không tìm thấy sản phẩm ID=${productId}.`);
  }
  if (prod.product_type === 'service') {
    return [];
  }
  if (prod.product_type === 'combo_assembled') {
    const components = db
      .prepare(
        `SELECT ci.component_product_id, ci.quantity, p.sku, p.name, p.cost_price
         FROM product_combo_items ci
         JOIN products p ON p.id = ci.component_product_id
         WHERE ci.combo_product_id = ?`
      )
      .all(productId) as Array<{
      component_product_id: number;
      quantity: number;
      sku: string;
      name: string;
      cost_price: number;
    }>;

    if (components.length === 0) {
      throw new Error(`Bộ ghép "${prod.name}" chưa khai báo danh sách linh kiện.`);
    }
    return components.map((c) => ({
      productId: c.component_product_id,
      sku: c.sku,
      name: c.name,
      qty: c.quantity * qty,
      costPrice: c.cost_price,
      isFromCombo: true,
      parentComboName: prod.name,
    }));
  }

  return [
    {
      productId: prod.id,
      sku: prod.sku,
      name: prod.name,
      qty,
      costPrice: prod.cost_price,
      isFromCombo: false,
    },
  ];
}

export function getAvailableQty(
  db: Database.Database,
  productId: number,
  warehouseId: number
): number {
  const prod = db
    .prepare('SELECT id, product_type FROM products WHERE id = ?')
    .get(productId) as { id: number; product_type: string } | undefined;
  if (!prod) return 0;
  if (prod.product_type === 'service') return 999999;

  if (prod.product_type === 'combo_assembled') {
    const components = db
      .prepare('SELECT component_product_id, quantity FROM product_combo_items WHERE combo_product_id = ?')
      .all(productId) as Array<{ component_product_id: number; quantity: number }>;
    if (components.length === 0) return 0;
    let minSets = Infinity;
    for (const c of components) {
      const bal = db
        .prepare('SELECT qty_sellable, qty_reserved FROM inventory_balances WHERE product_id = ? AND warehouse_id = ?')
        .get(c.component_product_id, warehouseId) as { qty_sellable: number; qty_reserved: number } | undefined;
      const avail = bal ? calculateAvailableStock(bal.qty_sellable, bal.qty_reserved) : 0;
      minSets = Math.min(minSets, Math.floor(avail / c.quantity));
    }
    return Number.isFinite(minSets) ? Math.max(0, minSets) : 0;
  }

  const bal = db
    .prepare('SELECT qty_sellable, qty_reserved FROM inventory_balances WHERE product_id = ? AND warehouse_id = ?')
    .get(productId, warehouseId) as { qty_sellable: number; qty_reserved: number } | undefined;
  if (!bal) return 0;
  return calculateAvailableStock(bal.qty_sellable, bal.qty_reserved);
}

export interface ShortageDetail {
  productId: number;
  sku: string;
  name: string;
  required: number;
  available: number;
  shortage: number;
  parentComboName?: string;
}

export function checkStockAvailability(
  db: Database.Database,
  warehouseId: number,
  items: Array<{ productId: number; qty: number }>,
  ignoreReservedForItems?: Map<number, number>
): ShortageDetail[] {
  // Aggregate demand across all items (including shared combo components!)
  const demand = new Map<number, { sku: string; name: string; required: number; parentComboName?: string }>();
  for (const item of items) {
    const expanded = expandProductForStock(db, item.productId, item.qty);
    for (const e of expanded) {
      const prev = demand.get(e.productId);
      if (prev) {
        prev.required += e.qty;
      } else {
        demand.set(e.productId, {
          sku: e.sku,
          name: e.name,
          required: e.qty,
          parentComboName: e.parentComboName,
        });
      }
    }
  }

  const shortages: ShortageDetail[] = [];
  for (const [productId, req] of demand.entries()) {
    const bal = db
      .prepare('SELECT qty_sellable, qty_reserved FROM inventory_balances WHERE product_id = ? AND warehouse_id = ?')
      .get(productId, warehouseId) as { qty_sellable: number; qty_reserved: number } | undefined;
    const sellable = bal?.qty_sellable ?? 0;
    const reserved = bal?.qty_reserved ?? 0;
    const ownReserved = ignoreReservedForItems?.get(productId) ?? 0;
    const effectiveAvail = Math.max(0, sellable - Math.max(0, reserved - ownReserved));
    if (effectiveAvail < req.required) {
      shortages.push({
        productId,
        sku: req.sku,
        name: req.name,
        required: req.required,
        available: effectiveAvail,
        shortage: req.required - effectiveAvail,
        parentComboName: req.parentComboName,
      });
    }
  }
  return shortages;
}

export function mutateStock(
  db: Database.Database,
  params: {
    productId: number;
    warehouseId: number;
    bucket: InventoryBucket;
    qtyDelta: number;
    voucherType: string;
    voucherId?: number | null;
    voucherCode: string;
    unitCost?: number;
    reason?: string;
    createdBy?: number | null;
    approvedBy?: number | null;
    allowNegativeOverride?: boolean;
  }
): { balanceAfter: number } {
  if (params.qtyDelta === 0) {
    const row = ensureBalanceRow(db, params.productId, params.warehouseId);
    const col = BUCKET_COLUMN[params.bucket] as keyof BalanceRow;
    return { balanceAfter: Number(row[col]) };
  }

  const row = ensureBalanceRow(db, params.productId, params.warehouseId);
  const col = BUCKET_COLUMN[params.bucket];
  const currentVal = Number((row as unknown as Record<string, unknown>)[col] ?? 0);
  const nextVal = currentVal + params.qtyDelta;

  const settings = getAllSettings(db);
  const allowNegative = params.allowNegativeOverride || (params.bucket === 'sellable' && settings.allow_negative_stock);

  if (nextVal < 0 && !allowNegative) {
    const prod = db.prepare('SELECT sku, name FROM products WHERE id = ?').get(params.productId) as
      | { sku: string; name: string }
      | undefined;
    throw new Error(
      `Tồn kho không đủ cho "${prod?.name ?? params.productId}" (${prod?.sku ?? ''}) tại phân khu ${params.bucket}: hiện có ${currentVal}, cần thay đổi ${params.qtyDelta}.`
    );
  }

  db.prepare(
    `UPDATE inventory_balances
     SET ${col} = ?, last_movement_at = datetime('now', 'localtime')
     WHERE id = ?`
  ).run(nextVal, row.id);

  let unitCost = params.unitCost;
  if (unitCost === undefined) {
    const prod = db.prepare('SELECT cost_price FROM products WHERE id = ?').get(params.productId) as
      | { cost_price: number }
      | undefined;
    unitCost = prod?.cost_price ?? 0;
  }

  db.prepare(
    `INSERT INTO inventory_movements (
      voucher_type, voucher_id, voucher_code, product_id, warehouse_id, bucket,
      qty_delta, balance_after, unit_cost, reason, created_by, approved_by
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(
    params.voucherType,
    params.voucherId ?? null,
    params.voucherCode,
    params.productId,
    params.warehouseId,
    params.bucket,
    params.qtyDelta,
    nextVal,
    toIntVND(unitCost),
    params.reason ?? '',
    params.createdBy ?? null,
    params.approvedBy ?? null
  );

  return { balanceAfter: nextVal };
}

/**
 * Moving weighted average cost calculation on Goods Receipt.
 * Computes across all sellable stock of this SKU before adding the new receipt.
 */
export function updateMovingAverageCost(
  db: Database.Database,
  productId: number,
  existingQtyBeforeReceipt: number,
  addedGoodQty: number,
  landedUnitCost: number
): number {
  if (addedGoodQty <= 0) return 0;
  const prod = db.prepare('SELECT cost_price FROM products WHERE id = ?').get(productId) as
    | { cost_price: number }
    | undefined;
  const oldCost = prod?.cost_price ?? 0;
  const safeOldQty = Math.max(0, existingQtyBeforeReceipt);
  const totalQty = safeOldQty + addedGoodQty;
  const newCost =
    totalQty > 0
      ? Math.round((safeOldQty * oldCost + addedGoodQty * landedUnitCost) / totalQty)
      : toIntVND(landedUnitCost);

  db.prepare(
    `UPDATE products SET cost_price = ?, purchase_price = ?, updated_at = datetime('now', 'localtime') WHERE id = ?`
  ).run(newCost, toIntVND(landedUnitCost), productId);

  return newCost;
}
