import React, { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  AlertOctagon,
  ArrowLeftRight,
  CheckCircle2,
  ClipboardCheck,
  History,
  MapPin,
  PackageCheck,
  Plus,
  Printer,
  ShoppingBag,
  Trash2,
  Upload,
} from 'lucide-react';
import { api } from '@renderer/lib/api';
import { useAppStore } from '@renderer/store/appStore';
import { Badge, Button, Card, Input, Modal, Select, cn } from '@renderer/components/ui/Primitives';
import { buildLocationLabelHtml } from '@renderer/lib/print-templates';
import { formatDateTimeVN, formatVND } from '@shared/utils/vietnamese';

export const InventoryPage: React.FC = () => {
  const qc = useQueryClient();
  const { addToast, hasPermission, setActivePage, openPrintPreview } = useAppStore();

  const [tab, setTab] = useState<'balances' | 'movements' | 'transfers' | 'counts' | 'reorder' | 'locations'>('balances');
  const [warehouseId, setWarehouseId] = useState('');
  const [search, setSearch] = useState('');
  const [filter, setFilter] = useState('all');

  // Transfer modal
  const [transferOpen, setTransferOpen] = useState(false);
  const [fromWh, setFromWh] = useState(1);
  const [toWh, setToWh] = useState(2);
  const [trProdId, setTrProdId] = useState(1);
  const [trQty, setTrQty] = useState(1);

  // Receive Transfer with Discrepancy modal
  const [receivingTransfer, setReceivingTransfer] = useState<Record<string, unknown> | null>(null);
  const [recvTransferLines, setRecvTransferLines] = useState<
    Array<{ transferItemId: number; sku: string; name: string; qtySent: number; qtyReceived: number; note: string }>
  >([]);
  const [recvDiscrepancyNote, setRecvDiscrepancyNote] = useState('');

  // Multi-item Stock Count modal (with recount column)
  const [countOpen, setCountOpen] = useState(false);
  const [cntWh, setCntWh] = useState(1);
  const [cntReason, setCntReason] = useState('');
  const [cntItems, setCntItems] = useState<
    Array<{ productId: number; bucket: 'sellable' | 'display' | 'defective' | 'inspection'; countedQty: number; recountQty: string; reason: string }>
  >([{ productId: 1, bucket: 'sellable', countedQty: 0, recountQty: '', reason: '' }]);

  // Warehouse Rack/Shelf/Bin locations state
  const [locWhId, setLocWhId] = useState(1);
  const [locZone, setLocZone] = useState('SR');
  const [locAisle, setLocAisle] = useState('A01');
  const [locRack, setLocRack] = useState('K01');
  const [locBin, setLocBin] = useState('O01');
  const [locDesc, setLocDesc] = useState('');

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
  const { data: locations = [] } = useQuery({
    queryKey: ['warehouse-locations', locWhId],
    queryFn: () => api.get<Array<Record<string, unknown>>>(`/api/warehouses/${locWhId}/locations`),
    enabled: tab === 'locations',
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
            <Button
              variant="outline"
              size="sm"
              onClick={() => {
                const firstPid = simpleProds?.items[0]?.id || 1;
                setCntItems([{ productId: firstPid, bucket: 'sellable', countedQty: 0, recountQty: '', reason: '' }]);
                setCntReason('');
                setCountOpen(true);
              }}
            >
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
          { id: 'locations', label: 'Vị trí kệ & In tem', icon: MapPin },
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
                        onClick={() => {
                          const tItems = (t.items as Array<Record<string, unknown>>) || [];
                          setReceivingTransfer(t);
                          setRecvDiscrepancyNote('');
                          setRecvTransferLines(
                            tItems.map((i) => ({
                              transferItemId: Number(i.id),
                              sku: String(i.sku),
                              name: String(i.product_name),
                              qtySent: Number(i.qty_sent),
                              qtyReceived: Number(i.qty_sent),
                              note: '',
                            }))
                          );
                        }}
                      >
                        <CheckCircle2 className="w-4 h-4" /> Kiểm nhận hàng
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
                  <div key={String(sc.id)} className="py-3 space-y-1.5">
                    <div className="flex items-center justify-between gap-2">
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
                    {((sc.items as Array<Record<string, unknown>>) || []).length > 0 && (
                      <div className="pl-2 border-l-2 border-border space-y-0.5 text-[11px] text-ink-secondary">
                        {((sc.items as Array<Record<string, unknown>>) || []).map((it) => (
                          <div key={String(it.id)}>
                            <span className="font-mono font-semibold text-ink">{String(it.sku)}</span> — Sổ: {String(it.system_qty)} | Đếm 1: {String(it.counted_qty)}
                            {it.recount_qty !== null && it.recount_qty !== undefined && ` | Đếm lại: ${String(it.recount_qty)}`} | Lệch:{' '}
                            <strong className={Number(it.diff_qty) !== 0 ? 'text-danger' : 'text-success'}>
                              {Number(it.diff_qty) > 0 ? `+${it.diff_qty}` : String(it.diff_qty)}
                            </strong>
                          </div>
                        ))}
                      </div>
                    )}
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

      {tab === 'locations' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 text-xs">
          <Card className="lg:col-span-4 p-4 space-y-3 h-fit">
            <div className="text-sm font-bold text-ink">Khai báo vị trí Kệ / Dãy / Ô kho</div>
            <div>
              <label className="font-semibold block mb-1">Kho hàng</label>
              <Select value={locWhId} onChange={(e) => setLocWhId(Number(e.target.value))}>
                {warehouses.map((w) => <option key={w.id} value={w.id}>{w.name}</option>)}
              </Select>
            </div>
            <div className="grid grid-cols-2 gap-2">
              <div>
                <label className="font-semibold block mb-1">Khu vực (Zone)</label>
                <Input value={locZone} onChange={(e) => setLocZone(e.target.value.toUpperCase())} placeholder="SR / KH" />
              </div>
              <div>
                <label className="font-semibold block mb-1">Dãy (Aisle)</label>
                <Input value={locAisle} onChange={(e) => setLocAisle(e.target.value.toUpperCase())} placeholder="A01" />
              </div>
              <div>
                <label className="font-semibold block mb-1">Kệ (Rack)</label>
                <Input value={locRack} onChange={(e) => setLocRack(e.target.value.toUpperCase())} placeholder="K01" />
              </div>
              <div>
                <label className="font-semibold block mb-1">Ô (Bin)</label>
                <Input value={locBin} onChange={(e) => setLocBin(e.target.value.toUpperCase())} placeholder="O01" />
              </div>
            </div>
            <div className="p-2.5 rounded-lg bg-primary-50 border border-primary/20 flex items-center justify-between">
              <span className="text-ink-secondary">Mã vị trí tạo tự động:</span>
              <span className="font-mono font-bold text-primary text-sm">{`${locZone}-${locAisle}-${locRack}-${locBin}`}</span>
            </div>
            <div>
              <label className="font-semibold block mb-1">Mô tả vị trí</label>
              <Input value={locDesc} onChange={(e) => setLocDesc(e.target.value)} placeholder="VD: Khu bồn cầu 1 khối tầng 1" />
            </div>
            {hasPermission('inventory.manage') && (
              <Button
                variant="primary"
                className="w-full"
                onClick={async () => {
                  try {
                    const code = `${locZone}-${locAisle}-${locRack}-${locBin}`.toUpperCase();
                    await api.post(`/api/warehouses/${locWhId}/locations`, {
                      zone: locZone,
                      aisle: locAisle,
                      rack: locRack,
                      bin: locBin,
                      location_code: code,
                      description: locDesc,
                    });
                    setLocDesc('');
                    qc.invalidateQueries({ queryKey: ['warehouse-locations', locWhId] });
                    addToast({ type: 'success', title: `Đã thêm vị trí ${code}` });
                  } catch (err) {
                    addToast({ type: 'error', title: 'Không thể thêm vị trí', message: err instanceof Error ? err.message : String(err) });
                  }
                }}
              >
                <Plus className="w-4 h-4" /> Thêm vị trí kệ
              </Button>
            )}
          </Card>

          <Card className="lg:col-span-8 overflow-hidden">
            <div className="p-3.5 border-b border-border flex items-center justify-between">
              <div className="font-bold text-sm text-ink">
                Danh sách vị trí ({locations.length}) — {warehouses.find((w) => w.id === locWhId)?.name || ''}
              </div>
              {locations.length > 0 && (
                <Button
                  size="sm"
                  variant="primary"
                  onClick={() => {
                    const whName = warehouses.find((w) => w.id === locWhId)?.name || 'Kho';
                    const html = buildLocationLabelHtml(
                      locations.map((l) => ({
                        location_code: String(l.location_code),
                        warehouse_name: whName,
                        zone: String(l.zone),
                        aisle: String(l.aisle),
                        rack: String(l.rack),
                        bin: String(l.bin),
                        description: String(l.description || ''),
                      }))
                    );
                    openPrintPreview({
                      title: `In tem vị trí kệ (${locations.length} ô)`,
                      html,
                      pageSize: 'label',
                      defaultPdfName: `Tem-Vi-Tri-Kho-${locWhId}.pdf`,
                    });
                  }}
                >
                  <Printer className="w-4 h-4" /> In tất cả tem vị trí
                </Button>
              )}
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-left">
                <thead className="bg-surface-muted border-b border-border text-ink-secondary">
                  <tr>
                    <th className="p-3">Mã vị trí</th>
                    <th className="p-3">Khu / Dãy / Kệ / Ô</th>
                    <th className="p-3">Mô tả</th>
                    <th className="p-3 text-right">In tem</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border">
                  {locations.length === 0 ? (
                    <tr><td colSpan={4} className="p-8 text-center text-ink-secondary">Chưa khai báo vị trí kệ cho kho này.</td></tr>
                  ) : (
                    locations.map((l) => (
                      <tr key={String(l.id)} className="hover:bg-surface-muted/50">
                        <td className="p-3 font-mono font-bold text-primary">{String(l.location_code)}</td>
                        <td className="p-3">{String(l.zone)} / {String(l.aisle)} / {String(l.rack)} / {String(l.bin)}</td>
                        <td className="p-3 text-ink-secondary">{String(l.description || '—')}</td>
                        <td className="p-3 text-right">
                          <Button
                            size="sm"
                            variant="outline"
                            onClick={() => {
                              const whName = warehouses.find((w) => w.id === locWhId)?.name || 'Kho';
                              const html = buildLocationLabelHtml([
                                {
                                  location_code: String(l.location_code),
                                  warehouse_name: whName,
                                  zone: String(l.zone),
                                  aisle: String(l.aisle),
                                  rack: String(l.rack),
                                  bin: String(l.bin),
                                  description: String(l.description || ''),
                                },
                              ]);
                              openPrintPreview({
                                title: `In tem vị trí ${String(l.location_code)}`,
                                html,
                                pageSize: 'label',
                                defaultPdfName: `Tem-${String(l.location_code)}.pdf`,
                              });
                            }}
                          >
                            <Printer className="w-3.5 h-3.5" /> In tem
                          </Button>
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </Card>
        </div>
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

      {/* RECEIVE TRANSFER WITH DISCREPANCY MODAL */}
      <Modal
        open={Boolean(receivingTransfer)}
        onClose={() => setReceivingTransfer(null)}
        title={`Kiểm nhận phiếu chuyển kho — ${String(receivingTransfer?.code || '')}`}
        subtitle="Nhập số lượng thực nhận từng mã; nếu chênh lệch do nứt vỡ hoặc thiếu, phiếu sẽ tự đánh dấu chênh lệch."
        size="lg"
      >
        <div className="space-y-4 text-xs">
          <div className="border border-border rounded-lg overflow-hidden">
            <table className="w-full text-left">
              <thead className="bg-surface-muted border-b border-border text-ink-secondary">
                <tr>
                  <th className="p-2.5">Sản phẩm</th>
                  <th className="p-2.5 text-center">SL xuất gửi</th>
                  <th className="p-2.5 text-center">SL thực nhận</th>
                  <th className="p-2.5 text-center">Chênh lệch</th>
                  <th className="p-2.5">Ghi chú dòng hàng</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {recvTransferLines.map((l, idx) => {
                  const diff = l.qtyReceived - l.qtySent;
                  return (
                    <tr key={l.transferItemId} className={cn(diff !== 0 && 'bg-warning-soft/40')}>
                      <td className="p-2.5 font-semibold">{l.sku} — {l.name}</td>
                      <td className="p-2.5 text-center tabular-nums font-bold">{l.qtySent}</td>
                      <td className="p-2.5 text-center">
                        <Input
                          type="number"
                          min={0}
                          value={l.qtyReceived}
                          onChange={(e) => {
                            const next = [...recvTransferLines];
                            next[idx] = { ...next[idx], qtyReceived: Math.max(0, Number(e.target.value) || 0) };
                            setRecvTransferLines(next);
                          }}
                          className="w-20 h-8 text-center mx-auto font-bold"
                        />
                      </td>
                      <td className={cn('p-2.5 text-center tabular-nums font-bold', diff !== 0 ? 'text-danger' : 'text-success')}>
                        {diff > 0 ? `+${diff}` : diff}
                      </td>
                      <td className="p-2.5">
                        <Input
                          value={l.note}
                          onChange={(e) => {
                            const next = [...recvTransferLines];
                            next[idx] = { ...next[idx], note: e.target.value };
                            setRecvTransferLines(next);
                          }}
                          placeholder="VD: Vỡ 1 nắp sứ khi vận chuyển"
                          className="h-8"
                        />
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          <div>
            <label className="font-semibold block mb-1">Ghi chú tổng thể / biên bản chênh lệch (nếu có)</label>
            <Input value={recvDiscrepancyNote} onChange={(e) => setRecvDiscrepancyNote(e.target.value)} placeholder="Ghi nhận nguyên nhân chênh lệch vận chuyển..." />
          </div>
          <div className="flex justify-end gap-2">
            <Button variant="outline" onClick={() => setReceivingTransfer(null)}>Hủy</Button>
            <Button
              variant="success"
              onClick={async () => {
                if (!receivingTransfer) return;
                const res = await api.post<{ status: string }>(`/api/inventory/transfers/${receivingTransfer.id}/receive`, {
                  discrepancyNote: recvDiscrepancyNote,
                  items: recvTransferLines.map((l) => ({
                    transferItemId: l.transferItemId,
                    qtyReceived: l.qtyReceived,
                    note: l.note,
                  })),
                });
                setReceivingTransfer(null);
                refreshAll();
                addToast({
                  type: res.status === 'discrepancy' ? 'warning' : 'success',
                  title: res.status === 'discrepancy' ? 'Đã nhận hàng & ghi nhận chênh lệch vận chuyển' : 'Đã xác nhận nhận đủ hàng chuyển kho',
                });
              }}
            >
              Xác nhận hoàn tất kiểm nhận
            </Button>
          </div>
        </div>
      </Modal>

      {/* MULTI-ITEM STOCK COUNT MODAL (WITH RECOUNT) */}
      <Modal open={countOpen} onClose={() => setCountOpen(false)} title="Tạo phiếu kiểm kê tồn kho (Đa sản phẩm & Đếm lại)" size="xl">
        <div className="space-y-4 text-xs">
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            <div>
              <label className="font-semibold block mb-1">Kho kiểm kê</label>
              <Select value={cntWh} onChange={(e) => setCntWh(Number(e.target.value))}>
                {warehouses.map((w) => <option key={w.id} value={w.id}>{w.name}</option>)}
              </Select>
            </div>
            <div>
              <label className="font-semibold block mb-1">Ghi chú đợt kiểm kê</label>
              <Input value={cntReason} onChange={(e) => setCntReason(e.target.value)} placeholder="Kiểm kê định kỳ cuối tháng / theo kệ..." />
            </div>
          </div>

          <div className="flex items-center justify-between">
            <span className="font-bold text-ink">Danh sách mặt hàng kiểm đếm ({cntItems.length})</span>
            <Button
              size="sm"
              variant="outline"
              onClick={() => {
                const firstPid = simpleProds?.items[0]?.id || 1;
                setCntItems((prev) => [...prev, { productId: firstPid, bucket: 'sellable', countedQty: 0, recountQty: '', reason: '' }]);
              }}
            >
              <Plus className="w-3.5 h-3.5" /> Thêm mã hàng kiểm đếm
            </Button>
          </div>

          <div className="border border-border rounded-lg overflow-hidden max-h-72 overflow-y-auto">
            <table className="w-full text-left">
              <thead className="bg-surface-muted border-b border-border text-ink-secondary sticky top-0">
                <tr>
                  <th className="p-2">Sản phẩm</th>
                  <th className="p-2 w-32">Phân khu</th>
                  <th className="p-2 w-24 text-center">Đếm lần 1</th>
                  <th className="p-2 w-24 text-center">Đếm lại (nếu lệch)</th>
                  <th className="p-2">Lý do</th>
                  <th className="p-2 w-10"></th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {cntItems.map((row, idx) => (
                  <tr key={idx}>
                    <td className="p-2">
                      <Select
                        value={row.productId}
                        onChange={(e) => {
                          const next = [...cntItems];
                          next[idx] = { ...next[idx], productId: Number(e.target.value) };
                          setCntItems(next);
                        }}
                        className="h-8 text-xs"
                      >
                        {(simpleProds?.items ?? []).map((p) => <option key={p.id} value={p.id}>{p.sku} — {p.name}</option>)}
                      </Select>
                    </td>
                    <td className="p-2">
                      <Select
                        value={row.bucket}
                        onChange={(e) => {
                          const next = [...cntItems];
                          next[idx] = { ...next[idx], bucket: e.target.value as typeof row.bucket };
                          setCntItems(next);
                        }}
                        className="h-8 text-xs"
                      >
                        <option value="sellable">Đạt chuẩn</option>
                        <option value="display">Trưng bày</option>
                        <option value="defective">Hàng lỗi</option>
                        <option value="inspection">Chờ KT</option>
                      </Select>
                    </td>
                    <td className="p-2">
                      <Input
                        type="number"
                        min={0}
                        value={row.countedQty}
                        onChange={(e) => {
                          const next = [...cntItems];
                          next[idx] = { ...next[idx], countedQty: Math.max(0, Number(e.target.value) || 0) };
                          setCntItems(next);
                        }}
                        className="h-8 text-center font-bold"
                      />
                    </td>
                    <td className="p-2">
                      <Input
                        type="number"
                        min={0}
                        value={row.recountQty}
                        onChange={(e) => {
                          const next = [...cntItems];
                          next[idx] = { ...next[idx], recountQty: e.target.value };
                          setCntItems(next);
                        }}
                        placeholder="Trống"
                        className="h-8 text-center border-amber-300"
                      />
                    </td>
                    <td className="p-2">
                      <Input
                        value={row.reason}
                        onChange={(e) => {
                          const next = [...cntItems];
                          next[idx] = { ...next[idx], reason: e.target.value };
                          setCntItems(next);
                        }}
                        placeholder="Ghi chú chênh lệch"
                        className="h-8"
                      />
                    </td>
                    <td className="p-2 text-right">
                      {cntItems.length > 1 && (
                        <button
                          onClick={() => setCntItems((prev) => prev.filter((_, i) => i !== idx))}
                          className="text-danger hover:opacity-80"
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <div className="flex justify-end gap-2 pt-2">
            <Button variant="outline" onClick={() => setCountOpen(false)}>Hủy</Button>
            <Button
              variant="primary"
              disabled={cntItems.length === 0}
              onClick={async () => {
                await api.post('/api/inventory/counts', {
                  warehouseId: cntWh,
                  notes: cntReason,
                  items: cntItems.map((it) => ({
                    productId: it.productId,
                    bucket: it.bucket,
                    countedQty: it.countedQty,
                    recountQty: it.recountQty.trim() !== '' ? Math.max(0, Number(it.recountQty) || 0) : undefined,
                    reason: it.reason || cntReason,
                  })),
                });
                setCountOpen(false);
                setTab('counts');
                refreshAll();
                addToast({ type: 'success', title: `Đã lập phiếu kiểm kho (${cntItems.length} mã) chờ duyệt cân bằng` });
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
