declare const __APP_VERSION__: string;
import React, { useEffect, useState } from 'react';
import { motion } from 'motion/react';
import {
  Activity,
  Archive,
  BadgePercent,
  BarChart3,
  Bell,
  Building2,
  ClipboardList,
  Database,
  FileText,
  FlaskConical,
  HardDriveDownload,
  LayoutDashboard,
  Lock,
  LogOut,
  Menu,
  Moon,
  Package,
  PackagePlus,
  Receipt,
  Search,
  Settings,
  ShieldCheck,
  ShoppingCart,
  Sun,
  Truck,
  UserCheck,
  Users,
  Wallet,
  Warehouse,
  Wrench,
  CreditCard,
} from 'lucide-react';
import { SIDEBAR_MENU, type NavPageId } from '@shared/constants/domain';
import { useAppStore } from '@renderer/store/appStore';
import { api, resolveMediaUrl, setAuthToken } from '@renderer/lib/api';
import { Badge, BrandLogo, Button, cn } from '@renderer/components/ui/Primitives';
import { formatDateTimeVN, formatVND } from '@shared/utils/vietnamese';

const NAV_ICONS: Record<NavPageId, React.ComponentType<{ className?: string }>> = {
  dashboard: LayoutDashboard,
  pos: ShoppingCart,
  products: Package,
  pricing: BadgePercent,
  inventory: Warehouse,
  purchasing: PackagePlus,
  orders: ClipboardList,
  invoices: Receipt,
  customers: Users,
  suppliers: Building2,
  debt: CreditCard,
  cashbook: Wallet,
  projects: FileText,
  deliveries: Truck,
  installations: Wrench,
  warranties: ShieldCheck,
  staff: UserCheck,
  reports: BarChart3,
  audit: Activity,
  settings: Settings,
};

