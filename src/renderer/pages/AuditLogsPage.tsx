import React, { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Activity, Search } from 'lucide-react';
import { api } from '@renderer/lib/api';
import { Badge, Card, Input } from '@renderer/components/ui/Primitives';
import { formatDateTimeVN } from '@shared/utils/vietnamese';

export const AuditLogsPage: React.FC = () => {
  const [search, setSearch] = useState('');

  const { data } = useQuery({
    queryKey: ['audit-logs', search],
    queryFn: () =>
      api.get<{ items: Array<Record<string, unknown>>; total: number }>(
        `/api/audit-logs?limit=120${search.trim() ? `&search=${encodeURIComponent(search.trim())}` : ''}`
      ),
  });

  return (
    <div className="p-5 space-y-4 max-w-[1680px] mx-auto">
      <div>
        <h1 className="text-xl font-bold text-ink">Nhật ký hoạt động & Kiểm toán bảo mật</h1>
        <p className="text-xs text-ink-secondary">
          Ghi nhận tự động mọi thao tác đăng nhập, thay đổi giá, duyệt dưới giá sàn, hủy hóa đơn, hoàn tiền, điều chỉnh kho, xuất dữ liệu và phân quyền
        </p>
      </div>

      <Card className="p-3">
        <div className="relative">
          <Search className="w-4 h-4 text-ink-secondary absolute left-3 top-1/2 -translate-y-1/2" />
          <Input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Lọc theo tên nhân viên, mã hành động, mã chứng từ, lý do..." className="pl-9" />
        </div>
      </Card>

      <Card className="overflow-x-auto">
        <table className="w-full text-xs text-left">
          <thead className="bg-surface-muted border-b border-border text-ink-secondary">
            <tr>
              <th className="p-3">Thời gian</th>
              <th className="p-3">Nhân viên</th>
              <th className="p-3">Hành động</th>
              <th className="p-3">Đối tượng / Chứng từ</th>
              <th className="p-3">Người duyệt</th>
              <th className="p-3">Lý do & Chi tiết</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-border">
            {(data?.items ?? []).map((log) => {
              const act = String(log.action);
              const danger = act.includes('DENIED') || act.includes('FAILED') || act.includes('VOID') || act.includes('WRITEOFF');
              return (
                <tr key={String(log.id)} className="hover:bg-surface-muted/40">
                  <td className="p-3 tabular-nums whitespace-nowrap">{formatDateTimeVN(String(log.created_at))}</td>
                  <td className="p-3 font-semibold">{String(log.user_name || 'Hệ thống')}</td>
                  <td className="p-3"><Badge tone={danger ? 'danger' : 'primary'}>{act}</Badge></td>
                  <td className="p-3 font-mono">{String(log.entity_type)} / {String(log.entity_id || '—')}</td>
                  <td className="p-3">{String(log.approver_name || '—')}</td>
                  <td className="p-3 max-w-md truncate" title={String(log.after_json || '')}>
                    {String(log.reason || log.after_json || '—')}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </Card>
    </div>
  );
};
