import React, { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowDownLeft, ArrowUpRight, Clock, Plus, Wallet } from 'lucide-react';
import { api } from '@renderer/lib/api';
import { useAppStore } from '@renderer/store/appStore';
import { Badge, Button, Card, Input, Modal, Select, cn } from '@renderer/components/ui/Primitives';
import { formatDateTimeVN, formatVND, toIntVND } from '@shared/utils/vietnamese';

export const CashbookPage: React.FC = () => {
  const qc = useQueryClient();
  const { addToast, hasPermission } = useAppStore();
  const canManage = hasPermission('cashbook.manage');

  const [tab, setTab] = useState<'ledger' | 'shifts'>('ledger');
  const [accountFilter, setAccountFilter] = useState('');
  const [voucherOpen, setVoucherOpen] = useState(false);
  const [direction, setDirection] = useState<'in' | 'out'>('out');
  const [account, setAccount] = useState<'cash' | 'bank'>('cash');
  const [amount, setAmount] = useState(0);
  const [category, setCategory] = useState('Chi phí vận hành / Điện nước');
  const [note, setNote] = useState('');

  const { data: cbRes } = useQuery({
    queryKey: ['cashbook', accountFilter],
    queryFn: () =>
      api.get<{
        entries: Array<Record<string, unknown>>;
        balances: Array<{ account: string; total_in: number; total_out: number; net_balance: number }>;
      }>(`/api/cashbook${accountFilter ? `?account=${accountFilter}` : ''}`),
  });
  const { data: shifts = [] } = useQuery({
    queryKey: ['shifts-history'],
    queryFn: () => api.get<Array<Record<string, unknown>>>('/api/shifts'),
    enabled: tab === 'shifts',
  });

  const getBal = (acc: string) => cbRes?.balances.find((b) => b.account === acc)?.net_balance ?? 0;

  return (
    <div className="p-5 space-y-4 max-w-[1680px] mx-auto">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold text-ink">Sổ quỹ Thu chi & Bàn giao ca</h1>
          <p className="text-xs text-ink-secondary">Quản lý quỹ tiền mặt, tiền ngân hàng, phiếu thu/chi vận hành, tạm ứng và đối soát chốt ca</p>
        </div>
        <div className="flex gap-2">
          <div className="inline-flex bg-surface border border-border rounded-lg p-1 gap-1">
            <button onClick={() => setTab('ledger')} className={cn('px-3 py-1.5 rounded-md text-xs font-semibold inline-flex items-center gap-1.5', tab === 'ledger' ? 'bg-primary text-white' : 'text-ink-secondary')}>
              <Wallet className="w-3.5 h-3.5" /> Sổ quỹ thu chi
            </button>
            <button onClick={() => setTab('shifts')} className={cn('px-3 py-1.5 rounded-md text-xs font-semibold inline-flex items-center gap-1.5', tab === 'shifts' ? 'bg-primary text-white' : 'text-ink-secondary')}>
              <Clock className="w-3.5 h-3.5" /> Lịch sử ca làm việc
            </button>
          </div>
          {canManage && (
            <Button variant="primary" size="sm" onClick={() => setVoucherOpen(true)}>
              <Plus className="w-4 h-4" /> Lập phiếu thu / chi
            </Button>
          )}
        </div>
      </div>

      {/* Balance Cards */}
      <div className="grid grid-cols-1 md:grid-cols-3 gap-3.5">
        <Card className="p-4">
          <div className="text-xs text-ink-secondary font-semibold">Quỹ tiền mặt hiện tại</div>
          <div className="text-2xl font-bold text-success tabular-nums mt-1">{formatVND(getBal('cash'))}</div>
        </Card>
        <Card className="p-4">
          <div className="text-xs text-ink-secondary font-semibold">Tiền tài khoản ngân hàng</div>
          <div className="text-2xl font-bold text-primary tabular-nums mt-1">{formatVND(getBal('bank'))}</div>
        </Card>
        <Card className="p-4">
          <div className="text-xs text-ink-secondary font-semibold">Tổng tồn quỹ (Tiền mặt + Ngân hàng + Thẻ)</div>
          <div className="text-2xl font-bold text-ink tabular-nums mt-1">
            {formatVND(getBal('cash') + getBal('bank') + getBal('card'))}
          </div>
        </Card>
      </div>

      {tab === 'ledger' ? (
        <Card className="overflow-hidden">
          <div className="p-3 border-b border-border flex items-center justify-between">
            <span className="text-sm font-bold">Nhật ký thu chi sổ quỹ</span>
            <Select value={accountFilter} onChange={(e) => setAccountFilter(e.target.value)} className="w-44 h-9 text-xs">
              <option value="">Tất cả tài khoản</option>
              <option value="cash">Quỹ tiền mặt</option>
              <option value="bank">Tài khoản ngân hàng</option>
              <option value="card">Quẹt thẻ</option>
            </Select>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-xs text-left">
              <thead className="bg-surface-muted border-b border-border text-ink-secondary">
                <tr>
                  <th className="p-3">Mã phiếu / Thời gian</th>
                  <th className="p-3">Tài khoản</th>
                  <th className="p-3">Hạng mục & Diễn giải</th>
                  <th className="p-3">Chứng từ gốc</th>
                  <th className="p-3 text-right">Số tiền</th>
                  <th className="p-3">Người lập</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {(cbRes?.entries ?? []).map((e) => (
                  <tr key={String(e.id)}>
                    <td className="p-3">
                      <div className="font-mono font-bold">{String(e.code)}</div>
                      <div className="text-[11px] text-ink-secondary">{formatDateTimeVN(String(e.created_at))}</div>
                    </td>
                    <td className="p-3"><Badge>{e.account === 'cash' ? 'Tiền mặt' : e.account === 'bank' ? 'Ngân hàng' : 'Thẻ'}</Badge></td>
                    <td className="p-3">
                      <div className="font-semibold text-ink">{String(e.category)}</div>
                      <div className="text-[11px] text-ink-secondary">{String(e.note || '')}</div>
                    </td>
                    <td className="p-3 font-mono">{String(e.reference_code || '—')}</td>
                    <td className={cn('p-3 text-right font-bold tabular-nums', e.direction === 'in' ? 'text-success' : 'text-danger')}>
                      <span className="inline-flex items-center gap-0.5">
                        {e.direction === 'in' ? <ArrowDownLeft className="w-3.5 h-3.5" /> : <ArrowUpRight className="w-3.5 h-3.5" />}
                        {e.direction === 'in' ? '+' : '-'}{formatVND(Number(e.amount))}
                      </span>
                    </td>
                    <td className="p-3">{String(e.created_by_name || '—')}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Card>
      ) : (
        <Card className="overflow-x-auto">
          <table className="w-full text-xs text-left">
            <thead className="bg-surface-muted border-b border-border text-ink-secondary">
              <tr>
                <th className="p-3">Mã ca / Nhân viên</th>
                <th className="p-3">Mở ca → Đóng ca</th>
                <th className="p-3 text-right">Đầu ca</th>
                <th className="p-3 text-right">Thu / Chi mặt</th>
                <th className="p-3 text-right">Dự kiến</th>
                <th className="p-3 text-right">Thực đếm</th>
                <th className="p-3 text-right">Chênh lệch</th>
                <th className="p-3">Trạng thái</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {shifts.map((s) => (
                <tr key={String(s.id)}>
                  <td className="p-3">
                    <div className="font-mono font-bold text-primary">{String(s.code)}</div>
                    <div className="text-[11px] text-ink-secondary">{String(s.user_name)} • {String(s.warehouse_name)}</div>
                  </td>
                  <td className="p-3 text-[11px] tabular-nums">
                    <div>Mở: {formatDateTimeVN(String(s.opened_at))}</div>
                    <div>Đóng: {s.closed_at ? formatDateTimeVN(String(s.closed_at)) : 'Đang mở'}</div>
                  </td>
                  <td className="p-3 text-right tabular-nums">{formatVND(Number(s.opening_cash))}</td>
                  <td className="p-3 text-right tabular-nums">
                    <div className="text-success">+{formatVND(Number(s.cash_in_total))}</div>
                    <div className="text-danger">-{formatVND(Number(s.cash_out_total))}</div>
                  </td>
                  <td className="p-3 text-right tabular-nums font-bold">{formatVND(Number(s.expected_cash))}</td>
                  <td className="p-3 text-right tabular-nums">{s.actual_cash !== null ? formatVND(Number(s.actual_cash)) : '—'}</td>
                  <td className={cn('p-3 text-right tabular-nums font-bold', Number(s.variance) === 0 ? 'text-success' : 'text-danger')}>
                    {formatVND(Number(s.variance))}
                  </td>
                  <td className="p-3"><Badge tone={s.status === 'open' ? 'primary' : 'success'}>{s.status === 'open' ? 'Đang mở' : 'Đã chốt'}</Badge></td>
                </tr>
              ))}
            </tbody>
          </table>
        </Card>
      )}

      <Modal open={voucherOpen} onClose={() => setVoucherOpen(false)} title="Lập phiếu thu / phiếu chi sổ quỹ" size="sm">
        <div className="space-y-3 text-xs">
          <div className="grid grid-cols-2 gap-2">
            <div>
              <label className="font-semibold block mb-1">Loại phiếu</label>
              <Select value={direction} onChange={(e) => setDirection(e.target.value as 'in' | 'out')}>
                <option value="out">Phiếu chi (Chi phí / Tạm ứng)</option>
                <option value="in">Phiếu thu khác</option>
              </Select>
            </div>
            <div>
              <label className="font-semibold block mb-1">Tài khoản</label>
              <Select value={account} onChange={(e) => setAccount(e.target.value as 'cash' | 'bank')}>
                <option value="cash">Quỹ tiền mặt</option>
                <option value="bank">Tài khoản ngân hàng</option>
              </Select>
            </div>
          </div>
          <div>
            <label className="font-semibold block mb-1">Số tiền (VND)</label>
            <Input type="number" value={amount} onChange={(e) => setAmount(toIntVND(e.target.value))} className="h-11 font-bold tabular-nums" />
          </div>
          <div>
            <label className="font-semibold block mb-1">Hạng mục</label>
            <Input value={category} onChange={(e) => setCategory(e.target.value)} />
          </div>
          <div>
            <label className="font-semibold block mb-1">Diễn giải chi tiết</label>
            <Input value={note} onChange={(e) => setNote(e.target.value)} placeholder="VD: Chi phí xe ba gác giao gấp" />
          </div>
          <div className="flex justify-end gap-2">
            <Button variant="outline" onClick={() => setVoucherOpen(false)}>Hủy</Button>
            <Button
              variant="primary"
              disabled={amount <= 0}
              onClick={async () => {
                await api.post('/api/cashbook/voucher', { direction, account, amount, category, note });
                setVoucherOpen(false);
                setAmount(0);
                setNote('');
                qc.invalidateQueries({ queryKey: ['cashbook'] });
                addToast({ type: 'success', title: 'Đã lập phiếu thu/chi và cập nhật sổ quỹ' });
              }}
            >
              Lưu phiếu quỹ
            </Button>
          </div>
        </div>
      </Modal>
    </div>
  );
};
