export const PERMISSIONS = {
  // Dashboard & Reports
  DASHBOARD_VIEW: 'dashboard.view',
  REPORTS_VIEW: 'reports.view',
  REPORTS_EXPORT: 'reports.export',
  VIEW_COST_PRICE: 'sensitive.view_cost_price',
  VIEW_PROFIT: 'sensitive.view_profit',
  VIEW_ALL_REVENUE: 'sensitive.view_all_revenue',

  // POS & Sales
  POS_SELL: 'pos.sell',
  POS_CHANGE_PRICE: 'pos.change_price',
  POS_OVERRIDE_FLOOR_PRICE: 'pos.override_floor_price',
  POS_APPLY_DISCOUNT: 'pos.apply_discount',
  ORDERS_VIEW: 'orders.view',
  ORDERS_MANAGE: 'orders.manage',
  INVOICES_VIEW: 'invoices.view',
  INVOICES_VOID: 'invoices.void',
  QUOTATIONS_MANAGE: 'quotations.manage',

  // Products & Pricing
  PRODUCTS_VIEW: 'products.view',
  PRODUCTS_MANAGE: 'products.manage',
  PRODUCTS_IMPORT_EXPORT: 'products.import_export',
  PRICING_VIEW: 'pricing.view',
  PRICING_MANAGE: 'pricing.manage',

  // Inventory & Purchasing
  INVENTORY_VIEW: 'inventory.view',
  INVENTORY_MANAGE: 'inventory.manage',
  INVENTORY_ADJUST: 'inventory.adjust',
  INVENTORY_APPROVE_ADJUST: 'inventory.approve_adjust',
  PURCHASING_VIEW: 'purchasing.view',
  PURCHASING_MANAGE: 'purchasing.manage',
  PURCHASING_APPROVE: 'purchasing.approve',

  // Customers, Suppliers, Projects
  CUSTOMERS_VIEW: 'customers.view',
  CUSTOMERS_MANAGE: 'customers.manage',
  SUPPLIERS_VIEW: 'suppliers.view',
  SUPPLIERS_MANAGE: 'suppliers.manage',
  PROJECTS_VIEW: 'projects.view',
  PROJECTS_MANAGE: 'projects.manage',

  // Finance: Debt & Cashbook & Shifts
  DEBT_VIEW: 'debt.view',
  DEBT_COLLECT: 'debt.collect',
  DEBT_APPROVE_LIMIT: 'debt.approve_limit',
  CASHBOOK_VIEW: 'cashbook.view',
  CASHBOOK_MANAGE: 'cashbook.manage',
  SHIFT_MANAGE: 'shift.manage',

  // Fulfillment: Delivery, Install, Returns, Warranty
  DELIVERY_VIEW: 'delivery.view',
  DELIVERY_MANAGE: 'delivery.manage',
  INSTALL_VIEW: 'install.view',
  INSTALL_MANAGE: 'install.manage',
  RETURNS_MANAGE: 'returns.manage',
  RETURNS_APPROVE_REFUND: 'returns.approve_refund',
  WARRANTY_VIEW: 'warranty.view',
  WARRANTY_MANAGE: 'warranty.manage',

  // Administration
  STAFF_VIEW: 'staff.view',
  STAFF_MANAGE: 'staff.manage',
  AUDIT_VIEW: 'audit.view',
  SETTINGS_MANAGE: 'settings.manage',
  BACKUP_RESTORE: 'backup.restore',
} as const;

export type PermissionCode = (typeof PERMISSIONS)[keyof typeof PERMISSIONS];

export const ALL_PERMISSIONS: PermissionCode[] = Object.values(PERMISSIONS);

export interface PermissionMeta {
  code: PermissionCode;
  group: string;
  label: string;
}

