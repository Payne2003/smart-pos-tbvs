import React, { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { KeyRound, Plus, Shield, UserCheck } from 'lucide-react';
import { api } from '@renderer/lib/api';
import { useAppStore } from '@renderer/store/appStore';
import { Badge, Button, Card, Input, Modal, Select, cn } from '@renderer/components/ui/Primitives';
import { formatDateTimeVN } from '@shared/utils/vietnamese';

export const StaffPage: React.FC = () => {
  const qc = useQueryClient();
  const { addToast, hasPermission } = useAppStore();
  const canManage = hasPermission('staff.manage');

  const [tab, setTab] = useState<'users' | 'roles'>('users');
  const [selectedRoleId, setSelectedRoleId] = useState<number>(3);
  const [createOpen, setCreateOpen] = useState(false);
  const [form, setForm] = useState({
    username: '',
    password: '',
    approval_pin: '',
    full_name: '',
    phone: '',
    role_id: 3,
  });

  const { data: users = [] } = useQuery({
    queryKey: ['staff-users'],
    queryFn: () => api.get<Array<Record<string, unknown>>>('/api/staff/users'),
  });
  const { data: rolesRes } = useQuery({
    queryKey: ['staff-roles'],
    queryFn: () =>
      api.get<{
        roles: Array<{ id: number; code: string; name: string; description: string; permissions: string[] }>;
        catalog: Array<{ code: string; group: string; label: string }>;
      }>('/api/staff/roles'),
  });

  const roles = rolesRes?.roles ?? [];
  const catalog = rolesRes?.catalog ?? [];
  const activeRole = roles.find((r) => r.id === selectedRoleId) || roles[0];

  const groupedCatalog = catalog.reduce<Record<string, Array<{ code: string; label: string }>>>((acc, p) => {
    acc[p.group] = acc[p.group] ?? [];
    acc[p.group].push({ code: p.code, label: p.label });
    return acc;
  }, {});

  const toggleRolePermission = async (permCode: string) => {
    if (!activeRole || !canManage) return;
    const has = activeRole.permissions.includes(permCode);
    const next = has
      ? activeRole.permissions.filter((p) => p !== permCode)
      : [...activeRole.permissions, permCode];
    await api.put(`/api/staff/roles/${activeRole.id}/permissions`, { permissions: next });
    qc.invalidateQueries({ queryKey: ['staff-roles'] });
    addToast({ type: 'success', title: `Đã cập nhật quyền cho vai trò "${activeRole.name}"` });
  };

  return (
    <div className="p-5 space-y-4 max-w-[1680px] mx-auto">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold text-ink">Nhân viên & Phân quyền chi tiết (8 vai trò)</h1>
          <p className="text-xs text-ink-secondary">
            Kiểm tra quyền tại cả Backend & Frontend • Mật khẩu băm an toàn bằng scrypt • Ẩn giá vốn, lợi nhuận và doanh thu cửa hàng theo vai trò
          </p>
        </div>
        <div className="flex gap-2">
          <div className="inline-flex bg-surface border border-border rounded-lg p-1 gap-1">
            <button onClick={() => setTab('users')} className={cn('px-3 py-1.5 rounded-md text-xs font-semibold inline-flex items-center gap-1.5', tab === 'users' ? 'bg-primary text-white' : 'text-ink-secondary')}>
              <UserCheck className="w-3.5 h-3.5" /> Tài khoản nhân viên ({users.length})
            </button>
            <button onClick={() => setTab('roles')} className={cn('px-3 py-1.5 rounded-md text-xs font-semibold inline-flex items-center gap-1.5', tab === 'roles' ? 'bg-primary text-white' : 'text-ink-secondary')}>
              <Shield className="w-3.5 h-3.5" /> Ma trận phân quyền
            </button>
          </div>
          {canManage && (
            <Button variant="primary" size="sm" onClick={() => setCreateOpen(true)}>
              <Plus className="w-4 h-4" /> Thêm nhân viên
            </Button>
          )}
        </div>
      </div>

      {tab === 'users' ? (
        <Card className="overflow-x-auto">
          <table className="w-full text-xs text-left">
            <thead className="bg-surface-muted border-b border-border text-ink-secondary">
              <tr>
                <th className="p-3">Họ tên / Tên đăng nhập</th>
                <th className="p-3">Vai trò</th>
                <th className="p-3">Số điện thoại</th>
                <th className="p-3">Đăng nhập gần nhất</th>
                <th className="p-3">Trạng thái</th>
                <th className="p-3 text-right">Thao tác</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {users.map((u) => (
                <tr key={String(u.id)}>
                  <td className="p-3">
                    <div className="font-bold text-ink">{String(u.full_name)}</div>
                    <div className="text-[11px] font-mono text-ink-secondary">@{String(u.username)}</div>
                  </td>
                  <td className="p-3"><Badge tone="primary">{String(u.role_name)}</Badge></td>
                  <td className="p-3">{String(u.phone || '—')}</td>
                  <td className="p-3 tabular-nums">{u.last_login_at ? formatDateTimeVN(String(u.last_login_at)) : 'Chưa đăng nhập'}</td>
                  <td className="p-3">
                    <Badge tone={Number(u.is_active) === 1 ? 'success' : 'danger'}>
                      {Number(u.is_active) === 1 ? 'Đang hoạt động' : 'Đã khóa'}
                    </Badge>
                  </td>
                  <td className="p-3 text-right">
                    {canManage && String(u.role_code) !== 'owner' && (
                      <Button
                        size="sm"
                        variant="outline"
                        onClick={async () => {
                          await api.put(`/api/staff/users/${u.id}`, { is_active: Number(u.is_active) === 1 ? 0 : 1 });
                          qc.invalidateQueries({ queryKey: ['staff-users'] });
                          addToast({ type: 'success', title: 'Đã đổi trạng thái tài khoản' });
                        }}
                      >
                        {Number(u.is_active) === 1 ? 'Khóa tài khoản' : 'Mở khóa'}
                      </Button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </Card>
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
          <Card className="lg:col-span-3 p-3 space-y-1">
            <div className="text-xs font-bold text-ink-secondary uppercase px-2 py-1">8 Vai trò hệ thống</div>
            {roles.map((r) => (
              <button
                key={r.id}
                onClick={() => setSelectedRoleId(r.id)}
                className={cn(
                  'w-full text-left p-2.5 rounded-lg text-xs',
                  activeRole?.id === r.id ? 'bg-primary text-white font-bold' : 'hover:bg-surface-muted text-ink'
                )}
              >
                <div>{r.name}</div>
                <div className={cn('text-[10px] mt-0.5', activeRole?.id === r.id ? 'text-blue-100' : 'text-ink-secondary')}>
                  {r.permissions.length} quyền được cấp
                </div>
              </button>
            ))}
          </Card>

          <Card className="lg:col-span-9 p-4 space-y-4">
            {activeRole && (
              <>
                <div className="border-b border-border pb-3">
                  <div className="text-base font-bold text-ink">{activeRole.name}</div>
                  <div className="text-xs text-ink-secondary">{activeRole.description}</div>
                </div>
                <div className="grid grid-cols-1 md:grid-cols-2 gap-4 text-xs">
                  {Object.entries(groupedCatalog).map(([group, perms]) => (
                    <div key={group} className="p-3.5 rounded-xl bg-surface-muted border border-border space-y-2">
                      <div className="font-bold text-primary uppercase text-[11px]">{group}</div>
                      {perms.map((p) => {
                        const checked = activeRole.permissions.includes(p.code);
                        return (
                          <label key={p.code} className="flex items-center gap-2 cursor-pointer">
                            <input
                              type="checkbox"
                              disabled={!canManage || activeRole.code === 'owner'}
                              checked={checked}
                              onChange={() => void toggleRolePermission(p.code)}
                            />
                            <span className={cn(checked ? 'text-ink font-medium' : 'text-ink-secondary')}>{p.label}</span>
                          </label>
                        );
                      })}
                    </div>
                  ))}
                </div>
              </>
            )}
          </Card>
        </div>
      )}

      <Modal open={createOpen} onClose={() => setCreateOpen(false)} title="Thêm tài khoản nhân viên mới" size="sm">
        <div className="space-y-3 text-xs">
          <div>
            <label className="font-semibold block mb-1">Họ và tên *</label>
            <Input value={form.full_name} onChange={(e) => setForm({ ...form, full_name: e.target.value })} />
          </div>
          <div>
            <label className="font-semibold block mb-1">Tên đăng nhập *</label>
            <Input value={form.username} onChange={(e) => setForm({ ...form, username: e.target.value })} />
          </div>
          <div>
            <label className="font-semibold block mb-1">Mật khẩu (tối thiểu 4 ký tự) *</label>
            <Input type="password" value={form.password} onChange={(e) => setForm({ ...form, password: e.target.value })} />
          </div>
          <div>
            <label className="font-semibold block mb-1">Vai trò phân quyền *</label>
            <Select value={form.role_id} onChange={(e) => setForm({ ...form, role_id: Number(e.target.value) })}>
              {roles.map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}
            </Select>
          </div>
          <div>
            <label className="font-semibold block mb-1">Số điện thoại</label>
            <Input value={form.phone} onChange={(e) => setForm({ ...form, phone: e.target.value })} />
          </div>
          <div>
            <label className="font-semibold block mb-1">Mã PIN phê duyệt nhanh (dành cho Quản lý)</label>
            <Input value={form.approval_pin} onChange={(e) => setForm({ ...form, approval_pin: e.target.value })} placeholder="Tùy chọn" />
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <Button variant="outline" onClick={() => setCreateOpen(false)}>Hủy</Button>
            <Button
              variant="primary"
              disabled={!form.username || form.password.length < 4 || !form.full_name}
              onClick={async () => {
                await api.post('/api/staff/users', form);
                setCreateOpen(false);
                qc.invalidateQueries({ queryKey: ['staff-users'] });
                addToast({ type: 'success', title: `Đã tạo tài khoản @${form.username}` });
              }}
            >
              <KeyRound className="w-4 h-4" /> Tạo tài khoản
            </Button>
          </div>
        </div>
      </Modal>
    </div>
  );
};
