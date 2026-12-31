import { create } from 'zustand';
import type { AuthUser, StoreSettings, SystemHealth } from '@shared/types';
import type { NavPageId } from '@shared/constants/domain';
import type { PermissionCode } from '@shared/constants/permissions';

export interface ToastItem {
  id: string;
  type: 'success' | 'warning' | 'error' | 'info';
  title: string;
  message?: string;
}

export interface PrintPreviewState {
  open: boolean;
  title: string;
  html: string;
  pageSize: '80mm' | '58mm' | 'A4' | 'label';
  defaultPdfName?: string;
  printerName?: string;
}

interface AppState {
  booted: boolean;
  health: SystemHealth | null;
  user: AuthUser | null;
  settings: StoreSettings | null;
  activeShift: Record<string, unknown> | null;
  activePage: NavPageId;
  sidebarCollapsed: boolean;
  toasts: ToastItem[];
  printPreview: PrintPreviewState | null;
  paymentSuccessText: string | null;
  screenLocked: boolean;

  setBooted: (booted: boolean) => void;
  setHealth: (health: SystemHealth | null) => void;
  setAuth: (user: AuthUser | null, settings?: StoreSettings | null) => void;
  setSettings: (settings: StoreSettings) => void;
  setActiveShift: (shift: Record<string, unknown> | null) => void;
  setActivePage: (page: NavPageId) => void;
  toggleSidebar: () => void;
  addToast: (toast: Omit<ToastItem, 'id'>) => void;
  removeToast: (id: string) => void;
  openPrintPreview: (preview: Omit<PrintPreviewState, 'open'>) => void;
  closePrintPreview: () => void;
  triggerPaymentSuccess: (text: string) => void;
  setScreenLocked: (locked: boolean) => void;
  hasPermission: (perm: PermissionCode) => boolean;
}

export const useAppStore = create<AppState>((set, get) => ({
  booted: false,
  health: null,
  user: null,
  settings: null,
  activeShift: null,
  activePage: 'dashboard',
  sidebarCollapsed: false,
  toasts: [],
  printPreview: null,
  paymentSuccessText: null,
  screenLocked: false,

  setBooted: (booted) => set({ booted }),
  setHealth: (health) => set({ health }),
  setAuth: (user, settings) =>
    set((s) => ({
      user,
      settings: settings !== undefined ? settings : s.settings,
      activePage:
        user && !user.permissions.includes('dashboard.view') && user.permissions.includes('pos.sell')
          ? 'pos'
          : s.activePage,
    })),
  setSettings: (settings) => {
    if (typeof document !== 'undefined') {
      document.documentElement.classList.toggle('dark', settings.theme_mode === 'dark');
      document.documentElement.classList.toggle('reduce-motion', Boolean(settings.reduced_motion));
    }
    set({ settings });
  },
  setActiveShift: (activeShift) => set({ activeShift }),
  setActivePage: (activePage) => set({ activePage }),
  toggleSidebar: () => set((s) => ({ sidebarCollapsed: !s.sidebarCollapsed })),

  addToast: (toast) => {
    const id = `${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
    set((s) => ({ toasts: [...s.toasts.slice(-4), { ...toast, id }] }));
    setTimeout(() => {
      set((s) => ({ toasts: s.toasts.filter((t) => t.id !== id) }));
    }, 4000);
  },
  removeToast: (id) => set((s) => ({ toasts: s.toasts.filter((t) => t.id !== id) })),

  openPrintPreview: (preview) => set({ printPreview: { ...preview, open: true } }),
  closePrintPreview: () => set({ printPreview: null }),

  triggerPaymentSuccess: (text) => {
    set({ paymentSuccessText: text });
    setTimeout(() => set({ paymentSuccessText: null }), 1600);
  },
  setScreenLocked: (screenLocked) => set({ screenLocked }),

  hasPermission: (perm) => {
    const u = get().user;
    return Boolean(u?.permissions.includes(perm));
  },
}));