export const PERMISSION_CATALOG: PermissionMeta[] = [
  { code: PERMISSIONS.DASHBOARD_VIEW, group: 'Tổng quan & Báo cáo', label: 'Xem bảng điều khiển tổng quan' },
  { code: PERMISSIONS.REPORTS_VIEW, group: 'Tổng quan & Báo cáo', label: 'Xem báo cáo kinh doanh' },
  { code: PERMISSIONS.REPORTS_EXPORT, group: 'Tổng quan & Báo cáo', label: 'Xuất dữ liệu báo cáo Excel' },
  { code: PERMISSIONS.VIEW_COST_PRICE, group: 'Dữ liệu nhạy cảm', label: 'Xem giá nhập & giá vốn' },
  { code: PERMISSIONS.VIEW_PROFIT, group: 'Dữ liệu nhạy cảm', label: 'Xem lợi nhuận & biên gộp' },
  { code: PERMISSIONS.VIEW_ALL_REVENUE, group: 'Dữ liệu nhạy cảm', label: 'Xem doanh thu toàn cửa hàng' },

  { code: PERMISSIONS.POS_SELL, group: 'Bán hàng POS', label: 'Thao tác bán hàng tại quầy' },
  { code: PERMISSIONS.POS_CHANGE_PRICE, group: 'Bán hàng POS', label: 'Sửa đơn giá trực tiếp khi bán' },
  { code: PERMISSIONS.POS_OVERRIDE_FLOOR_PRICE, group: 'Bán hàng POS', label: 'Duyệt bán dưới giá sàn' },
  { code: PERMISSIONS.POS_APPLY_DISCOUNT, group: 'Bán hàng POS', label: 'Áp dụng chiết khấu đơn hàng' },
  { code: PERMISSIONS.ORDERS_VIEW, group: 'Đơn hàng & Hóa đơn', label: 'Xem đơn đặt hàng & báo giá' },
  { code: PERMISSIONS.ORDERS_MANAGE, group: 'Đơn hàng & Hóa đơn', label: 'Tạo & cập nhật đơn đặt hàng' },
  { code: PERMISSIONS.INVOICES_VIEW, group: 'Đơn hàng & Hóa đơn', label: 'Xem hóa đơn bán hàng' },
  { code: PERMISSIONS.INVOICES_VOID, group: 'Đơn hàng & Hóa đơn', label: 'Hủy/đảo hóa đơn đã chốt' },
  { code: PERMISSIONS.QUOTATIONS_MANAGE, group: 'Đơn hàng & Hóa đơn', label: 'Lập & sửa báo giá' },

  { code: PERMISSIONS.PRODUCTS_VIEW, group: 'Hàng hóa & Giá', label: 'Xem danh mục sản phẩm' },
  { code: PERMISSIONS.PRODUCTS_MANAGE, group: 'Hàng hóa & Giá', label: 'Thêm/sửa sản phẩm & combo' },
  { code: PERMISSIONS.PRODUCTS_IMPORT_EXPORT, group: 'Hàng hóa & Giá', label: 'Nhập/xuất Excel hàng hóa' },
  { code: PERMISSIONS.PRICING_VIEW, group: 'Hàng hóa & Giá', label: 'Xem bảng giá' },
  { code: PERMISSIONS.PRICING_MANAGE, group: 'Hàng hóa & Giá', label: 'Cập nhật bảng giá & hàng loạt' },

  { code: PERMISSIONS.INVENTORY_VIEW, group: 'Kho & Mua hàng', label: 'Xem tồn kho & thẻ kho' },
  { code: PERMISSIONS.INVENTORY_MANAGE, group: 'Kho & Mua hàng', label: 'Chuyển kho & kiểm đếm' },
  { code: PERMISSIONS.INVENTORY_ADJUST, group: 'Kho & Mua hàng', label: 'Lập phiếu điều chỉnh/hủy vỡ' },
  { code: PERMISSIONS.INVENTORY_APPROVE_ADJUST, group: 'Kho & Mua hàng', label: 'Duyệt điều chỉnh kho & hao hụt' },
  { code: PERMISSIONS.PURCHASING_VIEW, group: 'Kho & Mua hàng', label: 'Xem đơn mua & phiếu nhập' },
  { code: PERMISSIONS.PURCHASING_MANAGE, group: 'Kho & Mua hàng', label: 'Lập đơn mua & nhận hàng NCC' },
  { code: PERMISSIONS.PURCHASING_APPROVE, group: 'Kho & Mua hàng', label: 'Duyệt đơn đặt mua NCC' },

  { code: PERMISSIONS.CUSTOMERS_VIEW, group: 'Đối tác & Công trình', label: 'Xem danh sách khách hàng' },
  { code: PERMISSIONS.CUSTOMERS_MANAGE, group: 'Đối tác & Công trình', label: 'Thêm/sửa khách hàng' },
  { code: PERMISSIONS.SUPPLIERS_VIEW, group: 'Đối tác & Công trình', label: 'Xem nhà cung cấp' },
  { code: PERMISSIONS.SUPPLIERS_MANAGE, group: 'Đối tác & Công trình', label: 'Thêm/sửa nhà cung cấp' },
  { code: PERMISSIONS.PROJECTS_VIEW, group: 'Đối tác & Công trình', label: 'Xem công trình' },
  { code: PERMISSIONS.PROJECTS_MANAGE, group: 'Đối tác & Công trình', label: 'Tạo & quản lý công trình' },

  { code: PERMISSIONS.DEBT_VIEW, group: 'Tài chính & Sổ quỹ', label: 'Xem công nợ phải thu/trả' },
  { code: PERMISSIONS.DEBT_COLLECT, group: 'Tài chính & Sổ quỹ', label: 'Thu nợ & thanh toán NCC' },
  { code: PERMISSIONS.DEBT_APPROVE_LIMIT, group: 'Tài chính & Sổ quỹ', label: 'Duyệt bán vượt hạn mức nợ' },
  { code: PERMISSIONS.CASHBOOK_VIEW, group: 'Tài chính & Sổ quỹ', label: 'Xem sổ quỹ thu chi' },
  { code: PERMISSIONS.CASHBOOK_MANAGE, group: 'Tài chính & Sổ quỹ', label: 'Lập phiếu thu/chi sổ quỹ' },
  { code: PERMISSIONS.SHIFT_MANAGE, group: 'Tài chính & Sổ quỹ', label: 'Mở ca, đóng ca & bàn giao' },

  { code: PERMISSIONS.DELIVERY_VIEW, group: 'Vận hành hậu mãi', label: 'Xem lịch giao hàng' },
  { code: PERMISSIONS.DELIVERY_MANAGE, group: 'Vận hành hậu mãi', label: 'Soạn hàng, xuất giao & đối soát COD' },
  { code: PERMISSIONS.INSTALL_VIEW, group: 'Vận hành hậu mãi', label: 'Xem lịch lắp đặt' },
  { code: PERMISSIONS.INSTALL_MANAGE, group: 'Vận hành hậu mãi', label: 'Phân công, cập nhật & nghiệm thu lắp đặt' },
  { code: PERMISSIONS.RETURNS_MANAGE, group: 'Vận hành hậu mãi', label: 'Lập phiếu đổi trả hàng' },
  { code: PERMISSIONS.RETURNS_APPROVE_REFUND, group: 'Vận hành hậu mãi', label: 'Duyệt hoàn tiền đổi trả' },
  { code: PERMISSIONS.WARRANTY_VIEW, group: 'Vận hành hậu mãi', label: 'Tra cứu bảo hành' },
  { code: PERMISSIONS.WARRANTY_MANAGE, group: 'Vận hành hậu mãi', label: 'Tiếp nhận & xử lý bảo hành' },

  { code: PERMISSIONS.STAFF_VIEW, group: 'Quản trị hệ thống', label: 'Xem danh sách nhân viên' },
  { code: PERMISSIONS.STAFF_MANAGE, group: 'Quản trị hệ thống', label: 'Quản lý tài khoản & phân quyền' },
  { code: PERMISSIONS.AUDIT_VIEW, group: 'Quản trị hệ thống', label: 'Xem nhật ký hoạt động' },
  { code: PERMISSIONS.SETTINGS_MANAGE, group: 'Quản trị hệ thống', label: 'Cấu hình cửa hàng, máy in, ngân hàng' },
  { code: PERMISSIONS.BACKUP_RESTORE, group: 'Quản trị hệ thống', label: 'Sao lưu & khôi phục dữ liệu' },
];

