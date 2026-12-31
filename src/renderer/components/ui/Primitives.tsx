import React, { useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import {
  AlertTriangle,
  CheckCircle2,
  Delete,
  FileDown,
  Info,
  Printer,
  ShieldAlert,
  X,
  XCircle,
} from 'lucide-react';
import { clsx } from 'clsx';
import { twMerge } from 'tailwind-merge';
import { useAppStore } from '@renderer/store/appStore';
import { formatVND } from '@shared/utils/vietnamese';

export function cn(...inputs: Array<string | undefined | false | null>): string {
  return twMerge(clsx(inputs));
}

export const BrandLogo: React.FC<{ size?: number; compact?: boolean }> = ({ size = 34, compact = false }) => (
  <div className="flex items-center gap-2.5 select-none">
    <svg width={size} height={size} viewBox="0 0 64 64" fill="none" aria-hidden="true" className="shrink-0">
      <rect width="64" height="64" rx="14" fill="#0866E8" />
      <path
        d="M32 12C25 22 19 29 19 36.5C19 43.4 24.8 49 32 49C39.2 49 45 43.4 45 36.5C45 29 39 22 32 12Z"
        fill="#FFFFFF"
      />
      <circle cx="35.5" cy="36.5" r="5.8" fill="#0866E8" />
      <rect x="17" y="52.5" width="30" height="3.8" rx="1.9" fill="#FFFFFF" />
    </svg>
    {!compact && (
      <div className="leading-tight">
        <div className="text-[15px] font-bold tracking-tight text-ink">SMART POS</div>
        <div className="text-[11px] font-medium text-ink-secondary">Thiết bị vệ sinh</div>
      </div>
    )}
  </div>
);

interface ButtonProps extends React.ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: 'primary' | 'secondary' | 'outline' | 'ghost' | 'danger' | 'success';
  size?: 'sm' | 'md' | 'touch';
}

export const Button: React.FC<ButtonProps> = ({
  variant = 'primary',
  size = 'md',
  className,
  children,
  ...rest
}) => {
  const variants: Record<string, string> = {
    primary: 'bg-primary text-white hover:bg-primary-dark active:scale-[0.985] shadow-sm',
    secondary: 'bg-primary-50 text-primary hover:bg-primary-100 active:scale-[0.985] dark:bg-primary/20 dark:text-blue-300',
    outline: 'bg-surface border border-border text-ink hover:bg-surface-muted active:scale-[0.985]',
    ghost: 'bg-transparent text-ink-secondary hover:bg-surface-muted hover:text-ink',
    danger: 'bg-danger text-white hover:bg-red-700 active:scale-[0.985]',
    success: 'bg-success text-white hover:bg-green-700 active:scale-[0.985]',
  };
  const sizes: Record<string, string> = {
    sm: 'h-9 px-3 text-xs rounded-sm gap-1.5',
    md: 'h-10 px-4 text-sm rounded-md gap-2',
    touch: 'min-h-[48px] px-5 text-sm font-semibold rounded-lg gap-2',
  };
  return (
    <button
      {...rest}
      className={cn(
        'inline-flex items-center justify-center font-medium transition-all duration-150 disabled:opacity-50 disabled:pointer-events-none select-none cursor-pointer',
        variants[variant],
        sizes[size],
        className
      )}
    >
      {children}
    </button>
  );
};

export const Card: React.FC<{ className?: string; children: React.ReactNode }> = ({ className, children }) => (
  <div className={cn('bg-surface border border-border rounded-xl shadow-card', className)}>{children}</div>
);

export const Badge: React.FC<{
  tone?: 'default' | 'primary' | 'success' | 'warning' | 'danger';
  className?: string;
  children: React.ReactNode;
}> = ({ tone = 'default', className, children }) => {
  const tones = {
    default: 'bg-surface-muted text-ink-secondary border-border',
    primary: 'bg-primary-50 text-primary border-primary-100 dark:bg-primary/20 dark:text-blue-300 dark:border-primary/30',
    success: 'bg-success-soft text-success border-green-200 dark:border-green-800',
    warning: 'bg-warning-soft text-amber-700 dark:text-amber-300 border-amber-200 dark:border-amber-800',
    danger: 'bg-danger-soft text-danger border-red-200 dark:border-red-800',
  };
  return (
    <span
      className={cn(
        'inline-flex items-center gap-1 px-2.5 py-0.5 text-xs font-semibold rounded-full border whitespace-nowrap',
        tones[tone],
        className
      )}
    >
      {children}
    </span>
  );
};

