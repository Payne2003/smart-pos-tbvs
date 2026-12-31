import React, { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { CheckCircle2, Plus, Wrench } from 'lucide-react';
import { api } from '@renderer/lib/api';
import { useAppStore } from '@renderer/store/appStore';
import { Badge, Button, Card, Input, Modal, Select } from '@renderer/components/ui/Primitives';
import { formatDateVN, formatVND, toIntVND } from '@shared/utils/vietnamese';

export const InstallationsPage: React.FC = () => {
  const qc = useQueryClient();
  const { addToast, hasPermission } = useAppStore();
  const canManage = hasPermission('install.manage');

  const [acceptModal, setAcceptModal] = useState<Record<string, unknown> | null>(null);
  const [siteReady, setSiteReady] = useState(true);
  const [waterReady, setWaterReady] = useState(true);
  const [leakPassed, setLeakPassed] = useState(true);
  const [extraName, setExtraName] = useState('');
  const [extraPrice, setExtraPrice] = useState(0);
  const [custApprovedExtra, setCustApprovedExtra] = useState(false);
  const [laborCost, setLaborCost] = useState(400000);
  const [notes, setNotes] = useState('Đã kiểm tra áp lực nước và chống rò rỉ đạt chuẩn.');

  const { data: installs = [] } = useQuery({
    queryKey: ['installations-page'],
    queryFn: () => api.get<Array<Record<string, unknown>>>('/api/installations'),
  });

  return (
    <div className="p-5 space-y-4 max-w-[1680px] mx-auto">
      <div>
        <h1 className="text-xl font-bold text-ink">Quản lý Lắp đặt & Nghiệm thu công trình</h1>
        <p className="text-xs text-ink-secondary">
          Phân công thợ kỹ thuật, xác nhận mặt bằng/điểm chờ, ghi vật tư phát sinh (khách duyệt), kiểm tra rò nước và hạch toán công thợ trực tiếp
        </p>
      </div>

      <Card className="overflow-x-auto">
        <table className="w-full text-xs text-left">
          <thead className="bg-surface-muted border-b border-border text-ink-secondary">
            <tr>
              <th className="p-3">Mã phiếu lắp</th>
              <th className="p-3">Đơn hàng & Công trình</th>
              <th className="p-3">Thợ phụ trách / Ngày hẹn</th>
              <th className="p-3 text-right">Phí lắp đặt đơn</th>
              <th className="p-3 text-right">Vật tư phát sinh</th>
              <th className="p-3 text-right">Công thợ trực tiếp</th>
              <th className="p-3">Trạng thái</th>
              <th className="p-3 text-right">Nghiệm thu</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-border">
            {installs.length === 0 ? (
              <tr><td colSpan={8} className="p-10 text-center text-ink-secondary">Chưa có lịch lắp đặt nào. Phiếu lắp đặt tự động tạo khi chốt đơn có Công lắp đặt.</td></tr>
            ) : (
              installs.map((i) => (
                <tr key={String(i.id)}>
                  <td className="p-3 font-mono font-bold text-primary">{String(i.code)}</td>
                  <td className="p-3">
                    <div className="font-bold">{String(i.order_code)} — {String(i.customer_name || 'Khách lẻ')}</div>
                    <div className="text-[11px] text-ink-secondary">{String(i.project_name || '')} • {String(i.project_address || '')}</div>
                  </td>
                  <td className="p-3">
                    <div>{String(i.technician_name || 'Chưa phân thợ')}</div>
                    <div className="text-[11px] text-ink-secondary">{formatDateVN(String(i.scheduled_date || ''))}</div>
                  </td>
                  <td className="p-3 text-right tabular-nums font-semibold">{formatVND(Number(i.order_install_fee))}</td>
                  <td className="p-3 text-right tabular-nums">{formatVND(Number(i.extra_material_total))}</td>
                  <td className="p-3 text-right tabular-nums text-ink-secondary">{formatVND(Number(i.technician_labor_cost))}</td>
                  <td className="p-3">
                    <Badge tone={i.status === 'accepted' ? 'success' : 'warning'}>
                      {i.status === 'accepted' ? 'Đã nghiệm thu' : 'Chờ lắp / Đang lắp'}
                    </Badge>
                  </td>
                  <td className="p-3 text-right">
                    {canManage && i.status !== 'accepted' && (
                      <Button size="sm" variant="success" onClick={() => setAcceptModal(i)}>
                        <CheckCircle2 className="w-4 h-4" /> Nghiệm thu
                      </Button>
                    )}
                  </td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </Card>

      <Modal open={Boolean(acceptModal)} onClose={() => setAcceptModal(null)} title={`Biên bản nghiệm thu lắp đặt — ${String(acceptModal?.code || '')}`} size="md">
        <div className="space-y-3 text-xs">
          <div className="p-3.5 rounded-xl bg-surface-muted border border-border space-y-2">
            <div className="font-bold text-ink">Checklist kỹ thuật bắt buộc</div>
            <label className="flex items-center gap-2 cursor-pointer">
              <input type="checkbox" checked={siteReady} onChange={(e) => setSiteReady(e.target.checked)} />
              <span>Đã xác nhận mặt bằng ốp lát hoàn thiện trước lắp đặt</span>
            </label>
            <label className="flex items-center gap-2 cursor-pointer">
              <input type="checkbox" checked={waterReady} onChange={(e) => setWaterReady(e.target.checked)} />
              <span>Đã kiểm tra đúng tâm xả & điểm chờ cấp thoát nước</span>
            </label>
            <label className="flex items-center gap-2 cursor-pointer">
              <input type="checkbox" checked={leakPassed} onChange={(e) => setLeakPassed(e.target.checked)} />
              <span>Đã xả thử áp lực & kiểm tra KHÔNG rò rỉ nước</span>
            </label>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="font-semibold block mb-1">Vật tư phát sinh (nếu có)</label>
              <Input value={extraName} onChange={(e) => setExtraName(e.target.value)} placeholder="VD: Keo silicon + dây nối dài" />
            </div>
            <div>
              <label className="font-semibold block mb-1">Chi phí vật tư phát sinh (VND)</label>
              <Input type="number" value={extraPrice} onChange={(e) => setExtraPrice(toIntVND(e.target.value))} />
            </div>
          </div>
          {extraPrice > 0 && (
            <label className="flex items-center gap-2 p-2.5 rounded bg-warning-soft text-amber-900 font-semibold cursor-pointer">
              <input type="checkbox" checked={custApprovedExtra} onChange={(e) => setCustApprovedExtra(e.target.checked)} />
              <span>Khách hàng đã đồng ý thanh toán thêm {formatVND(extraPrice)} vật tư phát sinh</span>
            </label>
          )}

          <div>
            <label className="font-semibold block mb-1">Chi phí công thợ trực tiếp (tính vào lãi công trình)</label>
            <Input type="number" value={laborCost} onChange={(e) => setLaborCost(toIntVND(e.target.value))} />
          </div>
          <div>
            <label className="font-semibold block mb-1">Ghi chú biên bản nghiệm thu</label>
            <Input value={notes} onChange={(e) => setNotes(e.target.value)} />
          </div>

          <div className="flex justify-end gap-2 pt-2">
            <Button variant="outline" onClick={() => setAcceptModal(null)}>Hủy</Button>
            <Button
              variant="success"
              onClick={async () => {
                if (!acceptModal) return;
                await api.post(`/api/installations/${acceptModal.id}/accept`, {
                  siteReadyChecked: siteReady,
                  waterPointsChecked: waterReady,
                  leakTestPassed: leakPassed,
                  extraMaterials: extraPrice > 0 ? [{ name: extraName || 'Vật tư phụ phát sinh', qty: 1, unitPrice: extraPrice }] : [],
                  customerApprovedExtra: custApprovedExtra,
                  technicianLaborCost: laborCost,
                  acceptanceNotes: notes,
                });
                setAcceptModal(null);
                qc.invalidateQueries({ queryKey: ['installations-page'] });
                addToast({ type: 'success', title: 'Đã xác nhận nghiệm thu lắp đặt & cập nhật công nợ đơn hàng' });
              }}
            >
              Xác nhận nghiệm thu
            </Button>
          </div>
        </div>
      </Modal>
    </div>
  );
};