export interface DefaultRoleDefinition {
  code: string;
  name: string;
  description: string;
  permissions: PermissionCode[];
}

export const DEFAULT_ROLES: DefaultRoleDefinition[] = [
  {
    code: 'owner',
    name: 'Chủ doanh nghiệp',
    description: 'Toàn quyền quản trị hệ thống, dữ liệu tài chính, phê duyệt và sao lưu.',
    permissions: ALL_PERMISSIONS,
  },
  {
    code: 'manager',
    name: 'Quản lý',
    description: 'Quản lý vận hành cửa hàng, duyệt giảm giá sâu, duyệt điều chỉnh kho, xem báo cáo.',
    permissions: ALL_PERMISSIONS.filter(
      (p) => p !== PERMISSIONS.BACKUP_RESTORE
    ),
  },
  {
    code: 'cashier',
    name: 'Thu ngân',
    description: 'Bán hàng POS, nhận cọc, thu tiền, mở/đóng ca, in hóa đơn, xem công nợ cơ bản.',
    permissions: [
      PERMISSIONS.POS_SELL,
      PERMISSIONS.POS_APPLY_DISCOUNT,
      PERMISSIONS.ORDERS_VIEW,
      PERMISSIONS.ORDERS_MANAGE,
      PERMISSIONS.INVOICES_VIEW,
      PERMISSIONS.QUOTATIONS_MANAGE,
      PERMISSIONS.PRODUCTS_VIEW,
      PERMISSIONS.PRICING_VIEW,
      PERMISSIONS.INVENTORY_VIEW,
      PERMISSIONS.CUSTOMERS_VIEW,
      PERMISSIONS.CUSTOMERS_MANAGE,
      PERMISSIONS.PROJECTS_VIEW,
      PERMISSIONS.DEBT_VIEW,
      PERMISSIONS.DEBT_COLLECT,
      PERMISSIONS.CASHBOOK_VIEW,
      PERMISSIONS.SHIFT_MANAGE,
      PERMISSIONS.RETURNS_MANAGE,
      PERMISSIONS.WARRANTY_VIEW,
    ],
  },
  {
    code: 'sales',
    name: 'Nhân viên bán hàng',
    description: 'Tư vấn khách hàng, lập báo giá công trình, tạo đơn đặt hàng, không xem giá vốn.',
    permissions: [
      PERMISSIONS.POS_SELL,
      PERMISSIONS.POS_APPLY_DISCOUNT,
      PERMISSIONS.ORDERS_VIEW,
      PERMISSIONS.ORDERS_MANAGE,
      PERMISSIONS.INVOICES_VIEW,
      PERMISSIONS.QUOTATIONS_MANAGE,
      PERMISSIONS.PRODUCTS_VIEW,
      PERMISSIONS.PRICING_VIEW,
      PERMISSIONS.INVENTORY_VIEW,
      PERMISSIONS.CUSTOMERS_VIEW,
      PERMISSIONS.CUSTOMERS_MANAGE,
      PERMISSIONS.PROJECTS_VIEW,
      PERMISSIONS.PROJECTS_MANAGE,
      PERMISSIONS.DELIVERY_VIEW,
      PERMISSIONS.INSTALL_VIEW,
      PERMISSIONS.WARRANTY_VIEW,
      PERMISSIONS.WARRANTY_MANAGE,
    ],
  },
  {
    code: 'warehouse',
    name: 'Nhân viên kho',
    description: 'Nhập hàng NCC, kiểm kê, chuyển kho, soạn phiếu xuất giao, kiểm tra hàng trả.',
    permissions: [
      PERMISSIONS.PRODUCTS_VIEW,
      PERMISSIONS.INVENTORY_VIEW,
      PERMISSIONS.INVENTORY_MANAGE,
      PERMISSIONS.INVENTORY_ADJUST,
      PERMISSIONS.PURCHASING_VIEW,
      PERMISSIONS.PURCHASING_MANAGE,
      PERMISSIONS.ORDERS_VIEW,
      PERMISSIONS.DELIVERY_VIEW,
      PERMISSIONS.DELIVERY_MANAGE,
      PERMISSIONS.RETURNS_MANAGE,
      PERMISSIONS.WARRANTY_VIEW,
      PERMISSIONS.WARRANTY_MANAGE,
    ],
  },
  {
    code: 'accountant',
    name: 'Kế toán',
    description: 'Theo dõi giá vốn, công nợ khách hàng/NCC, sổ quỹ, hóa đơn điện tử, báo cáo và xuất Excel.',
    permissions: [
      PERMISSIONS.DASHBOARD_VIEW,
      PERMISSIONS.REPORTS_VIEW,
      PERMISSIONS.REPORTS_EXPORT,
      PERMISSIONS.VIEW_COST_PRICE,
      PERMISSIONS.VIEW_PROFIT,
      PERMISSIONS.VIEW_ALL_REVENUE,
      PERMISSIONS.ORDERS_VIEW,
      PERMISSIONS.INVOICES_VIEW,
      PERMISSIONS.PRODUCTS_VIEW,
      PERMISSIONS.PRICING_VIEW,
      PERMISSIONS.INVENTORY_VIEW,
      PERMISSIONS.PURCHASING_VIEW,
      PERMISSIONS.CUSTOMERS_VIEW,
      PERMISSIONS.SUPPLIERS_VIEW,
      PERMISSIONS.PROJECTS_VIEW,
      PERMISSIONS.DEBT_VIEW,
      PERMISSIONS.DEBT_COLLECT,
      PERMISSIONS.CASHBOOK_VIEW,
      PERMISSIONS.CASHBOOK_MANAGE,
      PERMISSIONS.AUDIT_VIEW,
    ],
  },
  {
    code: 'delivery',
    name: 'Nhân viên giao hàng',
    description: 'Xem chuyến giao được phân công, cập nhật bàn giao, ảnh chứng từ và đối soát thu hộ COD.',
    permissions: [
      PERMISSIONS.DELIVERY_VIEW,
      PERMISSIONS.DELIVERY_MANAGE,
      PERMISSIONS.ORDERS_VIEW,
    ],
  },
  {
    code: 'installer',
    name: 'Nhân viên lắp đặt',
    description: 'Xem lịch lắp đặt được giao, ghi vật tư phát sinh, kiểm tra rò nước và nghiệm thu.',
    permissions: [
      PERMISSIONS.INSTALL_VIEW,
      PERMISSIONS.INSTALL_MANAGE,
      PERMISSIONS.WARRANTY_VIEW,
      PERMISSIONS.WARRANTY_MANAGE,
    ],
  },
];