export const Input = React.forwardRef<HTMLInputElement, React.InputHTMLAttributes<HTMLInputElement>>(
  ({ className, ...props }, ref) => (
    <input
      ref={ref}
      {...props}
      className={cn(
        'w-full h-10 px-3 rounded-md border border-border bg-surface text-sm text-ink placeholder:text-ink-secondary/70 focus:outline-none focus:ring-2 focus:ring-primary/30 focus:border-primary transition-colors',
        className
      )}
    />
  )
);
Input.displayName = 'Input';

export const Select = React.forwardRef<HTMLSelectElement, React.SelectHTMLAttributes<HTMLSelectElement>>(
  ({ className, children, ...props }, ref) => (
    <select
      ref={ref}
      {...props}
      className={cn(
        'w-full h-10 px-3 rounded-md border border-border bg-surface text-sm text-ink focus:outline-none focus:ring-2 focus:ring-primary/30 focus:border-primary transition-colors',
        className
      )}
    >
      {children}
    </select>
  )
);
Select.displayName = 'Select';

export const Modal: React.FC<{
  open: boolean;
  onClose: () => void;
  title: string;
  subtitle?: string;
  size?: 'sm' | 'md' | 'lg' | 'xl';
  children: React.ReactNode;
}> = ({ open, onClose, title, subtitle, size = 'md', children }) => {
  const widths = { sm: 'max-w-md', md: 'max-w-xl', lg: 'max-w-3xl', xl: 'max-w-5xl' };
  return (
    <AnimatePresence>
      {open && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.16 }}
            onClick={onClose}
            className="fixed inset-0 bg-slate-900/50"
          />
          <motion.div
            initial={{ opacity: 0, scale: 0.96, y: 8 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={{ opacity: 0, scale: 0.96, y: 8 }}
            transition={{ duration: 0.18 }}
            className={cn(
              'relative z-10 w-full bg-surface border border-border rounded-xl shadow-elevated flex flex-col max-h-[90vh]',
              widths[size]
            )}
          >
            <div className="flex items-start justify-between px-6 py-4 border-b border-border">
              <div>
                <h3 className="text-lg font-bold text-ink">{title}</h3>
                {subtitle && <p className="text-xs text-ink-secondary mt-0.5">{subtitle}</p>}
              </div>
              <button
                onClick={onClose}
                className="p-2 rounded-md text-ink-secondary hover:bg-surface-muted hover:text-ink"
                aria-label="Đóng"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <div className="p-6 overflow-y-auto flex-1">{children}</div>
          </motion.div>
        </div>
      )}
    </AnimatePresence>
  );
};

/** Touch-friendly numeric keypad for POS cash & quantity entry */
export const TouchNumpad: React.FC<{
  value: number;
  onChange: (val: number) => void;
  quickAmounts?: number[];
}> = ({ value, onChange, quickAmounts = [100000, 200000, 500000, 1000000, 2000000, 5000000] }) => {
  const pushDigit = (d: string) => {
    const str = String(Math.round(value || 0));
    const next = Number(str === '0' ? d : str + d);
    if (Number.isSafeInteger(next) && next <= 9_999_999_999) onChange(next);
  };
  const backspace = () => {
    const str = String(Math.round(value || 0));
    onChange(str.length <= 1 ? 0 : Number(str.slice(0, -1)));
  };

  return (
    <div className="space-y-2.5">
      <div className="grid grid-cols-3 gap-2">
        {quickAmounts.map((amt) => (
          <button
            key={amt}
            type="button"
            onClick={() => onChange(value + amt)}
            className="h-10 rounded-md border border-border bg-surface-muted hover:bg-primary-50 hover:text-primary text-xs font-semibold tabular-nums transition-colors"
          >
            +{formatVND(amt, false)}
          </button>
        ))}
      </div>
      <div className="grid grid-cols-3 gap-2">
        {['7', '8', '9', '4', '5', '6', '1', '2', '3', '000', '0'].map((k) => (
          <button
            key={k}
            type="button"
            onClick={() => pushDigit(k)}
            className="min-h-[48px] rounded-lg border border-border bg-surface hover:bg-surface-muted active:bg-primary-50 text-lg font-bold text-ink tabular-nums"
          >
            {k}
          </button>
        ))}
        <button
          type="button"
          onClick={backspace}
          className="min-h-[48px] rounded-lg border border-border bg-surface-muted hover:bg-danger-soft hover:text-danger flex items-center justify-center"
        >
          <Delete className="w-5 h-5" />
        </button>
      </div>
      <button
        type="button"
        onClick={() => onChange(0)}
        className="w-full h-9 rounded-md border border-border text-xs font-semibold text-ink-secondary hover:bg-surface-muted"
      >
        Xóa về 0
      </button>
    </div>
  );
};

