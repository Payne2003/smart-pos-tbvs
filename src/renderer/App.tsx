import React, { useEffect, useState } from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { AnimatePresence, motion } from 'motion/react';
import type { StoreSettings, SystemHealth } from '@shared/types';
import { api, initApiConfig } from '@renderer/lib/api';
import { useAppStore } from '@renderer/store/appStore';
import { AppShell } from '@renderer/components/layout/AppShell';
import { ErrorBoundary } from '@renderer/components/layout/ErrorBoundary';
import { ScreenLockOverlay } from '@renderer/components/layout/ScreenLockOverlay';
import {
  BrandLogo,
  PaymentSuccessOverlay,
  PrintPreviewModal,
  ToastContainer,
} from '@renderer/components/ui/Primitives';
const SetupWizardPage = React.lazy(() => import('@renderer/pages/SetupWizardPage').then(m => ({ default: m.SetupWizardPage })));
const LoginPage = React.lazy(() => import('@renderer/pages/LoginPage').then(m => ({ default: m.LoginPage })));
const DashboardPage = React.lazy(() => import('@renderer/pages/DashboardPage').then(m => ({ default: m.DashboardPage })));
const PosPage = React.lazy(() => import('@renderer/pages/PosPage').then(m => ({ default: m.PosPage })));
const ProductsPage = React.lazy(() => import('@renderer/pages/ProductsPage').then(m => ({ default: m.ProductsPage })));
const PricingPage = React.lazy(() => import('@renderer/pages/PricingPage').then(m => ({ default: m.PricingPage })));
const InventoryPage = React.lazy(() => import('@renderer/pages/InventoryPage').then(m => ({ default: m.InventoryPage })));
const PurchasingPage = React.lazy(() => import('@renderer/pages/PurchasingPage').then(m => ({ default: m.PurchasingPage })));
const OrdersInvoicesPage = React.lazy(() => import('@renderer/pages/OrdersInvoicesPage').then(m => ({ default: m.OrdersInvoicesPage })));
const CustomersPage = React.lazy(() => import('@renderer/pages/CustomersSuppliersPage').then(m => ({ default: m.CustomersPage })));
const SuppliersPage = React.lazy(() => import('@renderer/pages/CustomersSuppliersPage').then(m => ({ default: m.SuppliersPage })));
const DebtPage = React.lazy(() => import('@renderer/pages/DebtPage').then(m => ({ default: m.DebtPage })));
const CashbookPage = React.lazy(() => import('@renderer/pages/CashbookPage').then(m => ({ default: m.CashbookPage })));
const ProjectsPage = React.lazy(() => import('@renderer/pages/ProjectsPage').then(m => ({ default: m.ProjectsPage })));
const DeliveriesPage = React.lazy(() => import('@renderer/pages/DeliveriesPage').then(m => ({ default: m.DeliveriesPage })));
const InstallationsPage = React.lazy(() => import('@renderer/pages/InstallationsPage').then(m => ({ default: m.InstallationsPage })));
const WarrantiesPage = React.lazy(() => import('@renderer/pages/WarrantiesPage').then(m => ({ default: m.WarrantiesPage })));
const StaffPage = React.lazy(() => import('@renderer/pages/StaffPage').then(m => ({ default: m.StaffPage })));
const ReportsPage = React.lazy(() => import('@renderer/pages/ReportsPage').then(m => ({ default: m.ReportsPage })));
const AuditLogsPage = React.lazy(() => import('@renderer/pages/AuditLogsPage').then(m => ({ default: m.AuditLogsPage })));
const SettingsPage = React.lazy(() => import('@renderer/pages/SettingsPage').then(m => ({ default: m.SettingsPage })));

const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      staleTime: 15_000,
      retry: 1,
      refetchOnWindowFocus: false,
    },
  },
});

const PageRouter: React.FC = () => {
  const activePage = useAppStore((s) => s.activePage);

  const renderPage = () => {
    switch (activePage) {
      case 'dashboard':
        return <DashboardPage />;
      case 'pos':
        return <PosPage />;
      case 'products':
        return <ProductsPage />;
      case 'pricing':
        return <PricingPage />;
      case 'inventory':
        return <InventoryPage />;
      case 'purchasing':
        return <PurchasingPage />;
      case 'orders':
        return <OrdersInvoicesPage mode="orders" />;
      case 'invoices':
        return <OrdersInvoicesPage mode="invoices" />;
      case 'customers':
        return <CustomersPage />;
      case 'suppliers':
        return <SuppliersPage />;
      case 'debt':
        return <DebtPage />;
      case 'cashbook':
        return <CashbookPage />;
      case 'projects':
        return <ProjectsPage />;
      case 'deliveries':
        return <DeliveriesPage />;
      case 'installations':
        return <InstallationsPage />;
      case 'warranties':
        return <WarrantiesPage />;
      case 'staff':
        return <StaffPage />;
      case 'reports':
        return <ReportsPage />;
      case 'audit':
        return <AuditLogsPage />;
      case 'settings':
        return <SettingsPage />;
      default:
        return <DashboardPage />;
    }
  };

  if (activePage === 'pos') {
    return <div data-page={activePage} className="h-full w-full">{renderPage()}</div>;
  }

  return (
    <AnimatePresence mode="wait">
      <motion.div
        key={activePage}
        data-page={activePage}
        initial={{ opacity: 0, y: 6 }}
        animate={{ opacity: 1, y: 0 }}
        exit={{ opacity: 0 }}
        transition={{ duration: 0.16 }}
        className="min-h-full"
      >
        {renderPage()}
      </motion.div>
    </AnimatePresence>
  );
};

