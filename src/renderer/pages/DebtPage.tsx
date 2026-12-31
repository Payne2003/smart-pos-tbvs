import React, { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Banknote, Building2, Printer, Users } from 'lucide-react';
import { api } from '@renderer/lib/api';
import { useAppStore } from '@renderer/store/appStore';
import { Badge, Button, Card, Input, Modal, Select, cn } from '@renderer/components/ui/Primitives';
import { buildDebtStatementHtml } from '@renderer/lib/print-templates';
import { formatDateVN, formatVND, toIntVND } from '@shared/utils/vietnamese';

export const DebtPage: React.FC = () => {
  const qc = useQueryClient();
  const { settings, addToast, openPrintPreview, hasPermission } = useAppStore();
  const canCollect = hasPermission('debt.collect');

  const [tab, setTab] = useState<'customers' | 'suppliers'>('customers');
  const [collectCust, setCollectCust] = useState<Record<string, unknown> | null>(null);
  const [collectAmt, setCollectAmt] = useState(0);
  const [collectMethod, setCollectMethod] = useState<'cash' | 'bank_qr'>('cash');
  const [collectBankOk, setCollectBankOk] = useState(false);
  const [collectNote, setCollectNote] = useState('');

  const [paySup, setPaySup] = useState<Record<string, unknown> | null>(null);
  const [paySupAmt, setPaySupAmt] = useState(0);
  const [paySupMethod, setPaySupMethod] = useState<'cash' | 'bank_qr'>('bank_qr');

  const { data: custDebts = [] } = useQuery({
    queryKey: ['debt-customers'],
    queryFn: () => api.get<Array<Record<string, unknown>>>('/api/debt/customers'),
  });
  const { data: supDebts = [] } = useQuery({
    queryKey: ['debt-suppliers'],
    queryFn: () => api.get<Array<Record<string, unknown>>>('/api/debt/suppliers'),
  });

  const handlePrintStatement = async (customerId: number) => {
    if (!settings) return;
    const stmt = await api.get<{
      customer: Record<string, unknown>;
      summary: { openingDebt: number; totalCharges: number; totalPaid: number; closingDebt: number };
      entries: Array<Record<string, unknown>>;
    }>(`/api/debt/customers/${customerId}/statement`);
    const html = buildDebtStatementHtml({ settings, ...stmt });
    openPrintPreview({
      title: `Đối chiếu công nợ — ${String(stmt.customer.name)}`,
      html,
      pageSize: 'A4',
      defaultPdfName: `DoiChieuCongNo-${String(stmt.customer.code)}.pdf`,
    });
  };

  return (
    <div className="p-5 space-y-4 max-w-[1680px] mx-auto">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold text-ink">Quản lý Công nợ Phải thu & Phải trả</h1>
          <p className="text-xs text-ink-secondary">
            Tách biệt tiền cọc chưa cấn trừ và công nợ tiền hàng đã giao • Thu nợ không ghi nhận trùng doanh thu và không trừ tồn kho lần nữa
          </p>
        </div>
        <div className="inline-flex bg-surface border border-border rounded-lg p-1 gap-1">
          <button
            onClick={() => setTab('customers')}
            className={cn('px-3 py-1.5 rounded-md text-xs font-semibold inline-flex items-center gap-1.5', tab === 'customers' ? 'bg-primary text-white' : 'text-ink-secondary')}
          >
            <Users className="w-3.5 h-3.5" /> Công nợ khách hàng ({custDebts.length})
          </button>
          <button
            onClick={() => setTab('suppliers')}
            className={cn('px-3 py-1.5 rounded-md text-xs font-semibold inline-flex items-center gap-1.5', tab === 'suppliers' ? 'bg-primary text-white' : 'text-ink-secondary')}
          >
            <Building2 className="w-3.5 h-3.5" /> Công nợ nhà cung cấp ({supDebts.length})
          </button>
        </div>
      </div>

      {tab === 'customers' ? (
        <Card className="overflow-x-auto">
          <table className="w-full text-xs text-left">
            <thead className="bg-surface-muted border-b border-border text-ink-secondary">
              <tr>
                <th className="p-3">Khách hàng</th>
                <th className="p-3 text-right">Tiền cọc chưa cấn</th>
                <th className="p-3 text-right">Dư nợ tiền hàng</th>
                <th className="p-3">Hạn thanh toán gần nhất</th>
                <th className="p-3 text-right">Thao tác</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {custDebts.length === 0 ? (
                <tr><td colSpan={5} className="p-10 text-center text-ink-secondary">Không có khách hàng nào đang có dư nợ hoặc tiền cọc.</td></tr>
              ) : (
                custDebts.map((c) => (
                  <tr key={String(c.id)}>
                    <td className="p-3">
                      <div className="font-bold text-ink">{String(c.name)}</div>
                      <div className="text-[11px] text-ink-secondary">{String(c.code)} • ĐT: {String(c.phone)}</div>
                    </td>
                    <td className="p-3 text-right tabular-nums text-primary font-semibold">{formatVND(Number(c.deposit_balance))}</td>
                    <td className="p-3 text-right tabular-nums text-danger font-bold text-sm">{formatVND(Number(c.debt_balance))}</td>
                    <td className="p-3">
                      {c.nearest_due_date ? formatDateVN(String(c.nearest_due_date)) : '—'}
                      {Number(c.overdue_orders) > 0 && <Badge tone="danger" className="ml-2">Quá hạn ({String(c.overdue_orders)})</Badge>}
                    </td>
                    <td className="p-3 text-right space-x-1.5">
                      <Button size="sm" variant="outline" onClick={() => void handlePrintStatement(Number(c.id))}>
                        <Printer className="w-3.5 h-3.5" /> Đối chiếu A4
                      </Button>
                      {canCollect && Number(c.debt_balance) > 0 && (
                        <Button
                          size="sm"
                          variant="success"
                          onClick={() => {
                            setCollectCust(c);
                            setCollectAmt(Number(c.debt_balance));
                            setCollectMethod('cash');
                            setCollectBankOk(false);
                            setCollectNote('');
                          }}
                        >
                          <Banknote className="w-3.5 h-3.5" /> Thu nợ
                        </Button>
                      )}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </Card>
      ) : (
        <Card className="overflow-x-auto">
          <table className="w-full text-xs text-left">
            <thead className="bg-surface-muted border-b border-border text-ink-secondary">
              <tr>
                <th className="p-3">Nhà cung cấp</th>
                <th className="p-3 text-right">Đã ứng trước</th>
                <th className="p-3 text-right">Nợ phải trả</th>
                <th className="p-3 text-right">Thanh toán</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {supDebts.map((s) => (
                <tr key={String(s.id)}>
                  <td className="p-3">
                    <div className="font-bold">{String(s.name)}</div>
                    <div className="text-[11px] text-ink-secondary">{String(s.code)} • {String(s.phone)}</div>
                  </td>
                  <td className="p-3 text-right tabular-nums text-primary font-semibold">{formatVND(Number(s.advance_balance))}</td>
                  <td className="p-3 text-right tabular-nums text-danger font-bold text-sm">{formatVND(Number(s.debt_balance))}</td>
                  <td className="p-3 text-right">
                    {canCollect && Number(s.debt_balance) > 0 && (
                      <Button
                        size="sm"
                        variant="primary"
                        onClick={() => {
                          setPaySup(s);
                          setPaySupAmt(Number(s.debt_balance));
                        }}
                      >
                        Trả nợ NCC
                      </Button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </Card>
      )}

      {/* COLLECT CUSTOMER DEBT MODAL */}
      <Modal open={Boolean(collectCust)} onClose={() => setCollectCust(null)} title={`Thu công nợ — ${String(collectCust?.name || '')}`} size="sm">
        <div className="space-y-3 text-xs">
          <div className="p-3 rounded-lg bg-danger-soft text-danger flex justify-between font-bold">
            <span>Dư nợ hiện tại:</span>
            <span className="tabular-nums">{formatVND(Number(collectCust?.debt_balance || 0))}</span>
          </div>
          <div>
            <label className="font-semibold block mb-1">Số tiền thu (VND)</label>
            <Input type="number" value={collectAmt} onChange={(e) => setCollectAmt(toIntVND(e.target.value))} className="h-11 text-base font-bold tabular-nums" />
          </div>
          <div>
            <label className="font-semibold block mb-1">Phương thức</label>
            <Select value={collectMethod} onChange={(e) => setCollectMethod(e.target.value as 'cash' | 'bank_qr')}>
              <option value="cash">Tiền mặt</option>
              <option value="bank_qr">Chuyển khoản ngân hàng</option>
            </Select>
          </div>
          {collectMethod === 'bank_qr' && (
            <label className="flex items-center gap-2 p-2.5 rounded-lg bg-warning-soft text-amber-900 font-semibold cursor-pointer">
              <input type="checkbox" checked={collectBankOk} onChange={(e) => setCollectBankOk(e.target.checked)} />
              <span>Xác nhận thủ công đã nhận chuyển khoản {formatVND(collectAmt)}</span>
            </label>
          )}
          <div>
            <label className="font-semibold block mb-1">Ghi chú</label>
            <Input value={collectNote} onChange={(e) => setCollectNote(e.target.value)} placeholder="Thu nợ đợt cuối..." />
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <Button variant="outline" onClick={() => setCollectCust(null)}>Hủy</Button>
            <Button
              variant="success"
              disabled={collectAmt <= 0 || (collectMethod === 'bank_qr' && !collectBankOk)}
              onClick={async () => {
                if (!collectCust) return;
                await api.post('/api/debt/customers/collect', {
                  customerId: Number(collectCust.id),
                  method: collectMethod,
                  cashAmount: collectMethod === 'cash' ? collectAmt : 0,
                  bankAmount: collectMethod === 'bank_qr' ? collectAmt : 0,
                  cardAmount: 0,
                  bankConfirmed: collectBankOk,
                  note: collectNote || 'Thu công nợ khách hàng',
                  idempotencyKey: `debt-${Date.now()}`,
                });
                setCollectCust(null);
                qc.invalidateQueries({ queryKey: ['debt-customers'] });
                qc.invalidateQueries({ queryKey: ['dashboard'] });
                addToast({ type: 'success', title: 'Đã lập phiếu thu công nợ & cập nhật sổ quỹ' });
              }}
            >
              Xác nhận thu nợ
            </Button>
          </div>
        </div>
      </Modal>

      {/* PAY SUPPLIER MODAL */}
      <Modal open={Boolean(paySup)} onClose={() => setPaySup(null)} title={`Trả nợ nhà cung cấp — ${String(paySup?.name || '')}`} size="sm">
        <div className="space-y-3 text-xs">
          <div>
            <label className="font-semibold block mb-1">Số tiền trả (VND)</label>
            <Input type="number" value={paySupAmt} onChange={(e) => setPaySupAmt(toIntVND(e.target.value))} className="h-11 font-bold tabular-nums" />
          </div>
          <div>
            <label className="font-semibold block mb-1">Phương thức</label>
            <Select value={paySupMethod} onChange={(e) => setPaySupMethod(e.target.value as 'cash' | 'bank_qr')}>
              <option value="bank_qr">Chuyển khoản ngân hàng</option>
              <option value="cash">Tiền mặt</option>
            </Select>
          </div>
          <div className="flex justify-end gap-2">
            <Button variant="outline" onClick={() => setPaySup(null)}>Hủy</Button>
            <Button
              variant="primary"
              onClick={async () => {
                if (!paySup) return;
                await api.post(`/api/suppliers/${paySup.id}/pay`, { amount: paySupAmt, method: paySupMethod });
                setPaySup(null);
                qc.invalidateQueries({ queryKey: ['debt-suppliers'] });
                addToast({ type: 'success', title: 'Đã thanh toán công nợ nhà cung cấp' });
              }}
            >
              Xác nhận chi trả
            </Button>
          </div>
        </div>
      </Modal>
    </div>
  );
};
