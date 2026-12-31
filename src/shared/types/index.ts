import type { PermissionCode } from '../constants/permissions';

export interface AuthUser {
  id: number;
  username: string;
  full_name: string;
  phone: string | null;
  role_id: number;
  role_code: string;
  role_name: string;
  permissions: PermissionCode[];
  is_active: number;
}

export interface StoreSettings {
  store_name: string;
  store_tagline: string;
  store_phone: string;
  store_address: string;
  store_tax_code: string;
  store_email: string;
  logo_path: string;
  receipt_footer: string;
  bank_bin: string;
  bank_name: string;
  bank_account_number: string;
  bank_account_name: string;
  printer_receipt_name: string;
  printer_receipt_width: '80mm' | '58mm';
  printer_a4_name: string;
  printer_barcode_name: string;
  silent_print: boolean;
  cash_drawer_enabled: boolean;
  backup_dir: string;
  auto_backup_daily: boolean;
  auto_backup_shift_close: boolean;
  allow_negative_stock: boolean;
  default_tax_rate: number;
  theme_mode: 'light' | 'dark';
  reduced_motion: boolean;
  setup_completed: boolean;
  profile_mode: 'production' | 'demo';
  auto_launch_windows: boolean;
  idle_lock_minutes: number;
}

export interface SystemHealth {
  ok: boolean;
  serverVersion: string;
  profileMode: 'production' | 'demo';
  dataDir: string;
  dbPath: string;
  dbIntegrityOk: boolean;
  dbSizeBytes: number;
  freeDiskBytes: number;
  diskWarning: boolean;
  lastBackupAt: string | null;
  backupOverdue: boolean;
  uptimeSeconds: number;
  setupCompleted: boolean;
  hasAdminUser: boolean;
}

export interface ProductSpecJson {
  // Bồn cầu
  flush_center_mm?: string;
  drain_direction?: string;
  seat_type?: string;
  // Lavabo / Tủ
  mount_type?: string;
  cutout_size?: string;
  faucet_holes?: string;
  // Sen vòi
  hot_cold?: string;
  pressure_bar?: string;
  install_type?: string;
  // Thiết bị điện
  power_supply?: string;
  warranty_component_note?: string;
  // Tư vấn lắp đặt
  needs_tech_check?: boolean;
  tech_check_note?: string;
}

export interface DesktopBridge {
  getServerConfig: () => Promise<{ baseUrl: string; sessionSecret: string; profileMode: 'production' | 'demo' }>;
  switchProfileMode: (mode: 'production' | 'demo') => Promise<{ ok: boolean; profileMode: 'production' | 'demo' }>;
  listPrinters: () => Promise<Array<{ name: string; displayName: string; isDefault: boolean; status: number }>>;
  printHtml: (options: {
    html: string;
    printerName?: string;
    silent?: boolean;
    pageSize?: '80mm' | '58mm' | 'A4' | 'label';
  }) => Promise<{ ok: boolean; error?: string }>;
  exportPdf: (options: { html: string; defaultFilename: string }) => Promise<{ ok: boolean; filePath?: string; error?: string }>;
  openCashDrawer: (printerName?: string) => Promise<{ ok: boolean; message: string }>;
  selectFolder: (defaultPath?: string) => Promise<string | null>;
  selectFile: (filters?: Array<{ name: string; extensions: string[] }>) => Promise<string | null>;
  openFolderInExplorer: (targetPath: string) => Promise<void>;
  setAutoLaunch: (enabled: boolean) => Promise<{ ok: boolean }>;
  getAutoLaunch: () => Promise<boolean>;
  getAppInfo: () => Promise<{ version: string; platform: string; arch: string; dataDir: string }>;
  openCustomerDisplay: () => Promise<{ ok: boolean }>;
  updateCustomerDisplay: (payload: unknown) => Promise<void>;
  minimizeToTray: () => Promise<void>;
}
