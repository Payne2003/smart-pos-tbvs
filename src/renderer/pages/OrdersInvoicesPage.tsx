import React, { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  ArrowLeftRight,
  Ban,
  Eye,
  FileCheck2,
  Link2,
  Printer,
  RefreshCw,
  RotateCcw,
  Search,
  Truck,
  Wallet,
} from 'lucide-react';
import { api } from '@renderer/lib/api';
import { useAppStore } from '@renderer/store/appStore';
import { Badge, Button, Card, Input, ManagerApprovalModal, Modal, Select } from '@renderer/components/ui/Primitives';
import { buildReceiptHtml } from '@renderer/lib/print-templates';
import { calculateReturnSettlement } from '@shared/utils/returns';
import { formatDateTimeVN, formatVND, toIntVND } from '@shared/utils/vietnamese';

interface OrderDetailRes {
  order: Record<string, unknown>;
  items: Array<Record<string, unknown>>;
  deliveries: Array<Record<string, unknown>>;
  payments: Array<Record<string, unknown>>;
  installations: Array<Record<string, unknown>>;
  returns: Array<Record<string, unknown>>;
}

export const OrdersInvoicesPage: React.FC<{ mode: 'orders' | 'invoices' }> = ({ mode }) => {
  const qc = useQueryClient();
  const { settings, addToast, openPrintPreview, hasPermission } = useAppStore();
  const docType = mode === 'orders' ? 'sales_order' : 'pos_invoice';

  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState('');
  const [selectedId, setSelectedId] = useState<number | null>(null);

  // Batch delivery modal
  const [deliverOpen, setDeliverOpen] = useState(false);
  const [deliverQtys, setDeliverQtys] = useState<Record<number, number>>({});
  const [delConfirmInstall, setDelConfirmInstall] = useState(false);
  const [delCash, setDelCash] = useState(0);
  const [delBank, setDelBank] = useState(0);
  const [delBankConfirmed, setDelBankConfirmed] = useState(false);
  const [delDueDate, setDelDueDate] = useState('');

  // Return modal
  const [returnOpen, setReturnOpen] = useState(false);
  const [approvalOpen, setApprovalOpen] = useState(false);
  const [returnPending, setReturnPending] = useState(false);
  const [retQtys, setRetQtys] = useState<Record<number, number>>({});
  const [retConds, setRetConds] = useState<Record<number, 'sellable' | 'defective' | 'inspection'>>({});
  const [retMethod, setRetMethod] = useState<'cash' | 'bank_qr' | 'reduce_debt'>('cash');
  const [retReason, setRetReason] = useState('');

  // Void & E-Invoice modals
  const [voidOpen, setVoidOpen] = useState(false);
  const [voidReason, setVoidReason] = useState('');
  const [einvoiceOpen, setEinvoiceOpen] = useState(false);
  const [einvStatus, setEinvStatus] = useState<'not_issued' | 'pending' | 'issued' | 'error'>('issued');
  const [einvNo, setEinvNo] = useState('');
  const [einvLookup, setEinvLookup] = useState('');

  // Swap undelivered model modal (Mindmap 07)
  const [swapItem, setSwapItem] = useState<Record<string, unknown> | null>(null);
  const [swapNewProdId, setSwapNewProdId] = useState<number>(1);
  const [swapNewPrice, setSwapNewPrice] = useState<number>(0);
  const [swapReason, setSwapReason] = useState('');

  // Link undelivered item to Purchase Order modal (Mindmap 07)
  const [linkPoItem, setLinkPoItem] = useState<Record<string, unknown> | null>(null);
  const [selectedPoId, setSelectedPoId] = useState<number>(0);
  const [expectedArrivalDate, setExpectedArrivalDate] = useState('');

  // One-step Exchange with net price difference modal (Mindmap 08)
  const [exchangeOpen, setExchangeOpen] = useState(false);
  const [exApprovalOpen, setExApprovalOpen] = useState(false);
  const [exPending, setExPending] = useState(false);
  const [exRetQtys, setExRetQtys] = useState<Record<number, number>>({});
  const [exRetConds, setExRetConds] = useState<Record<number, 'sellable' | 'defective' | 'inspection'>>({});
  const [exNewProdId, setExNewProdId] = useState<number>(1);
  const [exNewQty, setExNewQty] = useState<number>(1);
  const [exNewPrice, setExNewPrice] = useState<number>(0);
  const [exReason, setExReason] = useState('');
  const [exCashDiff, setExCashDiff] = useState<number>(0);
  const [exBankDiff, setExBankDiff] = useState<number>(0);
  const [exBankOk, setExBankOk] = useState(false);
  const [exRefundMethod, setExRefundMethod] = useState<'cash' | 'bank_qr' | 'reduce_debt'>('cash');

  const params = new URLSearchParams({ docType, limit: '60' });
  if (search.trim()) params.set('search', search.trim());
  if (statusFilter) params.set('status', statusFilter);

  const { data: listRes } = useQuery({
    queryKey: ['sales-list', params.toString()],
    queryFn: () => api.get<{ items: Array<Record<string, unknown>>; total: number }>(`/api/sales/orders?${params.toString()}`),
  });
  const { data: detail, refetch: refetchDetail } = useQuery({
    queryKey: ['order-detail', selectedId],
    queryFn: () => api.get<OrderDetailRes>(`/api/sales/orders/${selectedId}`),
    enabled: Boolean(selectedId),
  });
  const { data: catalogProds } = useQuery({
    queryKey: ['orders-catalog-prods'],
    queryFn: () => api.get<{ items: Array<{ id: number; sku: string; name: string; retail_price: number }> }>('/api/products?limit=200'),
    enabled: Boolean(swapItem || exchangeOpen),
  });
  const { data: openPos = [] } = useQuery({
    queryKey: ['orders-open-pos'],
    queryFn: () => api.get<Array<{ id: number; code: string; supplier_name: string; expected_date: string; status: string }>>('/api/purchase-orders'),
    enabled: Boolean(linkPoItem),
  });

  const handleReprint = async (orderDetail: OrderDetailRes) => {
    if (!settings) return;
    const mark = await api.post<{ printCount: number; isReprint: boolean }>(
      `/api/sales/orders/${orderDetail.order.id}/mark-printed`
    );
    const html = buildReceiptHtml({
      settings,
      order: orderDetail.order,
      items: orderDetail.items,
      isReprint: mark.isReprint,
      width: settings.printer_receipt_width,
    });
    openPrintPreview({
      title: mark.isReprint
        ? `In lại phiếu ${String(orderDetail.order.code)} (Lần ${mark.printCount})`
        : `In phiếu ${String(orderDetail.order.code)}`,
      html,
      pageSize: settings.printer_receipt_width,
      defaultPdfName: `${String(orderDetail.order.code)}.pdf`,
    });
  };

  const openDeliveryModal = () => {
    if (!detail) return;
    const qMap: Record<number, number> = {};
    for (const i of detail.items) {
      const rem = Math.max(0, Number(i.qty_ordered) - Number(i.qty_delivered));
      if (rem > 0) qMap[Number(i.id)] = rem;
    }
    setDeliverQtys(qMap);
    setDelConfirmInstall(false);
    setDelCash(0);
    setDelBank(0);
    setDelBankConfirmed(false);
    setDeliverOpen(true);
  };

  const openReturnModal = () => {
    if (!detail) return;
    const qMap: Record<number, number> = {};
    const cMap: Record<number, 'sellable' | 'defective' | 'inspection'> = {};
    for (const i of detail.items) {
      qMap[Number(i.id)] = 0;
      cMap[Number(i.id)] = 'sellable';
    }
    setRetQtys(qMap);
    setRetConds(cMap);
    setRetMethod(Number(detail.order.debt_amount) > 0 ? 'reduce_debt' : 'cash');
    setRetReason('');
    setReturnOpen(true);
  };

  const refresh = () => {
    qc.invalidateQueries({ queryKey: ['sales-list'] });
    void refetchDetail();
  };

  const returnValue = detail?.items.reduce(
    (sum, item) => sum + Number(item.net_unit_price) * (retQtys[Number(item.id)] ?? 0), 0
  ) ?? 0;
  const { debtReduced: debtCredit, cashOrBankRefund: refund } = calculateReturnSettlement(
    returnValue, Number(detail?.order.debt_amount ?? 0), retMethod
  );
  const needsApproval = refund > 0 && !hasPermission('returns.approve_refund');

  const submitReturn = async (approval?: { username: string; secret: string; reason: string }) => {
    if (!detail || returnPending) return;
    setApprovalOpen(false);
    setReturnPending(true);
    try {
      const items = Object.entries(retQtys)
        .filter(([, q]) => q > 0)
        .map(([id, quantity]) => ({ orderItemId: Number(id), quantity, condition: retConds[Number(id)] || 'sellable' }));
      await api.post('/api/returns', {
        originalOrderId: Number(detail.order.id),
        returnType: 'return',
        refundMethod: retMethod,
        reason: approval && approval.reason.trim() ? `${retReason.trim()} — Duyệt: ${approval.reason.trim()}` : retReason.trim(),
        managerApproval: approval && { username: approval.username, secret: approval.secret },
        items,
      });
      setReturnOpen(false);
      refresh();
      addToast({ type: 'success', title: 'Đã xử lý trả hàng & nhập lại đúng phân khu kho' });
    } catch (err) {
      addToast({ type: 'error', title: 'Lỗi trả hàng', message: err instanceof Error ? err.message : String(err) });
    } finally {
      setReturnPending(false);
    }
  };

  return (
    <div className="p-5 space-y-4 max-w-[1680px] mx-auto">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold text-ink">
            {mode === 'orders' ? 'Quản lý Đơn đặt hàng & Đặt cọc' : 'Quản lý Hóa đơn bán hàng'}
          </h1>
          <p className="text-xs text-ink-secondary">
            {mode === 'orders'
              ? 'Tách trạng thái giao hàng, thu tiền, đặt cọc và lắp đặt • Hỗ trợ giao nhiều đợt & cấn cọc tự động'
              : 'Phân biệt rõ Phiếu bán hàng nội bộ & Hóa đơn điện tử • Hỗ trợ đổi trả, in lại có đánh dấu và hủy đảo chứng từ'}
          </p>
        </div>
      </div>

      <Card className="p-3 flex flex-wrap gap-2.5">
        <div className="relative flex-1 min-w-[240px]">
          <Search className="w-4 h-4 text-ink-secondary absolute left-3 top-1/2 -translate-y-1/2" />
          <Input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Tìm mã đơn, tên khách, SĐT, công trình..." className="pl-9" />
        </div>
        <Select value={statusFilter} onChange={(e) => setStatusFilter(e.target.value)} className="w-48">
          <option value="">Tất cả trạng thái</option>
          <option value="confirmed">Đã chốt / Đang giữ hàng</option>
          <option value="partial_delivered">Đã giao một phần</option>
          <option value="delivered">Đã giao đủ</option>
          <option value="completed">Hoàn thành</option>
          <option value="cancelled">Đã hủy (đảo GD)</option>
        </Select>
      </Card>

      <Card className="overflow-x-auto">
        <table className="w-full text-xs text-left">
          <thead className="bg-surface-muted border-b border-border text-ink-secondary">
            <tr>
              <th className="p-3">Mã phiếu / Ngày</th>
              <th className="p-3">Khách hàng / Công trình</th>
              <th className="p-3 text-right">Tổng tiền</th>
              <th className="p-3 text-right">Cọc / Đã thu</th>
              <th className="p-3 text-right">Còn nợ</th>
              <th className="p-3">Giao hàng</th>
              <th className="p-3">Trạng thái & HĐĐT</th>
              <th className="p-3 text-right">Xem</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-border">
            {(listRes?.items ?? []).length === 0 ? (
              <tr><td colSpan={8} className="p-10 text-center text-ink-secondary">Chưa có chứng từ nào trong danh sách.</td></tr>
            ) : (
              (listRes?.items ?? []).map((o) => (
                <tr key={String(o.id)} className="hover:bg-surface-muted/50 cursor-pointer" onClick={() => setSelectedId(Number(o.id))}>
                  <td className="p-3">
                    <div className="font-mono font-bold text-primary">{String(o.code)}</div>
                    <div className="text-[11px] text-ink-secondary">{formatDateTimeVN(String(o.created_at))}</div>
                  </td>
                  <td className="p-3">
                    <div className="font-bold text-ink">{String(o.customer_name || 'Khách lẻ')}</div>
                    <div className="text-[11px] text-ink-secondary">{String(o.customer_phone || '')} {o.project_name ? `• ${String(o.project_name)}` : ''}</div>
                  </td>
                  <td className="p-3 text-right font-bold tabular-nums">{formatVND(Number(o.grand_total))}</td>
                  <td className="p-3 text-right tabular-nums text-success font-semibold">
                    {formatVND(Number(o.paid_total))}
                    {Number(o.deposit_received) > 0 && (
                      <div className="text-[10px] text-ink-secondary">Cọc: {formatVND(Number(o.deposit_received))}</div>
                    )}
                  </td>
                  <td className="p-3 text-right tabular-nums font-bold text-danger">
                    {Number(o.debt_amount) > 0 ? formatVND(Number(o.debt_amount)) : '—'}
                  </td>
                  <td className="p-3">
                    <Badge tone={o.delivery_status === 'delivered' ? 'success' : o.delivery_status === 'partial' ? 'warning' : 'default'}>
                      {o.delivery_status === 'delivered' ? 'Đã giao đủ' : o.delivery_status === 'partial' ? 'Giao 1 phần' : 'Chưa giao'}
                    </Badge>
                  </td>
                  <td className="p-3 space-x-1">
                    <Badge tone={o.status === 'cancelled' ? 'danger' : o.status === 'completed' ? 'success' : 'primary'}>
                      {String(o.status)}
                    </Badge>
                    {o.einvoice_status === 'issued' && <Badge tone="success">HĐĐT</Badge>}
                  </td>
                  <td className="p-3 text-right">
                    <Button size="sm" variant="ghost" onClick={(e) => { e.stopPropagation(); setSelectedId(Number(o.id)); }}>
                      <Eye className="w-4 h-4" />
                    </Button>
                  </td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </Card>

      {/* ORDER / INVOICE FULL DETAIL MODAL */}
      <Modal
        open={Boolean(selectedId && detail)}
        onClose={() => setSelectedId(null)}
        title={`Chi tiết chứng từ ${String(detail?.order.code || '')}`}
        subtitle={`Loại: ${detail?.order.doc_category === 'einvoice_linked' ? 'Đã liên kết Hóa đơn điện tử' : 'Phiếu bán hàng nội bộ'} • Số lần in: ${String(detail?.order.print_count || 0)}`}
        size="xl"
      >
        {detail && (
          <div className="space-y-4 text-xs">
            {/* Action buttons */}
            <div className="flex flex-wrap gap-2 pb-3 border-b border-border">
              <Button size="sm" variant="outline" onClick={() => void handleReprint(detail)}>
                <Printer className="w-4 h-4" /> {Number(detail.order.print_count) > 0 ? 'In lại (Đánh dấu Bản in lại)' : 'In phiếu'}
              </Button>
              {detail.order.status !== 'cancelled' && detail.order.delivery_status !== 'delivered' && hasPermission('delivery.manage') && (
                <Button size="sm" variant="primary" onClick={openDeliveryModal}>
                  <Truck className="w-4 h-4" /> Xuất giao đợt mới
                </Button>
              )}
              {detail.order.status !== 'cancelled' && hasPermission('returns.manage') && (
                <>
                  <Button size="sm" variant="secondary" onClick={openReturnModal}>
                    <RotateCcw className="w-4 h-4" /> Trả hàng hoàn tiền
                  </Button>
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() => {
                      const qMap: Record<number, number> = {};
                      const cMap: Record<number, 'sellable' | 'defective' | 'inspection'> = {};
                      for (const i of detail.items) {
                        const maxRet = Math.max(0, Number(i.qty_delivered) - Number(i.qty_returned));
                        qMap[Number(i.id)] = maxRet > 0 && Object.values(qMap).every((v) => v === 0) ? 1 : 0;
                        cMap[Number(i.id)] = 'sellable';
                      }
                      setExRetQtys(qMap);
                      setExRetConds(cMap);
                      const firstProd = catalogProds?.items[0];
                      setExNewProdId(firstProd?.id || 1);
                      setExNewQty(1);
                      setExNewPrice(firstProd?.retail_price || 0);
                      setExReason('');
                      setExCashDiff(0);
                      setExBankDiff(0);
                      setExBankOk(false);
                      setExchangeOpen(true);
                    }}
                  >
                    <ArrowLeftRight className="w-4 h-4 text-primary" /> Đổi hàng bù chênh
                  </Button>
                </>
              )}
              <Button
                size="sm"
                variant="outline"
                onClick={() => {
                  setEinvStatus((detail.order.einvoice_status as typeof einvStatus) || 'not_issued');
                  setEinvNo(String(detail.order.einvoice_number || ''));
                  setEinvLookup(String(detail.order.einvoice_lookup_code || ''));
                  setEinvoiceOpen(true);
                }}
              >
                <FileCheck2 className="w-4 h-4" /> Hóa đơn điện tử
              </Button>
              {detail.order.status !== 'cancelled' && hasPermission('invoices.void') && (
                <Button size="sm" variant="danger" onClick={() => setVoidOpen(true)}>
                  <Ban className="w-4 h-4" /> Hủy / Đảo chứng từ
                </Button>
              )}
            </div>

            {/* Summary KPIs */}
            <div className="grid grid-cols-2 md:grid-cols-5 gap-2.5">
              <div className="p-3 rounded-lg bg-surface-muted border border-border">
                <div className="text-ink-secondary">Giá trị hợp đồng</div>
                <div className="text-sm font-bold tabular-nums">{formatVND(Number(detail.order.grand_total))}</div>
              </div>
              <div className="p-3 rounded-lg bg-surface-muted border border-border">
                <div className="text-ink-secondary">Tiền cọc (Đã cấn)</div>
                <div className="text-sm font-bold tabular-nums">
                  {formatVND(Number(detail.order.deposit_received))} ({formatVND(Number(detail.order.deposit_applied))})
                </div>
              </div>
              <div className="p-3 rounded-lg bg-success-soft">
                <div className="text-success">Tổng đã thu</div>
                <div className="text-sm font-bold text-success tabular-nums">{formatVND(Number(detail.order.paid_total))}</div>
              </div>
              <div className="p-3 rounded-lg bg-danger-soft">
                <div className="text-danger">Công nợ hàng đã giao</div>
                <div className="text-sm font-bold text-danger tabular-nums">{formatVND(Number(detail.order.debt_amount))}</div>
              </div>
              <div className="p-3 rounded-lg bg-surface-muted border border-border">
                <div className="text-ink-secondary">Công lắp / Vận chuyển</div>
                <div className="text-sm font-bold tabular-nums">
                  {formatVND(Number(detail.order.install_fee))} / {formatVND(Number(detail.order.shipping_fee))}
                </div>
              </div>
            </div>

            {/* Line Items Table */}
            <div className="border border-border rounded-lg overflow-hidden">
              <table className="w-full text-left">
                <thead className="bg-surface-muted border-b border-border">
                  <tr>
                    <th className="p-2.5">Sản phẩm / Phòng</th>
                    <th className="p-2.5 text-center">Đặt</th>
                    <th className="p-2.5 text-center">Đang giữ</th>
                    <th className="p-2.5 text-center">Đã giao</th>
                    <th className="p-2.5 text-center">Đã trả</th>
                    <th className="p-2.5 text-right">Đơn giá ròng</th>
                    <th className="p-2.5 text-right">Thành tiền</th>
                    <th className="p-2.5 text-right">Điều chỉnh chưa giao</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border">
                  {detail.items.map((i) => {
                    const undelivered = Math.max(0, Number(i.qty_ordered) - Number(i.qty_delivered));
                    return (
                      <tr key={String(i.id)}>
                        <td className="p-2.5">
                          <div className="font-bold">{String(i.product_name)}</div>
                          <div className="text-[11px] text-ink-secondary">
                            {String(i.product_sku)} • {String(i.room_name)}
                            {Boolean(i.linked_po_id) && (
                              <span className="ml-1.5 text-primary font-semibold">
                                • Đã gắn PO #{String(i.linked_po_id)} {i.expected_arrival_date ? `(Hẹn về: ${String(i.expected_arrival_date)})` : ''}
                              </span>
                            )}
                          </div>
                        </td>
                        <td className="p-2.5 text-center tabular-nums font-bold">{String(i.qty_ordered)}</td>
                        <td className="p-2.5 text-center tabular-nums text-amber-700 font-semibold">{String(i.qty_reserved)}</td>
                        <td className="p-2.5 text-center tabular-nums text-success font-semibold">{String(i.qty_delivered)}</td>
                        <td className="p-2.5 text-center tabular-nums text-danger">{String(i.qty_returned)}</td>
                        <td className="p-2.5 text-right tabular-nums">{formatVND(Number(i.net_unit_price))}</td>
                        <td className="p-2.5 text-right tabular-nums font-bold">{formatVND(Number(i.line_total))}</td>
                        <td className="p-2.5 text-right">
                          {detail.order.status !== 'cancelled' && hasPermission('orders.manage') && undelivered > 0 && (
                            <div className="inline-flex gap-1">
                              {Number(i.qty_delivered) === 0 && (
                                <Button
                                  size="sm"
                                  variant="ghost"
                                  title="Đổi sang mẫu khác (nhả giữ cũ, giữ mẫu mới)"
                                  onClick={() => {
                                    setSwapItem(i);
                                    setSwapNewProdId(Number(i.product_id));
                                    setSwapNewPrice(Number(i.unit_price));
                                    setSwapReason('');
                                  }}
                                >
                                  <RefreshCw className="w-3.5 h-3.5 text-primary" />
                                </Button>
                              )}
                              <Button
                                size="sm"
                                variant="ghost"
                                title="Liên kết đơn mua NCC cho hàng đang thiếu"
                                onClick={() => {
                                  setLinkPoItem(i);
                                  setSelectedPoId(Number(i.linked_po_id || 0));
                                  setExpectedArrivalDate(String(i.expected_arrival_date || new Date().toISOString().slice(0, 10)));
                                }}
                              >
                                <Link2 className="w-3.5 h-3.5 text-amber-600" />
                              </Button>
                            </div>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>

            {/* Delivery & Payment History */}
            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
              <div className="p-3 rounded-lg border border-border space-y-1.5">
                <div className="font-bold text-ink">Các đợt giao hàng ({detail.deliveries.length})</div>
                {detail.deliveries.length === 0 ? (
                  <div className="text-ink-secondary">Chưa xuất giao đợt nào.</div>
                ) : (
                  detail.deliveries.map((d) => (
                    <div key={String(d.id)} className="flex justify-between py-1 border-b border-border/60 last:border-0">
                      <span><strong>{String(d.code)}</strong> ({formatDateTimeVN(String(d.created_at))})</span>
                      <span className="tabular-nums">Hàng: {formatVND(Number(d.goods_value))} • Cấn cọc: {formatVND(Number(d.deposit_applied))}</span>
                    </div>
                  ))
                )}
              </div>
              <div className="p-3 rounded-lg border border-border space-y-1.5">
                <div className="font-bold text-ink">Lịch sử thanh toán ({detail.payments.length})</div>
                {detail.payments.length === 0 ? (
                  <div className="text-ink-secondary">Chưa phát sinh phiếu thu.</div>
                ) : (
                  detail.payments.map((p) => (
                    <div key={String(p.id)} className="flex justify-between py-1 border-b border-border/60 last:border-0">
                      <span><strong>{String(p.code)}</strong> ({String(p.payment_type)})</span>
                      <span className="font-bold text-success tabular-nums">{formatVND(Number(p.allocated_amount || p.amount))}</span>
                    </div>
                  ))
                )}
              </div>
            </div>
          </div>
        )}
      </Modal>

      {/* PARTIAL / FULL DELIVERY BATCH MODAL */}
      <Modal open={deliverOpen} onClose={() => setDeliverOpen(false)} title="Xuất giao hàng đợt mới & Cấn trừ cọc tự động" size="md">
        {detail && (
          <div className="space-y-4 text-xs">
            <div className="border border-border rounded-lg divide-y divide-border">
              {detail.items.map((i) => {
                const id = Number(i.id);
                const rem = Math.max(0, Number(i.qty_ordered) - Number(i.qty_delivered));
                if (rem <= 0) return null;
                return (
                  <div key={id} className="p-3 flex items-center justify-between gap-2">
                    <div>
                      <div className="font-bold">{String(i.product_name)}</div>
                      <div className="text-ink-secondary">Còn chưa giao: {rem} {String(i.unit)}</div>
                    </div>
                    <Input
                      type="number"
                      min={0}
                      max={rem}
                      value={deliverQtys[id] ?? 0}
                      onChange={(e) => setDeliverQtys((p) => ({ ...p, [id]: Math.min(rem, Math.max(0, Number(e.target.value) || 0)) }))}
                      className="w-24 text-center font-bold"
                    />
                  </div>
                );
              })}
            </div>

            {Number(detail.order.install_fee) > 0 && Number(detail.order.confirmed_service_total) < Number(detail.order.install_fee) && (
              <label className="flex items-center gap-2 p-3 rounded-lg bg-primary-50 font-semibold cursor-pointer">
                <input type="checkbox" checked={delConfirmInstall} onChange={(e) => setDelConfirmInstall(e.target.checked)} />
                <span>Xác nhận nghiệm thu & ghi nhận công lắp đặt ({formatVND(Number(detail.order.install_fee))}) trong đợt này</span>
              </label>
            )}

            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="font-semibold block mb-1">Thu tiền mặt khi giao (VND)</label>
                <Input type="number" value={delCash} onChange={(e) => setDelCash(toIntVND(e.target.value))} />
              </div>
              <div>
                <label className="font-semibold block mb-1">Khách chuyển khoản đợt này (VND)</label>
                <Input type="number" value={delBank} onChange={(e) => setDelBank(toIntVND(e.target.value))} />
              </div>
            </div>

            {delBank > 0 && (
              <label className="flex items-center gap-2 p-2.5 rounded-lg bg-warning-soft text-amber-900 font-semibold cursor-pointer">
                <input type="checkbox" checked={delBankConfirmed} onChange={(e) => setDelBankConfirmed(e.target.checked)} />
                <span>Xác nhận thủ công đã nhận chuyển khoản {formatVND(delBank)}</span>
              </label>
            )}

            <div>
              <label className="font-semibold block mb-1">Ngày hẹn trả phần công nợ còn lại (nếu ghi nợ)</label>
              <Input type="date" value={delDueDate} onChange={(e) => setDelDueDate(e.target.value)} />
            </div>

            <div className="flex justify-end gap-2">
              <Button variant="outline" onClick={() => setDeliverOpen(false)}>Hủy</Button>
              <Button
                variant="success"
                disabled={delBank > 0 && !delBankConfirmed}
                onClick={async () => {
                  try {
                    const sendItems = Object.entries(deliverQtys)
                      .filter(([, q]) => q > 0)
                      .map(([id, q]) => ({ orderItemId: Number(id), qtyToDeliver: q }));
                    await api.post('/api/deliveries/batch', {
                      orderId: Number(detail.order.id),
                      items: sendItems,
                      confirmInstallFee: delConfirmInstall,
                      cashAmount: delCash,
                      bankAmount: delBank,
                      bankConfirmed: delBankConfirmed,
                      dueDate: delDueDate || null,
                    });
                    setDeliverOpen(false);
                    refresh();
                    addToast({ type: 'success', title: 'Đã xuất giao đợt hàng, nhả giữ tồn & cấn cọc tự động' });
                  } catch (err) {
                    addToast({ type: 'error', title: 'Lỗi xuất giao hàng', message: err instanceof Error ? err.message : String(err) });
                  }
                }}
              >
                Xác nhận xuất giao
              </Button>
            </div>
          </div>
        )}
      </Modal>

      {/* RETURN MODAL */}
      <Modal open={returnOpen && !approvalOpen} onClose={() => !returnPending && setReturnOpen(false)} title="Lập phiếu trả hàng theo hóa đơn gốc" size="md">
        {detail && (
          <div className="space-y-4 text-xs">
            <div className="border border-border rounded-lg divide-y divide-border">
              {detail.items.map((i) => {
                const id = Number(i.id);
                const maxRet = Math.max(0, Number(i.qty_delivered) - Number(i.qty_returned));
                if (maxRet <= 0) return null;
                return (
                  <div key={id} className="p-3 flex items-center justify-between gap-2">
                    <div className="flex-1">
                      <div className="font-bold">{String(i.product_name)}</div>
                      <div className="text-ink-secondary">Tối đa trả: {maxRet} • Hoàn theo giá ròng: {formatVND(Number(i.net_unit_price))}</div>
                    </div>
                    <Select
                      value={retConds[id] || 'sellable'}
                      onChange={(e) => setRetConds((p) => ({ ...p, [id]: e.target.value as 'sellable' | 'defective' | 'inspection' }))}
                      className="w-36 h-8 text-xs"
                    >
                      <option value="sellable">Nguyên vẹn → Kho bán</option>
                      <option value="defective">Lỗi/vỡ → Kho lỗi</option>
                      <option value="inspection">Chờ kiểm tra</option>
                    </Select>
                    <Input
                      type="number"
                      min={0}
                      max={maxRet}
                      value={retQtys[id] ?? 0}
                      onChange={(e) => setRetQtys((p) => ({ ...p, [id]: Math.min(maxRet, Math.max(0, Number(e.target.value) || 0)) }))}
                      className="w-16 h-8 text-center font-bold"
                    />
                  </div>
                );
              })}
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="font-semibold block mb-1">Hình thức hoàn</label>
                <Select value={retMethod} onChange={(e) => setRetMethod(e.target.value as typeof retMethod)}>
                  <option value="cash">Hoàn tiền mặt</option>
                  <option value="bank_qr">Chuyển khoản hoàn</option>
                  <option value="reduce_debt">Giảm trừ công nợ đơn</option>
                </Select>
              </div>
              <div>
                <label className="font-semibold block mb-1">Lý do trả hàng *</label>
                <Input value={retReason} onChange={(e) => setRetReason(e.target.value)} placeholder="VD: Không vừa kích thước khoét đá" />
              </div>
            </div>

            <div className="font-semibold">
              Giảm nợ {formatVND(debtCredit)} · Hoàn {retMethod === 'bank_qr' ? 'chuyển khoản' : 'tiền mặt'} {formatVND(refund)}
            </div>
            <div className="flex justify-end gap-2">
              <Button variant="outline" disabled={returnPending} onClick={() => setReturnOpen(false)}>Hủy</Button>
              <Button
                variant="primary"
                disabled={returnPending || retReason.trim().length < 2 || !Object.values(retQtys).some(q => q > 0)}
                onClick={() => needsApproval ? setApprovalOpen(true) : void submitReturn()}
              >
                {needsApproval ? 'Yêu cầu duyệt hoàn tiền' : 'Xác nhận trả hàng'}
              </Button>
            </div>
          </div>
        )}
      </Modal>

      {approvalOpen && (
        <ManagerApprovalModal
          open
          onClose={() => setApprovalOpen(false)}
          title="Duyệt hoàn tiền trả hàng"
          description={retReason.trim()}
          details={[
            { label: 'Hóa đơn', value: String(detail?.order.code) },
            { label: 'Giảm công nợ', value: formatVND(debtCredit) },
            { label: retMethod === 'bank_qr' ? 'Hoàn chuyển khoản' : 'Hoàn tiền mặt', value: formatVND(refund) },
          ]}
          onConfirm={submitReturn}
        />
      )}

      {/* VOID ORDER MODAL */}
      <Modal open={voidOpen} onClose={() => setVoidOpen(false)} title="Hủy / Đảo chứng từ đã chốt" subtitle="Hệ thống không xóa vĩnh viễn chứng từ mà lập bút toán đảo hoàn kho & công nợ." size="sm">
        <div className="space-y-3 text-xs">
          <div>
            <label className="font-semibold block mb-1">Lý do hủy chứng từ (bắt buộc lưu nhật ký) *</label>
            <Input value={voidReason} onChange={(e) => setVoidReason(e.target.value)} placeholder="VD: Nhập nhầm mã khách hàng" />
          </div>
          <div className="flex justify-end gap-2">
            <Button variant="outline" onClick={() => setVoidOpen(false)}>Đóng</Button>
            <Button
              variant="danger"
              disabled={voidReason.trim().length < 2}
              onClick={async () => {
                if (!detail) return;
                await api.post(`/api/sales/orders/${detail.order.id}/void`, { reason: voidReason.trim() });
                setVoidOpen(false);
                refresh();
                addToast({ type: 'success', title: 'Đã hủy & đảo giao dịch an toàn' });
              }}
            >
              Xác nhận hủy chứng từ
            </Button>
          </div>
        </div>
      </Modal>

      {/* E-INVOICE METADATA MODAL */}
      <Modal open={einvoiceOpen} onClose={() => setEinvoiceOpen(false)} title="Theo dõi Hóa đơn điện tử hợp pháp" subtitle="Tách biệt hoàn toàn với Phiếu bán hàng nội bộ" size="sm">
        <div className="space-y-3 text-xs">
          <div>
            <label className="font-semibold block mb-1">Trạng thái phát hành HĐĐT</label>
            <Select value={einvStatus} onChange={(e) => setEinvStatus(e.target.value as typeof einvStatus)}>
              <option value="not_issued">Chưa xuất HĐĐT (Chỉ phiếu nội bộ)</option>
              <option value="pending">Đang chờ kế toán phát hành</option>
              <option value="issued">Đã phát hành HĐĐT hợp pháp</option>
              <option value="error">Lỗi phát hành — cần kiểm tra trước khi gửi lại</option>
            </Select>
          </div>
          <div>
            <label className="font-semibold block mb-1">Số hóa đơn điện tử</label>
            <Input value={einvNo} onChange={(e) => setEinvNo(e.target.value)} placeholder="VD: 00001234" />
          </div>
          <div>
            <label className="font-semibold block mb-1">Mã tra cứu cơ quan thuế / nhà cung cấp</label>
            <Input value={einvLookup} onChange={(e) => setEinvLookup(e.target.value)} placeholder="Mã tra cứu..." />
          </div>
          <div className="flex justify-end gap-2">
            <Button variant="outline" onClick={() => setEinvoiceOpen(false)}>Đóng</Button>
            <Button
              variant="primary"
              onClick={async () => {
                if (!detail) return;
                await api.put(`/api/sales/orders/${detail.order.id}/einvoice`, {
                  einvoice_status: einvStatus,
                  einvoice_number: einvNo,
                  einvoice_lookup_code: einvLookup,
                });
                setEinvoiceOpen(false);
                refresh();
                addToast({ type: 'success', title: 'Đã cập nhật thông tin Hóa đơn điện tử' });
              }}
            >
              Lưu thông tin HĐĐT
            </Button>
          </div>
        </div>
      </Modal>
      {/* SWAP UNDELIVERED ITEM MODEL MODAL */}
      <Modal
        open={Boolean(swapItem)}
        onClose={() => setSwapItem(null)}
        title={`Đổi mẫu chưa giao — ${String(swapItem?.product_name || '')}`}
        subtitle="Tự động nhả giữ tồn mẫu cũ, giữ tồn mẫu mới và cập nhật chênh lệch tổng đơn."
        size="md"
      >
        {detail && swapItem && (
          <div className="space-y-3 text-xs">
            <div>
              <label className="font-semibold block mb-1">Chọn mẫu sản phẩm thay thế *</label>
              <Select
                value={swapNewProdId}
                onChange={(e) => {
                  const pid = Number(e.target.value);
                  setSwapNewProdId(pid);
                  const found = (catalogProds?.items ?? []).find((p) => p.id === pid);
                  if (found) setSwapNewPrice(found.retail_price);
                }}
              >
                {(catalogProds?.items ?? []).map((p) => (
                  <option key={p.id} value={p.id}>{p.sku} — {p.name} ({formatVND(p.retail_price)})</option>
                ))}
              </Select>
            </div>
            <div>
              <label className="font-semibold block mb-1">Đơn giá mẫu mới (VND)</label>
              <Input type="number" value={swapNewPrice} onChange={(e) => setSwapNewPrice(toIntVND(e.target.value))} className="tabular-nums font-bold" />
            </div>
            <div>
              <label className="font-semibold block mb-1">Lý do đổi mẫu *</label>
              <Input value={swapReason} onChange={(e) => setSwapReason(e.target.value)} placeholder="VD: Chủ nhà đổi sang bồn cầu tâm xả 305mm" />
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <Button variant="outline" onClick={() => setSwapItem(null)}>Hủy</Button>
              <Button
                variant="primary"
                disabled={swapReason.trim().length < 2}
                onClick={async () => {
                  try {
                    await api.post(`/api/sales/orders/${detail.order.id}/swap-item`, {
                      orderItemId: Number(swapItem.id),
                      newProductId: swapNewProdId,
                      newUnitPrice: swapNewPrice,
                      reason: swapReason.trim(),
                    });
                    setSwapItem(null);
                    refresh();
                    addToast({ type: 'success', title: 'Đã đổi mẫu hàng, cập nhật tồn giữ & tổng đơn' });
                  } catch (err) {
                    addToast({ type: 'error', title: 'Lỗi đổi mẫu', message: err instanceof Error ? err.message : String(err) });
                  }
                }}
              >
                Xác nhận đổi mẫu
              </Button>
            </div>
          </div>
        )}
      </Modal>

      {/* LINK SHORT ITEM TO PURCHASE ORDER MODAL */}
      <Modal
        open={Boolean(linkPoItem)}
        onClose={() => setLinkPoItem(null)}
        title={`Liên kết đơn mua NCC — ${String(linkPoItem?.product_name || '')}`}
        size="sm"
      >
        {detail && linkPoItem && (
          <div className="space-y-3 text-xs">
            <div>
              <label className="font-semibold block mb-1">Chọn đơn đặt mua NCC (PO) *</label>
              <Select value={selectedPoId} onChange={(e) => setSelectedPoId(Number(e.target.value))}>
                <option value={0}>— Chọn đơn đặt mua —</option>
                {openPos.map((po) => (
                  <option key={po.id} value={po.id}>{po.code} — {po.supplier_name} ({po.status})</option>
                ))}
              </Select>
            </div>
            <div>
              <label className="font-semibold block mb-1">Ngày dự kiến hàng về kho</label>
              <Input type="date" value={expectedArrivalDate} onChange={(e) => setExpectedArrivalDate(e.target.value)} />
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <Button variant="outline" onClick={() => setLinkPoItem(null)}>Hủy</Button>
              <Button
                variant="primary"
                disabled={!selectedPoId}
                onClick={async () => {
                  try {
                    await api.post(`/api/sales/orders/${detail.order.id}/link-po`, {
                      orderItemId: Number(linkPoItem.id),
                      linkedPoId: selectedPoId,
                      expectedArrivalDate,
                    });
                    setLinkPoItem(null);
                    refresh();
                    addToast({ type: 'success', title: 'Đã gắn đơn mua NCC & ngày hàng dự kiến về' });
                  } catch (err) {
                    addToast({ type: 'error', title: 'Lỗi liên kết PO', message: err instanceof Error ? err.message : String(err) });
                  }
                }}
              >
                Lưu liên kết PO
              </Button>
            </div>
          </div>
        )}
      </Modal>

      {/* ONE-STEP EXCHANGE WITH PRICE DIFFERENCE MODAL */}
      {(() => {
        const returnCredit = detail?.items.reduce(
          (sum, i) => sum + (exRetQtys[Number(i.id)] || 0) * Number(i.net_unit_price || 0),
          0
        ) ?? 0;
        const newTotal = toIntVND(exNewPrice) * exNewQty;
        const netDiff = newTotal - returnCredit;
        const excessCredit = Math.max(0, returnCredit - newTotal);
        const { debtReduced: exDebtCredit, cashOrBankRefund: exCashRefund } = calculateReturnSettlement(
          excessCredit,
          Number(detail?.order.debt_amount ?? 0),
          exRefundMethod
        );
        const exNeedsApproval = exCashRefund > 0 && !hasPermission('returns.approve_refund');

        const submitExchange = async (approval?: { username: string; secret: string; reason: string }) => {
          if (!detail || exPending) return;
          setExApprovalOpen(false);
          setExPending(true);
          try {
            const returnItems = Object.entries(exRetQtys)
              .filter(([, q]) => q > 0)
              .map(([id, q]) => ({ orderItemId: Number(id), quantity: q, condition: exRetConds[Number(id)] || 'sellable' }));
            const res = await api.post<{ exchangeOrder: { code: string } }>('/api/returns/exchange', {
              originalOrderId: Number(detail.order.id),
              returnItems,
              newItems: [{ productId: exNewProdId, qty: exNewQty, unitPrice: exNewPrice }],
              reason: approval && approval.reason.trim() ? `${exReason.trim()} — Duyệt: ${approval.reason.trim()}` : exReason.trim(),
              cashPaidDiff: exCashDiff,
              bankPaidDiff: exBankDiff,
              bankConfirmed: exBankOk,
              excessRefundMethod: excessCredit > 0 ? exRefundMethod : undefined,
              managerApproval: approval && { username: approval.username, secret: approval.secret },
            });
            setExchangeOpen(false);
            refresh();
            addToast({ type: 'success', title: `Đã đổi hàng & lập hóa đơn ${res.exchangeOrder.code}` });
          } catch (err) {
            addToast({ type: 'error', title: 'Lỗi đổi hàng', message: err instanceof Error ? err.message : String(err) });
          } finally {
            setExPending(false);
          }
        };

        return (
          <>
            <Modal
              open={exchangeOpen && !exApprovalOpen}
              onClose={() => !exPending && setExchangeOpen(false)}
              title="Đổi hàng & Cấn trừ bù chênh lệch trong 1 bước"
              subtitle="Nhập lại sản phẩm trả về đúng phân khu kho và tạo hóa đơn đổi cấn trừ giá trị hàng trả."
              size="lg"
            >
              {detail && (
                <div className="space-y-4 text-xs">
                  <div>
                    <div className="font-bold mb-1.5">1. Chọn hàng khách trả lại:</div>
                    <div className="border border-border rounded-lg divide-y divide-border">
                      {detail.items.map((i) => {
                        const id = Number(i.id);
                        const maxRet = Math.max(0, Number(i.qty_delivered) - Number(i.qty_returned));
                        if (maxRet <= 0) return null;
                        return (
                          <div key={id} className="p-2.5 flex items-center justify-between gap-2">
                            <div className="flex-1">
                              <div className="font-semibold">{String(i.product_name)}</div>
                              <div className="text-ink-secondary">Tối đa: {maxRet} • Giá hoàn: {formatVND(Number(i.net_unit_price))}</div>
                            </div>
                            <Select
                              value={exRetConds[id] || 'sellable'}
                              onChange={(e) => setExRetConds((p) => ({ ...p, [id]: e.target.value as 'sellable' | 'defective' | 'inspection' }))}
                              className="w-36 h-8 text-xs"
                            >
                              <option value="sellable">Nguyên vẹn → Kho bán</option>
                              <option value="defective">Lỗi/vỡ → Kho lỗi</option>
                              <option value="inspection">Chờ kiểm tra</option>
                            </Select>
                            <Input
                              type="number"
                              min={0}
                              max={maxRet}
                              value={exRetQtys[id] ?? 0}
                              onChange={(e) => setExRetQtys((p) => ({ ...p, [id]: Math.min(maxRet, Math.max(0, Number(e.target.value) || 0)) }))}
                              className="w-16 h-8 text-center font-bold"
                            />
                          </div>
                        );
                      })}
                    </div>
                  </div>

                  <div className="p-3 rounded-lg bg-surface-muted border border-border space-y-2.5">
                    <div className="font-bold">2. Sản phẩm mới khách đổi sang:</div>
                    <div className="grid grid-cols-12 gap-2">
                      <div className="col-span-7">
                        <Select
                          value={exNewProdId}
                          onChange={(e) => {
                            const pid = Number(e.target.value);
                            setExNewProdId(pid);
                            const found = (catalogProds?.items ?? []).find((p) => p.id === pid);
                            if (found) setExNewPrice(found.retail_price);
                          }}
                        >
                          {(catalogProds?.items ?? []).map((p) => (
                            <option key={p.id} value={p.id}>{p.sku} — {p.name}</option>
                          ))}
                        </Select>
                      </div>
                      <div className="col-span-2">
                        <Input type="number" min={1} value={exNewQty} onChange={(e) => setExNewQty(Math.max(1, Number(e.target.value) || 1))} />
                      </div>
                      <div className="col-span-3">
                        <Input type="number" value={exNewPrice} onChange={(e) => setExNewPrice(toIntVND(e.target.value))} className="tabular-nums font-bold" />
                      </div>
                    </div>
                  </div>

                  <div className="grid grid-cols-3 gap-2.5 text-center">
                    <div className="p-2.5 rounded-lg bg-surface-muted border border-border">
                      <div className="text-ink-secondary">Giá trị hàng trả</div>
                      <div className="font-bold text-sm tabular-nums">{formatVND(returnCredit)}</div>
                    </div>
                    <div className="p-2.5 rounded-lg bg-surface-muted border border-border">
                      <div className="text-ink-secondary">Giá trị hàng mới</div>
                      <div className="font-bold text-sm tabular-nums">{formatVND(newTotal)}</div>
                    </div>
                    <div className="p-2.5 rounded-lg bg-primary-50 border border-primary/20">
                      <div className="text-primary">{netDiff >= 0 ? 'Khách bù thêm' : 'Chênh thừa hoàn khách'}</div>
                      <div className="font-bold text-sm text-primary tabular-nums">{formatVND(Math.abs(netDiff))}</div>
                    </div>
                  </div>

                  {netDiff > 0 && (
                    <div className="grid grid-cols-2 gap-3">
                      <div>
                        <label className="font-semibold block mb-1">Khách bù tiền mặt (VND)</label>
                        <Input type="number" value={exCashDiff} onChange={(e) => setExCashDiff(toIntVND(e.target.value))} />
                      </div>
                      <div>
                        <label className="font-semibold block mb-1">Khách bù chuyển khoản (VND)</label>
                        <Input type="number" value={exBankDiff} onChange={(e) => setExBankDiff(toIntVND(e.target.value))} />
                      </div>
                      {exBankDiff > 0 && (
                        <label className="col-span-2 flex items-center gap-2 p-2 rounded bg-warning-soft text-amber-900 font-semibold cursor-pointer">
                          <input type="checkbox" checked={exBankOk} onChange={(e) => setExBankOk(e.target.checked)} />
                          <span>Xác nhận thủ công đã nhận chuyển khoản {formatVND(exBankDiff)}</span>
                        </label>
                      )}
                    </div>
                  )}

                  {excessCredit > 0 && (
                    <div className="p-3 rounded-lg bg-warning-soft/50 border border-amber-200 space-y-2">
                      <div className="font-semibold text-amber-900">
                        Xử lý chênh thừa trả lại khách ({formatVND(excessCredit)}):
                      </div>
                      <Select
                        value={exRefundMethod}
                        onChange={(e) => setExRefundMethod(e.target.value as 'cash' | 'bank_qr' | 'reduce_debt')}
                      >
                        <option value="cash">Hoàn chênh thừa bằng tiền mặt</option>
                        <option value="bank_qr">Chuyển khoản hoàn chênh thừa</option>
                        <option value="reduce_debt">Giảm công nợ đơn gốc (dư hoàn tiền mặt)</option>
                      </Select>
                      <div className="font-semibold text-ink">
                        Giảm nợ {formatVND(exDebtCredit)} · Hoàn {exRefundMethod === 'bank_qr' ? 'chuyển khoản' : 'tiền mặt'} {formatVND(exCashRefund)}
                      </div>
                    </div>
                  )}

                  <div>
                    <label className="font-semibold block mb-1">Lý do đổi hàng *</label>
                    <Input value={exReason} onChange={(e) => setExReason(e.target.value)} placeholder="VD: Đổi sang mã sen cây màu đen mờ cao cấp hơn" />
                  </div>

                  <div className="flex justify-end gap-2">
                    <Button variant="outline" disabled={exPending} onClick={() => setExchangeOpen(false)}>Hủy</Button>
                    <Button
                      variant="primary"
                      disabled={exPending || returnCredit <= 0 || exReason.trim().length < 2 || (netDiff > 0 && exBankDiff > 0 && !exBankOk)}
                      onClick={() => (exNeedsApproval ? setExApprovalOpen(true) : void submitExchange())}
                    >
                      {exNeedsApproval ? 'Yêu cầu duyệt hoàn chênh & đổi hàng' : 'Hoàn tất đổi hàng'}
                    </Button>
                  </div>
                </div>
              )}
            </Modal>

            {exApprovalOpen && (
              <ManagerApprovalModal
                open
                onClose={() => setExApprovalOpen(false)}
                title="Duyệt hoàn tiền thừa khi đổi hàng"
                description={exReason.trim()}
                details={[
                  { label: 'Hóa đơn gốc', value: String(detail?.order.code) },
                  { label: 'Giá trị hàng trả', value: formatVND(returnCredit) },
                  { label: 'Giá trị hàng mới', value: formatVND(newTotal) },
                  { label: 'Giảm công nợ', value: formatVND(exDebtCredit) },
                  { label: exRefundMethod === 'bank_qr' ? 'Hoàn chuyển khoản' : 'Hoàn tiền mặt', value: formatVND(exCashRefund) },
                ]}
                onConfirm={submitExchange}
              />
            )}
          </>
        );
      })()}
    </div>
  );
};
