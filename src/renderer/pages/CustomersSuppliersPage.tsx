import React, { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { AlertTriangle, Building2, Edit3, Plus, Search, Tag, Trash2, Users } from 'lucide-react';
import { api } from '@renderer/lib/api';
import { useAppStore } from '@renderer/store/appStore';
import { Badge, Button, Card, Input, Modal, Select } from '@renderer/components/ui/Primitives';
import { CUSTOMER_GROUPS } from '@shared/constants/domain';
import { formatVND, toIntVND } from '@shared/utils/vietnamese';

export const CustomersPage: React.FC = () => {
  const qc = useQueryClient();
  const { addToast, hasPermission } = useAppStore();
  const canManage = hasPermission('customers.manage');
  const canManagePricing = hasPermission('pricing.manage');

  const [search, setSearch] = useState('');
  const [group, setGroup] = useState('');
  const [modalOpen, setModalOpen] = useState(false);
  const [editId, setEditId] = useState<number | null>(null);
  const [phoneDupWarning, setPhoneDupWarning] = useState('');
  const [priceCustomer, setPriceCustomer] = useState<{ id: number; name: string } | null>(null);
  const [overridePid, setOverridePid] = useState<number | ''>('');
  const [overridePrice, setOverridePrice] = useState(0);
  const [form, setForm] = useState({
    name: '',
    phone: '',
    email: '',
    address: '',
    tax_code: '',
    invoice_company_name: '',
    customer_group: 'retail',
    price_list_id: '' as string | number,
    debt_limit: 0,
    notes: '',
  });

  const params = new URLSearchParams({ limit: '100' });
  if (search.trim()) params.set('search', search.trim());
  if (group) params.set('group', group);

  const { data: res } = useQuery({
    queryKey: ['customers-page', params.toString()],
    queryFn: () => api.get<{ items: Array<Record<string, unknown>>; total: number }>(`/api/customers?${params.toString()}`),
  });
  const { data: priceLists = [] } = useQuery({
    queryKey: ['price-lists'],
    queryFn: () => api.get<Array<{ id: number; name: string }>>('/api/price-lists'),
  });
  const { data: customerOverrides = [] } = useQuery({
    queryKey: ['cust-modal-overrides', priceCustomer?.id],
    queryFn: () => api.get<Array<Record<string, unknown>>>(`/api/customers/${priceCustomer?.id}/price-overrides`),
    enabled: Boolean(priceCustomer),
  });
  const { data: prodOptions } = useQuery({
    queryKey: ['cust-modal-products'],
    queryFn: () => api.get<{ items: Array<{ id: number; sku: string; name: string; retail_price: number }> }>('/api/products?limit=200'),
    enabled: Boolean(priceCustomer),
  });

  const checkPhone = async (phone: string) => {
    if (!phone.trim() || editId) {
      setPhoneDupWarning('');
      return;
    }
    const check = await api.get<{ exists: boolean; matches: Array<{ name: string; code: string }> }>(
      `/api/customers/check-phone?phone=${encodeURIComponent(phone.trim())}`
    );
    if (check.exists) {
      setPhoneDupWarning(`Cảnh báo: SĐT này đã thuộc về ${check.matches.map((m) => `${m.name} (${m.code})`).join(', ')}`);
    } else {
      setPhoneDupWarning('');
    }
  };

  const handleSave = async () => {
    if (!form.name.trim()) return;
    const payload = {
      ...form,
      price_list_id: form.price_list_id ? Number(form.price_list_id) : null,
      debt_limit: toIntVND(form.debt_limit),
    };
    if (editId) {
      await api.put(`/api/customers/${editId}`, payload);
      addToast({ type: 'success', title: 'Đã cập nhật hồ sơ khách hàng' });
    } else {
      await api.post('/api/customers', payload);
      addToast({ type: 'success', title: 'Đã thêm khách hàng mới' });
    }
    setModalOpen(false);
    qc.invalidateQueries({ queryKey: ['customers-page'] });
  };

  return (
    <div className="p-5 space-y-4 max-w-[1680px] mx-auto">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold text-ink">Quản lý Khách hàng</h1>
          <p className="text-xs text-ink-secondary">Quản lý khách lẻ, thợ lắp đặt, nhà thầu, đại lý, hạn mức công nợ & bảng giá riêng</p>
        </div>
        {canManage && (
          <Button
            variant="primary"
            onClick={() => {
              setEditId(null);
              setPhoneDupWarning('');
              setForm({ name: '', phone: '', email: '', address: '', tax_code: '', invoice_company_name: '', customer_group: 'retail', price_list_id: '', debt_limit: 0, notes: '' });
              setModalOpen(true);
            }}
          >
            <Plus className="w-4 h-4" /> Thêm khách hàng
          </Button>
        )}
      </div>

      <Card className="p-3 flex flex-wrap gap-2.5">
        <div className="relative flex-1 min-w-[240px]">
          <Search className="w-4 h-4 text-ink-secondary absolute left-3 top-1/2 -translate-y-1/2" />
          <Input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Tìm tên khách, số điện thoại, mã KH, MST..." className="pl-9" />
        </div>
        <Select value={group} onChange={(e) => setGroup(e.target.value)} className="w-48">
          <option value="">Tất cả nhóm khách</option>
          {CUSTOMER_GROUPS.map((g) => <option key={g.value} value={g.value}>{g.label}</option>)}
        </Select>
      </Card>

      <Card className="overflow-x-auto">
        <table className="w-full text-xs text-left">
          <thead className="bg-surface-muted border-b border-border text-ink-secondary">
            <tr>
              <th className="p-3">Khách hàng</th>
              <th className="p-3">Nhóm & Bảng giá</th>
              <th className="p-3 text-right">Tổng chi tiêu</th>
              <th className="p-3 text-right">Tiền cọc chưa cấn</th>
              <th className="p-3 text-right">Dư nợ / Hạn mức</th>
              <th className="p-3 text-center">Công trình / Đơn</th>
              <th className="p-3 text-right">Sửa</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-border">
            {(res?.items ?? []).map((c) => (
              <tr key={String(c.id)} className="hover:bg-surface-muted/50">
                <td className="p-3">
                  <div className="font-bold text-ink">{String(c.name)}</div>
                  <div className="text-[11px] text-ink-secondary">{String(c.code)} • ĐT: {String(c.phone || '—')} • {String(c.address || '')}</div>
                </td>
                <td className="p-3">
                  <Badge tone="primary">{CUSTOMER_GROUPS.find((g) => g.value === c.customer_group)?.label || String(c.customer_group)}</Badge>
                  {Boolean(c.price_list_name) && <div className="text-[11px] text-ink-secondary mt-0.5">{String(c.price_list_name)}</div>}
                </td>
                <td className="p-3 text-right tabular-nums font-bold">{formatVND(Number(c.total_spent))}</td>
                <td className="p-3 text-right tabular-nums text-primary font-semibold">{formatVND(Number(c.deposit_balance))}</td>
                <td className="p-3 text-right tabular-nums">
                  <div className="font-bold text-danger">{formatVND(Number(c.debt_balance))}</div>
                  <div className="text-[10px] text-ink-secondary">HM: {Number(c.debt_limit) > 0 ? formatVND(Number(c.debt_limit)) : 'Không giới hạn'}</div>
                </td>
                <td className="p-3 text-center tabular-nums">{String(c.project_count)} CT / {String(c.order_count)} đơn</td>
                <td className="p-3 text-right">
                  <div className="inline-flex items-center gap-1">
                    {hasPermission('pricing.view') && (
                      <Button
                        size="sm"
                        variant="ghost"
                        title="Giá riêng từng sản phẩm"
                        onClick={() => {
                          setPriceCustomer({ id: Number(c.id), name: String(c.name) });
                          setOverridePid('');
                          setOverridePrice(0);
                        }}
                      >
                        <Tag className="w-4 h-4 text-primary" />
                      </Button>
                    )}
                    {canManage && (
                      <Button
                        size="sm"
                        variant="ghost"
                        title="Chỉnh sửa hồ sơ"
                        onClick={() => {
                          setEditId(Number(c.id));
                          setPhoneDupWarning('');
                          setForm({
                            name: String(c.name || ''),
                            phone: String(c.phone || ''),
                            email: String(c.email || ''),
                            address: String(c.address || ''),
                            tax_code: String(c.tax_code || ''),
                            invoice_company_name: String(c.invoice_company_name || ''),
                            customer_group: String(c.customer_group || 'retail'),
                            price_list_id: c.price_list_id ? Number(c.price_list_id) : '',
                            debt_limit: Number(c.debt_limit || 0),
                            notes: String(c.notes || ''),
                          });
                          setModalOpen(true);
                        }}
                      >
                        <Edit3 className="w-4 h-4" />
                      </Button>
                    )}
                  </div>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </Card>

      <Modal open={modalOpen} onClose={() => setModalOpen(false)} title={editId ? 'Cập nhật hồ sơ khách hàng' : 'Thêm khách hàng mới'} size="md">
        <div className="space-y-3 text-xs">
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            <div>
              <label className="font-semibold block mb-1">Tên khách hàng *</label>
              <Input value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} />
            </div>
            <div>
              <label className="font-semibold block mb-1">Số điện thoại</label>
              <Input
                value={form.phone}
                onChange={(e) => setForm({ ...form, phone: e.target.value })}
                onBlur={() => void checkPhone(form.phone)}
              />
            </div>
            {phoneDupWarning && (
              <div className="md:col-span-2 p-2.5 rounded-lg bg-warning-soft text-amber-800 flex items-center gap-2 font-semibold">
                <AlertTriangle className="w-4 h-4 shrink-0" /> {phoneDupWarning}
              </div>
            )}
            <div>
              <label className="font-semibold block mb-1">Nhóm khách hàng</label>
              <Select value={form.customer_group} onChange={(e) => setForm({ ...form, customer_group: e.target.value })}>
                {CUSTOMER_GROUPS.map((g) => <option key={g.value} value={g.value}>{g.label}</option>)}
              </Select>
            </div>
            <div>
              <label className="font-semibold block mb-1">Bảng giá mặc định riêng</label>
              <Select value={form.price_list_id} onChange={(e) => setForm({ ...form, price_list_id: e.target.value })}>
                <option value="">— Theo nhóm khách —</option>
                {priceLists.map((pl) => <option key={pl.id} value={pl.id}>{pl.name}</option>)}
              </Select>
            </div>
            <div>
              <label className="font-semibold block mb-1">Hạn mức công nợ (VND, 0 = không giới hạn)</label>
              <Input type="number" value={form.debt_limit} onChange={(e) => setForm({ ...form, debt_limit: toIntVND(e.target.value) })} />
            </div>
            <div>
              <label className="font-semibold block mb-1">Mã số thuế (Xuất hóa đơn)</label>
              <Input value={form.tax_code} onChange={(e) => setForm({ ...form, tax_code: e.target.value })} />
            </div>
            <div className="md:col-span-2">
              <label className="font-semibold block mb-1">Địa chỉ</label>
              <Input value={form.address} onChange={(e) => setForm({ ...form, address: e.target.value })} />
            </div>
            <div className="md:col-span-2">
              <label className="font-semibold block mb-1">Ghi chú</label>
              <Input value={form.notes} onChange={(e) => setForm({ ...form, notes: e.target.value })} />
            </div>
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <Button variant="outline" onClick={() => setModalOpen(false)}>Hủy</Button>
            <Button variant="primary" onClick={handleSave}>Lưu khách hàng</Button>
          </div>
        </div>
      </Modal>
      <Modal
        open={Boolean(priceCustomer)}
        onClose={() => setPriceCustomer(null)}
        title={`Bảng giá riêng cho khách: ${priceCustomer?.name || ''}`}
        size="lg"
      >
        {priceCustomer && (
          <div className="space-y-4 text-xs">
            {canManagePricing && (
              <div className="grid grid-cols-1 md:grid-cols-12 gap-2 items-end bg-surface-muted p-3 rounded-lg border border-border">
                <div className="md:col-span-6">
                  <label className="font-semibold block mb-1">Chọn sản phẩm</label>
                  <Select
                    value={overridePid}
                    onChange={(e) => {
                      const pid = e.target.value ? Number(e.target.value) : '';
                      setOverridePid(pid);
                      const found = (prodOptions?.items ?? []).find((p) => p.id === pid);
                      if (found) setOverridePrice(found.retail_price);
                    }}
                  >
                    <option value="">— Chọn mã hàng —</option>
                    {(prodOptions?.items ?? []).map((p) => (
                      <option key={p.id} value={p.id}>{p.sku} — {p.name}</option>
                    ))}
                  </Select>
                </div>
                <div className="md:col-span-3">
                  <label className="font-semibold block mb-1">Giá riêng (VND)</label>
                  <Input type="number" value={overridePrice} onChange={(e) => setOverridePrice(toIntVND(e.target.value))} className="tabular-nums font-bold" />
                </div>
                <div className="md:col-span-3">
                  <Button
                    variant="primary"
                    className="w-full"
                    disabled={!overridePid}
                    onClick={async () => {
                      await api.post(`/api/customers/${priceCustomer.id}/price-overrides`, {
                        product_id: Number(overridePid),
                        price: toIntVND(overridePrice),
                      });
                      setOverridePid('');
                      setOverridePrice(0);
                      qc.invalidateQueries({ queryKey: ['cust-modal-overrides', priceCustomer.id] });
                      addToast({ type: 'success', title: 'Đã lưu giá riêng cho khách hàng' });
                    }}
                  >
                    Lưu giá
                  </Button>
                </div>
              </div>
            )}

            <div className="border border-border rounded-lg overflow-hidden">
              <table className="w-full text-left">
                <thead className="bg-surface-muted border-b border-border text-ink-secondary">
                  <tr>
                    <th className="p-2.5">Sản phẩm</th>
                    <th className="p-2.5 text-right">Giá lẻ</th>
                    <th className="p-2.5 text-right">Giá riêng</th>
                    <th className="p-2.5 text-right">Xóa</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border">
                  {customerOverrides.length === 0 ? (
                    <tr><td colSpan={4} className="p-5 text-center text-ink-secondary">Chưa có giá riêng cho sản phẩm nào.</td></tr>
                  ) : (
                    customerOverrides.map((ov) => (
                      <tr key={String(ov.product_id)}>
                        <td className="p-2.5 font-semibold">{String(ov.sku)} — {String(ov.product_name)}</td>
                        <td className="p-2.5 text-right tabular-nums">{formatVND(Number(ov.retail_price))}</td>
                        <td className="p-2.5 text-right tabular-nums font-bold text-primary">{formatVND(Number(ov.price))}</td>
                        <td className="p-2.5 text-right">
                          {canManagePricing && (
                            <Button
                              size="sm"
                              variant="ghost"
                              onClick={async () => {
                                await api.delete(`/api/customers/${priceCustomer.id}/price-overrides/${ov.product_id}`);
                                qc.invalidateQueries({ queryKey: ['cust-modal-overrides', priceCustomer.id] });
                              }}
                            >
                              <Trash2 className="w-4 h-4 text-danger" />
                            </Button>
                          )}
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </div>
        )}
      </Modal>
    </div>
  );
};

export const SuppliersPage: React.FC = () => {
  const qc = useQueryClient();
  const { addToast, hasPermission } = useAppStore();
  const canManage = hasPermission('suppliers.manage');

  const [search, setSearch] = useState('');
  const [modalOpen, setModalOpen] = useState(false);
  const [editId, setEditId] = useState<number | null>(null);
  const [form, setForm] = useState({
    name: '',
    phone: '',
    address: '',
    tax_code: '',
    contact_person: '',
    payment_terms_days: 15,
    breakage_policy: 'Đổi mới 100% sứ nứt vỡ trong 48 giờ',
    notes: '',
  });

  const { data: suppliers = [] } = useQuery({
    queryKey: ['suppliers-page', search],
    queryFn: () => api.get<Array<Record<string, unknown>>>(`/api/suppliers${search ? `?search=${encodeURIComponent(search)}` : ''}`),
  });

  const handleSave = async () => {
    if (!form.name.trim()) return;
    if (editId) {
      await api.put(`/api/suppliers/${editId}`, form);
      addToast({ type: 'success', title: 'Đã cập nhật nhà cung cấp' });
    } else {
      await api.post('/api/suppliers', form);
      addToast({ type: 'success', title: 'Đã thêm nhà cung cấp mới' });
    }
    setModalOpen(false);
    qc.invalidateQueries({ queryKey: ['suppliers-page'] });
    qc.invalidateQueries({ queryKey: ['suppliers'] });
  };

  return (
    <div className="p-5 space-y-4 max-w-[1680px] mx-auto">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold text-ink">Quản lý Nhà cung cấp & Hãng phân phối</h1>
          <p className="text-xs text-ink-secondary">Quản lý điều kiện thanh toán, chính sách đổi vỡ sứ, ứng trước và công nợ phải trả</p>
        </div>
        {canManage && (
          <Button
            variant="primary"
            onClick={() => {
              setEditId(null);
              setForm({ name: '', phone: '', address: '', tax_code: '', contact_person: '', payment_terms_days: 15, breakage_policy: 'Đổi mới 100% sứ nứt vỡ trong 48 giờ', notes: '' });
              setModalOpen(true);
            }}
          >
            <Plus className="w-4 h-4" /> Thêm nhà cung cấp
          </Button>
        )}
      </div>

      <Card className="p-3">
        <Input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Tìm tên nhà cung cấp, SĐT, mã NCC..." />
      </Card>

      <Card className="overflow-x-auto">
        <table className="w-full text-xs text-left">
          <thead className="bg-surface-muted border-b border-border text-ink-secondary">
            <tr>
              <th className="p-3">Nhà cung cấp</th>
              <th className="p-3">Liên hệ & Điều khoản</th>
              <th className="p-3">Chính sách đổi vỡ</th>
              <th className="p-3 text-right">Đã ứng trước</th>
              <th className="p-3 text-right">Nợ phải trả</th>
              <th className="p-3 text-right">Sửa</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-border">
            {suppliers.map((s) => (
              <tr key={String(s.id)} className="hover:bg-surface-muted/50">
                <td className="p-3">
                  <div className="font-bold text-ink">{String(s.name)}</div>
                  <div className="text-[11px] text-ink-secondary">{String(s.code)} • MST: {String(s.tax_code || '—')}</div>
                </td>
                <td className="p-3">
                  <div>{String(s.contact_person || '—')} • {String(s.phone || '—')}</div>
                  <div className="text-[11px] text-ink-secondary">Hạn TT: {String(s.payment_terms_days)} ngày</div>
                </td>
                <td className="p-3 max-w-xs">{String(s.breakage_policy || '—')}</td>
                <td className="p-3 text-right tabular-nums text-primary font-semibold">{formatVND(Number(s.advance_balance))}</td>
                <td className="p-3 text-right tabular-nums text-danger font-bold">{formatVND(Number(s.debt_balance))}</td>
                <td className="p-3 text-right">
                  {canManage && (
                    <Button
                      size="sm"
                      variant="ghost"
                      onClick={() => {
                        setEditId(Number(s.id));
                        setForm({
                          name: String(s.name || ''),
                          phone: String(s.phone || ''),
                          address: String(s.address || ''),
                          tax_code: String(s.tax_code || ''),
                          contact_person: String(s.contact_person || ''),
                          payment_terms_days: Number(s.payment_terms_days || 0),
                          breakage_policy: String(s.breakage_policy || ''),
                          notes: String(s.notes || ''),
                        });
                        setModalOpen(true);
                      }}
                    >
                      <Edit3 className="w-4 h-4" />
                    </Button>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </Card>

      <Modal open={modalOpen} onClose={() => setModalOpen(false)} title={editId ? 'Cập nhật nhà cung cấp' : 'Thêm nhà cung cấp'} size="md">
        <div className="space-y-3 text-xs">
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            <div className="md:col-span-2">
              <label className="font-semibold block mb-1">Tên nhà cung cấp / Hãng *</label>
              <Input value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} />
            </div>
            <div>
              <label className="font-semibold block mb-1">Số điện thoại</label>
              <Input value={form.phone} onChange={(e) => setForm({ ...form, phone: e.target.value })} />
            </div>
            <div>
              <label className="font-semibold block mb-1">Người liên hệ</label>
              <Input value={form.contact_person} onChange={(e) => setForm({ ...form, contact_person: e.target.value })} />
            </div>
            <div>
              <label className="font-semibold block mb-1">Mã số thuế</label>
              <Input value={form.tax_code} onChange={(e) => setForm({ ...form, tax_code: e.target.value })} />
            </div>
            <div>
              <label className="font-semibold block mb-1">Số ngày công nợ (Payment terms)</label>
              <Input type="number" value={form.payment_terms_days} onChange={(e) => setForm({ ...form, payment_terms_days: Number(e.target.value) || 0 })} />
            </div>
            <div className="md:col-span-2">
              <label className="font-semibold block mb-1">Địa chỉ</label>
              <Input value={form.address} onChange={(e) => setForm({ ...form, address: e.target.value })} />
            </div>
            <div className="md:col-span-2">
              <label className="font-semibold block mb-1">Chính sách đổi trả sứ nứt vỡ / thiếu phụ kiện</label>
              <Input value={form.breakage_policy} onChange={(e) => setForm({ ...form, breakage_policy: e.target.value })} />
            </div>
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <Button variant="outline" onClick={() => setModalOpen(false)}>Hủy</Button>
            <Button variant="primary" onClick={handleSave}>Lưu nhà cung cấp</Button>
          </div>
        </div>
      </Modal>
    </div>
  );
};
