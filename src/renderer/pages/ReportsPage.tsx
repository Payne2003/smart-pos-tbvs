import React, { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Building, Download, Package, TrendingUp } from 'lucide-react';
import { api } from '@renderer/lib/api';
import { useAppStore } from '@renderer/store/appStore';
import { Badge, Button, Card, Input, Select, cn } from '@renderer/components/ui/Primitives';
import { formatVND } from '@shared/utils/vietnamese';

export const ReportsPage: React.FC = () => {
  const { hasPermission } = useAppStore();
  const canExport = hasPermission('reports.export');
  const canSeeProfit = hasPermission('sensitive.view_profit');

  const [tab, setTab] = useState<'products' | 'projects' | 'aging'>('products');
  const [brandId, setBrandId] = useState('');
  const [staffId, setStaffId] = useState('');
  const [fromDate, setFromDate] = useState(() => {
    const d = new Date();
    d.setDate(1);
    return d.toISOString().slice(0, 10);
  });
  const [toDate, setToDate] = useState(() => new Date().toISOString().slice(0, 10));

  const { data: brands = [] } = useQuery({
    queryKey: ['brands'],
    queryFn: () => api.get<Array<{ id: number; name: string }>>('/api/brands'),
  });
  const { data: staffList = [] } = useQuery({
    queryKey: ['report-staff-list'],
    queryFn: () => api.get<Array<{ id: number; full_name: string }>>('/api/staff/users'),
    enabled: hasPermission('staff.view'),
  });

  const reportParams = new URLSearchParams({ fromDate, toDate });
  if (brandId) reportParams.set('brandId', brandId);
  if (staffId) reportParams.set('staffId', staffId);

  const { data } = useQuery({
    queryKey: ['reports-summary', reportParams.toString()],
    queryFn: () =>
      api.get<{
        byProduct: Array<Record<string, unknown>>;
        byProject: Array<Record<string, unknown>>;
        agingItems: Array<Record<string, unknown>>;
      }>(`/api/reports/summary?${reportParams.toString()}`),
  });

  return (
    <div className="p-5 space-y-4 max-w-[1680px] mx-auto">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold text-ink">Báo cáo kinh doanh & Xuất Excel kế toán</h1>
          <p className="text-xs text-ink-secondary">
            Bán chạy & lãi gộp theo mã hàng/hãng • Lãi công trình sau giá vốn & công thợ trực tiếp • Hàng tồn lâu 30/60/90 ngày & vốn bị giữ
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Select value={brandId} onChange={(e) => setBrandId(e.target.value)} className="w-40 h-9 text-xs">
            <option value="">Tất cả thương hiệu</option>
            {brands.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
          </Select>
          {staffList.length > 0 && (
            <Select value={staffId} onChange={(e) => setStaffId(e.target.value)} className="w-40 h-9 text-xs">
              <option value="">Tất cả nhân viên</option>
              {staffList.map((u) => <option key={u.id} value={u.id}>{u.full_name}</option>)}
            </Select>
          )}
          <Input type="date" value={fromDate} onChange={(e) => setFromDate(e.target.value)} className="w-36 h-9 text-xs" />
          <span className="text-xs text-ink-secondary">→</span>
          <Input type="date" value={toDate} onChange={(e) => setToDate(e.target.value)} className="w-36 h-9 text-xs" />
          {canExport && (
            <Button
              variant="primary"
              size="sm"
              onClick={() => api.downloadFile(`/api/reports/export?${reportParams.toString()}`, `SmartPOS-BaoCao-${fromDate}-${toDate}.xlsx`)}
            >
              <Download className="w-4 h-4" /> Xuất Excel kế toán
            </Button>
          )}
        </div>
      </div>

      <div className="inline-flex bg-surface border border-border rounded-lg p-1 gap-1">
        <button onClick={() => setTab('products')} className={cn('px-3 py-1.5 rounded-md text-xs font-semibold inline-flex items-center gap-1.5', tab === 'products' ? 'bg-primary text-white' : 'text-ink-secondary')}>
          <TrendingUp className="w-3.5 h-3.5" /> Bán chạy & Lãi gộp theo mã
        </button>
        <button onClick={() => setTab('projects')} className={cn('px-3 py-1.5 rounded-md text-xs font-semibold inline-flex items-center gap-1.5', tab === 'projects' ? 'bg-primary text-white' : 'text-ink-secondary')}>
          <Building className="w-3.5 h-3.5" /> Lãi công trình thực tế
        </button>
        <button onClick={() => setTab('aging')} className={cn('px-3 py-1.5 rounded-md text-xs font-semibold inline-flex items-center gap-1.5', tab === 'aging' ? 'bg-primary text-white' : 'text-ink-secondary')}>
          <Package className="w-3.5 h-3.5" /> Tồn lâu 30 / 60 / 90 ngày
        </button>
      </div>

      {tab === 'products' && (
        <Card className="overflow-x-auto">
          <table className="w-full text-xs text-left">
            <thead className="bg-surface-muted border-b border-border text-ink-secondary">
              <tr>
                <th className="p-3">SKU / Sản phẩm</th>
                <th className="p-3">Thương hiệu</th>
                <th className="p-3 text-right">SL bán</th>
                <th className="p-3 text-right">Doanh thu thuần</th>
                {canSeeProfit && <th className="p-3 text-right">Giá vốn</th>}
                {canSeeProfit && <th className="p-3 text-right">Lãi gộp</th>}
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {(data?.byProduct ?? []).map((r) => (
                <tr key={String(r.sku)}>
                  <td className="p-3 font-bold">{String(r.sku)} — {String(r.name)}</td>
                  <td className="p-3">{String(r.brand_name)}</td>
                  <td className="p-3 text-right tabular-nums font-semibold">{String(r.qty_sold)}</td>
                  <td className="p-3 text-right tabular-nums font-bold text-primary">{formatVND(Number(r.revenue))}</td>
                  {canSeeProfit && <td className="p-3 text-right tabular-nums">{formatVND(Number(r.cost_total || 0))}</td>}
                  {canSeeProfit && <td className="p-3 text-right tabular-nums font-bold text-success">{formatVND(Number(r.gross_profit || 0))}</td>}
                </tr>
              ))}
            </tbody>
          </table>
        </Card>
      )}

      {tab === 'projects' && (
        <Card className="overflow-x-auto">
          <table className="w-full text-xs text-left">
            <thead className="bg-surface-muted border-b border-border text-ink-secondary">
              <tr>
                <th className="p-3">Công trình / Khách hàng</th>
                <th className="p-3 text-right">Doanh thu HĐ</th>
                {canSeeProfit && <th className="p-3 text-right">Giá vốn thiết bị</th>}
                {canSeeProfit && <th className="p-3 text-right">Công thợ trực tiếp</th>}
                {canSeeProfit && <th className="p-3 text-right">Lãi ròng công trình</th>}
                <th className="p-3 text-right">Đã thu / Còn nợ</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {(data?.byProject ?? []).map((r) => (
                <tr key={String(r.code)}>
                  <td className="p-3">
                    <div className="font-bold">{String(r.project_name)}</div>
                    <div className="text-[11px] text-ink-secondary">{String(r.code)} • {String(r.customer_name)}</div>
                  </td>
                  <td className="p-3 text-right tabular-nums font-bold">{formatVND(Number(r.revenue))}</td>
                  {canSeeProfit && <td className="p-3 text-right tabular-nums">{formatVND(Number(r.cogs || 0))}</td>}
                  {canSeeProfit && <td className="p-3 text-right tabular-nums">{formatVND(Number(r.labor_cost || 0))}</td>}
                  {canSeeProfit && <td className="p-3 text-right tabular-nums font-bold text-success">{formatVND(Number(r.net_profit || 0))}</td>}
                  <td className="p-3 text-right tabular-nums">
                    <span className="text-success">{formatVND(Number(r.collected))}</span> / <span className="text-danger">{formatVND(Number(r.debt))}</span>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </Card>
      )}

      {tab === 'aging' && (
        <Card className="overflow-x-auto">
          <table className="w-full text-xs text-left">
            <thead className="bg-surface-muted border-b border-border text-ink-secondary">
              <tr>
                <th className="p-3">SKU / Sản phẩm</th>
                <th className="p-3">Kho / Hãng</th>
                <th className="p-3 text-right">Số lượng tồn</th>
                <th className="p-3 text-right">Tuổi tồn kho</th>
                {canSeeProfit && <th className="p-3 text-right">Vốn bị giữ (VND)</th>}
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {(data?.agingItems ?? []).map((r, idx) => {
                const days = Number(r.age_days || 0);
                return (
                  <tr key={`${r.sku}-${idx}`}>
                    <td className="p-3 font-bold">{String(r.sku)} — {String(r.name)}</td>
                    <td className="p-3">{String(r.warehouse_name)} • {String(r.brand_name)}</td>
                    <td className="p-3 text-right tabular-nums font-semibold">{String(r.qty_sellable)}</td>
                    <td className="p-3 text-right">
                      <Badge tone={days >= 90 ? 'danger' : days >= 60 ? 'warning' : days >= 30 ? 'primary' : 'success'}>
                        {days} ngày
                      </Badge>
                    </td>
                    {canSeeProfit && <td className="p-3 text-right tabular-nums font-bold text-amber-700">{formatVND(Number(r.capital_tied || 0))}</td>}
                  </tr>
                );
              })}
            </tbody>
          </table>
        </Card>
      )}
    </div>
  );
};
