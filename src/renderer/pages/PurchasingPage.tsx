import React, { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { PackagePlus, Plus, Trash2, Truck } from 'lucide-react';
import { api } from '@renderer/lib/api';
import { useAppStore } from '@renderer/store/appStore';
import { Badge, Button, Card, Input, Modal, Select } from '@renderer/components/ui/Primitives';
import { formatDateVN, formatVND, toIntVND } from '@shared/utils/vietnamese';

export const PurchasingPage: React.FC = () => {
  const qc = useQueryClient();
  const { addToast, hasPermission } = useAppStore();
  const canManage = hasPermission('purchasing.manage');

  const [createOpen, setCreateOpen] = useState(false);
  const [supplierId, setSupplierId] = useState<number>(1);
  const [warehouseId, setWarehouseId] = useState<number>(1);
  const [expectedDate, setExpectedDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [freightCost, setFreightCost] = useState(0);
  const [advancePaid, setAdvancePaid] = useState(0);
  const [breakageTerms, setBreakageTerms] = useState('Đổi mới 100% sứ nứt vỡ khi kiểm nhận');
  const [poItems, setPoItems] = useState<Array<{ productId: number; qtyOrdered: number; unitPrice: number }>>([]);

  // Receive batch modal
  const [receivePo, setReceivePo] = useState<Record<string, unknown> | null>(null);
  const [recvInvoiceNo, setRecvInvoiceNo] = useState('');
  const [recvFreight, setRecvFreight] = useState(0);
  const [recvDiscount, setRecvDiscount] = useState(0);
  const [recvPaidNow, setRecvPaidNow] = useState(0);
  const [recvLines, setRecvLines] = useState<Array<{ poiId: number; name: string; remaining: number; qtyGood: number; qtyDefective: number; unitPrice: number; claimNote: string }>>([]);

  const { data: pos = [] } = useQuery({
    queryKey: ['purchase-orders'],
    queryFn: () => api.get<Array<Record<string, unknown>>>('/api/purchase-orders'),
  });
  const { data: suppliers = [] } = useQuery({
    queryKey: ['suppliers'],
    queryFn: () => api.get<Array<{ id: number; name: string }>>('/api/suppliers'),
  });
  const { data: warehouses = [] } = useQuery({
    queryKey: ['warehouses'],
    queryFn: () => api.get<Array<{ id: number; name: string }>>('/api/warehouses'),
  });
  const { data: prodRes } = useQuery({
    queryKey: ['po-products'],
    queryFn: () => api.get<{ items: Array<{ id: number; sku: string; name: string; purchase_price?: number; cost_price?: number }> }>('/api/products?limit=200'),
  });
  const products = prodRes?.items ?? [];

  const openReceiveModal = (po: Record<string, unknown>) => {
    const items = (po.items as Array<Record<string, unknown>>) || [];
    setReceivePo(po);
    setRecvInvoiceNo('');
    setRecvFreight(0);
    setRecvDiscount(0);
    setRecvPaidNow(0);
    setRecvLines(
      items
        .map((i) => {
          const rem = Math.max(0, Number(i.qty_ordered) - Number(i.qty_received_good) - Number(i.qty_received_defective));
          return {
            poiId: Number(i.id),
            name: `${String(i.sku)} — ${String(i.product_name)}`,
            remaining: rem,
            qtyGood: rem,
            qtyDefective: 0,
            unitPrice: Number(i.unit_price),
            claimNote: '',
          };
        })
        .filter((l) => l.remaining > 0)
    );
  };

  return (
    <div className="p-5 space-y-4 max-w-[1680px] mx-auto">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold text-ink">Nhập hàng & Đơn đặt mua nhà cung cấp</h1>
          <p className="text-xs text-ink-secondary">
            Nhận hàng từng đợt • Tách hàng đạt chuẩn & cách ly hàng vỡ/lỗi • Phân bổ cước nhập theo giá trị • Tính giá vốn bình quân di động
          </p>
        </div>
        {canManage && (
          <Button
            variant="primary"
            onClick={() => {
              setSupplierId(suppliers[0]?.id || 1);
              setWarehouseId(warehouses[0]?.id || 1);
              setPoItems(products[0] ? [{ productId: products[0].id, qtyOrdered: 5, unitPrice: products[0].cost_price || 1000000 }] : []);
              setCreateOpen(true);
            }}
          >
            <Plus className="w-4 h-4" /> Tạo đơn đặt mua (PO)
          </Button>
        )}
      </div>

      <Card className="overflow-x-auto">
        <table className="w-full text-xs text-left">
          <thead className="bg-surface-muted border-b border-border text-ink-secondary">
            <tr>
              <th className="p-3">Mã đơn mua</th>
              <th className="p-3">Nhà cung cấp & Kho nhận</th>
              <th className="p-3">Ngày hẹn giao</th>
              <th className="p-3 text-right">Tổng tiền</th>
              <th className="p-3 text-right">Đã thanh toán / Ứng</th>
              <th className="p-3">Trạng thái</th>
              <th className="p-3 text-right">Thao tác</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-border">
            {pos.length === 0 ? (
              <tr><td colSpan={7} className="p-10 text-center text-ink-secondary">Chưa có đơn đặt mua nhà cung cấp nào.</td></tr>
            ) : (
              pos.map((po) => (
                <tr key={String(po.id)} className="hover:bg-surface-muted/50">
                  <td className="p-3 font-mono font-bold text-primary">{String(po.code)}</td>
                  <td className="p-3">
                    <div className="font-bold text-ink">{String(po.supplier_name)}</div>
                    <div className="text-[11px] text-ink-secondary">Kho: {String(po.warehouse_name)}</div>
                  </td>
                  <td className="p-3 tabular-nums">{formatDateVN(String(po.expected_date || ''))}</td>
                  <td className="p-3 text-right tabular-nums font-bold">{formatVND(Number(po.total_amount))}</td>
                  <td className="p-3 text-right tabular-nums">{formatVND(Number(po.paid_amount))}</td>
                  <td className="p-3">
                    <Badge tone={po.status === 'received' ? 'success' : po.status === 'partial_received' ? 'warning' : 'primary'}>
                      {String(po.status)}
                    </Badge>
                  </td>
                  <td className="p-3 text-right">
                    {canManage && po.status !== 'received' && po.status !== 'cancelled' && (
                      <Button size="sm" variant="success" onClick={() => openReceiveModal(po)}>
                        <Truck className="w-4 h-4" /> Nhận hàng / Nhập kho
                      </Button>
                    )}
                  </td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </Card>

      {/* CREATE PO MODAL */}
      <Modal open={createOpen} onClose={() => setCreateOpen(false)} title="Tạo đơn đặt mua nhà cung cấp (PO)" size="lg">
        <div className="space-y-4 text-xs">
          <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
            <div>
              <label className="font-semibold block mb-1">Nhà cung cấp *</label>
              <Select value={supplierId} onChange={(e) => setSupplierId(Number(e.target.value))}>
                {suppliers.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
              </Select>
            </div>
            <div>
              <label className="font-semibold block mb-1">Kho nhập *</label>
              <Select value={warehouseId} onChange={(e) => setWarehouseId(Number(e.target.value))}>
                {warehouses.map((w) => <option key={w.id} value={w.id}>{w.name}</option>)}
              </Select>
            </div>
            <div>
              <label className="font-semibold block mb-1">Ngày hẹn giao</label>
              <Input type="date" value={expectedDate} onChange={(e) => setExpectedDate(e.target.value)} />
            </div>
            <div>
              <label className="font-semibold block mb-1">Cước vận chuyển dự kiến</label>
              <Input type="number" value={freightCost} onChange={(e) => setFreightCost(toIntVND(e.target.value))} />
            </div>
            <div>
              <label className="font-semibold block mb-1">Tiền ứng trước NCC</label>
              <Input type="number" value={advancePaid} onChange={(e) => setAdvancePaid(toIntVND(e.target.value))} />
            </div>
            <div>
              <label className="font-semibold block mb-1">Điều kiện đổi vỡ sứ</label>
              <Input value={breakageTerms} onChange={(e) => setBreakageTerms(e.target.value)} />
            </div>
          </div>

          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <span className="font-bold">Danh sách sản phẩm đặt mua</span>
              <Button
                size="sm"
                variant="outline"
                onClick={() =>
                  products[0] &&
                  setPoItems((prev) => [...prev, { productId: products[0].id, qtyOrdered: 1, unitPrice: products[0].cost_price || 0 }])
                }
              >
                + Thêm dòng hàng
              </Button>
            </div>
            {poItems.map((line, idx) => (
              <div key={idx} className="grid grid-cols-12 gap-2 items-center">
                <div className="col-span-6">
                  <Select
                    value={line.productId}
                    onChange={(e) => {
                      const pid = Number(e.target.value);
                      const prod = products.find((p) => p.id === pid);
                      const next = [...poItems];
                      next[idx] = { ...next[idx], productId: pid, unitPrice: prod?.cost_price || next[idx].unitPrice };
                      setPoItems(next);
                    }}
                  >
                    {products.map((p) => <option key={p.id} value={p.id}>{p.sku} — {p.name}</option>)}
                  </Select>
                </div>
                <div className="col-span-2">
                  <Input
                    type="number"
                    min={1}
                    value={line.qtyOrdered}
                    onChange={(e) => {
                      const next = [...poItems];
                      next[idx] = { ...next[idx], qtyOrdered: Math.max(1, Number(e.target.value) || 1) };
                      setPoItems(next);
                    }}
                    placeholder="SL"
                  />
                </div>
                <div className="col-span-3">
                  <Input
                    type="number"
                    min={0}
                    value={line.unitPrice}
                    onChange={(e) => {
                      const next = [...poItems];
                      next[idx] = { ...next[idx], unitPrice: toIntVND(e.target.value) };
                      setPoItems(next);
                    }}
                    placeholder="Giá nhập"
                  />
                </div>
                <div className="col-span-1 text-right">
                  <button onClick={() => setPoItems((prev) => prev.filter((_, i) => i !== idx))} className="text-danger">
                    <Trash2 className="w-4 h-4" />
                  </button>
                </div>
              </div>
            ))}
          </div>

          <div className="flex justify-end gap-2 pt-3 border-t border-border">
            <Button variant="outline" onClick={() => setCreateOpen(false)}>Hủy</Button>
            <Button
              variant="primary"
              disabled={poItems.length === 0}
              onClick={async () => {
                await api.post('/api/purchase-orders', {
                  supplierId,
                  warehouseId,
                  expectedDate,
                  freightCost,
                  advancePaid,
                  breakageTerms,
                  autoApprove: true,
                  items: poItems,
                });
                setCreateOpen(false);
                qc.invalidateQueries({ queryKey: ['purchase-orders'] });
                addToast({ type: 'success', title: 'Đã tạo & duyệt đơn đặt mua (cập nhật hàng đang về)' });
              }}
            >
              <PackagePlus className="w-4 h-4" /> Duyệt đơn đặt mua
            </Button>
          </div>
        </div>
      </Modal>

      {/* RECEIVE BATCH MODAL */}
      <Modal
        open={Boolean(receivePo)}
        onClose={() => setReceivePo(null)}
        title={`Nhận hàng từng đợt — ${String(receivePo?.code || '')}`}
        subtitle="Phân bổ cước nhập theo giá trị, cập nhật bình quân di động giá vốn và tự cách ly hàng lỗi/nứt vỡ."
        size="lg"
      >
        <div className="space-y-4 text-xs">
          <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
            <div>
              <label className="font-semibold block mb-1">Số hóa đơn NCC</label>
              <Input value={recvInvoiceNo} onChange={(e) => setRecvInvoiceNo(e.target.value)} placeholder="HDNCC-..." />
            </div>
            <div>
              <label className="font-semibold block mb-1">Cước nhập (phân bổ giá trị)</label>
              <Input type="number" value={recvFreight} onChange={(e) => setRecvFreight(toIntVND(e.target.value))} />
            </div>
            <div>
              <label className="font-semibold block mb-1">Chiết khấu mua</label>
              <Input type="number" value={recvDiscount} onChange={(e) => setRecvDiscount(toIntVND(e.target.value))} />
            </div>
            <div>
              <label className="font-semibold block mb-1">Thanh toán ngay NCC</label>
              <Input type="number" value={recvPaidNow} onChange={(e) => setRecvPaidNow(toIntVND(e.target.value))} />
            </div>
          </div>

          <div className="border border-border rounded-lg overflow-hidden">
            <table className="w-full text-left">
              <thead className="bg-surface-muted border-b border-border">
                <tr>
                  <th className="p-2.5">Sản phẩm</th>
                  <th className="p-2.5 text-center">Còn lại</th>
                  <th className="p-2.5 text-center">Nhận đạt chuẩn</th>
                  <th className="p-2.5 text-center">Lỗi / Vỡ (cách ly)</th>
                  <th className="p-2.5">Ghi chú đổi bù</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {recvLines.map((l, idx) => (
                  <tr key={l.poiId}>
                    <td className="p-2.5 font-semibold">{l.name}</td>
                    <td className="p-2.5 text-center tabular-nums">{l.remaining}</td>
                    <td className="p-2.5 text-center">
                      <Input
                        type="number"
                        min={0}
                        max={l.remaining}
                        value={l.qtyGood}
                        onChange={(e) => {
                          const next = [...recvLines];
                          next[idx] = { ...next[idx], qtyGood: Math.max(0, Number(e.target.value) || 0) };
                          setRecvLines(next);
                        }}
                        className="w-20 h-8 text-center mx-auto"
                      />
                    </td>
                    <td className="p-2.5 text-center">
                      <Input
                        type="number"
                        min={0}
                        value={l.qtyDefective}
                        onChange={(e) => {
                          const next = [...recvLines];
                          next[idx] = { ...next[idx], qtyDefective: Math.max(0, Number(e.target.value) || 0) };
                          setRecvLines(next);
                        }}
                        className="w-20 h-8 text-center mx-auto border-red-300"
                      />
                    </td>
                    <td className="p-2.5">
                      <Input
                        value={l.claimNote}
                        onChange={(e) => {
                          const next = [...recvLines];
                          next[idx] = { ...next[idx], claimNote: e.target.value };
                          setRecvLines(next);
                        }}
                        placeholder="VD: Yêu cầu NCC bù 1 cái"
                        className="h-8"
                      />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <div className="flex justify-end gap-2">
            <Button variant="outline" onClick={() => setReceivePo(null)}>Hủy</Button>
            <Button
              variant="success"
              onClick={async () => {
                if (!receivePo) return;
                await api.post(`/api/purchase-orders/${receivePo.id}/receive`, {
                  supplierInvoiceNo: recvInvoiceNo,
                  freightCost: recvFreight,
                  discountAmount: recvDiscount,
                  paidNow: recvPaidNow,
                  items: recvLines.map((l) => ({
                    purchaseOrderItemId: l.poiId,
                    qtyGood: l.qtyGood,
                    qtyDefective: l.qtyDefective,
                    unitPrice: l.unitPrice,
                    defectClaimNote: l.claimNote,
                  })),
                });
                setReceivePo(null);
                qc.invalidateQueries({ queryKey: ['purchase-orders'] });
                qc.invalidateQueries({ queryKey: ['inv-balances'] });
                qc.invalidateQueries({ queryKey: ['products-page'] });
                addToast({ type: 'success', title: 'Đã nhập kho thành công & cập nhật giá vốn bình quân di động' });
              }}
            >
              Xác nhận nhập kho
            </Button>
          </div>
        </div>
      </Modal>
    </div>
  );
};
