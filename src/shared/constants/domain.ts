import { PERMISSIONS, type PermissionCode } from './permissions';

export const DEFAULT_CATEGORIES = [
  { code: 'BON_CAU', name: 'Bồn cầu', spec_group: 'toilet' },
  { code: 'LAVABO', name: 'Lavabo', spec_group: 'basin' },
  { code: 'SEN_CAY', name: 'Sen cây', spec_group: 'faucet' },
  { code: 'SEN_TAM', name: 'Sen tắm', spec_group: 'faucet' },
  { code: 'VOI_CHAU', name: 'Vòi chậu', spec_group: 'faucet' },
  { code: 'VOI_BEP', name: 'Vòi bếp', spec_group: 'faucet' },
  { code: 'BON_TAM', name: 'Bồn tắm', spec_group: 'general' },
  { code: 'TU_LAVABO', name: 'Tủ lavabo', spec_group: 'basin' },
  { code: 'GUONG', name: 'Gương', spec_group: 'general' },
  { code: 'BINH_NONG_LANH', name: 'Bình nóng lạnh', spec_group: 'electric' },
  { code: 'PHU_KIEN', name: 'Phụ kiện phòng tắm', spec_group: 'accessory' },
  { code: 'VAT_TU_LAP', name: 'Vật tư lắp đặt', spec_group: 'accessory' },
] as const;

export const DEFAULT_WAREHOUSES = [
  { code: 'KHO_SHOWROOM', name: 'Kho showroom', type: 'showroom', is_default: 1 },
  { code: 'KHO_BAN', name: 'Kho hàng bán', type: 'sellable', is_default: 0 },
  { code: 'KHO_TRUNG_BAY', name: 'Kho hàng trưng bày', type: 'display', is_default: 0 },
  { code: 'KHO_LOI', name: 'Kho hàng lỗi', type: 'defective', is_default: 0 },
  { code: 'KHO_BAO_HANH', name: 'Kho hàng bảo hành', type: 'warranty', is_default: 0 },
] as const;

export const DEFAULT_PRICE_LISTS = [
  { code: 'NIEM_YET', name: 'Giá niêm yết', type: 'listed', priority: 10 },
  { code: 'BAN_LE', name: 'Giá bán lẻ', type: 'retail', priority: 20 },
  { code: 'BAN_SI', name: 'Giá bán sỉ', type: 'wholesale', priority: 30 },
  { code: 'DAI_LY', name: 'Giá đại lý', type: 'dealer', priority: 40 },
  { code: 'THO', name: 'Giá thợ', type: 'plumber', priority: 50 },
  { code: 'NHA_THAU', name: 'Giá nhà thầu', type: 'contractor', priority: 60 },
  { code: 'CONG_TRINH', name: 'Giá công trình', type: 'project', priority: 70 },
  { code: 'KHACH_VIP', name: 'Giá khách VIP', type: 'vip', priority: 80 },
  { code: 'KHUYEN_MAI', name: 'Giá khuyến mại', type: 'promo', priority: 90 },
] as const;

export const CUSTOMER_GROUPS = [
  { value: 'retail', label: 'Khách lẻ' },
  { value: 'plumber', label: 'Thợ lắp đặt' },
  { value: 'contractor', label: 'Nhà thầu' },
  { value: 'dealer', label: 'Đại lý' },
  { value: 'vip', label: 'Khách VIP' },
] as const;

export type NavPageId =
  | 'dashboard'
  | 'pos'
  | 'products'
  | 'pricing'
  | 'inventory'
  | 'purchasing'
  | 'orders'
  | 'invoices'
  | 'customers'
  | 'suppliers'
  | 'debt'
  | 'cashbook'
  | 'projects'
  | 'deliveries'
  | 'installations'
  | 'warranties'
  | 'staff'
  | 'reports'
  | 'audit'
  | 'settings';

export interface NavItem {
  id: NavPageId;
  order: string;
  label: string;
  permission?: PermissionCode;
}

export const SIDEBAR_MENU: NavItem[] = [
  { id: 'dashboard', order: '01', label: 'Tổng quan', permission: PERMISSIONS.DASHBOARD_VIEW },
  { id: 'pos', order: '02', label: 'Bán hàng POS', permission: PERMISSIONS.POS_SELL },
  { id: 'products', order: '03', label: 'Hàng hóa', permission: PERMISSIONS.PRODUCTS_VIEW },
  { id: 'pricing', order: '04', label: 'Quản lý giá', permission: PERMISSIONS.PRICING_VIEW },
  { id: 'inventory', order: '05', label: 'Kho hàng', permission: PERMISSIONS.INVENTORY_VIEW },
  { id: 'purchasing', order: '06', label: 'Nhập hàng', permission: PERMISSIONS.PURCHASING_VIEW },
  { id: 'orders', order: '07', label: 'Đơn đặt hàng', permission: PERMISSIONS.ORDERS_VIEW },
  { id: 'invoices', order: '08', label: 'Hóa đơn', permission: PERMISSIONS.INVOICES_VIEW },
  { id: 'customers', order: '09', label: 'Khách hàng', permission: PERMISSIONS.CUSTOMERS_VIEW },
  { id: 'suppliers', order: '10', label: 'Nhà cung cấp', permission: PERMISSIONS.SUPPLIERS_VIEW },
  { id: 'debt', order: '11', label: 'Công nợ', permission: PERMISSIONS.DEBT_VIEW },
  { id: 'cashbook', order: '12', label: 'Sổ quỹ', permission: PERMISSIONS.CASHBOOK_VIEW },
  { id: 'projects', order: '13', label: 'Công trình', permission: PERMISSIONS.PROJECTS_VIEW },
  { id: 'deliveries', order: '14', label: 'Giao hàng', permission: PERMISSIONS.DELIVERY_VIEW },
  { id: 'installations', order: '15', label: 'Lắp đặt', permission: PERMISSIONS.INSTALL_VIEW },
  { id: 'warranties', order: '16', label: 'Bảo hành', permission: PERMISSIONS.WARRANTY_VIEW },
  { id: 'staff', order: '17', label: 'Nhân viên', permission: PERMISSIONS.STAFF_VIEW },
  { id: 'reports', order: '18', label: 'Báo cáo', permission: PERMISSIONS.REPORTS_VIEW },
  { id: 'audit', order: '19', label: 'Nhật ký hoạt động', permission: PERMISSIONS.AUDIT_VIEW },
  { id: 'settings', order: '20', label: 'Cài đặt', permission: PERMISSIONS.SETTINGS_MANAGE },
];