export const ManagerApprovalModal: React.FC<{
  open: boolean;
  onClose: () => void;
  title: string;
  description: string;
  details?: Array<{ label: string; value: string }>;
  onConfirm: (approval: { username: string; secret: string; reason: string }) => void;
}> = ({ open, onClose, title, description, details, onConfirm }) => {
  const [username, setUsername] = useState('admin');
  const [secret, setSecret] = useState('');
  const [reason, setReason] = useState('');

  return (
    <Modal open={open} onClose={onClose} title={title} subtitle={description} size="sm">
      <div className="space-y-4">
        <div className="p-3.5 rounded-lg bg-warning-soft border border-amber-300 flex gap-3 items-start text-sm text-amber-900 dark:text-amber-200">
          <ShieldAlert className="w-5 h-5 shrink-0 mt-0.5 text-warning" />
          <div>Thao tác này vượt quyền hiện tại. Yêu cầu Chủ cửa hàng hoặc Quản lý nhập tài khoản & PIN/mật khẩu phê duyệt.</div>
        </div>
        {details && details.length > 0 && (
          <div className="p-3 rounded-lg bg-surface-muted border border-border space-y-1 text-xs">
            {details.map((d, i) => (
              <div key={i} className="flex justify-between">
                <span className="text-ink-secondary">{d.label}</span>
                <span className="font-semibold text-danger tabular-nums">{d.value}</span>
              </div>
            ))}
          </div>
        )}
        <div className="space-y-3">
          <div>
            <label className="text-xs font-semibold text-ink-secondary block mb-1">Tài khoản quản lý</label>
            <Input value={username} onChange={(e) => setUsername(e.target.value)} placeholder="VD: admin" />
          </div>
          <div>
            <label className="text-xs font-semibold text-ink-secondary block mb-1">Mật khẩu hoặc Mã PIN phê duyệt</label>
            <Input type="password" value={secret} onChange={(e) => setSecret(e.target.value)} placeholder="Nhập mật khẩu hoặc PIN" />
          </div>
          <div>
            <label className="text-xs font-semibold text-ink-secondary block mb-1">Lý do phê duyệt (bắt buộc lưu nhật ký)</label>
            <Input value={reason} onChange={(e) => setReason(e.target.value)} placeholder="VD: Khách quen công trình lấy trọn bộ" />
          </div>
        </div>
        <div className="flex justify-end gap-2 pt-2">
          <Button variant="outline" onClick={onClose}>Hủy bỏ</Button>
          <Button
            variant="primary"
            disabled={!username.trim() || !secret.trim() || !reason.trim()}
            onClick={() => onConfirm({ username: username.trim(), secret, reason: reason.trim() })}
          >
            Xác nhận phê duyệt
          </Button>
        </div>
      </div>
    </Modal>
  );
};

export const ToastContainer: React.FC = () => {
  const { toasts, removeToast } = useAppStore();
  const icons = {
    success: <CheckCircle2 className="w-5 h-5 text-success shrink-0" />,
    warning: <AlertTriangle className="w-5 h-5 text-warning shrink-0" />,
    error: <XCircle className="w-5 h-5 text-danger shrink-0" />,
    info: <Info className="w-5 h-5 text-primary shrink-0" />,
  };

  return (
    <div className="fixed bottom-5 right-5 z-[60] flex flex-col gap-2 w-[360px] pointer-events-none">
      <AnimatePresence>
        {toasts.map((t) => (
          <motion.div
            key={t.id}
            initial={{ opacity: 0, x: 24, scale: 0.96 }}
            animate={{ opacity: 1, x: 0, scale: 1 }}
            exit={{ opacity: 0, x: 24, scale: 0.96 }}
            transition={{ duration: 0.18 }}
            className="pointer-events-auto bg-surface border border-border rounded-xl shadow-elevated p-3.5 flex items-start gap-3"
          >
            {icons[t.type]}
            <div className="flex-1 min-w-0">
              <div className="text-sm font-semibold text-ink">{t.title}</div>
              {t.message && <div className="text-xs text-ink-secondary mt-0.5 break-words">{t.message}</div>}
            </div>
            <button onClick={() => removeToast(t.id)} className="text-ink-secondary hover:text-ink">
              <X className="w-4 h-4" />
            </button>
          </motion.div>
        ))}
      </AnimatePresence>
    </div>
  );
};

