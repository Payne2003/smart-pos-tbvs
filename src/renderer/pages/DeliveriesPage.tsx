import React, { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { AlertTriangle, Camera, CheckCircle2, Printer, Truck, Upload } from 'lucide-react';
import { api, resolveMediaUrl } from '@renderer/lib/api';
import { useAppStore } from '@renderer/store/appStore';
import { Badge, Button, Card, Input, Modal } from '@renderer/components/ui/Primitives';
import { buildDeliverySheetHtml } from '@renderer/lib/print-templates';
import { formatDateTimeVN, formatVND } from '@shared/utils/vietnamese';

export const DeliveriesPage: React.FC = () => {
  const qc = useQueryClient();
  const { settings, openPrintPreview, addToast, setActivePage, hasPermission } = useAppStore();
  const canManage = hasPermission('delivery.manage');

  const [failTarget, setFailTarget] = useState<Record<string, unknown> | null>(null);
  const [failReason, setFailReason] = useState('Công trình chưa sẵn sàng mặt bằng / không có người nhận');
  const [rescheduledDate, setRescheduledDate] = useState('');

  const [photoTarget, setPhotoTarget] = useState<Record<string, unknown> | null>(null);
  const [prePhoto, setPrePhoto] = useState('');
  const [proofPhoto, setProofPhoto] = useState('');
  const [receiverSig, setReceiverSig] = useState('');

  const { data: deliveries = [] } = useQuery({
    queryKey: ['deliveries-page'],
    queryFn: () => api.get<Array<Record<string, unknown>>>('/api/deliveries'),
  });

  return (
    <div className="p-5 space-y-4 max-w-[1680px] mx-auto">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold text-ink">Quản lý Giao hàng & Đối soát COD</h1>
          <p className="text-xs text-ink-secondary">
            Theo dõi giao hàng nhiều đợt, phiếu soạn theo vị trí kệ, số kiện từng bộ và đối soát thu hộ COD
          </p>
        </div>
        <Button variant="primary" size="sm" onClick={() => setActivePage('orders')}>
          <Truck className="w-4 h-4" /> Xuất đợt giao mới từ Đơn đặt hàng
        </Button>
      </div>

      <Card className="overflow-x-auto">
        <table className="w-full text-xs text-left">
          <thead className="bg-surface-muted border-b border-border text-ink-secondary">
            <tr>
              <th className="p-3">Mã phiếu giao / Ngày</th>
              <th className="p-3">Đơn hàng & Khách / Công trình</th>
              <th className="p-3 text-center">Số kiện</th>
              <th className="p-3 text-right">Giá trị hàng giao</th>
              <th className="p-3 text-right">Cấn cọc</th>
              <th className="p-3 text-right">COD thu hộ</th>
              <th className="p-3">Trạng thái</th>
              <th className="p-3 text-right">Thao tác</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-border">
            {deliveries.length === 0 ? (
              <tr><td colSpan={8} className="p-10 text-center text-ink-secondary">Chưa có phiếu giao hàng nào. Hãy tạo đợt giao từ mục Đơn đặt hàng.</td></tr>
            ) : (
              deliveries.map((d) => (
                <tr key={String(d.id)} className="hover:bg-surface-muted/50">
                  <td className="p-3">
                    <div className="font-mono font-bold text-primary">{String(d.code)}</div>
                    <div className="text-[11px] text-ink-secondary">{formatDateTimeVN(String(d.created_at))}</div>
                  </td>
                  <td className="p-3">
                    <div className="font-bold">{String(d.order_code)} — {String(d.customer_name || 'Khách lẻ')}</div>
                    <div className="text-[11px] text-ink-secondary">{String(d.project_name || d.address || '')}</div>
                  </td>
                  <td className="p-3 text-center tabular-nums font-semibold">{String(d.package_count)} kiện</td>
                  <td className="p-3 text-right tabular-nums font-bold">{formatVND(Number(d.goods_value))}</td>
                  <td className="p-3 text-right tabular-nums text-primary">{formatVND(Number(d.deposit_applied))}</td>
                  <td className="p-3 text-right tabular-nums">
                    <div>Đã thu: <strong className="text-success">{formatVND(Number(d.cod_collected))}</strong></div>
                    <div className="text-[10px] text-ink-secondary">Dự kiến: {formatVND(Number(d.cod_expected))}</div>
                  </td>
                  <td className="p-3 space-x-1">
                    <Badge tone={d.status === 'delivered' ? 'success' : d.status === 'failed' || d.status === 'rescheduled' ? 'danger' : 'warning'}>
                      {String(d.status)}
                    </Badge>
                    {Number(d.cod_reconciled) === 1 && <Badge tone="primary">Đã đối soát COD</Badge>}
                    {Boolean(d.failed_reason) && (
                      <div className="text-[10px] text-danger mt-0.5">{String(d.failed_reason)}</div>
                    )}
                  </td>
                  <td className="p-3 text-right space-x-1">
                    <Button
                      size="sm"
                      variant="outline"
                      onClick={() => {
                        if (!settings) return;
                        const html = buildDeliverySheetHtml({
                          settings,
                          delivery: d,
                          items: (d.items as Array<Record<string, unknown>>) || [],
                        });
                        openPrintPreview({
                          title: `Phiếu soạn & Giao hàng ${String(d.code)}`,
                          html,
                          pageSize: 'A4',
                          defaultPdfName: `GiaoHang-${String(d.code)}.pdf`,
                        });
                      }}
                    >
                      <Printer className="w-3.5 h-3.5" /> In phiếu
                    </Button>
                    {canManage && (
                      <Button
                        size="sm"
                        variant="outline"
                        title="Ảnh hàng trước khi xuất & ảnh ký nhận"
                        onClick={() => {
                          setPhotoTarget(d);
                          setPrePhoto(String(d.pre_delivery_photo || ''));
                          setProofPhoto(String(d.proof_photo || ''));
                          setReceiverSig(String(d.receiver_signature || ''));
                        }}
                      >
                        <Camera className="w-3.5 h-3.5" /> Ảnh
                      </Button>
                    )}
                    {canManage && d.status !== 'failed' && d.status !== 'rescheduled' && (
                      <Button
                        size="sm"
                        variant="ghost"
                        title="Báo giao thất bại / hẹn giao lại"
                        onClick={() => {
                          setFailTarget(d);
                          setFailReason('Công trình chưa sẵn sàng mặt bằng / không có người nhận');
                          setRescheduledDate('');
                        }}
                      >
                        <AlertTriangle className="w-3.5 h-3.5 text-danger" />
                      </Button>
                    )}
                    {Number(d.cod_reconciled) === 0 && d.status !== 'failed' && d.status !== 'rescheduled' && (
                      <Button
                        size="sm"
                        variant="success"
                        onClick={async () => {
                          await api.post(`/api/deliveries/${d.id}/reconcile-cod`);
                          qc.invalidateQueries({ queryKey: ['deliveries-page'] });
                          addToast({ type: 'success', title: `Đã xác nhận đối soát COD chuyến ${String(d.code)}` });
                        }}
                      >
                        <CheckCircle2 className="w-3.5 h-3.5" /> Đối soát COD
                      </Button>
                    )}
                  </td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </Card>
      {/* DELIVERY FAILED / RESCHEDULE MODAL */}
      <Modal
        open={Boolean(failTarget)}
        onClose={() => setFailTarget(null)}
        title={`Giao hàng thất bại / Hẹn lại — ${String(failTarget?.code || '')}`}
        subtitle="Hàng hóa trên chuyến sẽ được tự động đưa vào phân khu Chờ kiểm tra (inspection) để kiểm vỡ trước khi nhập lại kho bán."
        size="sm"
      >
        <div className="space-y-3 text-xs">
          <div>
            <label className="font-semibold block mb-1">Lý do giao không thành công *</label>
            <Input value={failReason} onChange={(e) => setFailReason(e.target.value)} />
          </div>
          <div>
            <label className="font-semibold block mb-1">Ngày hẹn giao lại (bỏ trống nếu hủy chuyến)</label>
            <Input type="date" value={rescheduledDate} onChange={(e) => setRescheduledDate(e.target.value)} />
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <Button variant="outline" onClick={() => setFailTarget(null)}>Đóng</Button>
            <Button
              variant="danger"
              disabled={failReason.trim().length < 2}
              onClick={async () => {
                if (!failTarget) return;
                try {
                  await api.post(`/api/deliveries/${failTarget.id}/fail`, {
                    failedReason: failReason.trim(),
                    rescheduledDate: rescheduledDate || undefined,
                  });
                  setFailTarget(null);
                  qc.invalidateQueries({ queryKey: ['deliveries-page'] });
                  addToast({ type: 'warning', title: 'Đã ghi nhận giao thất bại & chuyển hàng về khu Chờ kiểm tra' });
                } catch (err) {
                  addToast({ type: 'error', title: 'Không thể cập nhật giao thất bại', message: err instanceof Error ? err.message : String(err) });
                }
              }}
            >
              Xác nhận
            </Button>
          </div>
        </div>
      </Modal>

      {/* DELIVERY PHOTOS & RECEIVER SIGNATURE MODAL */}
      <Modal
        open={Boolean(photoTarget)}
        onClose={() => setPhotoTarget(null)}
        title={`Ảnh bằng chứng giao hàng — ${String(photoTarget?.code || '')}`}
        size="md"
      >
        <div className="space-y-4 text-xs">
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div className="space-y-2">
              <div className="font-semibold">Ảnh nguyên vẹn trước khi xuất kho</div>
              <label className="inline-flex items-center gap-1.5 px-3 py-2 rounded-md border border-border cursor-pointer hover:bg-surface-muted font-semibold">
                <Upload className="w-4 h-4 text-primary" /> Tải ảnh trước giao
                <input
                  type="file"
                  accept="image/*"
                  className="hidden"
                  onChange={async (e) => {
                    const f = e.target.files?.[0];
                    if (!f) return;
                    const res = await api.uploadFile(f, 'products');
                    setPrePhoto(res.relativeUrl);
                  }}
                />
              </label>
              {prePhoto && <img src={resolveMediaUrl(prePhoto)} alt="Trước giao" className="w-full h-36 object-cover rounded-lg border border-border" />}
            </div>
            <div className="space-y-2">
              <div className="font-semibold">Ảnh bàn giao tại công trình</div>
              <label className="inline-flex items-center gap-1.5 px-3 py-2 rounded-md border border-border cursor-pointer hover:bg-surface-muted font-semibold">
                <Upload className="w-4 h-4 text-success" /> Tải ảnh bàn giao
                <input
                  type="file"
                  accept="image/*"
                  className="hidden"
                  onChange={async (e) => {
                    const f = e.target.files?.[0];
                    if (!f) return;
                    const res = await api.uploadFile(f, 'products');
                    setProofPhoto(res.relativeUrl);
                  }}
                />
              </label>
              {proofPhoto && <img src={resolveMediaUrl(proofPhoto)} alt="Bàn giao" className="w-full h-36 object-cover rounded-lg border border-border" />}
            </div>
          </div>
          <div>
            <label className="font-semibold block mb-1">Người ký nhận tại công trình</label>
            <Input value={receiverSig} onChange={(e) => setReceiverSig(e.target.value)} placeholder="VD: Anh Hùng - Giám sát công trình đã kiểm đủ kiện" />
          </div>
          <div className="flex justify-end gap-2">
            <Button variant="outline" onClick={() => setPhotoTarget(null)}>Đóng</Button>
            <Button
              variant="primary"
              onClick={async () => {
                if (!photoTarget) return;
                try {
                  await api.put(`/api/deliveries/${photoTarget.id}/photos`, {
                    preDeliveryPhoto: prePhoto,
                    proofPhoto,
                    receiverSignature: receiverSig,
                  });
                  setPhotoTarget(null);
                  qc.invalidateQueries({ queryKey: ['deliveries-page'] });
                  addToast({ type: 'success', title: 'Đã lưu ảnh & xác nhận giao hàng' });
                } catch (err) {
                  addToast({ type: 'error', title: 'Lỗi lưu ảnh giao hàng', message: err instanceof Error ? err.message : String(err) });
                }
              }}
            >
              Lưu hồ sơ ảnh
            </Button>
          </div>
        </div>
      </Modal>
    </div>
  );
};
