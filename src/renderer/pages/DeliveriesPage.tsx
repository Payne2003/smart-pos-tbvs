import React from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { CheckCircle2, Printer, Truck } from 'lucide-react';
import { api } from '@renderer/lib/api';
import { useAppStore } from '@renderer/store/appStore';
import { Badge, Button, Card } from '@renderer/components/ui/Primitives';
import { buildDeliverySheetHtml } from '@renderer/lib/print-templates';
import { formatDateTimeVN, formatVND } from '@shared/utils/vietnamese';

export const DeliveriesPage: React.FC = () => {
  const qc = useQueryClient();
  const { settings, openPrintPreview, addToast, setActivePage } = useAppStore();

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
                    <Badge tone={d.status === 'delivered' ? 'success' : 'warning'}>{String(d.status)}</Badge>
                    {Number(d.cod_reconciled) === 1 && <Badge tone="primary">Đã đối soát COD</Badge>}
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
                      <Printer className="w-3.5 h-3.5" /> In phiếu giao
                    </Button>
                    {Number(d.cod_reconciled) === 0 && (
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
    </div>
  );
};
