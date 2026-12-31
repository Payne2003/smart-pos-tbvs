import React, { useEffect, useState } from 'react';
import { motion } from 'motion/react';
import * as XLSX from 'xlsx';
import {
  ArrowLeft,
  ArrowRight,
  Building2,
  CheckCircle2,
  FlaskConical,
  FolderOpen,
  HardDriveDownload,
  ImagePlus,
  Landmark,
  Printer,
  ShieldCheck,
  Sparkles,
  Upload,
  Warehouse,
} from 'lucide-react';
import { VIET_BANKS } from '@shared/utils/vietqr';
import { api, resolveMediaUrl, setAuthToken } from '@renderer/lib/api';
import { useAppStore } from '@renderer/store/appStore';
import { Badge, BrandLogo, Button, Card, Input, Select } from '@renderer/components/ui/Primitives';
import type { AuthUser, StoreSettings } from '@shared/types';

const STEPS = [
  'Chào mừng',
  'Thông tin cửa hàng',
  'Logo doanh nghiệp',
  'Tài khoản quản trị',
  'Cấu hình kho hàng',
  'Cấu hình máy in',
  'Ngân hàng & VietQR',
  'Vị trí sao lưu',
  'Nhập Excel / Trống',
  'Hoàn tất',
];

export const SetupWizardPage: React.FC<{ onCompleted: () => void }> = ({ onCompleted }) => {
  const { addToast, setAuth, setSettings, health } = useAppStore();
  const [step, setStep] = useState(0);
  const [saving, setSaving] = useState(false);
  const [printers, setPrinters] = useState<Array<{ name: string; displayName: string; isDefault: boolean }>>([]);

  // Wizard state
  const [storeName, setStoreName] = useState('SHOWROOM THIẾT BỊ VỆ SINH');
  const [storeTagline, setStoreTagline] = useState('Thiết bị phòng tắm, sen vòi, bồn cầu & phụ kiện chính hãng');
  const [storePhone, setStorePhone] = useState('');
  const [storeAddress, setStoreAddress] = useState('');
  const [storeTaxCode, setStoreTaxCode] = useState('');
  const [logoPath, setLogoPath] = useState('');

  const [adminUsername, setAdminUsername] = useState('admin');
  const [adminPassword, setAdminPassword] = useState('');
  const [adminPasswordConfirm, setAdminPasswordConfirm] = useState('');
  const [adminFullName, setAdminFullName] = useState('Chủ showroom');
  const [adminPhone, setAdminPhone] = useState('');
  const [adminPin, setAdminPin] = useState('1234');

  const [warehouses, setWarehouses] = useState([
    { code: 'KHO_SHOWROOM', name: 'Kho showroom', type: 'showroom' },
    { code: 'KHO_BAN', name: 'Kho hàng bán', type: 'sellable' },
    { code: 'KHO_TRUNG_BAY', name: 'Kho hàng trưng bày', type: 'display' },
    { code: 'KHO_LOI', name: 'Kho hàng lỗi', type: 'defective' },
    { code: 'KHO_BAO_HANH', name: 'Kho hàng bảo hành', type: 'warranty' },
  ]);

  const [printerReceipt, setPrinterReceipt] = useState('');
  const [receiptWidth, setReceiptWidth] = useState<'80mm' | '58mm'>('80mm');
  const [printerA4, setPrinterA4] = useState('');
  const [printerBarcode, setPrinterBarcode] = useState('');
  const [silentPrint, setSilentPrint] = useState(false);

  const [bankBin, setBankBin] = useState('970436');
  const [bankAccountNumber, setBankAccountNumber] = useState('');
  const [bankAccountName, setBankAccountName] = useState('');

  const [backupDir, setBackupDir] = useState(health?.dataDir ? `${health.dataDir}\\backups` : '');
  const [autoBackupDaily, setAutoBackupDaily] = useState(true);
  const [autoBackupShift, setAutoBackupShift] = useState(true);

  const [excelRows, setExcelRows] = useState<Array<Record<string, unknown>>>([]);
  const [excelFileName, setExcelFileName] = useState('');

  useEffect(() => {
    if (window.smartpos) {
      window.smartpos.listPrinters().then(setPrinters).catch(() => {});
    }
  }, []);

  const handleUploadLogo = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const res = await api.uploadFile(file, 'settings');
      setLogoPath(res.relativeUrl);
      addToast({ type: 'success', title: 'Đã tải logo thành công' });
    } catch {
      addToast({ type: 'error', title: 'Lỗi tải logo' });
    }
  };

  const handlePickBackupDir = async () => {
    if (!window.smartpos) return;
    const picked = await window.smartpos.selectFolder(backupDir || undefined);
    if (picked) setBackupDir(picked);
  };

  const handleExcelFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const buf = await file.arrayBuffer();
    const wb = XLSX.read(buf, { type: 'array' });
    const sheet = wb.Sheets[wb.SheetNames[0]];
    const rows = XLSX.utils.sheet_to_json<Record<string, unknown>>(sheet);
    setExcelRows(rows);
    setExcelFileName(file.name);
    addToast({ type: 'info', title: `Đã đọc ${rows.length} dòng từ ${file.name}` });
  };

  const handleEnterDemoMode = async () => {
    try {
      if (window.smartpos) {
        await window.smartpos.switchProfileMode('demo');
      } else {
        await api.post('/api/system/switch-profile', { mode: 'demo' });
      }
      window.location.reload();
    } catch (err) {
      addToast({ type: 'error', title: 'Không thể chuyển sang dữ liệu mẫu', message: String(err) });
    }
  };

  const canProceed = () => {
    if (step === 1) return storeName.trim().length >= 2;
    if (step === 3) {
      return (
        adminUsername.trim().length >= 3 &&
        adminPassword.length >= 4 &&
        adminPassword === adminPasswordConfirm &&
        adminFullName.trim().length >= 2
      );
    }
    return true;
  };

  const handleFinish = async () => {
    setSaving(true);
    try {
      const bank = VIET_BANKS.find((b) => b.bin === bankBin);
      const res = await api.post<{ token: string; user: AuthUser }>('/api/setup/complete', {
        store_name: storeName.trim(),
        store_tagline: storeTagline.trim(),
        store_phone: storePhone.trim(),
        store_address: storeAddress.trim(),
        store_tax_code: storeTaxCode.trim(),
        logo_path: logoPath,
        admin_username: adminUsername.trim(),
        admin_password: adminPassword,
        admin_full_name: adminFullName.trim(),
        admin_phone: adminPhone.trim(),
        admin_approval_pin: adminPin.trim(),
        warehouses,
        printer_receipt_name: printerReceipt,
        printer_receipt_width: receiptWidth,
        printer_a4_name: printerA4,
        printer_barcode_name: printerBarcode,
        silent_print: silentPrint,
        bank_bin: bankBin,
        bank_name: bank?.name || 'Ngân hàng',
        bank_account_number: bankAccountNumber.trim(),
        bank_account_name: bankAccountName.trim(),
        backup_dir: backupDir,
        auto_backup_daily: autoBackupDaily,
        auto_backup_shift_close: autoBackupShift,
      });

      setAuthToken(res.token);

      // Optional Excel initial product import right after setup
      if (excelRows.length > 0) {
        try {
          const preview = await api.post<{ rows: Array<Record<string, unknown> & { errors: string[] }> }>(
            '/api/products/import/preview',
            { rows: excelRows }
          );
          const validRows = preview.rows.filter((r) => r.errors.length === 0);
          if (validRows.length > 0) {
            await api.post('/api/products/import/commit', {
              warehouseId: 1,
              skipInvalid: true,
              rows: validRows,
            });
            addToast({ type: 'success', title: `Đã nhập ${validRows.length} sản phẩm từ Excel` });
          }
        } catch {
          addToast({ type: 'warning', title: 'Hoàn tất cài đặt, nhưng có thể nhập lại file Excel trong mục Hàng hóa.' });
        }
      }

      const freshSettings = await api.get<StoreSettings>('/api/settings');
      setSettings(freshSettings);
      setAuth(res.user, freshSettings);
      addToast({ type: 'success', title: 'Thiết lập SMART POS hoàn tất! Sẵn sàng bán hàng.' });
      onCompleted();
    } catch (err) {
      addToast({
        type: 'error',
        title: 'Lỗi hoàn tất thiết lập',
        message: err instanceof Error ? err.message : String(err),
      });
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="h-screen w-screen bg-background flex flex-col items-center justify-center p-4 md:p-8 overflow-y-auto">
      <div className="w-full max-w-4xl">
        <div className="flex items-center justify-between mb-5">
          <BrandLogo size={40} />
          <Button variant="outline" size="sm" onClick={handleEnterDemoMode}>
            <FlaskConical className="w-4 h-4 text-warning" />
            Trải nghiệm dữ liệu mẫu riêng biệt
          </Button>
        </div>

        {/* Stepper progress bar */}
        <div className="mb-5">
          <div className="flex items-center justify-between text-xs font-semibold text-ink-secondary mb-2">
            <span>Bước {step + 1} / {STEPS.length}: <strong className="text-primary">{STEPS[step]}</strong></span>
            <span>{Math.round(((step + 1) / STEPS.length) * 100)}%</span>
          </div>
          <div className="h-2 rounded-full bg-border overflow-hidden">
            <div
              className="h-full bg-primary transition-all duration-200 rounded-full"
              style={{ width: `${((step + 1) / STEPS.length) * 100}%` }}
            />
          </div>
        </div>

        <Card className="p-6 md:p-8">
          <motion.div
            key={step}
            initial={{ opacity: 0, x: 14 }}
            animate={{ opacity: 1, x: 0 }}
            transition={{ duration: 0.18 }}
            className="min-h-[340px]"
          >
            {step === 0 && (
              <div className="space-y-5">
                <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full bg-primary-50 text-primary text-xs font-semibold">
                  <Sparkles className="w-4 h-4" /> Trợ lý thiết lập lần đầu — 100% Offline trên máy POS Windows
                </div>
                <h1 className="text-2xl font-bold text-ink">Chào mừng đến với SMART POS</h1>
                <p className="text-sm text-ink-secondary leading-relaxed">
                  Phần mềm quản lý bán hàng chuyên sâu cho showroom thiết bị vệ sinh, phòng tắm, sen vòi, bồn cầu, lavabo và phụ kiện.
                  Toàn bộ dữ liệu được lưu trữ an toàn ngay trên máy tính của bạn tại <code className="px-1.5 py-0.5 rounded bg-surface-muted text-ink font-mono text-xs">%LOCALAPPDATA%\SmartPOS</code> — không cần Internet, không phụ thuộc Cloud, không giới hạn sản phẩm.
                </p>
                <div className="grid grid-cols-1 md:grid-cols-3 gap-3 pt-2">
                  {[
                    { title: 'Bán hàng & Giữ tồn', desc: 'Bán lẻ quầy POS, báo giá theo phòng, đặt cọc và giao hàng nhiều đợt.' },
                    { title: 'Quản lý kho đa phân khu', desc: 'Tách rõ hàng bán, trưng bày, hàng lỗi, kiểm kê và thẻ kho truy ngược.' },
                    { title: 'Sao lưu & Bảo mật', desc: 'Tự động sao lưu an toàn WAL, phân quyền 8 vai trò và ẩn giá vốn.' },
                  ].map((item) => (
                    <div key={item.title} className="p-4 rounded-xl border border-border bg-surface-muted">
                      <div className="text-sm font-bold text-ink">{item.title}</div>
                      <div className="text-xs text-ink-secondary mt-1">{item.desc}</div>
                    </div>
                  ))}
                </div>
              </div>
            )}

            {step === 1 && (
              <div className="space-y-4">
                <div className="flex items-center gap-2 text-primary font-bold"><Building2 className="w-5 h-5" /> Thông tin showroom / doanh nghiệp</div>
                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                  <div className="md:col-span-2">
                    <label className="text-xs font-semibold text-ink-secondary block mb-1">Tên cửa hàng / Showroom *</label>
                    <Input value={storeName} onChange={(e) => setStoreName(e.target.value)} placeholder="VD: Showroom TBVS Minh Khang" />
                  </div>
                  <div className="md:col-span-2">
                    <label className="text-xs font-semibold text-ink-secondary block mb-1">Khẩu hiệu / Mô tả ngắn (hiện trên báo giá)</label>
                    <Input value={storeTagline} onChange={(e) => setStoreTagline(e.target.value)} />
                  </div>
                  <div>
                    <label className="text-xs font-semibold text-ink-secondary block mb-1">Số điện thoại hotline</label>
                    <Input value={storePhone} onChange={(e) => setStorePhone(e.target.value)} placeholder="0909 xxx xxx" />
                  </div>
                  <div>
                    <label className="text-xs font-semibold text-ink-secondary block mb-1">Mã số thuế (nếu có)</label>
                    <Input value={storeTaxCode} onChange={(e) => setStoreTaxCode(e.target.value)} placeholder="031xxxxxxx" />
                  </div>
                  <div className="md:col-span-2">
                    <label className="text-xs font-semibold text-ink-secondary block mb-1">Địa chỉ showroom</label>
                    <Input value={storeAddress} onChange={(e) => setStoreAddress(e.target.value)} placeholder="Số nhà, tên đường, quận/huyện, tỉnh/thành" />
                  </div>
                </div>
              </div>
            )}

            {step === 2 && (
              <div className="space-y-4">
                <div className="flex items-center gap-2 text-primary font-bold"><ImagePlus className="w-5 h-5" /> Tải logo doanh nghiệp</div>
                <p className="text-xs text-ink-secondary">Logo sẽ hiển thị trên thanh tiêu đề, phiếu bán hàng K80/K58 và bảng báo giá PDF A4 chuyên nghiệp.</p>
                <div className="flex flex-col md:flex-row items-center gap-6 p-6 rounded-xl border border-dashed border-border bg-surface-muted">
                  <div className="w-28 h-28 rounded-xl bg-surface border border-border flex items-center justify-center overflow-hidden">
                    {logoPath ? (
                      <img src={resolveMediaUrl(logoPath)} alt="Logo preview" className="w-full h-full object-contain" />
                    ) : (
                      <BrandLogo size={56} compact />
                    )}
                  </div>
                  <div className="space-y-2">
                    <label className="inline-flex items-center gap-2 px-4 py-2.5 rounded-lg bg-primary text-white text-sm font-semibold cursor-pointer hover:bg-primary-dark">
                      <Upload className="w-4 h-4" /> Chọn file ảnh logo (PNG / JPG / SVG)
                      <input type="file" accept="image/*" className="hidden" onChange={handleUploadLogo} />
                    </label>
                    <div className="text-xs text-ink-secondary">Có thể bỏ qua và tải lên sau trong mục Cài đặt.</div>
                  </div>
                </div>
              </div>
            )}

            {step === 3 && (
              <div className="space-y-4">
                <div className="flex items-center gap-2 text-primary font-bold"><ShieldCheck className="w-5 h-5" /> Tạo tài khoản Chủ doanh nghiệp (Quản trị viên)</div>
                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                  <div>
                    <label className="text-xs font-semibold text-ink-secondary block mb-1">Họ và tên *</label>
                    <Input value={adminFullName} onChange={(e) => setAdminFullName(e.target.value)} />
                  </div>
                  <div>
                    <label className="text-xs font-semibold text-ink-secondary block mb-1">Tên đăng nhập *</label>
                    <Input value={adminUsername} onChange={(e) => setAdminUsername(e.target.value)} />
                  </div>
                  <div>
                    <label className="text-xs font-semibold text-ink-secondary block mb-1">Mật khẩu (tối thiểu 4 ký tự) *</label>
                    <Input type="password" value={adminPassword} onChange={(e) => setAdminPassword(e.target.value)} />
                  </div>
                  <div>
                    <label className="text-xs font-semibold text-ink-secondary block mb-1">Nhập lại mật khẩu *</label>
                    <Input type="password" value={adminPasswordConfirm} onChange={(e) => setAdminPasswordConfirm(e.target.value)} />
                  </div>
                  <div>
                    <label className="text-xs font-semibold text-ink-secondary block mb-1">Mã PIN duyệt nhanh (duyệt dưới giá sàn / trả hàng)</label>
                    <Input value={adminPin} onChange={(e) => setAdminPin(e.target.value)} placeholder="VD: 1234" />
                  </div>
                  <div>
                    <label className="text-xs font-semibold text-ink-secondary block mb-1">Số điện thoại</label>
                    <Input value={adminPhone} onChange={(e) => setAdminPhone(e.target.value)} />
                  </div>
                </div>
                {adminPassword && adminPasswordConfirm && adminPassword !== adminPasswordConfirm && (
                  <div className="text-xs font-semibold text-danger">Mật khẩu nhập lại không khớp!</div>
                )}
              </div>
            )}

            {step === 4 && (
              <div className="space-y-4">
                <div className="flex items-center gap-2 text-primary font-bold"><Warehouse className="w-5 h-5" /> Cấu hình phân khu kho hàng mặc định</div>
                <p className="text-xs text-ink-secondary">Hệ thống hỗ trợ nhiều kho trên cùng máy POS. Bạn có thể đổi tên kho phù hợp với showroom của mình:</p>
                <div className="space-y-2">
                  {warehouses.map((wh, idx) => (
                    <div key={wh.code} className="grid grid-cols-12 gap-2 items-center">
                      <div className="col-span-3"><Input value={wh.code} disabled /></div>
                      <div className="col-span-6">
                        <Input
                          value={wh.name}
                          onChange={(e) => {
                            const next = [...warehouses];
                            next[idx] = { ...next[idx], name: e.target.value };
                            setWarehouses(next);
                          }}
                        />
                      </div>
                      <div className="col-span-3"><Badge tone={idx === 0 ? 'primary' : 'default'}>{wh.type}</Badge></div>
                    </div>
                  ))}
                </div>
              </div>
            )}

            {step === 5 && (
              <div className="space-y-4">
                <div className="flex items-center gap-2 text-primary font-bold"><Printer className="w-5 h-5" /> Cấu hình máy in hóa đơn, báo giá A4 và tem mã vạch</div>
                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                  <div>
                    <label className="text-xs font-semibold text-ink-secondary block mb-1">Máy in hóa đơn nhiệt (K80 / K58)</label>
                    <Select value={printerReceipt} onChange={(e) => setPrinterReceipt(e.target.value)}>
                      <option value="">— Chọn máy in Windows mặc định —</option>
                      {printers.map((p) => (
                        <option key={p.name} value={p.name}>{p.displayName} {p.isDefault ? '(Mặc định)' : ''}</option>
                      ))}
                    </Select>
                  </div>
                  <div>
                    <label className="text-xs font-semibold text-ink-secondary block mb-1">Khổ giấy hóa đơn nhiệt</label>
                    <Select value={receiptWidth} onChange={(e) => setReceiptWidth(e.target.value as '80mm' | '58mm')}>
                      <option value="80mm">Khổ K80 (80mm — Khuyên dùng)</option>
                      <option value="58mm">Khổ K58 (58mm)</option>
                    </Select>
                  </div>
                  <div>
                    <label className="text-xs font-semibold text-ink-secondary block mb-1">Máy in A4 (Báo giá / Phiếu giao / Đối chiếu nợ)</label>
                    <Select value={printerA4} onChange={(e) => setPrinterA4(e.target.value)}>
                      <option value="">— Chọn máy in Windows mặc định —</option>
                      {printers.map((p) => (
                        <option key={p.name} value={p.name}>{p.displayName}</option>
                      ))}
                    </Select>
                  </div>
                  <div>
                    <label className="text-xs font-semibold text-ink-secondary block mb-1">Máy in tem mã vạch / tem vị trí kệ</label>
                    <Select value={printerBarcode} onChange={(e) => setPrinterBarcode(e.target.value)}>
                      <option value="">— Chọn sau trong Cài đặt —</option>
                      {printers.map((p) => (
                        <option key={p.name} value={p.name}>{p.displayName}</option>
                      ))}
                    </Select>
                  </div>
                </div>
                <label className="flex items-center gap-2 text-sm cursor-pointer pt-2">
                  <input type="checkbox" checked={silentPrint} onChange={(e) => setSilentPrint(e.target.checked)} className="w-4 h-4 rounded" />
                  <span>Bật in trực tiếp không hiện hộp thoại Windows (khi đã chọn đúng máy in nhiệt)</span>
                </label>
              </div>
            )}

            {step === 6 && (
              <div className="space-y-4">
                <div className="flex items-center gap-2 text-primary font-bold"><Landmark className="w-5 h-5" /> Cấu hình tài khoản ngân hàng & mã VietQR động</div>
                <p className="text-xs text-ink-secondary">Mã VietQR chuẩn NAPAS 247 được tạo 100% offline kèm đúng số tiền và mã đơn hàng. Khi khách chuyển khoản, nhân viên đối chiếu và xác nhận thủ công.</p>
                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                  <div>
                    <label className="text-xs font-semibold text-ink-secondary block mb-1">Ngân hàng nhận tiền</label>
                    <Select value={bankBin} onChange={(e) => setBankBin(e.target.value)}>
                      {VIET_BANKS.map((b) => (
                        <option key={b.bin} value={b.bin}>{b.name} ({b.code})</option>
                      ))}
                    </Select>
                  </div>
                  <div>
                    <label className="text-xs font-semibold text-ink-secondary block mb-1">Số tài khoản</label>
                    <Input value={bankAccountNumber} onChange={(e) => setBankAccountNumber(e.target.value)} placeholder="VD: 0071001234567" />
                  </div>
                  <div className="md:col-span-2">
                    <label className="text-xs font-semibold text-ink-secondary block mb-1">Tên chủ tài khoản (viết hoa không dấu)</label>
                    <Input value={bankAccountName} onChange={(e) => setBankAccountName(e.target.value.toUpperCase())} placeholder="VD: CONG TY TNHH TBVS MINH KHANG" />
                  </div>
                </div>
              </div>
            )}

            {step === 7 && (
              <div className="space-y-4">
                <div className="flex items-center gap-2 text-primary font-bold"><HardDriveDownload className="w-5 h-5" /> Chọn vị trí sao lưu dữ liệu an toàn</div>
                <p className="text-xs text-ink-secondary">Nên chọn thư mục trên ổ D hoặc ổ USB để dự phòng khi cần cài lại Windows. Bản sao lưu bao gồm database chuẩn WAL, ảnh sản phẩm và cấu hình.</p>
                <div className="flex gap-2">
                  <Input value={backupDir} onChange={(e) => setBackupDir(e.target.value)} placeholder="Thư mục sao lưu mặc định" />
                  <Button variant="outline" onClick={handlePickBackupDir}><FolderOpen className="w-4 h-4" /> Chọn thư mục</Button>
                </div>
                <div className="space-y-2 pt-2">
                  <label className="flex items-center gap-2 text-sm cursor-pointer">
                    <input type="checkbox" checked={autoBackupDaily} onChange={(e) => setAutoBackupDaily(e.target.checked)} className="w-4 h-4" />
                    <span>Tự động sao lưu hằng ngày và cảnh báo nếu quá 48 giờ chưa sao lưu</span>
                  </label>
                  <label className="flex items-center gap-2 text-sm cursor-pointer">
                    <input type="checkbox" checked={autoBackupShift} onChange={(e) => setAutoBackupShift(e.target.checked)} className="w-4 h-4" />
                    <span>Tự động tạo bản sao lưu ngay khi nhân viên chốt ca</span>
                  </label>
                </div>
              </div>
            )}

            {step === 8 && (
              <div className="space-y-4">
                <div className="flex items-center gap-2 text-primary font-bold"><Upload className="w-5 h-5" /> Nhập danh mục sản phẩm Excel hoặc bắt đầu trống</div>
                <p className="text-xs text-ink-secondary">Bạn có thể nhập ngay file Excel danh mục sản phẩm + tồn đầu kỳ, hoặc bỏ qua để bắt đầu với dữ liệu sạch hoàn toàn.</p>
                <div className="flex flex-wrap gap-3">
                  <Button variant="outline" onClick={() => api.downloadFile('/api/products/template', 'SmartPOS-Mau-Nhap-San-Pham.xlsx')}>
                    Tải file Excel mẫu chuẩn
                  </Button>
                  <label className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-primary text-white text-sm font-semibold cursor-pointer hover:bg-primary-dark">
                    <Upload className="w-4 h-4" /> Chọn file Excel (.xlsx)
                    <input type="file" accept=".xlsx,.xls" className="hidden" onChange={handleExcelFile} />
                  </label>
                </div>
                {excelFileName ? (
                  <div className="p-4 rounded-xl bg-success-soft text-success text-sm font-semibold">
                    Đã sẵn sàng nhập {excelRows.length} dòng sản phẩm từ file: {excelFileName}
                  </div>
                ) : (
                  <div className="p-4 rounded-xl bg-surface-muted border border-border text-xs text-ink-secondary">
                    Chưa chọn file Excel — hệ thống sẽ khởi tạo với 12 danh mục thiết bị vệ sinh, 5 kho và 9 bảng giá chuẩn, không chèn dữ liệu giả.
                  </div>
                )}
              </div>
            )}

            {step === 9 && (
              <div className="space-y-4 text-center py-4">
                <div className="w-16 h-16 rounded-full bg-success-soft text-success flex items-center justify-center mx-auto">
                  <CheckCircle2 className="w-9 h-9" />
                </div>
                <h2 className="text-xl font-bold text-ink">Sẵn sàng kích hoạt SMART POS!</h2>
                <div className="max-w-md mx-auto text-left bg-surface-muted border border-border rounded-xl p-4 space-y-1.5 text-xs">
                  <div><strong>Showroom:</strong> {storeName}</div>
                  <div><strong>Tài khoản quản trị:</strong> {adminUsername} ({adminFullName})</div>
                  <div><strong>Số kho cấu hình:</strong> {warehouses.length} kho</div>
                  <div><strong>Ngân hàng VietQR:</strong> {bankAccountNumber ? `${bankAccountNumber} (${bankAccountName})` : 'Cấu hình sau'}</div>
                  <div><strong>Nhập sản phẩm ban đầu:</strong> {excelRows.length > 0 ? `${excelRows.length} dòng từ Excel` : 'Bắt đầu sạch (0 sản phẩm)'}</div>
                </div>
              </div>
            )}
          </motion.div>

          <div className="flex items-center justify-between pt-6 mt-6 border-t border-border">
            <Button variant="outline" size="touch" disabled={step === 0} onClick={() => setStep((s) => s - 1)}>
              <ArrowLeft className="w-4 h-4" /> Quay lại
            </Button>
            {step < STEPS.length - 1 ? (
              <Button variant="primary" size="touch" disabled={!canProceed()} onClick={() => setStep((s) => s + 1)}>
                Tiếp tục <ArrowRight className="w-4 h-4" />
              </Button>
            ) : (
              <Button variant="success" size="touch" disabled={saving} onClick={handleFinish}>
                <CheckCircle2 className="w-5 h-5" /> {saving ? 'Đang khởi tạo...' : 'Hoàn tất & Bắt đầu bán hàng'}
              </Button>
            )}
          </div>
        </Card>
      </div>
    </div>
  );
};
