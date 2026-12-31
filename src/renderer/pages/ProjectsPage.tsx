import React, { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowRightCircle, Building, CopyPlus, FileText, Plus, Printer, Trash2 } from 'lucide-react';
import { api } from '@renderer/lib/api';
import { useAppStore } from '@renderer/store/appStore';
import { Badge, Button, Card, Input, Modal, Select, cn } from '@renderer/components/ui/Primitives';
import { buildQuotationA4Html } from '@renderer/lib/print-templates';
import { formatDateVN, formatVND, toIntVND } from '@shared/utils/vietnamese';

export const ProjectsPage: React.FC = () => {
  const qc = useQueryClient();
  const { settings, addToast, openPrintPreview, hasPermission } = useAppStore();
  const canManage = hasPermission('projects.manage');
  const canSeeProfit = hasPermission('sensitive.view_profit');

  const [tab, setTab] = useState<'projects' | 'quotations'>('projects');

  // New project modal
  const [projOpen, setProjOpen] = useState(false);
  const [pCustomerId, setPCustomerId] = useState(1);
  const [pName, setPName] = useState('');
  const [pAddress, setPAddress] = useState('');
  const [pReceiver, setPReceiver] = useState('');
  const [pPhone, setPPhone] = useState('');
  const [pPriceListId, setPPriceListId] = useState('');
  const [pEstInstall, setPEstInstall] = useState(0);

  // New quotation modal (grouped by room, supports v2/v3 revisions!)
  const [quoteOpen, setQuoteOpen] = useState(false);
  const [qParentId, setQParentId] = useState<number | null>(null);
  const [qParentLabel, setQParentLabel] = useState('');
  const [qCustomerId, setQCustomerId] = useState('');
  const [qProjectId, setQProjectId] = useState('');
  const [qInstallFee, setQInstallFee] = useState(1000000);
  const [qShippingFee, setQShippingFee] = useState(0);
  const [qDepositTerms, setQDepositTerms] = useState('Đặt cọc 30% khi chốt đơn, thanh toán theo từng đợt giao hàng');
  const [qItems, setQItems] = useState<Array<{ roomName: string; productId: number; qty: number; unitPrice: number }>>([]);

  // Convert quotation -> Sales Order + Deposit modal
  const [convertQuote, setConvertQuote] = useState<Record<string, unknown> | null>(null);
  const [convDepositCash, setConvDepositCash] = useState(0);
  const [convDepositBank, setConvDepositBank] = useState(0);
  const [convBankOk, setConvBankOk] = useState(false);

  const { data: projects = [] } = useQuery({
    queryKey: ['projects-page'],
    queryFn: () => api.get<Array<Record<string, unknown>>>('/api/projects'),
  });
  const { data: quotations = [] } = useQuery({
    queryKey: ['quotations-page'],
    queryFn: () => api.get<Array<Record<string, unknown>>>('/api/quotations'),
  });
  const { data: custRes } = useQuery({
    queryKey: ['customers-select'],
    queryFn: () => api.get<{ items: Array<{ id: number; name: string; phone: string }> }>('/api/customers?limit=200'),
  });
  const { data: priceLists = [] } = useQuery({
    queryKey: ['price-lists'],
    queryFn: () => api.get<Array<{ id: number; name: string }>>('/api/price-lists'),
  });
  const { data: prodRes } = useQuery({
    queryKey: ['quote-products'],
    queryFn: () => api.get<{ items: Array<{ id: number; sku: string; name: string; retail_price: number }> }>('/api/products?limit=200'),
  });
  const products = prodRes?.items ?? [];
  const customers = custRes?.items ?? [];

  const handlePrintQuotation = (q: Record<string, unknown>) => {
    if (!settings) return;
    const html = buildQuotationA4Html({
      settings,
      quotation: q,
      items: (q.items as Array<Record<string, unknown>>) || [],
    });
    openPrintPreview({
      title: `Báo giá A4/PDF — ${String(q.code)} (v${String(q.version || 1)})`,
      html,
      pageSize: 'A4',
      defaultPdfName: `BaoGia-${String(q.code)}.pdf`,
    });
  };

  return (
    <div className="p-5 space-y-4 max-w-[1680px] mx-auto">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold text-ink">Quản lý Công trình & Báo giá PDF</h1>
          <p className="text-xs text-ink-secondary">
            Một khách hàng có nhiều công trình • Báo giá A4/PDF chia theo phòng có logo & ảnh • Chuyển báo giá đã duyệt thành đơn & nhận cọc
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <div className="inline-flex bg-surface border border-border rounded-lg p-1 gap-1">
            <button onClick={() => setTab('projects')} className={cn('px-3 py-1.5 rounded-md text-xs font-semibold inline-flex items-center gap-1.5', tab === 'projects' ? 'bg-primary text-white' : 'text-ink-secondary')}>
              <Building className="w-3.5 h-3.5" /> Công trình ({projects.length})
            </button>
            <button onClick={() => setTab('quotations')} className={cn('px-3 py-1.5 rounded-md text-xs font-semibold inline-flex items-center gap-1.5', tab === 'quotations' ? 'bg-primary text-white' : 'text-ink-secondary')}>
              <FileText className="w-3.5 h-3.5" /> Báo giá ({quotations.length})
            </button>
          </div>
          {canManage && (
            <>
              <Button
                variant="outline"
                size="sm"
                onClick={() => {
                  setQParentId(null);
                  setQParentLabel('');
                  setQItems(
                    products[0]
                      ? [{ roomName: 'Phòng tắm tầng 1', productId: products[0].id, qty: 1, unitPrice: products[0].retail_price }]
                      : []
                  );
                  setQuoteOpen(true);
                }}
              >
                <FileText className="w-4 h-4" /> Lập báo giá theo phòng
              </Button>
              <Button
                variant="primary"
                size="sm"
                onClick={() => {
                  setPCustomerId(customers[0]?.id || 1);
                  setProjOpen(true);
                }}
              >
                <Plus className="w-4 h-4" /> Thêm công trình
              </Button>
            </>
          )}
        </div>
      </div>

      {tab === 'projects' ? (
        <Card className="overflow-x-auto">
          <table className="w-full text-xs text-left">
            <thead className="bg-surface-muted border-b border-border text-ink-secondary">
              <tr>
                <th className="p-3">Công trình & Địa chỉ</th>
                <th className="p-3">Khách hàng / Người nhận</th>
                <th className="p-3 text-center">Tiến độ giao</th>
                <th className="p-3 text-right">Hợp đồng</th>
                <th className="p-3 text-right">Cọc / Đã thu</th>
                <th className="p-3 text-right">Công nợ</th>
                {canSeeProfit && <th className="p-3 text-right">Lãi công trình</th>}
                <th className="p-3">Trạng thái</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {projects.map((p) => (
                <tr key={String(p.id)} className="hover:bg-surface-muted/50">
                  <td className="p-3">
                    <div className="font-bold text-ink">{String(p.name)}</div>
                    <div className="text-[11px] text-ink-secondary">{String(p.code)} • {String(p.address || '—')}</div>
                  </td>
                  <td className="p-3">
                    <div className="font-semibold">{String(p.customer_name)}</div>
                    <div className="text-[11px] text-ink-secondary">Nhận: {String(p.receiver_name || '—')} ({String(p.receiver_phone || p.customer_phone || '')})</div>
                  </td>
                  <td className="p-3 text-center tabular-nums">
                    <Badge tone={Number(p.qty_remaining) === 0 && Number(p.qty_ordered) > 0 ? 'success' : 'warning'}>
                      Đã giao {String(p.qty_delivered)} / {String(p.qty_ordered)}
                    </Badge>
                  </td>
                  <td className="p-3 text-right tabular-nums font-bold">{formatVND(Number(p.contract_total))}</td>
                  <td className="p-3 text-right tabular-nums text-success">{formatVND(Number(p.paid_total))}</td>
                  <td className="p-3 text-right tabular-nums text-danger font-bold">{formatVND(Number(p.debt_total))}</td>
                  {canSeeProfit && (
                    <td className="p-3 text-right tabular-nums font-bold text-primary">
                      {formatVND(Number(p.project_profit || 0))}
                    </td>
                  )}
                  <td className="p-3"><Badge tone="primary">{String(p.status)}</Badge></td>
                </tr>
              ))}
            </tbody>
          </table>
        </Card>
      ) : (
        <Card className="overflow-x-auto">
          <table className="w-full text-xs text-left">
            <thead className="bg-surface-muted border-b border-border text-ink-secondary">
              <tr>
                <th className="p-3">Mã báo giá</th>
                <th className="p-3">Khách hàng & Công trình</th>
                <th className="p-3">Hiệu lực đến</th>
                <th className="p-3 text-right">Tổng báo giá</th>
                <th className="p-3">Trạng thái</th>
                <th className="p-3 text-right">Thao tác</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {quotations.map((q) => (
                <tr key={String(q.id)} className="hover:bg-surface-muted/50">
                  <td className="p-3 font-mono font-bold text-primary">{String(q.code)} <span className="text-ink-secondary">v{String(q.version)}</span></td>
                  <td className="p-3">
                    <div className="font-bold">{String(q.customer_name || 'Khách lẻ')}</div>
                    <div className="text-[11px] text-ink-secondary">{String(q.project_name || '—')}</div>
                  </td>
                  <td className="p-3 tabular-nums">{formatDateVN(String(q.valid_until || ''))}</td>
                  <td className="p-3 text-right tabular-nums font-bold text-sm">{formatVND(Number(q.total_amount))}</td>
                  <td className="p-3">
                    <Badge tone={q.status === 'converted' ? 'success' : 'primary'}>
                      {q.status === 'converted' ? 'Đã chốt thành đơn' : 'Đã gửi báo giá'}
                    </Badge>
                  </td>
                  <td className="p-3 text-right space-x-1.5">
                    <Button size="sm" variant="outline" onClick={() => handlePrintQuotation(q)}>
                      <Printer className="w-3.5 h-3.5" /> In / PDF
                    </Button>
                    {canManage && q.status !== 'converted' && (
                      <Button
                        size="sm"
                        variant="outline"
                        title="Tạo phiên bản sửa đổi mới (giữ lịch sử bản cũ)"
                        onClick={() => {
                          setQParentId(Number(q.id));
                          setQParentLabel(`${String(q.code)} → v${Number(q.version || 1) + 1}`);
                          setQCustomerId(q.customer_id ? String(q.customer_id) : '');
                          setQProjectId(q.project_id ? String(q.project_id) : '');
                          setQShippingFee(Number(q.shipping_fee || 0));
                          setQInstallFee(Number(q.install_fee || 0));
                          setQDepositTerms(String(q.deposit_terms || ''));
                          setQItems(
                            ((q.items as Array<Record<string, unknown>>) || []).map((i) => ({
                              roomName: String(i.room_name || 'Chung'),
                              productId: Number(i.product_id),
                              qty: Number(i.quantity),
                              unitPrice: Number(i.unit_price),
                            }))
                          );
                          setQuoteOpen(true);
                        }}
                      >
                        <CopyPlus className="w-3.5 h-3.5" /> Bản sửa v{Number(q.version || 1) + 1}
                      </Button>
                    )}
                    {q.status !== 'converted' && hasPermission('orders.manage') && (
                      <Button
                        size="sm"
                        variant="success"
                        onClick={() => {
                          setConvertQuote(q);
                          setConvDepositCash(Math.round((Number(q.total_amount) * 0.3) / 10000) * 10000);
                          setConvDepositBank(0);
                          setConvBankOk(false);
                        }}
                      >
                        <ArrowRightCircle className="w-3.5 h-3.5" /> Chốt đơn & Nhận cọc
                      </Button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </Card>
      )}

      {/* CREATE PROJECT MODAL */}
      <Modal open={projOpen} onClose={() => setProjOpen(false)} title="Tạo công trình mới" size="md">
        <div className="space-y-3 text-xs">
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            <div className="md:col-span-2">
              <label className="font-semibold block mb-1">Khách hàng / Chủ đầu tư *</label>
              <Select value={pCustomerId} onChange={(e) => setPCustomerId(Number(e.target.value))}>
                {customers.map((c) => <option key={c.id} value={c.id}>{c.name} — {c.phone}</option>)}
              </Select>
            </div>
            <div className="md:col-span-2">
              <label className="font-semibold block mb-1">Tên công trình *</label>
              <Input value={pName} onChange={(e) => setPName(e.target.value)} placeholder="VD: Biệt thự 3 phòng tắm Quận 2" />
            </div>
            <div className="md:col-span-2">
              <label className="font-semibold block mb-1">Địa chỉ giao hàng công trình</label>
              <Input value={pAddress} onChange={(e) => setPAddress(e.target.value)} />
            </div>
            <div>
              <label className="font-semibold block mb-1">Người nhận tại công trình</label>
              <Input value={pReceiver} onChange={(e) => setPReceiver(e.target.value)} />
            </div>
            <div>
              <label className="font-semibold block mb-1">SĐT người nhận</label>
              <Input value={pPhone} onChange={(e) => setPPhone(e.target.value)} />
            </div>
            <div>
              <label className="font-semibold block mb-1">Bảng giá áp dụng công trình</label>
              <Select value={pPriceListId} onChange={(e) => setPPriceListId(e.target.value)}>
                <option value="">— Theo khách hàng —</option>
                {priceLists.map((pl) => <option key={pl.id} value={pl.id}>{pl.name}</option>)}
              </Select>
            </div>
            <div>
              <label className="font-semibold block mb-1">Dự kiến công lắp đặt (VND)</label>
              <Input type="number" value={pEstInstall} onChange={(e) => setPEstInstall(toIntVND(e.target.value))} />
            </div>
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <Button variant="outline" onClick={() => setProjOpen(false)}>Hủy</Button>
            <Button
              variant="primary"
              disabled={!pName.trim()}
              onClick={async () => {
                await api.post('/api/projects', {
                  customer_id: pCustomerId,
                  name: pName,
                  address: pAddress,
                  receiver_name: pReceiver,
                  receiver_phone: pPhone,
                  price_list_id: pPriceListId ? Number(pPriceListId) : null,
                  estimated_install_fee: pEstInstall,
                });
                setProjOpen(false);
                setPName('');
                qc.invalidateQueries({ queryKey: ['projects-page'] });
                addToast({ type: 'success', title: 'Đã tạo công trình mới' });
              }}
            >
              Lưu công trình
            </Button>
          </div>
        </div>
      </Modal>

      {/* CREATE ROOM-BY-ROOM QUOTATION MODAL */}
      <Modal
        open={quoteOpen}
        onClose={() => setQuoteOpen(false)}
        title={qParentId ? `Tạo phiên bản sửa báo giá (${qParentLabel})` : 'Lập báo giá chi tiết theo phòng (Chưa giữ tồn kho)'}
        size="xl"
      >
        <div className="space-y-4 text-xs">
          <div className="grid grid-cols-1 md:grid-cols-4 gap-3">
            <div>
              <label className="font-semibold block mb-1">Khách hàng</label>
              <Select value={qCustomerId} onChange={(e) => setQCustomerId(e.target.value)}>
                <option value="">Khách lẻ</option>
                {customers.map((c) => <option key={c.id} value={c.id}>{c.name} ({c.phone})</option>)}
              </Select>
            </div>
            <div>
              <label className="font-semibold block mb-1">Công trình</label>
              <Select value={qProjectId} onChange={(e) => setQProjectId(e.target.value)}>
                <option value="">— Không gắn công trình —</option>
                {projects.map((p) => <option key={String(p.id)} value={String(p.id)}>{String(p.name)}</option>)}
              </Select>
            </div>
            <div>
              <label className="font-semibold block mb-1">Phí vận chuyển (VND)</label>
              <Input type="number" value={qShippingFee} onChange={(e) => setQShippingFee(toIntVND(e.target.value))} />
            </div>
            <div>
              <label className="font-semibold block mb-1">Công lắp đặt (VND)</label>
              <Input type="number" value={qInstallFee} onChange={(e) => setQInstallFee(toIntVND(e.target.value))} />
            </div>
          </div>

          <div className="space-y-2">
            <div className="flex justify-between items-center">
              <span className="font-bold">Thiết bị theo từng phòng (VD: Phòng tắm 1, Phòng tắm 2, Bếp...)</span>
              <Button
                size="sm"
                variant="outline"
                onClick={() =>
                  products[0] &&
                  setQItems((prev) => [...prev, { roomName: 'Phòng tắm tầng 2', productId: products[0].id, qty: 1, unitPrice: products[0].retail_price }])
                }
              >
                + Thêm dòng thiết bị
              </Button>
            </div>
            {qItems.map((it, idx) => (
              <div key={idx} className="grid grid-cols-12 gap-2 items-center">
                <div className="col-span-3">
                  <Input
                    value={it.roomName}
                    onChange={(e) => {
                      const next = [...qItems];
                      next[idx] = { ...next[idx], roomName: e.target.value };
                      setQItems(next);
                    }}
                    placeholder="Tên phòng"
                  />
                </div>
                <div className="col-span-5">
                  <Select
                    value={it.productId}
                    onChange={(e) => {
                      const pid = Number(e.target.value);
                      const prod = products.find((p) => p.id === pid);
                      const next = [...qItems];
                      next[idx] = { ...next[idx], productId: pid, unitPrice: prod?.retail_price ?? 0 };
                      setQItems(next);
                    }}
                  >
                    {products.map((p) => <option key={p.id} value={p.id}>{p.sku} — {p.name}</option>)}
                  </Select>
                </div>
                <div className="col-span-1">
                  <Input
                    type="number"
                    min={1}
                    value={it.qty}
                    onChange={(e) => {
                      const next = [...qItems];
                      next[idx] = { ...next[idx], qty: Math.max(1, Number(e.target.value) || 1) };
                      setQItems(next);
                    }}
                  />
                </div>
                <div className="col-span-2">
                  <Input
                    type="number"
                    value={it.unitPrice}
                    onChange={(e) => {
                      const next = [...qItems];
                      next[idx] = { ...next[idx], unitPrice: toIntVND(e.target.value) };
                      setQItems(next);
                    }}
                  />
                </div>
                <div className="col-span-1 text-right">
                  <button onClick={() => setQItems((prev) => prev.filter((_, i) => i !== idx))} className="text-danger"><Trash2 className="w-4 h-4" /></button>
                </div>
              </div>
            ))}
          </div>

          <div>
            <label className="font-semibold block mb-1">Điều kiện đặt cọc & thanh toán</label>
            <Input value={qDepositTerms} onChange={(e) => setQDepositTerms(e.target.value)} />
          </div>

          <div className="flex justify-end gap-2 pt-3 border-t border-border">
            <Button variant="outline" onClick={() => setQuoteOpen(false)}>Hủy</Button>
            <Button
              variant="primary"
              disabled={qItems.length === 0}
              onClick={async () => {
                await api.post('/api/quotations', {
                  parentQuotationId: qParentId,
                  customerId: qCustomerId ? Number(qCustomerId) : null,
                  projectId: qProjectId ? Number(qProjectId) : null,
                  shippingFee: qShippingFee,
                  installFee: qInstallFee,
                  depositTerms: qDepositTerms,
                  items: qItems,
                });
                setQuoteOpen(false);
                setQParentId(null);
                setQParentLabel('');
                setTab('quotations');
                qc.invalidateQueries({ queryKey: ['quotations-page'] });
                addToast({ type: 'success', title: 'Đã lập báo giá A4/PDF thành công' });
              }}
            >
              Lưu báo giá
            </Button>
          </div>
        </div>
      </Modal>

      {/* CONVERT QUOTATION TO CONFIRMED ORDER + DEPOSIT MODAL */}
      <Modal
        open={Boolean(convertQuote)}
        onClose={() => setConvertQuote(null)}
        title={`Chốt báo giá ${String(convertQuote?.code || '')} thành Đơn đặt hàng & Nhận cọc`}
        subtitle="Hệ thống sẽ tự động giữ tồn kho theo đơn (kể cả linh kiện combo) và tách riêng tiền cọc."
        size="sm"
      >
        <div className="space-y-3 text-xs">
          <div className="p-3 rounded-lg bg-primary-50 flex justify-between font-bold text-primary">
            <span>Tổng giá trị báo giá:</span>
            <span className="tabular-nums">{formatVND(Number(convertQuote?.total_amount || 0))}</span>
          </div>
          <div>
            <label className="font-semibold block mb-1">Tiền cọc tiền mặt (VND)</label>
            <Input type="number" value={convDepositCash} onChange={(e) => setConvDepositCash(toIntVND(e.target.value))} />
          </div>
          <div>
            <label className="font-semibold block mb-1">Tiền cọc chuyển khoản (VND)</label>
            <Input type="number" value={convDepositBank} onChange={(e) => setConvDepositBank(toIntVND(e.target.value))} />
          </div>
          {convDepositBank > 0 && (
            <label className="flex items-center gap-2 p-2.5 rounded bg-warning-soft text-amber-900 font-semibold cursor-pointer">
              <input type="checkbox" checked={convBankOk} onChange={(e) => setConvBankOk(e.target.checked)} />
              <span>Xác nhận thủ công đã nhận chuyển khoản tiền cọc {formatVND(convDepositBank)}</span>
            </label>
          )}
          <div className="flex justify-end gap-2 pt-2">
            <Button variant="outline" onClick={() => setConvertQuote(null)}>Hủy</Button>
            <Button
              variant="success"
              disabled={convDepositBank > 0 && !convBankOk}
              onClick={async () => {
                if (!convertQuote) return;
                try {
                  await api.post(`/api/quotations/${convertQuote.id}/convert`, {
                    depositCash: convDepositCash,
                    depositBank: convDepositBank,
                    bankConfirmed: convBankOk,
                  });
                  setConvertQuote(null);
                  qc.invalidateQueries({ queryKey: ['quotations-page'] });
                  qc.invalidateQueries({ queryKey: ['projects-page'] });
                  addToast({ type: 'success', title: 'Đã chuyển báo giá thành Đơn đặt hàng & giữ tồn kho!' });
                } catch (err) {
                  addToast({ type: 'error', title: 'Không thể chốt đơn', message: err instanceof Error ? err.message : String(err) });
                }
              }}
            >
              Chốt đơn & Giữ hàng
            </Button>
          </div>
        </div>
      </Modal>
    </div>
  );
};