export const PaymentSuccessOverlay: React.FC = () => {
  const text = useAppStore((s) => s.paymentSuccessText);
  return (
    <AnimatePresence>
      {text && (
        <motion.div
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          className="fixed inset-0 z-[70] flex items-center justify-center bg-slate-900/30 pointer-events-none"
        >
          <motion.div
            initial={{ scale: 0.8, opacity: 0 }}
            animate={{ scale: 1, opacity: 1 }}
            exit={{ scale: 0.9, opacity: 0 }}
            transition={{ type: 'spring', stiffness: 320, damping: 24 }}
            className="bg-surface border border-border rounded-2xl shadow-elevated px-10 py-8 flex flex-col items-center gap-3"
          >
            <div className="w-16 h-16 rounded-full bg-success-soft flex items-center justify-center">
              <CheckCircle2 className="w-10 h-10 text-success" />
            </div>
            <div className="text-lg font-bold text-ink">{text}</div>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
};

export const PrintPreviewModal: React.FC = () => {
  const { printPreview, closePrintPreview, addToast, settings } = useAppStore();
  const [printing, setPrinting] = useState(false);

  if (!printPreview?.open) return null;

  const handlePrint = async (silent: boolean) => {
    setPrinting(true);
    try {
      if (window.smartpos) {
        const res = await window.smartpos.printHtml({
          html: printPreview.html,
          pageSize: printPreview.pageSize,
          silent,
          printerName:
            printPreview.printerName ||
            (printPreview.pageSize === 'A4'
              ? settings?.printer_a4_name
              : printPreview.pageSize === 'label'
                ? settings?.printer_barcode_name
                : settings?.printer_receipt_name) ||
            undefined,
        });
        if (!res.ok) {
          addToast({
            type: 'warning',
            title: 'Máy in không phản hồi (Giao dịch vẫn đã được lưu an toàn)',
            message: res.error,
          });
        } else {
          addToast({ type: 'success', title: 'Đã gửi lệnh in thành công' });
        }
      } else {
        const w = window.open('', '_blank', 'width=840,height=900');
        if (w) {
          w.document.write(printPreview.html);
          w.document.close();
          w.print();
        }
      }
    } finally {
      setPrinting(false);
    }
  };

  const handleExportPdf = async () => {
    if (!window.smartpos) {
      addToast({ type: 'info', title: 'Chức năng lưu PDF trực tiếp hoạt động trong ứng dụng Desktop.' });
      return;
    }
    const res = await window.smartpos.exportPdf({
      html: printPreview.html,
      defaultFilename: printPreview.defaultPdfName || `SmartPOS-${Date.now()}.pdf`,
    });
    if (res.ok) {
      addToast({ type: 'success', title: 'Đã xuất file PDF thành công', message: res.filePath });
    } else if (res.error && !res.error.includes('hủy')) {
      addToast({ type: 'error', title: 'Lỗi xuất PDF', message: res.error });
    }
  };

  return (
    <Modal open={printPreview.open} onClose={closePrintPreview} title={printPreview.title} size="lg">
      <div className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-border">
          <div className="text-xs text-ink-secondary">
            Khổ giấy: <strong className="text-ink">{printPreview.pageSize}</strong>
          </div>
          <div className="flex items-center gap-2">
            <Button variant="outline" onClick={handleExportPdf}>
              <FileDown className="w-4 h-4" /> Xuất PDF
            </Button>
            <Button variant="secondary" disabled={printing} onClick={() => handlePrint(false)}>
              <Printer className="w-4 h-4" /> Chọn máy in
            </Button>
            <Button variant="primary" disabled={printing} onClick={() => handlePrint(Boolean(settings?.silent_print))}>
              <Printer className="w-4 h-4" /> {settings?.silent_print ? 'In trực tiếp' : 'In ngay'}
            </Button>
          </div>
        </div>
        <div className="bg-slate-100 dark:bg-slate-900 rounded-lg p-4 flex justify-center overflow-auto max-h-[62vh]">
          <iframe
            title="Print Preview"
            srcDoc={printPreview.html}
            className={cn(
              'bg-white shadow-md rounded border-0',
              printPreview.pageSize === 'A4' ? 'w-[760px] h-[680px]' : 'w-[340px] h-[560px]'
            )}
          />
        </div>
      </div>
    </Modal>
  );
};
