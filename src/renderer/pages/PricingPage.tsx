import React, { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { AlertTriangle, BadgePercent, History, Plus, RotateCcw, Save, SlidersHorizontal, Trash2, Users } from 'lucide-react';
import { api } from '@renderer/lib/api';
import { useAppStore } from '@renderer/store/appStore';
import { Badge, Button, Card, Input, Modal, Select, cn } from '@renderer/components/ui/Primitives';
import { formatDateTimeVN, formatVND, toIntVND } from '@shared/utils/vietnamese';

export const PricingPage: React.FC = () => {
  const qc = useQueryClient();
  const { addToast, hasPermission } = useAppStore();
  const canManage = hasPermission('pricing.manage');
  const canSeeCost = hasPermission('sensitive.view_cost_price');

  const [tab, setTab] = useState<'lists' | 'customer_overrides' | 'bulk' | 'history'>('lists');
  const [selectedListId, setSelectedListId] = useState<number>(2); // Giá bán lẻ mặc định
  const [editedPrices, setEditedPrices] = useState<Record<number, number>>({});
  const [newListModal, setNewListModal] = useState(false);
  const [newListName, setNewListName] = useState('');
  const [newListCode, setNewListCode] = useState('');
  const [newListType, setNewListType] = useState('promo');

  // Customer-specific price overrides state
  const [overrideCustomerId, setOverrideCustomerId] = useState<number | ''>('');
  const [overrideProductId, setOverrideProductId] = useState<number | ''>('');
  const [overridePrice, setOverridePrice] = useState<number>(0);
  const [overrideFrom, setOverrideFrom] = useState('');
  const [overrideTo, setOverrideTo] = useState('');

  // Bulk update state
  const [bulkTarget, setBulkTarget] = useState<string>('retail');
  const [bulkCatId, setBulkCatId] = useState('');
  const [bulkBrandId, setBulkBrandId] = useState('');
  const [bulkMode, setBulkMode] = useState<'percent' | 'fixed_amount'>('percent');
  const [bulkValue, setBulkValue] = useState(5);
  const [bulkRounding, setBulkRounding] = useState(10000);
  const [bulkEffectiveFrom, setBulkEffectiveFrom] = useState('');
  const [bulkReason, setBulkReason] = useState('Điều chỉnh bảng giá theo thông báo hãng');
  const [bulkPreview, setBulkPreview] = useState<Array<Record<string, unknown>>>([]);

  const { data: priceLists = [] } = useQuery({
    queryKey: ['price-lists'],
    queryFn: () => api.get<Array<{ id: number; code: string; name: string; type: string; version: number; item_count: number }>>('/api/price-lists'),
  });
  const { data: listItems = [] } = useQuery({
    queryKey: ['price-list-items', selectedListId],
    queryFn: () => api.get<Array<Record<string, unknown>>>(`/api/price-lists/${selectedListId}/items`),
    enabled: Boolean(selectedListId),
  });
  const { data: history = [] } = useQuery({
    queryKey: ['price-history'],
    queryFn: () => api.get<Array<Record<string, unknown>>>('/api/pricing/history'),
    enabled: tab === 'history',
  });
  const { data: categories = [] } = useQuery({ queryKey: ['categories'], queryFn: () => api.get<Array<{ id: number; name: string }>>('/api/categories') });
  const { data: brands = [] } = useQuery({ queryKey: ['brands'], queryFn: () => api.get<Array<{ id: number; name: string }>>('/api/brands') });
  const { data: customersRes } = useQuery({
    queryKey: ['pricing-customers'],
    queryFn: () => api.get<{ items: Array<{ id: number; code: string; name: string; phone: string }> }>('/api/customers?limit=200'),
    enabled: tab === 'customer_overrides',
  });
  const { data: productsRes } = useQuery({
    queryKey: ['pricing-products'],
    queryFn: () => api.get<{ items: Array<{ id: number; sku: string; name: string; retail_price: number; floor_price: number }> }>('/api/products?limit=200'),
    enabled: tab === 'customer_overrides',
  });
  const { data: customerOverrides = [] } = useQuery({
    queryKey: ['customer-price-overrides', overrideCustomerId],
    queryFn: () => api.get<Array<Record<string, unknown>>>(`/api/customers/${overrideCustomerId}/price-overrides`),
    enabled: tab === 'customer_overrides' && Boolean(overrideCustomerId),
  });

  const handleSaveInlinePrices = async () => {
    const entries = Object.entries(editedPrices);
    if (entries.length === 0) return;
    await api.put(`/api/price-lists/${selectedListId}/items`, {
      items: entries.map(([pid, price]) => ({ product_id: Number(pid), price })),
      reason: 'Cập nhật giá trực tiếp trên bảng giá',
    });
    setEditedPrices({});
    qc.invalidateQueries({ queryKey: ['price-list-items', selectedListId] });
    qc.invalidateQueries({ queryKey: ['price-history'] });
    addToast({ type: 'success', title: `Đã lưu ${entries.length} mức giá mới (không ảnh hưởng hóa đơn đã chốt)` });
  };

  const handleRunBulkPreview = async () => {
    const res = await api.post<Array<Record<string, unknown>>>('/api/pricing/bulk-preview', {
      priceListId: bulkTarget === 'retail' ? 'retail' : Number(bulkTarget),
      categoryId: bulkCatId ? Number(bulkCatId) : undefined,
      brandId: bulkBrandId ? Number(bulkBrandId) : undefined,
      mode: bulkMode,
      value: Number(bulkValue),
      roundingStep: bulkRounding,
    });
    setBulkPreview(res);
  };

  const handleApplyBulk = async () => {
    if (bulkPreview.length === 0) return;
    await api.post('/api/pricing/bulk-apply', {
      priceListId: bulkTarget === 'retail' ? 'retail' : Number(bulkTarget),
      items: bulkPreview.map((r) => ({
        product_id: Number(r.product_id),
        old_price: Number(r.old_price),
        new_price: Number(r.new_price),
      })),
      effectiveFrom: bulkEffectiveFrom || null,
      reason: bulkReason || 'Cập nhật giá hàng loạt',
    });
    setBulkPreview([]);
    qc.invalidateQueries({ queryKey: ['price-list-items'] });
    qc.invalidateQueries({ queryKey: ['price-history'] });
    qc.invalidateQueries({ queryKey: ['products-page'] });
    addToast({ type: 'success', title: 'Đã áp dụng cập nhật giá hàng loạt & lưu phiên bản khôi phục' });
  };

  return (
    <div className="p-5 space-y-4 max-w-[1680px] mx-auto">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold text-ink">Quản lý giá chuyên sâu & Biên lợi nhuận</h1>
          <p className="text-xs text-ink-secondary">
            Thứ tự áp giá: Giá chốt đơn → Giá công trình → Giá riêng khách → Nhóm khách → Giá bán lẻ • Phân biệt rõ lãi/vốn (Markup) và biên gộp/doanh thu (Margin)
          </p>
        </div>
        <div className="flex gap-2">
          <div className="inline-flex bg-surface border border-border rounded-lg p-1 gap-1">
            {[
              { id: 'lists', label: 'Bảng giá', icon: BadgePercent },
              { id: 'customer_overrides', label: 'Giá riêng từng khách', icon: Users },
              { id: 'bulk', label: 'Tăng/giảm hàng loạt', icon: SlidersHorizontal },
              { id: 'history', label: 'Lịch sử & Khôi phục', icon: History },
            ].map((t) => (
              <button
                key={t.id}
                onClick={() => setTab(t.id as typeof tab)}
                className={cn(
                  'px-3 py-1.5 rounded-md text-xs font-semibold inline-flex items-center gap-1.5',
                  tab === t.id ? 'bg-primary text-white' : 'text-ink-secondary hover:text-ink'
                )}
              >
                <t.icon className="w-3.5 h-3.5" /> {t.label}
              </button>
            ))}
          </div>
          {canManage && (
            <Button variant="primary" size="sm" onClick={() => setNewListModal(true)}>+ Tạo bảng giá</Button>
          )}
        </div>
      </div>

      {tab === 'lists' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
          <Card className="lg:col-span-3 p-3 space-y-1.5">
            <div className="text-xs font-bold text-ink-secondary uppercase px-2 py-1">Danh sách bảng giá ({priceLists.length})</div>
            {priceLists.map((pl) => (
              <button
                key={pl.id}
                onClick={() => {
                  setSelectedListId(pl.id);
                  setEditedPrices({});
                }}
                className={cn(
                  'w-full text-left px-3 py-2.5 rounded-lg text-xs flex items-center justify-between',
                  selectedListId === pl.id ? 'bg-primary text-white font-bold' : 'hover:bg-surface-muted text-ink'
                )}
              >
                <div>
                  <div>{pl.name}</div>
                  <div className={cn('text-[10px]', selectedListId === pl.id ? 'text-blue-100' : 'text-ink-secondary')}>
                    v{pl.version} • {pl.item_count} mã tùy chỉnh
                  </div>
                </div>
                <span className="font-mono text-[10px] opacity-80">{pl.code}</span>
              </button>
            ))}
          </Card>

          <Card className="lg:col-span-9 overflow-hidden">
            <div className="p-3.5 border-b border-border flex items-center justify-between">
              <div className="text-sm font-bold text-ink">
                Chi tiết bảng giá: {priceLists.find((x) => x.id === selectedListId)?.name || '—'}
              </div>
              {canManage && Object.keys(editedPrices).length > 0 && (
                <Button variant="success" size="sm" onClick={handleSaveInlinePrices}>
                  <Save className="w-4 h-4" /> Lưu {Object.keys(editedPrices).length} thay đổi
                </Button>
              )}
            </div>
            <div className="overflow-x-auto max-h-[65vh]">
              <table className="w-full text-xs text-left">
                <thead className="bg-surface-muted border-b border-border text-ink-secondary sticky top-0">
                  <tr>
                    <th className="p-3">SKU / Sản phẩm</th>
                    {canSeeCost && <th className="p-3 text-right">Giá vốn</th>}
                    <th className="p-3 text-right">Giá sàn</th>
                    <th className="p-3 text-right">Giá áp dụng (VND)</th>
                    {canSeeCost && <th className="p-3 text-right">Lãi/Vốn (Markup)</th>}
                    {canSeeCost && <th className="p-3 text-right">Biên gộp/DT (Margin)</th>}
                  </tr>
                </thead>
                <tbody className="divide-y divide-border">
                  {listItems.map((item) => {
                    const pid = Number(item.product_id);
                    const curPrice = editedPrices[pid] ?? Number(item.list_price);
                    const floor = Number(item.floor_price || 0);
                    const cost = Number(item.cost_price || 0);
                    const belowFloor = floor > 0 && curPrice < floor;
                    const belowCost = canSeeCost && cost > 0 && curPrice < cost;
                    return (
                      <tr key={pid} className={cn(belowCost ? 'bg-danger-soft/40' : belowFloor ? 'bg-warning-soft/40' : '')}>
                        <td className="p-3">
                          <div className="font-bold text-ink">{String(item.name)}</div>
                          <div className="text-[11px] text-ink-secondary font-mono">{String(item.sku)} • {String(item.brand_name || '—')}</div>
                        </td>
                        {canSeeCost && <td className="p-3 text-right tabular-nums">{formatVND(cost)}</td>}
                        <td className="p-3 text-right tabular-nums text-ink-secondary">{formatVND(floor)}</td>
                        <td className="p-3 text-right">
                          <div className="inline-flex items-center gap-1.5">
                            {(belowCost || belowFloor) && <AlertTriangle className="w-4 h-4 text-danger" />}
                            <input
                              type="number"
                              disabled={!canManage}
                              value={curPrice}
                              onChange={(e) => setEditedPrices((prev) => ({ ...prev, [pid]: toIntVND(e.target.value) }))}
                              className="w-28 h-8 px-2 text-right font-bold border border-border rounded bg-surface tabular-nums"
                            />
                          </div>
                        </td>
                        {canSeeCost && (
                          <td className="p-3 text-right tabular-nums font-semibold">
                            {cost > 0 ? `${(((curPrice - cost) / cost) * 100).toFixed(1)}%` : '—'}
                          </td>
                        )}
                        {canSeeCost && (
                          <td className="p-3 text-right tabular-nums font-bold text-primary">
                            {curPrice > 0 ? `${(((curPrice - cost) / curPrice) * 100).toFixed(1)}%` : '—'}
                          </td>
                        )}
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </Card>
        </div>
      )}

      {tab === 'customer_overrides' && (
        <Card className="p-5 space-y-4 text-xs">
          <div className="grid grid-cols-1 md:grid-cols-12 gap-3 items-end">
            <div className="md:col-span-4">
              <label className="font-semibold block mb-1">Chọn khách hàng áp giá riêng *</label>
              <Select
                value={overrideCustomerId}
                onChange={(e) => setOverrideCustomerId(e.target.value ? Number(e.target.value) : '')}
              >
                <option value="">— Chọn khách hàng / thợ / nhà thầu —</option>
                {(customersRes?.items ?? []).map((c) => (
                  <option key={c.id} value={c.id}>{c.name} ({c.phone || c.code})</option>
                ))}
              </Select>
            </div>
            {overrideCustomerId && canManage && (
              <>
                <div className="md:col-span-3">
                  <label className="font-semibold block mb-1">Sản phẩm</label>
                  <Select
                    value={overrideProductId}
                    onChange={(e) => {
                      const pid = e.target.value ? Number(e.target.value) : '';
                      setOverrideProductId(pid);
                      const found = (productsRes?.items ?? []).find((p) => p.id === pid);
                      if (found) setOverridePrice(found.retail_price);
                    }}
                  >
                    <option value="">— Chọn sản phẩm —</option>
                    {(productsRes?.items ?? []).map((p) => (
                      <option key={p.id} value={p.id}>{p.sku} — {p.name}</option>
                    ))}
                  </Select>
                </div>
                <div className="md:col-span-2">
                  <label className="font-semibold block mb-1">Giá riêng (VND)</label>
                  <Input type="number" value={overridePrice} onChange={(e) => setOverridePrice(toIntVND(e.target.value))} className="tabular-nums font-bold" />
                </div>
                <div className="md:col-span-3 flex gap-2">
                  <Button
                    variant="primary"
                    className="w-full"
                    disabled={!overrideProductId}
                    onClick={async () => {
                      await api.post(`/api/customers/${overrideCustomerId}/price-overrides`, {
                        product_id: Number(overrideProductId),
                        price: toIntVND(overridePrice),
                        effective_from: overrideFrom || null,
                        effective_to: overrideTo || null,
                      });
                      setOverrideProductId('');
                      setOverridePrice(0);
                      setOverrideFrom('');
                      setOverrideTo('');
                      qc.invalidateQueries({ queryKey: ['customer-price-overrides', overrideCustomerId] });
                      addToast({ type: 'success', title: 'Đã lưu mức giá riêng cho khách hàng' });
                    }}
                  >
                    <Plus className="w-4 h-4" /> Lưu giá riêng
                  </Button>
                </div>
                <div className="md:col-span-3">
                  <label className="font-semibold block mb-1">Hiệu lực từ ngày (tùy chọn)</label>
                  <Input type="date" value={overrideFrom} onChange={(e) => setOverrideFrom(e.target.value)} />
                </div>
                <div className="md:col-span-3">
                  <label className="font-semibold block mb-1">Đến ngày (tùy chọn)</label>
                  <Input type="date" value={overrideTo} onChange={(e) => setOverrideTo(e.target.value)} />
                </div>
              </>
            )}
          </div>

          {overrideCustomerId ? (
            <div className="border border-border rounded-lg overflow-hidden">
              <table className="w-full text-left">
                <thead className="bg-surface-muted border-b border-border text-ink-secondary">
                  <tr>
                    <th className="p-3">SKU / Sản phẩm</th>
                    <th className="p-3 text-right">Giá bán lẻ gốc</th>
                    <th className="p-3 text-right">Giá sàn</th>
                    <th className="p-3 text-right">Giá riêng của khách</th>
                    <th className="p-3">Thời hạn áp dụng</th>
                    <th className="p-3 text-right">Xóa</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border">
                  {customerOverrides.length === 0 ? (
                    <tr><td colSpan={6} className="p-6 text-center text-ink-secondary">Khách hàng này chưa có mức giá riêng theo từng sản phẩm.</td></tr>
                  ) : (
                    customerOverrides.map((ov) => (
                      <tr key={String(ov.product_id)}>
                        <td className="p-3">
                          <div className="font-bold text-ink">{String(ov.product_name)}</div>
                          <div className="font-mono text-[11px] text-ink-secondary">{String(ov.sku)}</div>
                        </td>
                        <td className="p-3 text-right tabular-nums">{formatVND(Number(ov.retail_price))}</td>
                        <td className="p-3 text-right tabular-nums text-ink-secondary">{formatVND(Number(ov.floor_price))}</td>
                        <td className="p-3 text-right tabular-nums font-bold text-primary">{formatVND(Number(ov.price))}</td>
                        <td className="p-3 text-[11px] text-ink-secondary">
                          {ov.effective_from || ov.effective_to ? `${String(ov.effective_from || 'Nay')} → ${String(ov.effective_to || 'Không giới hạn')}` : 'Vô thời hạn'}
                        </td>
                        <td className="p-3 text-right">
                          {canManage && (
                            <Button
                              size="sm"
                              variant="ghost"
                              onClick={async () => {
                                await api.delete(`/api/customers/${overrideCustomerId}/price-overrides/${ov.product_id}`);
                                qc.invalidateQueries({ queryKey: ['customer-price-overrides', overrideCustomerId] });
                                addToast({ type: 'info', title: 'Đã gỡ mức giá riêng' });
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
          ) : (
            <div className="py-10 text-center text-ink-secondary border border-dashed border-border rounded-xl">
              Chọn một khách hàng ở trên để xem và thiết lập giá riêng theo từng mã thiết bị (ưu tiên cao hơn bảng giá nhóm).
            </div>
          )}
        </Card>
      )}

      {tab === 'bulk' && (
        <Card className="p-5 space-y-4 text-xs">
          <div className="grid grid-cols-1 md:grid-cols-4 gap-3">
            <div>
              <label className="font-semibold block mb-1">Bảng giá mục tiêu</label>
              <Select value={bulkTarget} onChange={(e) => setBulkTarget(e.target.value)}>
                <option value="retail">Giá bán lẻ gốc trên sản phẩm</option>
                {priceLists.map((pl) => <option key={pl.id} value={pl.id}>{pl.name}</option>)}
              </Select>
            </div>
            <div>
              <label className="font-semibold block mb-1">Lọc theo danh mục</label>
              <Select value={bulkCatId} onChange={(e) => setBulkCatId(e.target.value)}>
                <option value="">Tất cả danh mục</option>
                {categories.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
              </Select>
            </div>
            <div>
              <label className="font-semibold block mb-1">Lọc theo thương hiệu</label>
              <Select value={bulkBrandId} onChange={(e) => setBulkBrandId(e.target.value)}>
                <option value="">Tất cả thương hiệu</option>
                {brands.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
              </Select>
            </div>
            <div>
              <label className="font-semibold block mb-1">Làm tròn giá</label>
              <Select value={bulkRounding} onChange={(e) => setBulkRounding(Number(e.target.value))}>
                <option value={1000}>Làm tròn 1.000 ₫</option>
                <option value={10000}>Làm tròn 10.000 ₫</option>
                <option value={50000}>Làm tròn 50.000 ₫</option>
              </Select>
            </div>
            <div>
              <label className="font-semibold block mb-1">Kiểu điều chỉnh</label>
              <Select value={bulkMode} onChange={(e) => setBulkMode(e.target.value as 'percent' | 'fixed_amount')}>
                <option value="percent">Tăng / Giảm theo phần trăm (%)</option>
                <option value="fixed_amount">Tăng / Giảm số tiền cố định (VND)</option>
              </Select>
            </div>
            <div>
              <label className="font-semibold block mb-1">Giá trị (âm để giảm, dương để tăng)</label>
              <Input type="number" value={bulkValue} onChange={(e) => setBulkValue(Number(e.target.value))} />
            </div>
            <div>
              <label className="font-semibold block mb-1">Lịch hiệu lực (tùy chọn)</label>
              <Input type="datetime-local" value={bulkEffectiveFrom} onChange={(e) => setBulkEffectiveFrom(e.target.value)} />
            </div>
            <div>
              <label className="font-semibold block mb-1">Lý do điều chỉnh *</label>
              <Input value={bulkReason} onChange={(e) => setBulkReason(e.target.value)} />
            </div>
          </div>

          <div className="flex gap-2">
            <Button variant="primary" onClick={handleRunBulkPreview}>Xem trước giá cũ, mới & lãi dự kiến</Button>
            {bulkPreview.length > 0 && canManage && (
              <Button variant="success" onClick={handleApplyBulk}>Áp dụng ngay cho {bulkPreview.length} sản phẩm</Button>
            )}
          </div>

          {bulkPreview.length > 0 && (
            <div className="max-h-80 overflow-auto border border-border rounded-lg">
              <table className="w-full text-left">
                <thead className="bg-surface-muted border-b border-border">
                  <tr>
                    <th className="p-2.5">SKU / Sản phẩm</th>
                    <th className="p-2.5 text-right">Giá cũ</th>
                    <th className="p-2.5 text-right">Giá mới</th>
                    <th className="p-2.5 text-right">Chênh lệch</th>
                    <th className="p-2.5 text-right">Lãi/Vốn</th>
                    <th className="p-2.5 text-right">Biên gộp</th>
                    <th className="p-2.5">Cảnh báo</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border">
                  {bulkPreview.map((r) => (
                    <tr key={String(r.product_id)}>
                      <td className="p-2.5 font-semibold">{String(r.sku)} — {String(r.name)}</td>
                      <td className="p-2.5 text-right tabular-nums">{formatVND(Number(r.old_price))}</td>
                      <td className="p-2.5 text-right tabular-nums font-bold text-primary">{formatVND(Number(r.new_price))}</td>
                      <td className="p-2.5 text-right tabular-nums">{formatVND(Number(r.diff_amount))}</td>
                      <td className="p-2.5 text-right tabular-nums">{String(r.markup_percent)}%</td>
                      <td className="p-2.5 text-right tabular-nums">{String(r.gross_margin_percent)}%</td>
                      <td className="p-2.5">
                        {r.below_cost ? <Badge tone="danger">Dưới giá vốn</Badge> : r.below_floor ? <Badge tone="warning">Dưới giá sàn</Badge> : <Badge tone="success">An toàn</Badge>}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </Card>
      )}

      {tab === 'history' && (
        <Card className="overflow-hidden">
          <table className="w-full text-xs text-left">
            <thead className="bg-surface-muted border-b border-border text-ink-secondary">
              <tr>
                <th className="p-3">Mã đợt</th>
                <th className="p-3">Bảng giá</th>
                <th className="p-3">Số mã</th>
                <th className="p-3">Người thực hiện</th>
                <th className="p-3">Lý do</th>
                <th className="p-3">Thời gian</th>
                <th className="p-3 text-right">Khôi phục</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {history.map((h) => (
                <tr key={String(h.batch_id)}>
                  <td className="p-3 font-mono font-bold">{String(h.batch_id)}</td>
                  <td className="p-3">{String(h.price_list_name || 'Giá bán lẻ gốc')}</td>
                  <td className="p-3 tabular-nums">{String(h.product_count)}</td>
                  <td className="p-3">{String(h.changed_by_name || '—')}</td>
                  <td className="p-3">{String(h.reason || '—')}</td>
                  <td className="p-3 tabular-nums">{formatDateTimeVN(String(h.created_at))}</td>
                  <td className="p-3 text-right">
                    {canManage && (
                      <Button
                        size="sm"
                        variant="outline"
                        onClick={async () => {
                          await api.post(`/api/pricing/rollback/${h.batch_id}`);
                          qc.invalidateQueries({ queryKey: ['price-list-items'] });
                          qc.invalidateQueries({ queryKey: ['price-history'] });
                          addToast({ type: 'success', title: `Đã khôi phục giá trước đợt ${String(h.batch_id)}` });
                        }}
                      >
                        <RotateCcw className="w-3.5 h-3.5" /> Khôi phục giá cũ
                      </Button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </Card>
      )}

      <Modal open={newListModal} onClose={() => setNewListModal(false)} title="Tạo bảng giá mới" size="sm">
        <div className="space-y-3 text-xs">
          <div>
            <label className="font-semibold block mb-1">Mã bảng giá *</label>
            <Input value={newListCode} onChange={(e) => setNewListCode(e.target.value)} placeholder="VD: KM_TET_2027" />
          </div>
          <div>
            <label className="font-semibold block mb-1">Tên bảng giá *</label>
            <Input value={newListName} onChange={(e) => setNewListName(e.target.value)} placeholder="VD: Giá khuyến mại cuối năm" />
          </div>
          <div>
            <label className="font-semibold block mb-1">Loại bảng giá</label>
            <Select value={newListType} onChange={(e) => setNewListType(e.target.value)}>
              <option value="promo">Khuyến mại</option>
              <option value="project">Công trình</option>
              <option value="dealer">Đại lý</option>
              <option value="contractor">Nhà thầu</option>
              <option value="plumber">Thợ lắp đặt</option>
              <option value="vip">Khách VIP</option>
            </Select>
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <Button variant="outline" onClick={() => setNewListModal(false)}>Hủy</Button>
            <Button
              variant="primary"
              onClick={async () => {
                await api.post('/api/price-lists', { code: newListCode, name: newListName, type: newListType });
                setNewListModal(false);
                qc.invalidateQueries({ queryKey: ['price-lists'] });
                addToast({ type: 'success', title: 'Đã tạo bảng giá mới' });
              }}
            >
              Tạo bảng giá
            </Button>
          </div>
        </div>
      </Modal>
    </div>
  );
};
