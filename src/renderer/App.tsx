import React, { useEffect, useState } from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { AnimatePresence, motion } from 'motion/react';
import type { StoreSettings, SystemHealth } from '@shared/types';
import { api, initApiConfig } from '@renderer/lib/api';
import { useAppStore } from '@renderer/store/appStore';
import { AppShell } from '@renderer/components/layout/AppShell';
import { ScreenLockOverlay } from '@renderer/components/layout/ScreenLockOverlay';
import {
  BrandLogo,
  PaymentSuccessOverlay,
  PrintPreviewModal,
  ToastContainer,
} from '@renderer/components/ui/Primitives';
import { SetupWizardPage } from '@renderer/pages/SetupWizardPage';
import { LoginPage } from '@renderer/pages/LoginPage';
import { DashboardPage } from '@renderer/pages/DashboardPage';
import { PosPage } from '@renderer/pages/PosPage';
import { ProductsPage } from '@renderer/pages/ProductsPage';
import { PricingPage } from '@renderer/pages/PricingPage';
import { InventoryPage } from '@renderer/pages/InventoryPage';
import { PurchasingPage } from '@renderer/pages/PurchasingPage';
import { OrdersInvoicesPage } from '@renderer/pages/OrdersInvoicesPage';
import { CustomersPage, SuppliersPage } from '@renderer/pages/CustomersSuppliersPage';
import { DebtPage } from '@renderer/pages/DebtPage';
import { CashbookPage } from '@renderer/pages/CashbookPage';
import { ProjectsPage } from '@renderer/pages/ProjectsPage';
import { DeliveriesPage } from '@renderer/pages/DeliveriesPage';
import { InstallationsPage } from '@renderer/pages/InstallationsPage';
import { WarrantiesPage } from '@renderer/pages/WarrantiesPage';
import { StaffPage } from '@renderer/pages/StaffPage';
import { ReportsPage } from '@renderer/pages/ReportsPage';
import { AuditLogsPage } from '@renderer/pages/AuditLogsPage';
import { SettingsPage } from '@renderer/pages/SettingsPage';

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
    return <div className="h-full w-full">{renderPage()}</div>;
  }

  return (
    <AnimatePresence mode="wait">
      <motion.div
        key={activePage}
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
  const { booted, setBooted, health, setHealth, user, settings, setSettings, screenLocked, setScreenLocked } =
    useAppStore();
  const [bootError, setBootError] = useState<string | null>(null);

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
        <PageRouter />
      </AppShell>
      <ScreenLockOverlay locked={screenLocked} onUnlocked={() => setScreenLocked(false)} />
      <ToastContainer />
      <PaymentSuccessOverlay />
      <PrintPreviewModal />
    </>
  );
};

export const App: React.FC = () => (
  <QueryClientProvider client={queryClient}>
    <Bootstrapper />
  </QueryClientProvider>
);