export const AppShell: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const {
    user,
    settings,
    health,
    activePage,
    sidebarCollapsed,
    setActivePage,
    toggleSidebar,
    setAuth,
    setSettings,
    setScreenLocked,
    addToast,
    hasPermission,
  } = useAppStore();

  const [nowText, setNowText] = useState(() => formatDateTimeVN(new Date()));
  const [searchQ, setSearchQ] = useState('');
  const [searchOpen, setSearchOpen] = useState(false);
  const [searchRes, setSearchRes] = useState<{
    products: Array<Record<string, unknown>>;
    orders: Array<Record<string, unknown>>;
    customers: Array<Record<string, unknown>>;
    projects: Array<Record<string, unknown>>;
    warranties: Array<Record<string, unknown>>;
  } | null>(null);
  const [notifOpen, setNotifOpen] = useState(false);

  useEffect(() => {
    const id = setInterval(() => setNowText(formatDateTimeVN(new Date())), 30000);
    return () => clearInterval(id);
  }, []);

  useEffect(() => {
    if (!searchQ.trim()) {
      setSearchRes(null);
      return;
    }
    const t = setTimeout(async () => {
      try {
        const res = await api.get<typeof searchRes>(`/api/search/global?q=${encodeURIComponent(searchQ.trim())}`);
        setSearchRes(res);
      } catch {
        // ignore
      }
    }, 220);
    return () => clearTimeout(t);
  }, [searchQ]);

  const handleToggleTheme = async () => {
    if (!settings) return;
    const nextTheme = settings.theme_mode === 'dark' ? 'light' : 'dark';
    setSettings({ ...settings, theme_mode: nextTheme });
    if (hasPermission('settings.manage')) {
      try {
        await api.put('/api/settings', { theme_mode: nextTheme });
      } catch {
        // ignore
      }
    }
  };

  const handleLogout = async () => {
    try {
      await api.post('/api/auth/logout');
    } catch {
      // ignore
    }
    setAuthToken(null);
    setAuth(null);
    addToast({ type: 'info', title: 'Đã đăng xuất khỏi tài khoản' });
  };

  const handleExitDemo = async () => {
    if (window.smartpos) {
      await window.smartpos.switchProfileMode('production');
    } else {
      await api.post('/api/system/switch-profile', { mode: 'production' });
    }
    setAuthToken(null);
    setAuth(null);
    window.location.reload();
  };

  const visibleMenu = SIDEBAR_MENU.filter((m) => !m.permission || hasPermission(m.permission));
  const alertsCount =
    (health?.diskWarning ? 1 : 0) +
    (health?.backupOverdue ? 1 : 0) +
    (health && !health.dbIntegrityOk ? 1 : 0);

  const logoSrc = resolveMediaUrl(settings?.logo_path);

  return (
    <div className="h-screen w-screen flex flex-col overflow-hidden bg-background text-ink">
      {/* Demo Profile Isolation Banner */}
      {health?.profileMode === 'demo' && (
        <div className="h-8 px-4 bg-amber-500 text-white text-xs font-semibold flex items-center justify-between shrink-0">
          <div className="flex items-center gap-2">
            <FlaskConical className="w-4 h-4" />
            <span>CHẾ ĐỘ TRẢI NGHIỆM DỮ LIỆU MẪU RIÊNG BIỆT — Hoàn toàn tách biệt, không ảnh hưởng dữ liệu kinh doanh thật.</span>
          </div>
          <button
            onClick={handleExitDemo}
            className="px-2.5 py-0.5 rounded bg-white/20 hover:bg-white/30 text-white font-bold"
          >
            Quay về dữ liệu thật
          </button>
        </div>
      )}

      {/* Top Enterprise Header Bar */}
      <header className="h-14 bg-surface border-b border-border px-3 flex items-center justify-between gap-3 shrink-0 z-30">
        <div className="flex items-center gap-3 min-w-0">
          <button
            onClick={toggleSidebar}
            className="w-10 h-10 rounded-lg flex items-center justify-center text-ink-secondary hover:bg-surface-muted hover:text-ink"
            title="Thu gọn / Mở rộng menu"
          >
            <Menu className="w-5 h-5" />
          </button>

          <div className="flex items-center gap-2.5 min-w-0 cursor-pointer" onClick={() => setActivePage('dashboard')}>
            {logoSrc ? (
              <img src={logoSrc} alt="Logo" className="h-8 w-8 rounded-lg object-cover border border-border shrink-0" />
            ) : (
              <BrandLogo size={32} compact />
            )}
            <div className="hidden md:block leading-tight truncate max-w-[200px]">
              <div className="text-sm font-bold text-ink truncate">{settings?.store_name || 'SMART POS'}</div>
              <div className="text-[11px] text-ink-secondary">Offline Desktop POS</div>
            </div>
          </div>
        </div>

        {/* Global Search */}
        <div className="relative flex-1 max-w-md">
          <Search className="w-4 h-4 text-ink-secondary absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
          <input
            value={searchQ}
            onFocus={() => setSearchOpen(true)}
            onBlur={() => setTimeout(() => setSearchOpen(false), 180)}
            onChange={(e) => setSearchQ(e.target.value)}
            placeholder="Tìm nhanh SKU, sản phẩm, hóa đơn, SĐT khách, bảo hành..."
            className="w-full h-9 pl-9 pr-3 rounded-lg border border-border bg-surface-muted text-xs text-ink focus:bg-surface focus:outline-none focus:ring-2 focus:ring-primary/25 focus:border-primary"
          />
          {searchOpen && searchRes && searchQ.trim() && (
            <div className="absolute left-0 right-0 top-11 bg-surface border border-border rounded-xl shadow-elevated p-3 max-h-[420px] overflow-y-auto z-50 space-y-3 text-xs">
              {searchRes.products.length > 0 && (
                <div>
                  <div className="font-bold text-ink-secondary uppercase mb-1">Sản phẩm</div>
                  {searchRes.products.map((p) => (
                    <div
                      key={String(p.id)}
                      onMouseDown={() => {
                        setActivePage('products');
                        setSearchQ('');
                      }}
                      className="p-2 rounded-md hover:bg-surface-muted cursor-pointer flex justify-between"
                    >
                      <span className="font-medium truncate">{String(p.sku)} — {String(p.name)}</span>
                      <span className="font-bold text-primary tabular-nums">{formatVND(Number(p.retail_price))}</span>
                    </div>
                  ))}
                </div>
              )}
              {searchRes.orders.length > 0 && (
                <div>
                  <div className="font-bold text-ink-secondary uppercase mb-1">Đơn hàng / Hóa đơn</div>
                  {searchRes.orders.map((o) => (
                    <div
                      key={String(o.id)}
                      onMouseDown={() => {
                        setActivePage(o.doc_type === 'sales_order' ? 'orders' : 'invoices');
                        setSearchQ('');
                      }}
                      className="p-2 rounded-md hover:bg-surface-muted cursor-pointer flex justify-between"
                    >
                      <span>{String(o.code)} — {String(o.customer_name || 'Khách lẻ')}</span>
                      <span className="font-bold tabular-nums">{formatVND(Number(o.grand_total))}</span>
                    </div>
                  ))}
                </div>
              )}
              {searchRes.customers.length > 0 && (
                <div>
                  <div className="font-bold text-ink-secondary uppercase mb-1">Khách hàng</div>
                  {searchRes.customers.map((c) => (
                    <div
                      key={String(c.id)}
                      onMouseDown={() => {
                        setActivePage('customers');
                        setSearchQ('');
                      }}
                      className="p-2 rounded-md hover:bg-surface-muted cursor-pointer flex justify-between"
                    >
                      <span>{String(c.name)} ({String(c.phone)})</span>
                      <span className="text-danger tabular-nums">Nợ: {formatVND(Number(c.debt_balance))}</span>
                    </div>
                  ))}
                </div>
              )}
              {searchRes.warranties.length > 0 && (
                <div>
                  <div className="font-bold text-ink-secondary uppercase mb-1">Bảo hành</div>
                  {searchRes.warranties.map((w) => (
                    <div
                      key={String(w.id)}
                      onMouseDown={() => {
                        setActivePage('warranties');
                        setSearchQ('');
                      }}
                      className="p-2 rounded-md hover:bg-surface-muted cursor-pointer flex justify-between"
                    >
                      <span>{String(w.code)} — {String(w.product_name)}</span>
                      <span className="text-ink-secondary">{String(w.customer_phone)}</span>
                    </div>
                  ))}
                </div>
              )}
              {searchRes.products.length === 0 &&
                searchRes.orders.length === 0 &&
                searchRes.customers.length === 0 &&
                searchRes.warranties.length === 0 && (
                  <div className="text-center text-ink-secondary py-4">Không tìm thấy kết quả phù hợp</div>
                )}
            </div>
          )}
        </div>

        {/* Status pills, notifications, clock, quick POS, account */}
        <div className="flex items-center gap-2 shrink-0">
          <div className="hidden xl:flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-success-soft text-success text-xs font-semibold">
            <Database className="w-3.5 h-3.5" />
            <span>Nội bộ 127.0.0.1</span>
          </div>

          <button
            onClick={() => setActivePage('settings')}
            className={cn(
              'hidden lg:flex items-center gap-1.5 px-2.5 py-1 rounded-full text-xs font-semibold border',
              health?.backupOverdue
                ? 'bg-warning-soft text-amber-700 border-amber-300'
                : 'bg-surface-muted text-ink-secondary border-border'
            )}
            title="Trạng thái sao lưu dữ liệu"
          >
            <HardDriveDownload className="w-3.5 h-3.5" />
            <span>{health?.lastBackupAt ? 'Đã sao lưu' : 'Chưa sao lưu'}</span>
          </button>

          {/* Notifications */}
          <div className="relative">
            <button
              onClick={() => setNotifOpen((v) => !v)}
              className="relative w-9 h-9 rounded-lg flex items-center justify-center text-ink-secondary hover:bg-surface-muted hover:text-ink"
              title="Cảnh báo hệ thống"
            >
              <Bell className="w-4 h-4" />
              {alertsCount > 0 && (
                <span className="absolute top-1.5 right-1.5 w-2 h-2 rounded-full bg-danger" />
              )}
            </button>
            {notifOpen && (
              <div className="absolute right-0 top-11 w-80 bg-surface border border-border rounded-xl shadow-elevated p-3 z-50 space-y-2 text-xs">
                <div className="font-bold text-ink pb-1 border-b border-border">Thông báo hệ thống</div>
                {health?.backupOverdue && (
                  <div className="p-2 rounded bg-warning-soft text-amber-800">
                    Quá hạn sao lưu dữ liệu (trên 48 giờ). Vui lòng sao lưu tại mục Cài đặt.
                  </div>
                )}
                {health?.diskWarning && (
                  <div className="p-2 rounded bg-danger-soft text-danger">
                    Dung lượng ổ cứng còn dưới 1 GB. Vui lòng giải phóng dung lượng.
                  </div>
                )}
                {alertsCount === 0 && (
                  <div className="text-ink-secondary py-3 text-center">Hệ thống hoạt động ổn định, không có cảnh báo.</div>
                )}
              </div>
            )}
          </div>

          <button
            onClick={handleToggleTheme}
            className="w-9 h-9 rounded-lg flex items-center justify-center text-ink-secondary hover:bg-surface-muted hover:text-ink"
            title="Chuyển Light / Dark Mode"
          >
            {settings?.theme_mode === 'dark' ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
          </button>

          <div className="hidden xl:block text-xs text-ink-secondary tabular-nums px-1">{nowText}</div>

          {hasPermission('pos.sell') && activePage !== 'pos' && (
            <Button size="sm" variant="primary" onClick={() => setActivePage('pos')} className="h-9 px-3.5">
              <ShoppingCart className="w-4 h-4" />
              <span>Bán hàng POS</span>
            </Button>
          )}

          <div className="flex items-center gap-2 pl-2 border-l border-border">
            <div className="hidden sm:block text-right leading-tight">
              <div className="text-xs font-bold text-ink max-w-[130px] truncate">{user?.full_name}</div>
              <div className="text-[11px] text-ink-secondary">{user?.role_name}</div>
            </div>
            <button
              onClick={() => setScreenLocked(true)}
              className="w-9 h-9 rounded-lg flex items-center justify-center text-ink-secondary hover:bg-warning-soft hover:text-amber-700"
              title="Khóa màn hình nhanh"
            >
              <Lock className="w-4 h-4" />
            </button>
            <button
              onClick={handleLogout}
              className="w-9 h-9 rounded-lg flex items-center justify-center text-ink-secondary hover:bg-danger-soft hover:text-danger"
              title="Đăng xuất"
            >
              <LogOut className="w-4 h-4" />
            </button>
          </div>
        </div>
      </header>

      {/* Main Workspace: Collapsible Sidebar + Content */}
      <div className="flex-1 flex min-h-0 overflow-hidden">
        {activePage !== 'pos' && (
          <motion.aside
            animate={{ width: sidebarCollapsed ? 68 : 236 }}
            transition={{ duration: 0.18 }}
            className="bg-surface border-r border-border flex flex-col shrink-0 overflow-hidden z-20"
          >
            <nav className="flex-1 overflow-y-auto py-2 px-2 space-y-0.5">
              {visibleMenu.map((item) => {
                const Icon = NAV_ICONS[item.id];
                const active = activePage === item.id;
                return (
                  <button
                    key={item.id}
                    data-nav={item.id}
                    aria-current={active ? 'page' : undefined}
                    onClick={() => setActivePage(item.id)}
                    title={sidebarCollapsed ? `${item.order}. ${item.label}` : undefined}
                    className={cn(
                      'w-full h-10 rounded-lg flex items-center gap-3 px-2.5 text-[13px] font-medium transition-colors',
                      active
                        ? 'bg-primary text-white shadow-sm'
                        : 'text-ink-secondary hover:bg-surface-muted hover:text-ink'
                    )}
                  >
                    <Icon className="w-[18px] h-[18px] shrink-0" />
                    {!sidebarCollapsed && <span className="truncate">{item.label}</span>}
                  </button>
                );
              })}
            </nav>
            {!sidebarCollapsed && (
              <div className="p-3 border-t border-border text-[11px] text-ink-secondary flex items-center justify-between">
                <span>SMART POS v{__APP_VERSION__}</span>
                <Badge tone="success">Offline</Badge>
              </div>
            )}
          </motion.aside>
        )}

        <main className="flex-1 min-w-0 min-h-0 overflow-y-auto bg-background">
          {children}
        </main>
      </div>
    </div>
  );
};
