import React, { useState } from 'react';
import { Banknote, Clock, PiggyBank } from 'lucide-react';
import { api } from '@renderer/lib/api';
import { Button, Input, Modal, cn } from '@renderer/components/ui/Primitives';
import { formatVND, toIntVND } from '@shared/utils/vietnamese';

interface Props {
  open: boolean;
  onClose: () => void;
  warehouseId: number;
  currentShift: Record<string, unknown> | null;
  onChanged: () => void;
  onToast: (t: { type: 'success' | 'warning' | 'error'; title: string; message?: string }) => void;
}

export const PosShiftModal: React.FC<Props> = React.memo(
  ({ open, onClose, warehouseId, currentShift, onChanged, onToast }) => {
    const [openingCash, setOpeningCash] = useState(2000000);
    const [closingCash, setClosingCash] = useState(() => Number(currentShift?.expected_cash || 0));
    const [bankReconciled, setBankReconciled] = useState(() => Number(currentShift?.bank_total || 0));
    const [cardReconciled, setCardReconciled] = useState(() => Number(currentShift?.card_total || 0));
    const [closingNote, setClosingNote] = useState('');
    const [safeDropAmt, setSafeDropAmt] = useState(0);
    const [safeDropNote, setSafeDropNote] = useState('Nộp bớt tiền mặt về két sắt');

    React.useEffect(() => {
      if (open && currentShift) {
        setClosingCash(Number(currentShift.expected_cash || 0));
        setBankReconciled(Number(currentShift.bank_total || 0));
        setCardReconciled(Number(currentShift.card_total || 0));
        setSafeDropAmt(0);
      }
    }, [open, currentShift]);

    const expected = Number(currentShift?.expected_cash || 0);
    const variance = closingCash - expected;

    return (
      <Modal
        open={open}
        onClose={onClose}
        title={currentShift ? `Quản lý ca & Đóng ca — ${String(currentShift.code)}` : 'Mở ca bán hàng mới'}
        size="md"
      >
        {!currentShift ? (
          <div className="space-y-4">
            <div>
              <label className="text-xs font-semibold text-ink-secondary block mb-1">
                Tiền mặt đầu ca trong ngăn kéo (VND)
              </label>
              <Input
                type="number"
                value={openingCash}
                onChange={(e) => setOpeningCash(toIntVND(e.target.value))}
                className="h-12 text-lg font-bold tabular-nums"
              />
            </div>
            <Button
              variant="primary"
              size="touch"
              className="w-full"
              onClick={async () => {
                await api.post('/api/shifts/open', { warehouseId, openingCash });
                onChanged();
                onClose();
                onToast({ type: 'success', title: 'Đã mở ca bán hàng thành công' });
              }}
            >
              <Clock className="w-5 h-5" /> Xác nhận mở ca
            </Button>
          </div>
        ) : (
          <div className="space-y-4 text-xs">
            {/* Shift Summary */}
            <div className="p-3.5 rounded-xl bg-surface-muted border border-border space-y-1.5">
              <div className="flex justify-between">
                <span>Tiền đầu ca:</span>
                <strong className="tabular-nums">{formatVND(Number(currentShift.opening_cash))}</strong>
              </div>
              <div className="flex justify-between">
                <span>Thu tiền mặt trong ca:</span>
                <strong className="text-success tabular-nums">+{formatVND(Number(currentShift.cash_in_total))}</strong>
              </div>
              <div className="flex justify-between">
                <span>Chi tiền mặt trong ca:</span>
                <strong className="text-danger tabular-nums">-{formatVND(Number(currentShift.cash_out_total))}</strong>
              </div>
              <div className="flex justify-between">
                <span>Đã nộp quỹ két sắt:</span>
                <strong className="tabular-nums">-{formatVND(Number(currentShift.cash_safe_drop))}</strong>
              </div>
              <div className="flex justify-between pt-2 border-t border-border text-sm">
                <span>Tiền mặt dự kiến ngăn kéo:</span>
                <strong className="text-primary tabular-nums">{formatVND(expected)}</strong>
              </div>
            </div>

            {/* Safe Drop (Nộp quỹ két sắt giữa ca) */}
            <div className="p-3.5 rounded-xl border border-primary/25 bg-primary-50/40 dark:bg-primary/10 space-y-2">
              <div className="font-bold text-primary flex items-center gap-1.5">
                <PiggyBank className="w-4 h-4" /> Nộp quỹ két sắt giữa ca (Safe Drop)
              </div>
              <div className="grid grid-cols-12 gap-2">
                <div className="col-span-5">
                  <Input
                    type="number"
                    value={safeDropAmt}
                    onChange={(e) => setSafeDropAmt(toIntVND(e.target.value))}
                    placeholder="Số tiền nộp két"
                    className="h-9 tabular-nums font-bold"
                  />
                </div>
                <div className="col-span-4">
                  <Input
                    value={safeDropNote}
                    onChange={(e) => setSafeDropNote(e.target.value)}
                    placeholder="Ghi chú"
                    className="h-9"
                  />
                </div>
                <div className="col-span-3">
                  <Button
                    size="sm"
                    variant="secondary"
                    className="w-full h-9"
                    disabled={safeDropAmt <= 0}
                    onClick={async () => {
                      await api.post(`/api/shifts/${currentShift.id}/safe-drop`, {
                        amount: safeDropAmt,
                        note: safeDropNote,
                      });
                      setSafeDropAmt(0);
                      onChanged();
                      onToast({ type: 'success', title: `Đã nộp quỹ két sắt ${formatVND(safeDropAmt)}` });
                    }}
                  >
                    <Banknote className="w-3.5 h-3.5" /> Nộp két
                  </Button>
                </div>
              </div>
            </div>

            {/* Actual cash & Bank/Card reconciliation */}
            <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
              <div>
                <label className="font-semibold text-ink-secondary block mb-1">Tiền mặt thực đếm</label>
                <Input
                  type="number"
                  value={closingCash}
                  onChange={(e) => setClosingCash(toIntVND(e.target.value))}
                  className="h-10 font-bold tabular-nums"
                />
              </div>
              <div>
                <label className="font-semibold text-ink-secondary block mb-1">
                  Đối soát Chuyển khoản (HT: {formatVND(Number(currentShift.bank_total), false)})
                </label>
                <Input
                  type="number"
                  value={bankReconciled}
                  onChange={(e) => setBankReconciled(toIntVND(e.target.value))}
                  className="h-10 tabular-nums"
                />
              </div>
              <div>
                <label className="font-semibold text-ink-secondary block mb-1">
                  Đối soát Quẹt thẻ (HT: {formatVND(Number(currentShift.card_total), false)})
                </label>
                <Input
                  type="number"
                  value={cardReconciled}
                  onChange={(e) => setCardReconciled(toIntVND(e.target.value))}
                  className="h-10 tabular-nums"
                />
              </div>
            </div>

            <div className="flex justify-between text-xs font-bold">
              <span>Chênh lệch ngăn kéo tiền mặt:</span>
              <span className={cn('tabular-nums', variance === 0 ? 'text-success' : 'text-danger')}>
                {formatVND(variance)}
              </span>
            </div>

            <div>
              <label className="font-semibold text-ink-secondary block mb-1">
                Giải trình chênh lệch & Ghi chú bàn giao ca
              </label>
              <Input
                value={closingNote}
                onChange={(e) => setClosingNote(e.target.value)}
                placeholder="Ghi chú bàn giao cho ca tiếp theo..."
              />
            </div>

            <Button
              variant="danger"
              size="touch"
              className="w-full"
              onClick={async () => {
                const res = await api.post<{ backupFile: string | null }>(`/api/shifts/${currentShift.id}/close`, {
                  actualCash: closingCash,
                  varianceNote: closingNote,
                  bankReconciled,
                  cardReconciled,
                  handoverNote: closingNote,
                });
                onChanged();
                onClose();
                onToast({
                  type: 'success',
                  title: 'Đã chốt, đối soát & khóa ca thành công',
                  message: res.backupFile ? `Đã tự động sao lưu: ${res.backupFile}` : undefined,
                });
              }}
            >
              Chốt ca, khóa sổ & Tự động sao lưu
            </Button>
          </div>
        )}
      </Modal>
    );
  }
);
PosShiftModal.displayName = 'PosShiftModal';
