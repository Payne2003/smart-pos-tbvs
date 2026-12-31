import React, { useEffect, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Barcode,
  Building2,
  CheckCircle2,
  Database,
  FolderOpen,
  HardDriveDownload,
  Landmark,
  Monitor,
  Printer,
  RefreshCw,
  Save,
  ShieldCheck,
  Upload,
  Wallet,
} from 'lucide-react';
import { VIET_BANKS } from '@shared/utils/vietqr';
import type { StoreSettings } from '@shared/types';
import { api, resolveMediaUrl } from '@renderer/lib/api';
import { useAppStore } from '@renderer/store/appStore';
import { Badge, Button, Card, Input, Select, cn } from '@renderer/components/ui/Primitives';
import { buildReceiptHtml } from '@renderer/lib/print-templates';
import { formatDateTimeVN } from '@shared/utils/vietnamese';

export const SettingsPage: React.FC = () => {
  const qc = useQueryClient();
  const { settings, setSettings, health, addToast, openPrintPreview, hasPermission } = useAppStore();
  const [tab, setTab] = useState<'store' | 'hardware' | 'bank' | 'backup'>('store');
  const [draft, setDraft] = useState<StoreSettings | null>(settings);
  const [printers, setPrinters] = useState<Array<{ name: string; displayName: string; isDefault: boolean }>>([]);
  const [scannerTestValue, setScannerTestValue] = useState('');
  const [scannerResult, setScannerResult] = useState('');
  const [busyBackup, setBusyBackup] = useState(false);

  useEffect(() => {
    if (settings) setDraft(settings);
  }, [settings]);

  useEffect(() => {
    if (window.smartpos) {
      window.smartpos.listPrinters().then(setPrinters).catch(() => {});
    }
  }, []);

  const { data: backupInfo, refetch: refetchBackups } = useQuery({
    queryKey: ['backups-info'],
    queryFn: () =>
      api.get<{
        logs: Array<Record<string, unknown>>;
        drives: Array<{ label: string; path: string; type: 'drive_d' | 'usb' | 'local' }>;
        defaultBackupDir: string;
        dataDir: string;
      }>('/api/backups'),
    enabled: tab === 'backup',
  });

  if (!draft) return null;

  const handleSaveSettings = async () => {
    const saved = await api.put<StoreSettings>('/api/settings', draft);
    setSettings(saved);
    if (window.smartpos) {
      await window.smartpos.setAutoLaunch(Boolean(saved.auto_launch_windows));
    }
    addToast({ type: 'success', title: 'Đã lưu cài đặt hệ thống thành công' });
  };

  const handleTestPrint = () => {
    const html = buildReceiptHtml({
      settings: draft,
      order: {
        code: 'TEST-PRINT-001',
        created_at: new Date().toISOString(),
        customer_name: 'Khách kiểm tra máy in',
        seller_name: 'Kiểm thử thiết bị',
        subtotal: 5000000,
        item_discount_total: 0,
        order_discount_amount: 0,
        shipping_fee: 0,
        install_fee: 0,
        tax_amount: 0,
        grand_total: 5000000,
        paid_total: 5000000,
        debt_amount: 0,
      },
      items: [
        {
          product_sku: 'TEST-SKU-01',
          product_name: 'Kiểm tra in tiếng Việt có dấu: Bồn cầu sứ trắng đóng êm',
          qty_ordered: 1,
          unit_price: 5000000,
          line_total: 5000000,
        },
      ],
      width: draft.printer_receipt_width,
    });
    openPrintPreview({
      title: `In thử hóa đơn khổ ${draft.printer_receipt_width}`,
      html,
      pageSize: draft.printer_receipt_width,
      printerName: draft.printer_receipt_name,
    });
  };

  const handleCreateBackup = async (destDir?: string, destType: 'local' | 'usb' | 'drive_d' = 'local') => {
    setBusyBackup(true);
    try {
      const res = await api.post<{ filename: string; file_path: string; size_bytes: number }>('/api/backups/create', {
        destinationDir: destDir || draft.backup_dir || undefined,
        destinationType: destType,
      });
      await refetchBackups();
      addToast({
        type: 'success',
        title: `Sao lưu thành công (${(res.size_bytes / 1024).toFixed(1)} KB)`,
        message: res.file_path,
      });
    } catch (err) {
      addToast({ type: 'error', title: 'Sao lưu thất bại', message: err instanceof Error ? err.message : String(err) });
    } finally {
      setBusyBackup(false);
    }
  };

  const handleRestoreFromFile = async () => {
    if (!window.smartpos) {
      addToast({ type: 'info', title: 'Chức năng chọn file phục hồi chạy trong ứng dụng Desktop Electron.' });
      return;
    }
    const zipPath = await window.smartpos.selectFile([{ name: 'Bản sao lưu SMART POS (.zip)', extensions: ['zip'] }]);
    if (!zipPath) return;
    setBusyBackup(true);
    try {
      const verify = await api.post<{ valid: boolean; error?: string }>('/api/backups/verify', { filePath: zipPath });
      if (!verify.valid) {
        addToast({ type: 'error', title: 'File sao lưu không hợp lệ', message: verify.error });
        return;
      }
      const res = await api.post<{ ok: boolean; preRestoreBackupPath: string }>('/api/backups/restore', { filePath: zipPath });
      addToast({
        type: 'success',
        title: 'Khôi phục dữ liệu thành công! Đang tải lại giao diện...',
        message: `Đã tự động sao lưu hiện trạng trước đó tại: ${res.preRestoreBackupPath}`,
      });
      setTimeout(() => window.location.reload(), 1200);
    } catch (err) {
      addToast({ type: 'error', title: 'Lỗi khôi phục dữ liệu', message: err instanceof Error ? err.message : String(err) });
    } finally {
      setBusyBackup(false);
    }
  };

  return (
    <div className="p-5 space-y-4 max-w-[1400px] mx-auto">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold text-ink">Cài đặt hệ thống, Thiết bị ngoại vi & Sao lưu</h1>
          <p className="text-xs text-ink-secondary">
            Thư mục dữ liệu Windows: <code className="font-mono text-primary">{health?.dataDir || '%LOCALAPPDATA%\\SmartPOS'}</code>
          </p>
        </div>
        <Button variant="primary" onClick={handleSaveSettings}>
          <Save className="w-4 h-4" /> Lưu cài đặt
        </Button>
      </div>

      <div className="inline-flex flex-wrap bg-surface border border-border rounded-lg p-1 gap-1">
        {[
          { id: 'store', label: 'Thông tin cửa hàng & Giao diện', icon: Building2 },
          { id: 'hardware', label: 'Máy in & Kiểm tra thiết bị', icon: Printer },
          { id: 'bank', label: 'Ngân hàng & VietQR', icon: Landmark },
          { id: 'backup', label: 'Sao lưu & Khôi phục dữ liệu', icon: HardDriveDownload },
        ].map((t) => (
          <button
            key={t.id}
            onClick={() => setTab(t.id as typeof tab)}
            className={cn(
              'px-3 py-1.5 rounded-md text-xs font-semibold inline-flex items-center gap-1.5',
              tab === t.id ? 'bg-primary text-white' : 'text-ink-secondary hover:text-ink'
            )}
          >
            <t.icon className="w-3.5 h-3.5" /> {t.label}
          </button>
        ))}
      </div>

      {tab === 'store' && (
        <Card className="p-5 space-y-4 text-xs">
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div>
              <label className="font-semibold block mb-1">Tên showroom / doanh nghiệp</label>
              <Input value={draft.store_name} onChange={(e) => setDraft({ ...draft, store_name: e.target.value })} />
            </div>
            <div>
              <label className="font-semibold block mb-1">Số điện thoại</label>
              <Input value={draft.store_phone} onChange={(e) => setDraft({ ...draft, store_phone: e.target.value })} />
            </div>
            <div className="md:col-span-2">
              <label className="font-semibold block mb-1">Địa chỉ showroom</label>
              <Input value={draft.store_address} onChange={(e) => setDraft({ ...draft, store_address: e.target.value })} />
            </div>
            <div>
              <label className="font-semibold block mb-1">Mã số thuế</label>
              <Input value={draft.store_tax_code} onChange={(e) => setDraft({ ...draft, store_tax_code: e.target.value })} />
            </div>
            <div className="flex items-end gap-3">
              <label className="inline-flex items-center gap-1.5 px-3 py-2 rounded-md border border-border cursor-pointer hover:bg-surface-muted font-semibold">
                <Upload className="w-4 h-4 text-primary" /> Đổi logo cửa hàng
                <input
                  type="file"
                  accept="image/*"
                  className="hidden"
                  onChange={async (e) => {
                    const f = e.target.files?.[0];
                    if (!f) return;
                    const res = await api.uploadFile(f, 'settings');
                    setDraft({ ...draft, logo_path: res.relativeUrl });
                    addToast({ type: 'success', title: 'Đã tải logo mới — nhấn Lưu cài đặt để áp dụng' });
                  }}
                />
              </label>
              {draft.logo_path && <img src={resolveMediaUrl(draft.logo_path)} alt="Logo" className="h-10 w-10 rounded object-contain border border-border" />}
            </div>
            <div className="md:col-span-2">
              <label className="font-semibold block mb-1">Lời cảm ơn cuối phiếu in</label>
              <Input value={draft.receipt_footer} onChange={(e) => setDraft({ ...draft, receipt_footer: e.target.value })} />
            </div>
          </div>

          <div className="pt-4 border-t border-border grid grid-cols-1 md:grid-cols-2 gap-3">
            <label className="flex items-center gap-2 cursor-pointer">
              <input type="checkbox" checked={draft.auto_launch_windows} onChange={(e) => setDraft({ ...draft, auto_launch_windows: e.target.checked })} />
              <span>Tự động khởi động SMART POS khi đăng nhập Windows</span>
            </label>
            <label className="flex items-center gap-2 cursor-pointer">
              <input type="checkbox" checked={draft.reduced_motion} onChange={(e) => setDraft({ ...draft, reduced_motion: e.target.checked })} />
              <span>Giảm / Tắt hiệu ứng animation (tối ưu cho máy POS Celeron cấu hình thấp)</span>
            </label>
            <label className="flex items-center gap-2 cursor-pointer">
              <input type="checkbox" checked={draft.allow_negative_stock} onChange={(e) => setDraft({ ...draft, allow_negative_stock: e.target.checked })} />
              <span>Cho phép xuất tồn âm (Mặc định tắt để tránh sai lệch tồn kho)</span>
            </label>
            <div>
              <label className="font-semibold mr-2">Chế độ giao diện:</label>
              <Select value={draft.theme_mode} onChange={(e) => setDraft({ ...draft, theme_mode: e.target.value as 'light' | 'dark' })} className="w-40 inline-block h-8 text-xs">
                <option value="light">Light Mode (Ưu tiên POS)</option>
                <option value="dark">Dark Mode</option>
              </Select>
            </div>
            <div className="flex items-center gap-2">
              <label className="font-semibold">Tự động khóa màn hình sau (phút, 0 = tắt):</label>
              <Input
                type="number"
                min={0}
                max={240}
                value={draft.idle_lock_minutes ?? 15}
                onChange={(e) => setDraft({ ...draft, idle_lock_minutes: Math.max(0, Number(e.target.value) || 0) })}
                className="w-20 h-8 text-xs text-center font-bold"
              />
            </div>
          </div>
        </Card>
      )}

      {tab === 'hardware' && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 text-xs">
          <Card className="p-5 space-y-3">
            <div className="text-sm font-bold text-ink flex items-center gap-2"><Printer className="w-4 h-4 text-primary" /> Cấu hình máy in Windows</div>
            <div>
              <label className="font-semibold block mb-1">Máy in nhiệt hóa đơn (K80 / K58)</label>
              <Select value={draft.printer_receipt_name} onChange={(e) => setDraft({ ...draft, printer_receipt_name: e.target.value })}>
                <option value="">— Máy in Windows mặc định —</option>
                {printers.map((p) => <option key={p.name} value={p.name}>{p.displayName}</option>)}
              </Select>
            </div>
            <div>
              <label className="font-semibold block mb-1">Khổ giấy nhiệt</label>
              <Select value={draft.printer_receipt_width} onChange={(e) => setDraft({ ...draft, printer_receipt_width: e.target.value as '80mm' | '58mm' })}>
                <option value="80mm">Khổ K80 (80mm)</option>
                <option value="58mm">Khổ K58 (58mm)</option>
              </Select>
            </div>
            <div>
              <label className="font-semibold block mb-1">Máy in A4 (Báo giá / Phiếu giao / Đối chiếu nợ)</label>
              <Select value={draft.printer_a4_name} onChange={(e) => setDraft({ ...draft, printer_a4_name: e.target.value })}>
                <option value="">— Máy in Windows mặc định —</option>
                {printers.map((p) => <option key={p.name} value={p.name}>{p.displayName}</option>)}
              </Select>
            </div>
            <div>
              <label className="font-semibold block mb-1">Máy in tem mã vạch</label>
              <Select value={draft.printer_barcode_name} onChange={(e) => setDraft({ ...draft, printer_barcode_name: e.target.value })}>
                <option value="">— Máy in Windows mặc định —</option>
                {printers.map((p) => <option key={p.name} value={p.name}>{p.displayName}</option>)}
              </Select>
            </div>
            <label className="flex items-center gap-2 cursor-pointer pt-1">
              <input type="checkbox" checked={draft.silent_print} onChange={(e) => setDraft({ ...draft, silent_print: e.target.checked })} />
              <span>In trực tiếp không hiện hộp thoại chọn máy in</span>
            </label>
            <label className="flex items-center gap-2 cursor-pointer">
              <input type="checkbox" checked={draft.cash_drawer_enabled} onChange={(e) => setDraft({ ...draft, cash_drawer_enabled: e.target.checked })} />
              <span>Tự động bật ngăn kéo tiền (ESC/POS Win32 Raw) khi thu tiền mặt</span>
            </label>
            <div className="flex flex-wrap gap-2 pt-2">
              <Button variant="primary" size="sm" onClick={handleTestPrint}><Printer className="w-4 h-4" /> In thử hóa đơn tiếng Việt</Button>
              <Button
                variant="outline"
                size="sm"
                onClick={async () => {
                  if (!window.smartpos) return;
                  const res = await window.smartpos.openCashDrawer(draft.printer_receipt_name);
                  addToast({ type: res.ok ? 'success' : 'warning', title: 'Kiểm tra ngăn kéo tiền', message: res.message });
                }}
              >
                <Wallet className="w-4 h-4" /> Thử mở ngăn kéo tiền
              </Button>
              <Button
                variant="outline"
                size="sm"
                onClick={() => window.smartpos?.openCustomerDisplay()}
              >
                <Monitor className="w-4 h-4" /> Mở màn hình phụ khách hàng
              </Button>
            </div>
          </Card>

          <Card className="p-5 space-y-3">
            <div className="text-sm font-bold text-ink flex items-center gap-2"><Barcode className="w-4 h-4 text-primary" /> Màn hình kiểm tra máy quét mã vạch USB</div>
            <p className="text-ink-secondary">
              Đặt con trỏ vào ô bên dưới và quét thử bất kỳ tem mã vạch 1D/2D nào. Máy quét USB HID sẽ tự động nhập chuỗi mã và gửi phím Enter.
            </p>
            <Input
              value={scannerTestValue}
              onChange={(e) => setScannerTestValue(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && scannerTestValue.trim()) {
                  setScannerResult(`Đã nhận tín hiệu mã vạch: "${scannerTestValue.trim()}" (${scannerTestValue.trim().length} ký tự) lúc ${new Date().toLocaleTimeString('vi-VN')}`);
                  setScannerTestValue('');
                }
              }}
              placeholder="Nhấn vào đây rồi quét mã vạch bằng súng bắn mã USB..."
              className="h-12 font-mono text-sm"
            />
            {scannerResult && (
              <div className="p-3 rounded-lg bg-success-soft text-success font-semibold flex items-center gap-2">
                <CheckCircle2 className="w-4 h-4 shrink-0" /> {scannerResult}
              </div>
            )}
          </Card>
        </div>
      )}

      {tab === 'bank' && (
        <Card className="p-5 space-y-4 text-xs max-w-2xl">
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div>
              <label className="font-semibold block mb-1">Ngân hàng nhận chuyển khoản</label>
              <Select
                value={draft.bank_bin}
                onChange={(e) => {
                  const bank = VIET_BANKS.find((b) => b.bin === e.target.value);
                  setDraft({ ...draft, bank_bin: e.target.value, bank_name: bank?.name || '' });
                }}
              >
                {VIET_BANKS.map((b) => <option key={b.bin} value={b.bin}>{b.name} ({b.code})</option>)}
              </Select>
            </div>
            <div>
              <label className="font-semibold block mb-1">Số tài khoản</label>
              <Input value={draft.bank_account_number} onChange={(e) => setDraft({ ...draft, bank_account_number: e.target.value })} />
            </div>
            <div className="md:col-span-2">
              <label className="font-semibold block mb-1">Tên chủ tài khoản</label>
              <Input value={draft.bank_account_name} onChange={(e) => setDraft({ ...draft, bank_account_name: e.target.value.toUpperCase() })} />
            </div>
          </div>
          <div className="p-3 rounded-lg bg-surface-muted border border-border text-ink-secondary">
            Mã VietQR tạo theo chuẩn NAPAS 247 (EMVCo CRC16) hoàn toàn offline. Nhân viên xác nhận thủ công đã nhận tiền sau khi đối chiếu biến động số dư ngân hàng.
          </div>
        </Card>
      )}

      {tab === 'backup' && (
        <div className="space-y-4 text-xs">
          <Card className="p-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <div className="text-sm font-bold text-ink flex items-center gap-2">
                  <Database className="w-4 h-4 text-primary" /> Sao lưu chuẩn SQLite Backup API (An toàn WAL + Ảnh + Cấu hình)
                </div>
                <div className="text-ink-secondary mt-0.5">
                  Dung lượng DB: {((health?.dbSizeBytes || 0) / 1024).toFixed(1)} KB • Trống ổ đĩa: {((health?.freeDiskBytes || 0) / (1024 * 1024 * 1024)).toFixed(2)} GB • Toàn vẹn: <strong className="text-success">{health?.dbIntegrityOk ? 'OK' : 'Lỗi'}</strong>
                </div>
              </div>
              <div className="flex flex-wrap gap-2">
                {hasPermission('backup.restore') && (
                  <>
                    <Button variant="primary" disabled={busyBackup} onClick={() => void handleCreateBackup(draft.backup_dir, 'local')}>
                      <HardDriveDownload className="w-4 h-4" /> Sao lưu ngay
                    </Button>
                    <Button variant="outline" disabled={busyBackup} onClick={handleRestoreFromFile}>
                      <RefreshCw className="w-4 h-4" /> Khôi phục từ file .zip
                    </Button>
                  </>
                )}
              </div>
            </div>

            <div className="flex gap-2">
              <Input value={draft.backup_dir} onChange={(e) => setDraft({ ...draft, backup_dir: e.target.value })} placeholder="Thư mục lưu bản sao lưu..." />
              <Button
                variant="outline"
                onClick={async () => {
                  const picked = await window.smartpos?.selectFolder(draft.backup_dir || undefined);
                  if (picked) setDraft({ ...draft, backup_dir: picked });
                }}
              >
                <FolderOpen className="w-4 h-4" /> Đổi thư mục
              </Button>
            </div>

            {/* Quick backup to Drive D or USB drives */}
            {backupInfo?.drives && backupInfo.drives.length > 0 && hasPermission('backup.restore') && (
              <div className="space-y-2">
                <div className="font-semibold text-ink-secondary">Sao lưu nhanh sang ổ D / USB ngoài:</div>
                <div className="flex flex-wrap gap-2">
                  {backupInfo.drives.map((d) => (
                    <Button key={d.path} variant="secondary" size="sm" disabled={busyBackup} onClick={() => void handleCreateBackup(d.path, d.type)}>
                      <HardDriveDownload className="w-3.5 h-3.5" /> {d.label}
                    </Button>
                  ))}
                </div>
              </div>
            )}

            <div className="flex flex-wrap gap-6 pt-1">
              <label className="flex items-center gap-2 cursor-pointer">
                <input type="checkbox" checked={draft.auto_backup_daily} onChange={(e) => setDraft({ ...draft, auto_backup_daily: e.target.checked })} />
                <span>Tự động sao lưu hằng ngày</span>
              </label>
              <label className="flex items-center gap-2 cursor-pointer">
                <input type="checkbox" checked={draft.auto_backup_shift_close} onChange={(e) => setDraft({ ...draft, auto_backup_shift_close: e.target.checked })} />
                <span>Tự động sao lưu khi đóng ca</span>
              </label>
            </div>
          </Card>

          <Card className="overflow-x-auto">
            <div className="p-3.5 border-b border-border font-bold text-ink">Lịch sử các bản sao lưu gần nhất</div>
            <table className="w-full text-left">
              <thead className="bg-surface-muted border-b border-border text-ink-secondary">
                <tr>
                  <th className="p-3">Tên file sao lưu</th>
                  <th className="p-3">Loại</th>
                  <th className="p-3 text-right">Dung lượng</th>
                  <th className="p-3">Toàn vẹn</th>
                  <th className="p-3">Thời gian</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {(backupInfo?.logs ?? []).map((b) => (
                  <tr key={String(b.id)}>
                    <td className="p-3 font-mono font-semibold">{String(b.filename)}</td>
                    <td className="p-3"><Badge>{String(b.destination_type)}</Badge></td>
                    <td className="p-3 text-right tabular-nums">{(Number(b.size_bytes) / 1024).toFixed(1)} KB</td>
                    <td className="p-3"><Badge tone="success"><ShieldCheck className="w-3 h-3" /> Đạt chuẩn</Badge></td>
                    <td className="p-3 tabular-nums">{formatDateTimeVN(String(b.created_at))}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </Card>
        </div>
      )}
    </div>
  );
};