const Bootstrapper: React.FC = () => {
  const {
    booted,
    setBooted,
    health,
    setHealth,
    user,
    settings,
    setSettings,
    activePage,
    setActivePage,
    screenLocked,
    setScreenLocked,
    addToast,
  } = useAppStore();
  const [bootError, setBootError] = useState<string | null>(null);

  // Global fallback error toast so no async API rejection ever fails silently
  useEffect(() => {
    const onUnhandled = (event: PromiseRejectionEvent) => {
      const reason = event.reason;
      const msg = reason instanceof Error ? reason.message : String(reason || 'Lỗi không xác định');
      if (!msg) return;
      event.preventDefault();
      addToast({ type: 'error', title: 'Thao tác chưa hoàn tất', message: msg });
    };
    window.addEventListener('unhandledrejection', onUnhandled);
    return () => window.removeEventListener('unhandledrejection', onUnhandled);
  }, [addToast]);

  // Idle auto-lock screen watcher (Mindmap 11: "Tự khóa màn hình")
  useEffect(() => {
    if (!user) return;
    const mins = Number(settings?.idle_lock_minutes ?? 15);
    if (mins <= 0) return;
    let timer: ReturnType<typeof setTimeout>;
    const reset = () => {
      clearTimeout(timer);
      timer = setTimeout(() => setScreenLocked(true), mins * 60 * 1000);
    };
    const events = ['mousemove', 'mousedown', 'keydown', 'touchstart'] as const;
    events.forEach((ev) => window.addEventListener(ev, reset, { passive: true }));
    reset();
    return () => {
      clearTimeout(timer);
      events.forEach((ev) => window.removeEventListener(ev, reset));
    };
  }, [user, settings?.idle_lock_minutes, setScreenLocked]);

  const boot = async () => {
    setBootError(null);
    try {
      await initApiConfig();
      const h = await api.get<SystemHealth>('/api/health');
      setHealth(h);
      const st = await api.get<StoreSettings>('/api/settings');
      setSettings(st);
      setBooted(true);
    } catch (err) {
      setBootError(err instanceof Error ? err.message : 'Không thể kết nối máy chủ nội bộ SMART POS.');
    }
  };

  useEffect(() => {
    void boot();
  }, []);

  // Poll health every 60s
  useEffect(() => {
    if (!booted) return;
    const id = setInterval(() => {
      api.get<SystemHealth>('/api/health').then(setHealth).catch(() => {});
    }, 60000);
    return () => clearInterval(id);
  }, [booted, setHealth]);

  if (!booted) {
    return (
      <div className="h-screen w-screen bg-background flex flex-col items-center justify-center gap-4 p-6 text-center">
        <BrandLogo size={52} />
        {bootError ? (
          <div className="space-y-2 max-w-md">
            <div className="text-sm font-bold text-danger">Không thể kết nối máy chủ nội bộ</div>
            <div className="text-xs text-ink-secondary">{bootError}</div>
            <button onClick={() => void boot()} className="px-4 py-2 rounded-lg bg-primary text-white text-xs font-semibold">
              Thử kết nối lại
            </button>
          </div>
        ) : (
          <div className="text-xs text-ink-secondary">Đang khởi động máy chủ nội bộ & kiểm tra tính toàn vẹn cơ sở dữ liệu...</div>
        )}
      </div>
    );
  }

  // First-time Setup Wizard when production DB is brand new
  if (health && (!health.setupCompleted || !health.hasAdminUser)) {
    return (
      <>
        <SetupWizardPage onCompleted={() => void boot()} />
        <ToastContainer />
      </>
    );
  }

  // Staff Login Gate
  if (!user) {
    return (
      <>
        <LoginPage />
        <ToastContainer />
      </>
    );
  }

  return (
    <>
      <AppShell>
        <ErrorBoundary resetKey={activePage} onGoHome={() => setActivePage('pos')}>
          <React.Suspense fallback={<div role="status" className="p-5 text-xs text-ink-secondary">Đang tải màn hình...</div>}>
            <PageRouter />
          </React.Suspense>
        </ErrorBoundary>
      </AppShell>
      <ScreenLockOverlay locked={screenLocked} onUnlocked={() => setScreenLocked(false)} />
      <ToastContainer />
      <PaymentSuccessOverlay />
      <PrintPreviewModal />
    </>
  );
};

export const App: React.FC = () => (
  <ErrorBoundary>
    <QueryClientProvider client={queryClient}>
      <React.Suspense fallback={<div role="status" className="p-5 text-xs text-ink-secondary">Đang tải...</div>}>
        <Bootstrapper />
      </React.Suspense>
    </QueryClientProvider>
  </ErrorBoundary>
);
