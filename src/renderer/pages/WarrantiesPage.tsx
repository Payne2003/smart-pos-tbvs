import React, { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowRight, Plus, Printer, Search, ShieldCheck } from 'lucide-react';
import { api } from '@renderer/lib/api';
import { useAppStore } from '@renderer/store/appStore';
import { Badge, Button, Card, Input, Modal, Select } from '@renderer/components/ui/Primitives';
import { buildWarrantyTicketHtml } from '@renderer/lib/print-templates';
import { formatDateVN, formatVND, toIntVND } from '@shared/utils/vietnamese';

const STATUS_LABELS: Record<string, { label: string; tone: 'default' | 'primary' | 'warning' | 'success' | 'danger' }> = {
  received: { label: 'Đã tiếp nhận', tone: 'primary' },
  sent_to_brand: { label: 'Đã gửi hãng', tone: 'warning' },
  assigned_tech: { label: 'Đang sửa kỹ thuật', tone: 'warning' },
  ready: { label: 'Sẵn sàng trả khách', tone: 'success' },
  closed: { label: 'Đã trả & Đóng phiếu', tone: 'default' },
};

export const WarrantiesPage: React.FC = () => {
  const qc = useQueryClient();
  const { settings, addToast, openPrintPreview, hasPermission } = useAppStore();
  const canManage = hasPermission('warranty.manage');

  const [search, setSearch] = useState('');
  const [lookupQ, setLookupQ] = useState('');
  const [lookupRes, setLookupRes] = useState<{ serials: Array<Record<string, unknown>>; purchasedItems: Array<Record<string, unknown>> } | null>(null);

  // Create ticket modal
  const [createOpen, setCreateOpen] = useState(false);
  const [form, setForm] = useState({
    customerName: '',
    customerPhone: '',
    productName: '',
    serialNumber: '',
    brandWarrantyUntil: '',
    componentWarrantyNotes: '',
    issueDescription: '',
    promisedReturnDate: new Date(Date.now() + 3 * 86400000).toISOString().slice(0, 10),
  });

  // Transition modal
  const [transTicket, setTransTicket] = useState<Record<string, unknown> | null>(null);
  const [nextStatus, setNextStatus] = useState<'sent_to_brand' | 'assigned_tech' | 'ready' | 'closed'>('sent_to_brand');
  const [brandTicketNo, setBrandTicketNo] = useState('');
  const [repairCost, setRepairCost] = useState(0);
  const [transNote, setTransNote] = useState('');

  const { data: tickets = [] } = useQuery({
    queryKey: ['warranties-page', search],
    queryFn: () => api.get<Array<Record<string, unknown>>>(`/api/warranties${search ? `?search=${encodeURIComponent(search)}` : ''}`),
  });

  const handleLookup = async () => {
    if (!lookupQ.trim()) return;
    const res = await api.get<typeof lookupRes>(`/api/warranties/lookup?q=${encodeURIComponent(lookupQ.trim())}`);
    setLookupRes(res);
  };

  return (
    <div className="p-5 space-y-4 max-w-[1680px] mx-auto">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold text-ink">Quản lý Bảo hành & Tra cứu Serial</h1>
          <p className="text-xs text-ink-secondary">
            Tra cứu lịch sử mua theo SĐT hoặc số Serial • Tiếp nhận → Chuyển hãng / Thợ → Hẹn trả → Đóng phiếu & Theo dõi chi phí
          </p>
        </div>
        {canManage && (
          <Button variant="primary" onClick={() => setCreateOpen(true)}>
            <Plus className="w-4 h-4" /> Tiếp nhận phiếu bảo hành
          </Button>
        )}
      </div>

      {/* Fast Lookup Box by Phone or Serial */}
      <Card className="p-4 space-y-3">
        <div className="text-xs font-bold text-primary uppercase">Tra cứu nhanh lịch sử bảo hành theo SĐT hoặc số Serial</div>
        <div className="flex gap-2">
          <Input
            value={lookupQ}
            onChange={(e) => setLookupQ(e.target.value)}
            onKeyDown={(e) => e.key === 'Enter' && void handleLookup()}
            placeholder="Nhập số điện thoại khách hàng hoặc số Serial (VD: ARST-2026-0001)..."
          />
          <Button variant="primary" onClick={handleLookup}>
            <Search className="w-4 h-4" /> Tra cứu
          </Button>
        </div>
        {lookupRes && (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3 text-xs pt-2">
            <div className="p-3 rounded-lg bg-surface-muted border border-border">
              <div className="font-bold mb-1.5">Sản phẩm theo số Serial ({lookupRes.serials.length})</div>
              {lookupRes.serials.length === 0 ? (
                <div className="text-ink-secondary">Không tìm thấy số Serial khớp.</div>
              ) : (
                lookupRes.serials.map((s) => (
                  <div key={String(s.id)} className="py-1.5 border-b border-border/60 last:border-0 flex justify-between">
                    <div>
                      <div className="font-bold font-mono">{String(s.serial_number)} — {String(s.product_name)}</div>
                      <div className="text-ink-secondary">Hạn BH: {formatDateVN(String(s.warranty_end_date || ''))} • KH: {String(s.customer_name || 'Kho')}</div>
                    </div>
                    <Button
                      size="sm"
                      variant="outline"
                      onClick={() => {
                        setForm((f) => ({
                          ...f,
                          customerName: String(s.customer_name || ''),
                          customerPhone: String(s.customer_phone || ''),
                          productName: String(s.product_name || ''),
                          serialNumber: String(s.serial_number || ''),
                          brandWarrantyUntil: String(s.warranty_end_date || ''),
                        }));
                        setCreateOpen(true);
                      }}
                    >
                      Tạo phiếu BH
                    </Button>
                  </div>
                ))
              )}
            </div>
            <div className="p-3 rounded-lg bg-surface-muted border border-border">
              <div className="font-bold mb-1.5">Lịch sử thiết bị đã mua ({lookupRes.purchasedItems.length})</div>
              {lookupRes.purchasedItems.length === 0 ? (
                <div className="text-ink-secondary">Không tìm thấy hóa đơn mua hàng khớp.</div>
              ) : (
                lookupRes.purchasedItems.map((p) => (
                  <div key={`${p.order_id}-${p.id}`} className="py-1.5 border-b border-border/60 last:border-0 flex justify-between">
                    <div>
                      <div className="font-bold">{String(p.product_name)}</div>
                      <div className="text-ink-secondary">Đơn {String(p.order_code)} • Mua ngày {formatDateVN(String(p.purchase_date))} (BH {String(p.warranty_months)}T)</div>
                    </div>
                    <Button
                      size="sm"
                      variant="outline"
                      onClick={() => {
                        setForm((f) => ({
                          ...f,
                          customerName: String(p.customer_name || ''),
                          customerPhone: String(p.customer_phone || ''),
                          productName: String(p.product_name || ''),
                        }));
                        setCreateOpen(true);
                      }}
                    >
                      Tiếp nhận
                    </Button>
                  </div>
                ))
              )}
            </div>
          </div>
        )}
      </Card>

      {/* Warranty Tickets List */}
      <Card className="overflow-hidden">
        <div className="p-3 border-b border-border">
          <Input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Lọc phiếu bảo hành theo mã phiếu, SĐT, Serial, tên sản phẩm..." />
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-xs text-left">
            <thead className="bg-surface-muted border-b border-border text-ink-secondary">
              <tr>
                <th className="p-3">Mã phiếu / Hẹn trả</th>
                <th className="p-3">Khách hàng</th>
                <th className="p-3">Sản phẩm / Serial / Mô tả lỗi</th>
                <th className="p-3">Trạng thái & Hãng</th>
                <th className="p-3 text-right">Chi phí BH</th>
                <th className="p-3 text-right">Thao tác</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {tickets.map((w) => {
                const st = STATUS_LABELS[String(w.status)] || { label: String(w.status), tone: 'default' };
                return (
                  <tr key={String(w.id)} className="hover:bg-surface-muted/50">
                    <td className="p-3">
                      <div className="font-mono font-bold text-primary">{String(w.code)}</div>
                      <div className="text-[11px] text-ink-secondary">Hẹn: {formatDateVN(String(w.promised_return_date || ''))}</div>
                    </td>
                    <td className="p-3">
                      <div className="font-bold">{String(w.customer_name)}</div>
                      <div className="text-[11px] text-ink-secondary">{String(w.customer_phone)}</div>
                    </td>
                    <td className="p-3 max-w-md">
                      <div className="font-bold">{String(w.product_name)} {w.serial_number ? `• SN: ${String(w.serial_number)}` : ''}</div>
                      <div className="text-[11px] text-ink-secondary">{String(w.issue_description)}</div>
                    </td>
                    <td className="p-3">
                      <Badge tone={st.tone}>{st.label}</Badge>
                      {Boolean(w.brand_ticket_no) && <div className="text-[10px] text-ink-secondary mt-0.5">Mã hãng: {String(w.brand_ticket_no)}</div>}
                    </td>
                    <td className="p-3 text-right tabular-nums font-semibold">{formatVND(Number(w.repair_cost))}</td>
                    <td className="p-3 text-right space-x-1">
                      <Button
                        size="sm"
                        variant="outline"
                        onClick={() => {
                          if (!settings) return;
                          openPrintPreview({
                            title: `Phiếu tiếp nhận bảo hành ${String(w.code)}`,
                            html: buildWarrantyTicketHtml(settings, w),
                            pageSize: 'A4',
                            defaultPdfName: `BaoHanh-${String(w.code)}.pdf`,
                          });
                        }}
                      >
                        <Printer className="w-3.5 h-3.5" /> In
                      </Button>
                      {canManage && w.status !== 'closed' && (
                        <Button
                          size="sm"
                          variant="primary"
                          onClick={() => {
                            setTransTicket(w);
                            setNextStatus(w.status === 'received' ? 'sent_to_brand' : w.status === 'ready' ? 'closed' : 'ready');
                            setBrandTicketNo(String(w.brand_ticket_no || ''));
                            setRepairCost(0);
                            setTransNote('');
                          }}
                        >
                          <ArrowRight className="w-3.5 h-3.5" /> Cập nhật
                        </Button>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </Card>

      {/* CREATE WARRANTY MODAL */}
      <Modal open={createOpen} onClose={() => setCreateOpen(false)} title="Lập phiếu tiếp nhận bảo hành" size="md">
        <div className="space-y-3 text-xs">
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="font-semibold block mb-1">Tên khách hàng *</label>
              <Input value={form.customerName} onChange={(e) => setForm({ ...form, customerName: e.target.value })} />
            </div>
            <div>
              <label className="font-semibold block mb-1">Số điện thoại *</label>
              <Input value={form.customerPhone} onChange={(e) => setForm({ ...form, customerPhone: e.target.value })} />
            </div>
            <div className="col-span-2">
              <label className="font-semibold block mb-1">Tên sản phẩm / thiết bị *</label>
              <Input value={form.productName} onChange={(e) => setForm({ ...form, productName: e.target.value })} />
            </div>
            <div>
              <label className="font-semibold block mb-1">Số Serial (nếu có)</label>
              <Input value={form.serialNumber} onChange={(e) => setForm({ ...form, serialNumber: e.target.value })} />
            </div>
            <div>
              <label className="font-semibold block mb-1">Ngày hẹn trả dự kiến</label>
              <Input type="date" value={form.promisedReturnDate} onChange={(e) => setForm({ ...form, promisedReturnDate: e.target.value })} />
            </div>
            <div className="col-span-2">
              <label className="font-semibold block mb-1">Mô tả tình trạng lỗi *</label>
              <Input value={form.issueDescription} onChange={(e) => setForm({ ...form, issueDescription: e.target.value })} placeholder="VD: Rò nước van cấp, bộ xả không ngắt..." />
            </div>
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <Button variant="outline" onClick={() => setCreateOpen(false)}>Hủy</Button>
            <Button
              variant="primary"
              disabled={!form.customerName || !form.customerPhone || !form.productName || !form.issueDescription}
              onClick={async () => {
                await api.post('/api/warranties', form);
                setCreateOpen(false);
                qc.invalidateQueries({ queryKey: ['warranties-page'] });
                addToast({ type: 'success', title: 'Đã lập phiếu tiếp nhận bảo hành' });
              }}
            >
              Tạo phiếu bảo hành
            </Button>
          </div>
        </div>
      </Modal>

      {/* TRANSITION WARRANTY MODAL */}
      <Modal open={Boolean(transTicket)} onClose={() => setTransTicket(null)} title={`Cập nhật xử lý bảo hành — ${String(transTicket?.code || '')}`} size="sm">
        <div className="space-y-3 text-xs">
          <div>
            <label className="font-semibold block mb-1">Chuyển trạng thái</label>
            <Select value={nextStatus} onChange={(e) => setNextStatus(e.target.value as typeof nextStatus)}>
              <option value="sent_to_brand">Chuyển trung tâm bảo hành hãng</option>
              <option value="assigned_tech">Giao thợ kỹ thuật cửa hàng xử lý</option>
              <option value="ready">Đã sửa xong — Chờ khách nhận lại</option>
              <option value="closed">Đã bàn giao trả khách & Đóng phiếu</option>
            </Select>
          </div>
          <div>
            <label className="font-semibold block mb-1">Mã phiếu hãng (nếu gửi hãng)</label>
            <Input value={brandTicketNo} onChange={(e) => setBrandTicketNo(e.target.value)} placeholder="VD: TOTO-BH-2026-102" />
          </div>
          <div>
            <label className="font-semibold block mb-1">Chi phí sửa chữa / linh kiện phát sinh (VND)</label>
            <Input type="number" value={repairCost} onChange={(e) => setRepairCost(toIntVND(e.target.value))} />
          </div>
          <div>
            <label className="font-semibold block mb-1">Nhật ký xử lý *</label>
            <Input value={transNote} onChange={(e) => setTransNote(e.target.value)} placeholder="VD: Đã thay bộ phao cấp mới chính hãng" />
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <Button variant="outline" onClick={() => setTransTicket(null)}>Hủy</Button>
            <Button
              variant="primary"
              disabled={transNote.trim().length < 2}
              onClick={async () => {
                if (!transTicket) return;
                await api.post(`/api/warranties/${transTicket.id}/transition`, {
                  status: nextStatus,
                  brandTicketNo,
                  repairCostDelta: repairCost,
                  note: transNote.trim(),
                });
                setTransTicket(null);
                qc.invalidateQueries({ queryKey: ['warranties-page'] });
                addToast({ type: 'success', title: 'Đã cập nhật tiến độ bảo hành' });
              }}
            >
              Lưu nhật ký xử lý
            </Button>
          </div>
        </div>
      </Modal>
    </div>
  );
};
