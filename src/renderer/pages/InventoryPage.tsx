import React, { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  AlertOctagon,
  ArrowLeftRight,
  CheckCircle2,
  ClipboardCheck,
  History,
  PackageCheck,
  Plus,
  ShoppingBag,
  Trash2,
  Upload,
} from 'lucide-react';
import { api } from '@renderer/lib/api';
import { useAppStore } from '@renderer/store/appStore';
import { Badge, Button, Card, Input, Modal, Select, cn } from '@renderer/components/ui/Primitives';
import { formatDateTimeVN, formatVND } from '@shared/utils/vietnamese';

export const InventoryPage: React.FC = () => {
  const qc = useQueryClient();
  const { addToast, hasPermission, setActivePage } = useAppStore();

  const [tab, setTab] = useState<'balances' | 'movements' | 'transfers' | 'counts' | 'reorder'>('balances');
  const [warehouseId, setWarehouseId] = useState('');
  const [search, setSearch] = useState('');
  const [filter, setFilter] = useState('all');

  // Transfer modal
  const [transferOpen, setTransferOpen] = useState(false);
  const [fromWh, setFromWh] = useState(1);
  const [toWh, setToWh] = useState(2);
  const [trProdId, setTrProdId] = useState(1);
  const [trQty, setTrQty] = useState(1);

  // Stock count / Write-off modal
  const [countOpen, setCountOpen] = useState(false);
  const [cntWh, setCntWh] = useState(1);
  const [cntProdId, setCntProdId] = useState(1);
  const [cntQty, setCntQty] = useState(0);
  const [cntReason, setCntReason] = useState('');

  const [writeoffOpen, setWriteoffOpen] = useState(false);
  const [woWh, setWoWh] = useState(1);
  const [woProdId, setWoProdId] = useState(1);
  const [woBucket, setWoBucket] = useState<'sellable' | 'display' | 'defective' | 'inspection'>('defective');
  const [woQty, setWoQty] = useState(1);
  const [woReason, setWoReason] = useState('Sứ nứt vỡ khi bốc xếp');
  const [woPhoto, setWoPhoto] = useState('');

  const { data: warehouses = [] } = useQuery({
    queryKey: ['warehouses'],
    queryFn: () => api.get<Array<{ id: number; name: string; type: string }>>('/api/warehouses'),
  });
  const { data: simpleProds } = useQuery({
    queryKey: ['inv-products-list'],
    queryFn: () => api.get<{ items: Array<{ id: number; sku: string; name: string }> }>('/api/products?limit=200'),
  });

  const balParams = new URLSearchParams({ filter });
  if (warehouseId) balParams.set('warehouseId', warehouseId);
  if (search.trim()) balParams.set('search', search.trim());

  const { data: balancesRes } = useQuery({
    queryKey: ['inv-balances', balParams.toString()],
    queryFn: () => api.get<{ items: Array<Record<string, unknown>> }>(`/api/inventory/balances?${balParams.toString()}`),
  });
  const { data: movements = [] } = useQuery({
    queryKey: ['inv-movements'],
    queryFn: () => api.get<Array<Record<string, unknown>>>('/api/inventory/movements?limit=120'),
    enabled: tab === 'movements',
  });
  const { data: transfers = [] } = useQuery({
    queryKey: ['inv-transfers'],
    queryFn: () => api.get<Array<Record<string, unknown>>>('/api/inventory/transfers'),
    enabled: tab === 'transfers',
  });
  const { data: counts = [] } = useQuery({
    queryKey: ['inv-counts'],
    queryFn: () => api.get<Array<Record<string, unknown>>>('/api/inventory/counts'),
    enabled: tab === 'counts',
  });
  const { data: writeoffs = [] } = useQuery({
    queryKey: ['inv-writeoffs'],
    queryFn: () => api.get<Array<Record<string, unknown>>>('/api/inventory/writeoffs'),
    enabled: tab === 'counts',
  });
  const { data: reorders = [] } = useQuery({
    queryKey: ['inv-reorders', warehouseId],
    queryFn: () => api.get<Array<Record<string, unknown>>>(`/api/inventory/reorder-suggestions${warehouseId ? `?warehouseId=${warehouseId}` : ''}`),
    enabled: tab === 'reorder',
  });

  const refreshAll = () => {
    qc.invalidateQueries({ queryKey: ['inv-balances'] });
    qc.invalidateQueries({ queryKey: ['inv-movements'] });
    qc.invalidateQueries({ queryKey: ['inv-transfers'] });
    qc.invalidateQueries({ queryKey: ['inv-counts'] });
    qc.invalidateQueries({ queryKey: ['inv-writeoffs'] });
    qc.invalidateQueries({ queryKey: ['inv-reorders'] });
  };

  return (
    <div className="p-5 space-y-4 max-w-[1680px] mx-auto">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold text-ink">Quản lý kho đa phân khu & Kiểm kê</h1>
          <p className="text-xs text-ink-secondary">
            Tồn khả dụng = Tồn đạt chuẩn − Số lượng đã giữ • Mọi biến động tồn đều qua chứng từ thẻ kho, không sửa trực tiếp số dư
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          {hasPermission('inventory.manage') && (
            <Button variant="outline" size="sm" onClick={() => setTransferOpen(true)}>
              <ArrowLeftRight className="w-4 h-4" /> Chuyển kho
            </Button>
          )}
          {hasPermission('inventory.adjust') && (
            <Button variant="outline" size="sm" onClick={() => setCountOpen(true)}>
              <ClipboardCheck className="w-4 h-4" /> Tạo phiếu kiểm kho
            </Button>
          )}
          {hasPermission('inventory.approve_adjust') && (
            <Button variant="danger" size="sm" onClick={() => setWriteoffOpen(true)}>
              <AlertOctagon className="w-4 h-4" /> Phiếu hủy / Nứt vỡ sứ
            </Button>
          )}
        </div>
      </div>

      {/* Sub-navigation */}
      <div className="inline-flex flex-wrap bg-surface border border-border rounded-lg p-1 gap-1">
        {[
          { id: 'balances', label: 'Tồn kho theo phân khu', icon: PackageCheck },
          { id: 'movements', label: 'Thẻ kho (Lịch sử)', icon: History },
          { id: 'transfers', label: 'Chuyển kho (Gửi / Nhận)', icon: ArrowLeftRight },
          { id: 'counts', label: 'Kiểm kê & Hủy vỡ', icon: ClipboardCheck },
          { id: 'reorder', label: 'Đề xuất cần nhập', icon: ShoppingBag },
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

      {tab === 'balances' && (
        <>
          <Card className="p-3 flex flex-wrap gap-2.5">
            <Input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Tìm SKU, tên sản phẩm..." className="flex-1 min-w-[220px]" />
            <Select value={warehouseId} onChange={(e) => setWarehouseId(e.target.value)} className="w-48">
              <option value="">Tất cả kho</option>
              {warehouses.map((w) => <option key={w.id} value={w.id}>{w.name}</option>)}
            </Select>
            <Select value={filter} onChange={(e) => setFilter(e.target.value)} className="w-44">
              <option value="all">Tất cả mặt hàng</option>
              <option value="low">Sắp hết (dưới định mức)</option>
              <option value="aging">Tồn lâu trên 30 ngày</option>
              <option value="defective">Có hàng lỗi / chờ KT</option>
            </Select>
          </Card>

          <Card className="overflow-x-auto">
            <table className="w-full text-xs text-left">
              <thead className="bg-surface-muted border-b border-border text-ink-secondary">
                <tr>
                  <th className="p-3">Sản phẩm & Vị trí</th>
                  <th className="p-3">Kho</th>
                  <th className="p-3 text-right">Đạt chuẩn</th>
                  <th className="p-3 text-right">Đang giữ</th>
                  <th className="p-3 text-right">Khả dụng</th>
                  <th className="p-3 text-right">Trưng bày</th>
                  <th className="p-3 text-right">Lỗi / KT</th>
                  <th className="p-3 text-right">Đang về</th>
                  <th className="p-3 text-right">Tuổi tồn</th>
                  <th className="p-3 text-right">Thao tác</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {(balancesRes?.items ?? []).map((b, idx) => (
                  <tr key={`${b.product_id}-${b.warehouse_id}-${idx}`} className="hover:bg-surface-muted/50">
                    <td className="p-3">
                      <div className="font-bold text-ink">{String(b.name)}</div>
                      <div className="text-[11px] font-mono text-ink-secondary">{String(b.sku)} • Kệ: {String(b.location_code || '—')}</div>
                    </td>
                    <td className="p-3">{String(b.warehouse_name)}</td>
                    <td className="p-3 text-right tabular-nums font-semibold">{String(b.qty_sellable)}</td>
                    <td className="p-3 text-right tabular-nums text-amber-700 font-semibold">{String(b.qty_reserved)}</td>
                    <td className="p-3 text-right tabular-nums">
                      <Badge tone={Number(b.available_qty) <= Number(b.min_stock) ? 'danger' : 'success'}>
                        {String(b.available_qty)}
                      </Badge>
                    </td>
                    <td className="p-3 text-right tabular-nums">{String(b.qty_display)}</td>
                    <td className="p-3 text-right tabular-nums text-danger">
                      {Number(b.qty_defective) + Number(b.qty_inspection)}
                    </td>
                    <td className="p-3 text-right tabular-nums text-primary">{String(b.qty_incoming)}</td>
                    <td className="p-3 text-right tabular-nums">{String(b.days_since_movement)} ngày</td>
                    <td className="p-3 text-right">
                      {Number(b.qty_display) > 0 && hasPermission('inventory.approve_adjust') && (
                        <Button
                          size="sm"
                          variant="outline"
                          onClick={async () => {
                            await api.post('/api/inventory/display-approve', {
                              productId: Number(b.product_id),
                              warehouseId: Number(b.warehouse_id),
                              quantity: 1,
                              reason: 'Đã kiểm tra nguyên vẹn hàng trưng bày chuyển bán',
                            });
                            refreshAll();
                            addToast({ type: 'success', title: 'Đã duyệt 1 sản phẩm trưng bày sang tồn đạt chuẩn' });
                          }}
                        >
                          Duyệt mẫu → Bán
                        </Button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </Card>
        </>
      )}

      {tab === 'movements' && (
        <Card className="overflow-x-auto">
          <table className="w-full text-xs text-left">
            <thead className="bg-surface-muted border-b border-border text-ink-secondary">
              <tr>
                <th className="p-3">Thời gian</th>
                <th className="p-3">Chứng từ</th>
                <th className="p-3">Sản phẩm</th>
                <th className="p-3">Kho / Phân khu</th>
                <th className="p-3 text-right">Biến động</th>
                <th className="p-3 text-right">Tồn sau GD</th>
                <th className="p-3">Lý do & Người thực hiện</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {movements.map((m) => (
                <tr key={String(m.id)}>
                  <td className="p-3 tabular-nums">{formatDateTimeVN(String(m.created_at))}</td>
                  <td className="p-3 font-mono font-bold text-primary">{String(m.voucher_code)}</td>
                  <td className="p-3 font-semibold">{String(m.sku)} — {String(m.product_name)}</td>
                  <td className="p-3">{String(m.warehouse_name)} <Badge>{String(m.bucket)}</Badge></td>
                  <td className={cn('p-3 text-right font-bold tabular-nums', Number(m.qty_delta) >= 0 ? 'text-success' : 'text-danger')}>
                    {Number(m.qty_delta) > 0 ? `+${m.qty_delta}` : String(m.qty_delta)}
                  </td>
                  <td className="p-3 text-right tabular-nums font-bold">{String(m.balance_after)}</td>
                  <td className="p-3">
                    <div>{String(m.reason)}</div>
                    <div className="text-[11px] text-ink-secondary">TH: {String(m.created_by_name || 'Hệ thống')}</div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </Card>
      )}

      {tab === 'transfers' && (
        <Card className="overflow-x-auto">
          <table className="w-full text-xs text-left">
            <thead className="bg-surface-muted border-b border-border text-ink-secondary">
              <tr>
                <th className="p-3">Mã phiếu</th>
                <th className="p-3">Từ kho → Đến kho</th>
                <th className="p-3">Chi tiết hàng</th>
                <th className="p-3">Trạng thái</th>
                <th className="p-3 text-right">Nhận hàng</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {transfers.map((t) => (
                <tr key={String(t.id)}>
                  <td className="p-3 font-mono font-bold">{String(t.code)}</td>
                  <td className="p-3">{String(t.from_warehouse_name)} → <strong>{String(t.to_warehouse_name)}</strong></td>
                  <td className="p-3">
                    {((t.items as Array<Record<string, unknown>>) || []).map((i) => (
                      <div key={String(i.id)}>{String(i.sku)} × {String(i.qty_sent)} (nhận: {String(i.qty_received)})</div>
                    ))}
                  </td>
                  <td className="p-3">
                    <Badge tone={t.status === 'received' ? 'success' : t.status === 'discrepancy' ? 'danger' : 'warning'}>
                      {String(t.status)}
                    </Badge>
                  </td>
                  <td className="p-3 text-right">
                    {t.status === 'sent' && (
                      <Button
                        size="sm"
                        variant="success"
                        onClick={async () => {
                          const tItems = (t.items as Array<Record<string, unknown>>) || [];
                          await api.post(`/api/inventory/transfers/${t.id}/receive`, {
                            items: tItems.map((i) => ({ transferItemId: Number(i.id), qtyReceived: Number(i.qty_sent) })),
                          });
                          refreshAll();
                          addToast({ type: 'success', title: `Đã xác nhận nhận hàng phiếu ${String(t.code)}` });
                        }}
                      >
                        <CheckCircle2 className="w-4 h-4" /> Xác nhận nhận đủ
                      </Button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </Card>
      )}

      {tab === 'counts' && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          <Card className="p-4 space-y-3">
            <div className="text-sm font-bold text-ink">Phiếu kiểm kê kho</div>
            <div className="divide-y divide-border text-xs">
              {counts.length === 0 ? (
                <div className="py-6 text-center text-ink-secondary">Chưa có phiếu kiểm kho nào.</div>
              ) : (
                counts.map((sc) => (
                  <div key={String(sc.id)} className="py-3 flex items-center justify-between gap-2">
                    <div>
                      <div className="font-bold">{String(sc.code)} — {String(sc.warehouse_name)}</div>
                      <div className="text-ink-secondary">{formatDateTimeVN(String(sc.created_at))} • {String(sc.notes || '')}</div>
                    </div>
                    <div className="flex items-center gap-2">
                      <Badge tone={sc.status === 'approved' ? 'success' : 'warning'}>{String(sc.status)}</Badge>
                      {sc.status !== 'approved' && hasPermission('inventory.approve_adjust') && (
                        <Button
                          size="sm"
                          variant="primary"
                          onClick={async () => {
                            await api.post(`/api/inventory/counts/${sc.id}/approve`);
                            refreshAll();
                            addToast({ type: 'success', title: `Đã duyệt cân bằng tồn kho phiếu ${String(sc.code)}` });
                          }}
                        >
                          Duyệt cân bằng
                        </Button>
                      )}
                    </div>
                  </div>
                ))
              )}
            </div>
          </Card>

          <Card className="p-4 space-y-3">
            <div className="text-sm font-bold text-ink">Phiếu hủy hàng / Sứ nứt vỡ</div>
            <div className="divide-y divide-border text-xs">
              {writeoffs.length === 0 ? (
                <div className="py-6 text-center text-ink-secondary">Chưa có phiếu hủy hàng / nứt vỡ.</div>
              ) : (
                writeoffs.map((w) => (
                  <div key={String(w.id)} className="py-3 flex items-center justify-between gap-2">
                    <div>
                      <div className="font-bold text-danger">{String(w.code)} — {String(w.warehouse_name)}</div>
                      <div className="text-ink-secondary">{String(w.reason)}</div>
                    </div>
                    <div className="text-right font-bold tabular-nums">{formatVND(Number(w.total_value))}</div>
                  </div>
                ))
              )}
            </div>
          </Card>
        </div>
      )}

      {tab === 'reorder' && (
        <Card className="overflow-x-auto">
          <div className="p-3.5 border-b border-border flex items-center justify-between">
            <div className="text-xs text-ink-secondary">
              Công thức chuẩn: <strong>Đề xuất nhập = max(0, Mức mục tiêu − Khả dụng − Đang về + Nhu cầu đơn thiếu chưa giữ)</strong>
            </div>
            <Button size="sm" variant="primary" onClick={() => setActivePage('purchasing')}>Tạo đơn đặt mua NCC →</Button>
          </div>
          <table className="w-full text-xs text-left">
            <thead className="bg-surface-muted border-b border-border text-ink-secondary">
              <tr>
                <th className="p-3">SKU / Sản phẩm</th>
                <th className="p-3">Nhà cung cấp</th>
                <th className="p-3 text-right">Khả dụng</th>
                <th className="p-3 text-right">Định mức min / mục tiêu</th>
                <th className="p-3 text-right">Đang về</th>
                <th className="p-3 text-right">Đề xuất cần mua</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {reorders.map((r) => (
                <tr key={String(r.product_id)}>
                  <td className="p-3 font-bold">{String(r.sku)} — {String(r.name)}</td>
                  <td className="p-3">{String(r.supplier_name || '—')}</td>
                  <td className="p-3 text-right tabular-nums text-danger font-bold">{String(r.available_qty)}</td>
                  <td className="p-3 text-right tabular-nums">{String(r.min_stock)} / {String(r.target_stock)}</td>
                  <td className="p-3 text-right tabular-nums text-primary">{String(r.qty_incoming)}</td>
                  <td className="p-3 text-right tabular-nums">
                    <Badge tone="warning">Nhập +{String(r.suggested_qty)} {String(r.unit)}</Badge>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </Card>
      )}

      {/* TRANSFER MODAL */}
      <Modal open={transferOpen} onClose={() => setTransferOpen(false)} title="Lập phiếu chuyển kho nội bộ (Bước 1: Xuất gửi)" size="sm">
        <div className="space-y-3 text-xs">
          <div>
            <label className="font-semibold block mb-1">Từ kho</label>
            <Select value={fromWh} onChange={(e) => setFromWh(Number(e.target.value))}>
              {warehouses.map((w) => <option key={w.id} value={w.id}>{w.name}</option>)}
            </Select>
          </div>
          <div>
            <label className="font-semibold block mb-1">Đến kho</label>
            <Select value={toWh} onChange={(e) => setToWh(Number(e.target.value))}>
              {warehouses.map((w) => <option key={w.id} value={w.id}>{w.name}</option>)}
            </Select>
          </div>
          <div>
            <label className="font-semibold block mb-1">Sản phẩm</label>
            <Select value={trProdId} onChange={(e) => setTrProdId(Number(e.target.value))}>
              {(simpleProds?.items ?? []).map((p) => <option key={p.id} value={p.id}>{p.sku} — {p.name}</option>)}
            </Select>
          </div>
          <div>
            <label className="font-semibold block mb-1">Số lượng chuyển</label>
            <Input type="number" min={1} value={trQty} onChange={(e) => setTrQty(Math.max(1, Number(e.target.value) || 1))} />
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <Button variant="outline" onClick={() => setTransferOpen(false)}>Hủy</Button>
            <Button
              variant="primary"
              onClick={async () => {
                try {
                  await api.post('/api/inventory/transfers', { fromWarehouseId: fromWh, toWarehouseId: toWh, items: [{ productId: trProdId, qty: trQty }] });
                  setTransferOpen(false);
                  setTab('transfers');
                  refreshAll();
                  addToast({ type: 'success', title: 'Đã tạo phiếu chuyển kho (đang vận chuyển)' });
                } catch (err) {
                  addToast({ type: 'error', title: 'Lỗi chuyển kho', message: err instanceof Error ? err.message : String(err) });
                }
              }}
            >
              Xuất chuyển kho
            </Button>
          </div>
        </div>
      </Modal>

      {/* STOCK COUNT MODAL */}
      <Modal open={countOpen} onClose={() => setCountOpen(false)} title="Tạo phiếu kiểm kê tồn kho" size="sm">
        <div className="space-y-3 text-xs">
          <div>
            <label className="font-semibold block mb-1">Kho kiểm kê</label>
            <Select value={cntWh} onChange={(e) => setCntWh(Number(e.target.value))}>
              {warehouses.map((w) => <option key={w.id} value={w.id}>{w.name}</option>)}
            </Select>
          </div>
          <div>
            <label className="font-semibold block mb-1">Sản phẩm</label>
            <Select value={cntProdId} onChange={(e) => setCntProdId(Number(e.target.value))}>
              {(simpleProds?.items ?? []).map((p) => <option key={p.id} value={p.id}>{p.sku} — {p.name}</option>)}
            </Select>
          </div>
          <div>
            <label className="font-semibold block mb-1">Số lượng đếm thực tế (hàng đạt chuẩn)</label>
            <Input type="number" min={0} value={cntQty} onChange={(e) => setCntQty(Math.max(0, Number(e.target.value) || 0))} />
          </div>
          <div>
            <label className="font-semibold block mb-1">Ghi chú / Lý do chênh lệch</label>
            <Input value={cntReason} onChange={(e) => setCntReason(e.target.value)} placeholder="Kiểm kê định kỳ cuối tháng" />
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <Button variant="outline" onClick={() => setCountOpen(false)}>Hủy</Button>
            <Button
              variant="primary"
              onClick={async () => {
                await api.post('/api/inventory/counts', {
                  warehouseId: cntWh,
                  notes: cntReason,
                  items: [{ productId: cntProdId, bucket: 'sellable', countedQty: cntQty, reason: cntReason }],
                });
                setCountOpen(false);
                setTab('counts');
                refreshAll();
                addToast({ type: 'success', title: 'Đã lập phiếu kiểm kho chờ duyệt cân bằng' });
              }}
            >
              Lập phiếu kiểm kê
            </Button>
          </div>
        </div>
      </Modal>

      {/* WRITEOFF / BREAKAGE MODAL */}
      <Modal open={writeoffOpen} onClose={() => setWriteoffOpen(false)} title="Lập phiếu hủy hàng / Sứ nứt vỡ" size="sm">
        <div className="space-y-3 text-xs">
          <div>
            <label className="font-semibold block mb-1">Kho</label>
            <Select value={woWh} onChange={(e) => setWoWh(Number(e.target.value))}>
              {warehouses.map((w) => <option key={w.id} value={w.id}>{w.name}</option>)}
            </Select>
          </div>
          <div>
            <label className="font-semibold block mb-1">Sản phẩm</label>
            <Select value={woProdId} onChange={(e) => setWoProdId(Number(e.target.value))}>
              {(simpleProds?.items ?? []).map((p) => <option key={p.id} value={p.id}>{p.sku} — {p.name}</option>)}
            </Select>
          </div>
          <div className="grid grid-cols-2 gap-2">
            <div>
              <label className="font-semibold block mb-1">Phân khu tồn</label>
              <Select value={woBucket} onChange={(e) => setWoBucket(e.target.value as typeof woBucket)}>
                <option value="defective">Hàng lỗi</option>
                <option value="sellable">Hàng đạt chuẩn</option>
                <option value="display">Hàng trưng bày</option>
                <option value="inspection">Chờ kiểm tra</option>
              </Select>
            </div>
            <div>
              <label className="font-semibold block mb-1">Số lượng hủy</label>
              <Input type="number" min={1} value={woQty} onChange={(e) => setWoQty(Math.max(1, Number(e.target.value) || 1))} />
            </div>
          </div>
          <div>
            <label className="font-semibold block mb-1">Lý do (bắt buộc) *</label>
            <Input value={woReason} onChange={(e) => setWoReason(e.target.value)} />
          </div>
          <div>
            <label className="inline-flex items-center gap-1.5 px-3 py-2 rounded-md border border-border cursor-pointer hover:bg-surface-muted font-semibold">
              <Upload className="w-4 h-4" /> Đính kèm ảnh sứ nứt vỡ
              <input
                type="file"
                accept="image/*"
                className="hidden"
                onChange={async (e) => {
                  const f = e.target.files?.[0];
                  if (!f) return;
                  const res = await api.uploadFile(f, 'products');
                  setWoPhoto(res.relativeUrl);
                  addToast({ type: 'success', title: 'Đã lưu ảnh bằng chứng nứt vỡ' });
                }}
              />
            </label>
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <Button variant="outline" onClick={() => setWriteoffOpen(false)}>Hủy</Button>
            <Button
              variant="danger"
              onClick={async () => {
                try {
                  await api.post('/api/inventory/writeoffs', {
                    warehouseId: woWh,
                    writeoffType: 'breakage',
                    reason: woReason,
                    evidenceImage: woPhoto,
                    items: [{ productId: woProdId, bucket: woBucket, quantity: woQty }],
                  });
                  setWriteoffOpen(false);
                  setTab('counts');
                  refreshAll();
                  addToast({ type: 'success', title: 'Đã lập phiếu hủy hàng nứt vỡ & ghi thẻ kho' });
                } catch (err) {
                  addToast({ type: 'error', title: 'Lỗi xuất hủy', message: err instanceof Error ? err.message : String(err) });
                }
              }}
            >
              Xác nhận xuất hủy
            </Button>
          </div>
        </div>
      </Modal>
    </div>
  );
};
