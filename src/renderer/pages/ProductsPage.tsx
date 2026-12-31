import React, { useMemo, useRef, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  flexRender,
  getCoreRowModel,
  getSortedRowModel,
  useReactTable,
  type ColumnDef,
  type SortingState,
} from '@tanstack/react-table';
import { useVirtualizer } from '@tanstack/react-virtual';
import * as XLSX from 'xlsx';
import {
  ArrowUpDown,
  Barcode,
  Copy,
  Download,
  Edit3,
  FileSpreadsheet,
  Layers,
  Package,
  Plus,
  Search,
  Sparkles,
  Upload,
  CheckSquare,
} from 'lucide-react';
import { api, resolveMediaUrl } from '@renderer/lib/api';
import { useAppStore } from '@renderer/store/appStore';
import { Badge, Button, Card, Input, Modal, Select, cn } from '@renderer/components/ui/Primitives';
import { buildBarcodeLabelHtml } from '@renderer/lib/print-templates';
import { calculatePricingMetrics, formatVND, toIntVND } from '@shared/utils/vietnamese';

interface ProductRow {
  id: number;
  sku: string;
  barcode: string | null;
  manufacturer_code: string;
  name: string;
  category_id: number | null;
  category_name: string | null;
  brand_id: number | null;
  brand_name: string | null;
  supplier_id: number | null;
  product_type: string;
  color: string;
  material: string;
  dimensions: string;
  unit: string;
  cost_price?: number;
  purchase_price?: number;
  retail_price: number;
  floor_price: number;
  min_stock: number;
  target_stock: number;
  default_location_code: string;
  warranty_months: number;
  track_serial: number;
  is_active: number;
  available_qty: number;
  qty_sellable: number;
  qty_reserved: number;
  image_path: string;
  spec: Record<string, unknown>;
}

const EMPTY_FORM = {
  sku: '',
  barcode: '',
  manufacturer_code: '',
  name: '',
  category_id: '' as string | number,
  brand_id: '' as string | number,
  supplier_id: '' as string | number,
  product_type: 'standard',
  color: '',
  material: '',
  dimensions: '',
  unit: 'Cái',
  purchase_price: 0,
  cost_price: 0,
  retail_price: 0,
  floor_price: 0,
  min_stock: 2,
  target_stock: 10,
  default_location_code: '',
  warranty_months: 24,
  track_serial: 0,
  initial_stock: 0,
  image_path: '',
  tech_drawing_url: '',
  guide_url: '',
  replacement_sku: '',
  notes: '',
  spec: {
    flush_center_mm: '',
    drain_direction: '',
    seat_type: '',
    mount_type: '',
    cutout_size: '',
    faucet_holes: '',
    hot_cold: '',
    pressure_bar: '',
    install_type: '',
    power_supply: '',
    needs_tech_check: false,
    tech_check_note: '',
  },
  combo_items: [] as Array<{ component_product_id: number; quantity: number; is_included_in_box: number }>,
  accessories: [] as Array<{ accessory_product_id: number; relation_type: 'included' | 'recommended' | 'compatible'; default_qty: number; note: string }>,
};

export const ProductsPage: React.FC = () => {
  const qc = useQueryClient();
  const { addToast, openPrintPreview, hasPermission } = useAppStore();
  const canManage = hasPermission('products.manage');
  const canSeeCost = hasPermission('sensitive.view_cost_price');

  const [search, setSearch] = useState('');
  const [categoryId, setCategoryId] = useState('');
  const [brandId, setBrandId] = useState('');
  const [stockFilter, setStockFilter] = useState('all');
  const [specFlushCenter, setSpecFlushCenter] = useState('');
  const [specMountType, setSpecMountType] = useState('');
  const [specHotCold, setSpecHotCold] = useState('');
  const [page, setPage] = useState(1);
  const [selectedIds, setSelectedIds] = useState<number[]>([]);
  const [sorting, setSorting] = useState<SortingState>([]);
  const tableScrollRef = useRef<HTMLDivElement>(null);

  // Create/Edit modal
  const [modalOpen, setModalOpen] = useState(false);
  const [editingId, setEditingId] = useState<number | null>(null);
  const [form, setForm] = useState(EMPTY_FORM);
  const [saving, setSaving] = useState(false);

  // Bulk edit modal
  const [bulkOpen, setBulkOpen] = useState(false);
  const [bulkWarranty, setBulkWarranty] = useState('');
  const [bulkMinStock, setBulkMinStock] = useState('');
  const [bulkCatId, setBulkCatId] = useState('');

  // Excel import preview modal
  const [importOpen, setImportOpen] = useState(false);
  const [importPreview, setImportPreview] = useState<{
    rows: Array<Record<string, unknown> & { errors: string[]; warnings: string[] }>;
    summary: { totalRows: number; validRows: number; errorCount: number; warningCount: number; totalQty: number; totalInventoryValue: number };
  } | null>(null);
  const [importWhId, setImportWhId] = useState(1);

  const params = new URLSearchParams({ page: String(page), limit: '100', stockFilter });
  if (search.trim()) params.set('search', search.trim());
  if (categoryId) params.set('categoryId', categoryId);
  if (brandId) params.set('brandId', brandId);
  if (specFlushCenter) params.set('specFlushCenter', specFlushCenter);
  if (specMountType) params.set('specMountType', specMountType);
  if (specHotCold) params.set('specHotCold', specHotCold);

  const { data: prodRes, isLoading } = useQuery({
    queryKey: ['products-page', params.toString()],
    queryFn: () => api.get<{ items: ProductRow[]; total: number }>(`/api/products?${params.toString()}`),
  });
  const { data: categories = [] } = useQuery({
    queryKey: ['categories'],
    queryFn: () => api.get<Array<{ id: number; name: string; spec_group: string }>>('/api/categories'),
  });
  const { data: brands = [] } = useQuery({
    queryKey: ['brands'],
    queryFn: () => api.get<Array<{ id: number; name: string }>>('/api/brands'),
  });
  const { data: suppliers = [] } = useQuery({
    queryKey: ['suppliers'],
    queryFn: () => api.get<Array<{ id: number; name: string }>>('/api/suppliers'),
  });
  const { data: warehouses = [] } = useQuery({
    queryKey: ['warehouses'],
    queryFn: () => api.get<Array<{ id: number; name: string }>>('/api/warehouses'),
  });
  const { data: allSimpleProds } = useQuery({
    queryKey: ['products-simple-select'],
    queryFn: () => api.get<{ items: ProductRow[] }>('/api/products?limit=200'),
    enabled: modalOpen,
  });

  const items = prodRes?.items ?? [];
  const total = prodRes?.total ?? 0;

  const openCreate = () => {
    setEditingId(null);
    setForm(EMPTY_FORM);
    setModalOpen(true);
  };

  const openEdit = async (p: ProductRow) => {
    try {
      const detail = await api.get<
        ProductRow & {
          comboItems: Array<{ component_product_id: number; quantity: number; is_included_in_box: number }>;
          accessories: Array<{ accessory_product_id: number; relation_type: 'included' | 'recommended' | 'compatible'; default_qty: number; note: string }>;
          tech_drawing_url?: string;
          guide_url?: string;
          replacement_sku?: string;
          notes?: string;
        }
      >(`/api/products/${p.id}`);
      setEditingId(p.id);
      setForm({
        ...EMPTY_FORM,
        sku: detail.sku,
        barcode: detail.barcode || '',
        manufacturer_code: detail.manufacturer_code || '',
        name: detail.name,
        category_id: detail.category_id ?? '',
        brand_id: detail.brand_id ?? '',
        supplier_id: detail.supplier_id ?? '',
        product_type: detail.product_type,
        color: detail.color || '',
        material: detail.material || '',
        dimensions: detail.dimensions || '',
        unit: detail.unit || 'Cái',
        purchase_price: detail.purchase_price ?? 0,
        cost_price: detail.cost_price ?? 0,
        retail_price: detail.retail_price,
        floor_price: detail.floor_price,
        min_stock: detail.min_stock,
        target_stock: detail.target_stock,
        default_location_code: detail.default_location_code || '',
        warranty_months: detail.warranty_months,
        track_serial: detail.track_serial,
        image_path: detail.image_path || '',
        tech_drawing_url: detail.tech_drawing_url || '',
        guide_url: detail.guide_url || '',
        replacement_sku: detail.replacement_sku || '',
        notes: detail.notes || '',
        spec: { ...EMPTY_FORM.spec, ...(detail.spec as Record<string, never>) },
        combo_items: detail.comboItems || [],
        accessories: detail.accessories || [],
      });
      setModalOpen(true);
    } catch (err) {
      addToast({ type: 'error', title: 'Không thể tải chi tiết sản phẩm', message: String(err) });
    }
  };

  const handleSave = async () => {
    if (!form.sku.trim() || !form.name.trim()) {
      addToast({ type: 'warning', title: 'Vui lòng nhập mã SKU và tên sản phẩm' });
      return;
    }
    setSaving(true);
    try {
      const payload = {
        ...form,
        category_id: form.category_id ? Number(form.category_id) : null,
        brand_id: form.brand_id ? Number(form.brand_id) : null,
        supplier_id: form.supplier_id ? Number(form.supplier_id) : null,
        barcode: form.barcode.trim() || null,
        purchase_price: toIntVND(form.purchase_price),
        cost_price: toIntVND(form.cost_price || form.purchase_price),
        retail_price: toIntVND(form.retail_price),
        floor_price: toIntVND(form.floor_price),
      };
      if (editingId) {
        await api.put(`/api/products/${editingId}`, payload);
        addToast({ type: 'success', title: `Đã cập nhật sản phẩm ${form.sku}` });
      } else {
        await api.post('/api/products', payload);
        addToast({ type: 'success', title: `Đã thêm mới sản phẩm ${form.sku}` });
      }
      setModalOpen(false);
      qc.invalidateQueries({ queryKey: ['products-page'] });
      qc.invalidateQueries({ queryKey: ['pos-products'] });
    } catch (err) {
      addToast({ type: 'error', title: 'Lỗi lưu sản phẩm', message: err instanceof Error ? err.message : String(err) });
    } finally {
      setSaving(false);
    }
  };

  const handleUploadProductImage = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const res = await api.uploadFile(file, 'products');
      setForm((f) => ({ ...f, image_path: res.relativeUrl }));
      addToast({ type: 'success', title: 'Đã lưu ảnh sản phẩm vào máy POS' });
    } catch {
      addToast({ type: 'error', title: 'Tải ảnh thất bại' });
    }
  };

  const handleExcelSelect = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const buf = await file.arrayBuffer();
      const wb = XLSX.read(buf, { type: 'array' });
      const rows = XLSX.utils.sheet_to_json<Record<string, unknown>>(wb.Sheets[wb.SheetNames[0]]);
      const preview = await api.post<typeof importPreview>('/api/products/import/preview', { rows });
      setImportPreview(preview);
      setImportOpen(true);
    } catch (err) {
      addToast({ type: 'error', title: 'Không thể đọc file Excel', message: String(err) });
    }
    e.target.value = '';
  };

  const handleCommitImport = async () => {
    if (!importPreview) return;
    const validRows = importPreview.rows.filter((r) => r.errors.length === 0);
    if (validRows.length === 0) {
      addToast({ type: 'warning', title: 'Không có dòng hợp lệ để nhập' });
      return;
    }
    try {
      const res = await api.post<{ imported: number; skipped: unknown[] }>('/api/products/import/commit', {
        warehouseId: importWhId,
        skipInvalid: true,
        rows: validRows,
      });
      setImportOpen(false);
      qc.invalidateQueries({ queryKey: ['products-page'] });
      addToast({ type: 'success', title: `Đã nhập thành công ${res.imported} sản phẩm từ Excel` });
    } catch (err) {
      addToast({ type: 'error', title: 'Lỗi nhập Excel', message: String(err) });
    }
  };

  const handlePrintBarcodes = () => {
    const chosen = selectedIds.length > 0 ? items.filter((i) => selectedIds.includes(i.id)) : items.slice(0, 12);
    if (chosen.length === 0) return;
    const html = buildBarcodeLabelHtml(
      chosen.map((p) => ({
        sku: p.sku,
        barcode: p.barcode || p.sku,
        name: p.name,
        price: p.retail_price,
        location: p.default_location_code,
      }))
    );
    openPrintPreview({
      title: `In tem mã vạch (${chosen.length} mã hàng)`,
      html,
      pageSize: 'label',
      defaultPdfName: 'SmartPOS-Tem-Ma-Vach.pdf',
    });
  };

  const allChecked = items.length > 0 && items.every((i) => selectedIds.includes(i.id));
  const toggleAll = () => setSelectedIds(allChecked ? [] : items.map((i) => i.id));
  const toggleOne = (id: number) =>
    setSelectedIds((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]));

  const columns = useMemo<ColumnDef<ProductRow>[]>(() => {
    const cols: ColumnDef<ProductRow>[] = [
      {
        id: 'select',
        enableSorting: false,
        header: () => <input type="checkbox" checked={allChecked} onChange={toggleAll} />,
        cell: ({ row }) => (
          <input
            type="checkbox"
            checked={selectedIds.includes(row.original.id)}
            onChange={() => toggleOne(row.original.id)}
          />
        ),
      },
      {
        accessorKey: 'name',
        header: 'Sản phẩm / Thông số',
        cell: ({ row }) => {
          const p = row.original;
          const img = resolveMediaUrl(p.image_path);
          return (
            <div className="flex items-center gap-2.5">
              <div className="w-10 h-10 rounded-lg bg-surface-muted border border-border flex items-center justify-center overflow-hidden shrink-0">
                {img ? <img src={img} alt={p.name} className="w-full h-full object-cover" /> : <Package className="w-4 h-4 text-ink-secondary/60" />}
              </div>
              <div>
                <div className="font-bold text-ink text-[13px]">{p.name}</div>
                <div className="text-[11px] text-ink-secondary flex flex-wrap gap-1.5 mt-0.5">
                  <span className="font-mono font-semibold text-primary">{p.sku}</span>
                  {p.manufacturer_code && <span>• Mã hãng: {p.manufacturer_code}</span>}
                  {p.color && <span>• {p.color}</span>}
                  {p.dimensions && <span>• {p.dimensions}</span>}
                  {p.product_type === 'combo_assembled' && <Badge tone="primary">Combo ghép</Badge>}
                  {p.track_serial === 1 && <Badge tone="warning">Serial</Badge>}
                </div>
              </div>
            </div>
          );
        },
      },
      {
        accessorKey: 'category_name',
        header: 'Danh mục & Hãng',
        cell: ({ row }) => (
          <div>
            <div className="font-medium text-ink">{row.original.category_name || '—'}</div>
            <div className="text-[11px] text-ink-secondary">{row.original.brand_name || '—'}</div>
          </div>
        ),
      },
    ];

    if (canSeeCost) {
      cols.push({
        accessorKey: 'cost_price',
        header: 'Giá vốn',
        meta: { align: 'right' },
        cell: ({ row }) => <span className="tabular-nums font-medium">{formatVND(row.original.cost_price ?? 0)}</span>,
      });
    }

    cols.push(
      {
        accessorKey: 'retail_price',
        header: 'Giá bán lẻ',
        meta: { align: 'right' },
        cell: ({ row }) => <span className="tabular-nums font-bold text-primary">{formatVND(row.original.retail_price)}</span>,
      },
      {
        accessorKey: 'floor_price',
        header: 'Giá sàn',
        meta: { align: 'right' },
        cell: ({ row }) => <span className="tabular-nums text-ink-secondary">{formatVND(row.original.floor_price)}</span>,
      },
      {
        accessorKey: 'available_qty',
        header: 'Khả dụng',
        meta: { align: 'right' },
        cell: ({ row }) => {
          const p = row.original;
          return (
            <div className="tabular-nums">
              <Badge tone={p.available_qty <= 0 ? 'danger' : p.available_qty <= p.min_stock ? 'warning' : 'success'}>
                {p.available_qty} {p.unit}
              </Badge>
              {p.qty_reserved > 0 && <div className="text-[10px] text-ink-secondary mt-0.5">Giữ: {p.qty_reserved}</div>}
            </div>
          );
        },
      },
      {
        accessorKey: 'default_location_code',
        header: 'Vị trí / BH',
        cell: ({ row }) => (
          <div>
            <div className="font-mono text-[11px]">{row.original.default_location_code || '—'}</div>
            <div className="text-[11px] text-ink-secondary">BH {row.original.warranty_months} tháng</div>
          </div>
        ),
      },
      {
        id: 'actions',
        enableSorting: false,
        header: 'Thao tác',
        meta: { align: 'right' },
        cell: ({ row }) => {
          const p = row.original;
          return (
            <div className="inline-flex gap-1">
              {canManage && (
                <>
                  <Button size="sm" variant="ghost" onClick={() => void openEdit(p)} title="Chỉnh sửa">
                    <Edit3 className="w-4 h-4" />
                  </Button>
                  <Button
                    size="sm"
                    variant="ghost"
                    title="Sao chép sản phẩm"
                    onClick={async () => {
                      await api.post(`/api/products/${p.id}/duplicate`);
                      qc.invalidateQueries({ queryKey: ['products-page'] });
                      addToast({ type: 'success', title: `Đã sao chép sản phẩm ${p.sku}` });
                    }}
                  >
                    <Copy className="w-4 h-4" />
                  </Button>
                </>
              )}
            </div>
          );
        },
      }
    );

    return cols;
  }, [allChecked, selectedIds, canSeeCost, canManage, items]);

  const table = useReactTable({
    data: items,
    columns,
    state: { sorting },
    onSortingChange: setSorting,
    getCoreRowModel: getCoreRowModel(),
    getSortedRowModel: getSortedRowModel(),
  });

  const tableRows = table.getRowModel().rows;
  const rowVirtualizer = useVirtualizer({
    count: tableRows.length,
    getScrollElement: () => tableScrollRef.current,
    estimateSize: () => 64,
    overscan: 10,
  });
  const virtualRows = rowVirtualizer.getVirtualItems();
  const paddingTop = virtualRows.length > 0 ? virtualRows[0].start : 0;
  const paddingBottom =
    virtualRows.length > 0 ? rowVirtualizer.getTotalSize() - virtualRows[virtualRows.length - 1].end : 0;

  const formMetrics = calculatePricingMetrics(form.cost_price || form.purchase_price, form.retail_price);

  return (
    <div className="p-5 space-y-4 max-w-[1680px] mx-auto">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold text-ink">Quản lý hàng hóa & Danh mục thiết bị vệ sinh</h1>
          <p className="text-xs text-ink-secondary">
            Quản lý biến thể, bộ combo ghép/nguyên hộp, phụ kiện tương thích, thông số lắp đặt và tem mã vạch ({total} sản phẩm)
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <Button variant="outline" size="sm" onClick={() => api.downloadFile('/api/products/template', 'SmartPOS-Mau-Nhap-San-Pham.xlsx')}>
            <FileSpreadsheet className="w-4 h-4" /> File mẫu Excel
          </Button>
          {hasPermission('products.import_export') && (
            <>
              <label className="inline-flex items-center gap-1.5 h-9 px-3 rounded-sm border border-border bg-surface text-xs font-medium text-ink hover:bg-surface-muted cursor-pointer">
                <Upload className="w-4 h-4" /> Nhập Excel
                <input type="file" accept=".xlsx,.xls" className="hidden" onChange={handleExcelSelect} />
              </label>
              <Button variant="outline" size="sm" onClick={() => api.downloadFile('/api/products/export', 'SmartPOS-Hang-Hoa.xlsx')}>
                <Download className="w-4 h-4" /> Xuất Excel
              </Button>
            </>
          )}
          <Button variant="outline" size="sm" onClick={handlePrintBarcodes}>
            <Barcode className="w-4 h-4" /> In tem mã vạch {selectedIds.length > 0 ? `(${selectedIds.length})` : ''}
          </Button>
          {canManage && selectedIds.length > 0 && (
            <Button variant="secondary" size="sm" onClick={() => setBulkOpen(true)}>
              <CheckSquare className="w-4 h-4" /> Sửa hàng loạt ({selectedIds.length})
            </Button>
          )}
          {canManage && (
            <Button variant="primary" size="md" onClick={openCreate}>
              <Plus className="w-4 h-4" /> Thêm sản phẩm
            </Button>
          )}
        </div>
      </div>

      {/* Filters & Sanitary-Ware Tech Consultation Filters */}
      <Card className="p-3.5 space-y-2.5">
        <div className="flex flex-wrap items-center gap-2.5">
          <div className="relative flex-1 min-w-[240px]">
            <Search className="w-4 h-4 text-ink-secondary absolute left-3 top-1/2 -translate-y-1/2" />
            <Input
              value={search}
              onChange={(e) => {
                setSearch(e.target.value);
                setPage(1);
              }}
              placeholder="Tìm theo mã SKU, mã vạch, mã hãng, tên không dấu..."
              className="pl-9"
            />
          </div>
          <Select value={categoryId} onChange={(e) => { setCategoryId(e.target.value); setPage(1); }} className="w-44">
            <option value="">Tất cả danh mục</option>
            {categories.map((c) => (
              <option key={c.id} value={c.id}>{c.name}</option>
            ))}
          </Select>
          <Select value={brandId} onChange={(e) => { setBrandId(e.target.value); setPage(1); }} className="w-40">
            <option value="">Tất cả thương hiệu</option>
            {brands.map((b) => (
              <option key={b.id} value={b.id}>{b.name}</option>
            ))}
          </Select>
          <Select value={stockFilter} onChange={(e) => { setStockFilter(e.target.value); setPage(1); }} className="w-40">
            <option value="all">Tất cả trạng thái tồn</option>
            <option value="in_stock">Còn hàng bán</option>
            <option value="low_stock">Dưới định mức</option>
            <option value="out_of_stock">Hết hàng</option>
          </Select>
        </div>
        <div className="flex flex-wrap items-center gap-2 pt-1 border-t border-border/60 text-xs">
          <span className="font-semibold text-ink-secondary">Lọc kỹ thuật TBVS:</span>
          <Select value={specFlushCenter} onChange={(e) => { setSpecFlushCenter(e.target.value); setPage(1); }} className="w-40 h-8 text-xs">
            <option value="">Tâm xả: Tất cả</option>
            <option value="300">Tâm xả 300mm</option>
            <option value="305">Tâm xả 305mm</option>
            <option value="400">Tâm xả 400mm</option>
          </Select>
          <Select value={specMountType} onChange={(e) => { setSpecMountType(e.target.value); setPage(1); }} className="w-44 h-8 text-xs">
            <option value="">Kiểu lắp chậu: Tất cả</option>
            <option value="Đặt bàn">Đặt bàn</option>
            <option value="Âm bàn">Âm bàn</option>
            <option value="Bán âm">Bán âm bàn</option>
            <option value="Treo tường">Treo tường</option>
          </Select>
          <Select value={specHotCold} onChange={(e) => { setSpecHotCold(e.target.value); setPage(1); }} className="w-44 h-8 text-xs">
            <option value="">Sen vòi: Tất cả</option>
            <option value="Nóng lạnh">Nóng lạnh</option>
            <option value="Lạnh">Chỉ nước lạnh</option>
            <option value="Âm tường">Sen âm tường</option>
          </Select>
          {(specFlushCenter || specMountType || specHotCold) && (
            <Button
              size="sm"
              variant="ghost"
              onClick={() => {
                setSpecFlushCenter('');
                setSpecMountType('');
                setSpecHotCold('');
                setPage(1);
              }}
            >
              Xóa lọc kỹ thuật
            </Button>
          )}
        </div>
      </Card>

      {/* Virtualized TanStack Table */}
      <Card className="overflow-hidden">
        <div ref={tableScrollRef} className="overflow-auto max-h-[64vh]">
          <table className="w-full text-xs text-left">
            <thead className="bg-surface-muted border-b border-border text-ink-secondary uppercase sticky top-0 z-10">
              {table.getHeaderGroups().map((hg) => (
                <tr key={hg.id}>
                  {hg.headers.map((header) => {
                    const alignRight = (header.column.columnDef.meta as { align?: string } | undefined)?.align === 'right';
                    const canSort = header.column.getCanSort();
                    return (
                      <th
                        key={header.id}
                        className={cn(
                          'p-3 bg-surface-muted',
                          header.id === 'select' && 'w-9',
                          alignRight && 'text-right',
                          canSort && 'cursor-pointer select-none hover:text-ink'
                        )}
                        onClick={canSort ? header.column.getToggleSortingHandler() : undefined}
                      >
                        <div className={cn('inline-flex items-center gap-1', alignRight && 'justify-end')}>
                          {flexRender(header.column.columnDef.header, header.getContext())}
                          {canSort && <ArrowUpDown className="w-3 h-3 opacity-60" />}
                        </div>
                      </th>
                    );
                  })}
                </tr>
              ))}
            </thead>
            <tbody className="divide-y divide-border">
              {isLoading ? (
                <tr><td colSpan={columns.length} className="p-8 text-center text-ink-secondary">Đang tải danh mục hàng hóa...</td></tr>
              ) : tableRows.length === 0 ? (
                <tr><td colSpan={columns.length} className="p-10 text-center text-ink-secondary">Chưa có sản phẩm nào phù hợp bộ lọc.</td></tr>
              ) : (
                <>
                  {paddingTop > 0 && (
                    <tr><td style={{ height: `${paddingTop}px` }} colSpan={columns.length} /></tr>
                  )}
                  {virtualRows.map((vr) => {
                    const row = tableRows[vr.index];
                    return (
                      <tr key={row.id} className="hover:bg-surface-muted/60">
                        {row.getVisibleCells().map((cell) => {
                          const alignRight = (cell.column.columnDef.meta as { align?: string } | undefined)?.align === 'right';
                          return (
                            <td key={cell.id} className={cn('p-3', alignRight && 'text-right')}>
                              {flexRender(cell.column.columnDef.cell, cell.getContext())}
                            </td>
                          );
                        })}
                      </tr>
                    );
                  })}
                  {paddingBottom > 0 && (
                    <tr><td style={{ height: `${paddingBottom}px` }} colSpan={columns.length} /></tr>
                  )}
                </>
              )}
            </tbody>
          </table>
        </div>
        <div className="px-4 py-2.5 border-t border-border flex items-center justify-between text-xs text-ink-secondary">
          <span>Hiển thị {items.length} / {total} sản phẩm (cuộn ảo TanStack Virtual + sắp xếp cột)</span>
          <div className="flex gap-2">
            <Button size="sm" variant="outline" disabled={page <= 1} onClick={() => setPage((p) => p - 1)}>Trang trước</Button>
            <span className="px-2 py-1.5 font-semibold text-ink">Trang {page}</span>
            <Button size="sm" variant="outline" disabled={items.length < 100} onClick={() => setPage((p) => p + 1)}>Trang sau</Button>
          </div>
        </div>
      </Card>

      {/* CREATE / EDIT PRODUCT MODAL */}
      <Modal
        open={modalOpen}
        onClose={() => setModalOpen(false)}
        title={editingId ? `Cập nhật sản phẩm — ${form.sku}` : 'Thêm sản phẩm thiết bị vệ sinh mới'}
        size="xl"
      >
        <div className="space-y-5 text-xs">
          <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
            <div>
              <label className="font-semibold text-ink-secondary block mb-1">Mã SKU nội bộ *</label>
              <Input value={form.sku} onChange={(e) => setForm({ ...form, sku: e.target.value })} placeholder="VD: BC-TOTO-MS885" />
            </div>
            <div>
              <label className="font-semibold text-ink-secondary block mb-1">Mã vạch (Barcode)</label>
              <Input value={form.barcode} onChange={(e) => setForm({ ...form, barcode: e.target.value })} placeholder="893..." />
            </div>
            <div>
              <label className="font-semibold text-ink-secondary block mb-1">Mã sản phẩm hãng</label>
              <Input value={form.manufacturer_code} onChange={(e) => setForm({ ...form, manufacturer_code: e.target.value })} placeholder="MS885DT8" />
            </div>
            <div className="md:col-span-2">
              <label className="font-semibold text-ink-secondary block mb-1">Tên sản phẩm *</label>
              <Input value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} placeholder="Bồn cầu 1 khối TOTO..." />
            </div>
            <div>
              <label className="font-semibold text-ink-secondary block mb-1">Loại hàng hóa</label>
              <Select value={form.product_type} onChange={(e) => setForm({ ...form, product_type: e.target.value })}>
                <option value="standard">Sản phẩm tiêu chuẩn</option>
                <option value="variant">Biến thể (Màu / Kích cỡ)</option>
                <option value="combo_assembled">Bộ combo ghép (Trừ từng linh kiện)</option>
                <option value="combo_bundled">Bộ nguyên hộp (Trừ 1 mã)</option>
                <option value="service">Dịch vụ / Công lắp đặt</option>
              </Select>
            </div>
            <div>
              <label className="font-semibold text-ink-secondary block mb-1">Danh mục thiết bị</label>
              <Select value={form.category_id} onChange={(e) => setForm({ ...form, category_id: e.target.value })}>
                <option value="">— Chọn danh mục —</option>
                {categories.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
              </Select>
            </div>
            <div>
              <label className="font-semibold text-ink-secondary block mb-1">Thương hiệu</label>
              <Select value={form.brand_id} onChange={(e) => setForm({ ...form, brand_id: e.target.value })}>
                <option value="">— Chọn thương hiệu —</option>
                {brands.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
              </Select>
            </div>
            <div>
              <label className="font-semibold text-ink-secondary block mb-1">Nhà cung cấp chính</label>
              <Select value={form.supplier_id} onChange={(e) => setForm({ ...form, supplier_id: e.target.value })}>
                <option value="">— Chọn nhà cung cấp —</option>
                {suppliers.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
              </Select>
            </div>
            <div>
              <label className="font-semibold text-ink-secondary block mb-1">Màu sắc</label>
              <Input value={form.color} onChange={(e) => setForm({ ...form, color: e.target.value })} placeholder="Trắng sứ, Crom bóng, Đen mờ..." />
            </div>
            <div>
              <label className="font-semibold text-ink-secondary block mb-1">Chất liệu</label>
              <Input value={form.material} onChange={(e) => setForm({ ...form, material: e.target.value })} placeholder="Sứ Cefiontect, Đồng thau, Inox 304..." />
            </div>
            <div>
              <label className="font-semibold text-ink-secondary block mb-1">Kích thước</label>
              <Input value={form.dimensions} onChange={(e) => setForm({ ...form, dimensions: e.target.value })} placeholder="701 x 387 x 645 mm" />
            </div>
          </div>

          {/* Pricing & Stock parameters */}
          <div className="p-4 rounded-xl bg-surface-muted border border-border space-y-3">
            <div className="font-bold text-ink flex items-center justify-between">
              <span>Giá bán, giá vốn, giá sàn & định mức tồn kho (VND số nguyên)</span>
              {canSeeCost && (
                <span className="text-primary tabular-nums">
                  Lãi: {formatVND(formMetrics.profit)} • Lãi/Vốn: {formMetrics.markupPercent}% • Biên gộp/DT: {formMetrics.grossMarginPercent}%
                </span>
              )}
            </div>
            <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
              {canSeeCost && (
                <div>
                  <label className="font-semibold text-ink-secondary block mb-1">Giá vốn (VND)</label>
                  <Input type="number" value={form.cost_price} onChange={(e) => setForm({ ...form, cost_price: toIntVND(e.target.value), purchase_price: toIntVND(e.target.value) })} className="tabular-nums" />
                </div>
              )}
              <div>
                <label className="font-semibold text-ink-secondary block mb-1">Giá bán lẻ (VND)</label>
                <Input type="number" value={form.retail_price} onChange={(e) => setForm({ ...form, retail_price: toIntVND(e.target.value) })} className="tabular-nums font-bold" />
              </div>
              <div>
                <label className="font-semibold text-ink-secondary block mb-1">Giá bán tối thiểu / Giá sàn</label>
                <Input type="number" value={form.floor_price} onChange={(e) => setForm({ ...form, floor_price: toIntVND(e.target.value) })} className="tabular-nums" />
              </div>
              <div>
                <label className="font-semibold text-ink-secondary block mb-1">Đơn vị tính</label>
                <Input value={form.unit} onChange={(e) => setForm({ ...form, unit: e.target.value })} placeholder="Cái / Bộ / Chiếc" />
              </div>
              <div>
                <label className="font-semibold text-ink-secondary block mb-1">Định mức tồn tối thiểu</label>
                <Input type="number" value={form.min_stock} onChange={(e) => setForm({ ...form, min_stock: Number(e.target.value) || 0 })} />
              </div>
              <div>
                <label className="font-semibold text-ink-secondary block mb-1">Định mức tồn mục tiêu</label>
                <Input type="number" value={form.target_stock} onChange={(e) => setForm({ ...form, target_stock: Number(e.target.value) || 0 })} />
              </div>
              <div>
                <label className="font-semibold text-ink-secondary block mb-1">Vị trí lưu kho (Dãy-Kệ-Ô)</label>
                <Input value={form.default_location_code} onChange={(e) => setForm({ ...form, default_location_code: e.target.value })} placeholder="SR-A01-K01-O01" />
              </div>
              <div>
                <label className="font-semibold text-ink-secondary block mb-1">Bảo hành (tháng)</label>
                <Input type="number" value={form.warranty_months} onChange={(e) => setForm({ ...form, warranty_months: Number(e.target.value) || 0 })} />
              </div>
              {!editingId && form.product_type !== 'combo_assembled' && form.product_type !== 'service' && (
                <div>
                  <label className="font-semibold text-ink-secondary block mb-1">Tồn đầu kỳ (nhập kho mặc định)</label>
                  <Input type="number" min={0} value={form.initial_stock} onChange={(e) => setForm({ ...form, initial_stock: Number(e.target.value) || 0 })} />
                </div>
              )}
              <div className="flex items-end pb-2">
                <label className="flex items-center gap-2 cursor-pointer">
                  <input type="checkbox" checked={form.track_serial === 1} onChange={(e) => setForm({ ...form, track_serial: e.target.checked ? 1 : 0 })} />
                  <span>Quản lý theo số Serial</span>
                </label>
              </div>
              <div className="md:col-span-2 flex items-end gap-3">
                <label className="inline-flex items-center gap-1.5 px-3 py-2 rounded-md border border-border bg-surface cursor-pointer hover:bg-primary-50 font-semibold">
                  <Upload className="w-4 h-4 text-primary" /> Tải ảnh sản phẩm
                  <input type="file" accept="image/*" className="hidden" onChange={handleUploadProductImage} />
                </label>
                {form.image_path && <img src={resolveMediaUrl(form.image_path)} alt="Preview" className="h-10 w-10 rounded object-cover border border-border" />}
              </div>
            </div>
          </div>

          {/* Sanitary Ware Technical Specs (Mindmap 03) */}
          <div className="p-4 rounded-xl bg-surface-muted border border-border space-y-3">
            <div className="font-bold text-ink">Thông số kỹ thuật tư vấn lắp đặt thiết bị vệ sinh</div>
            <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
              <div>
                <label className="text-ink-secondary block mb-1">Bồn cầu: Tâm xả</label>
                <Input value={form.spec.flush_center_mm} onChange={(e) => setForm({ ...form, spec: { ...form.spec, flush_center_mm: e.target.value } })} placeholder="300mm / 305mm / 400mm" />
              </div>
              <div>
                <label className="text-ink-secondary block mb-1">Hướng thoát & Loại nắp</label>
                <Input value={form.spec.drain_direction} onChange={(e) => setForm({ ...form, spec: { ...form.spec, drain_direction: e.target.value } })} placeholder="Thoát sàn / Nắp êm" />
              </div>
              <div>
                <label className="text-ink-secondary block mb-1">Chậu: Kiểu đặt & Khoét đá</label>
                <Input value={form.spec.mount_type} onChange={(e) => setForm({ ...form, spec: { ...form.spec, mount_type: e.target.value } })} placeholder="Đặt bàn / Âm bàn / Treo tường" />
              </div>
              <div>
                <label className="text-ink-secondary block mb-1">Sen vòi: Nóng lạnh / Áp lực</label>
                <Input value={form.spec.hot_cold} onChange={(e) => setForm({ ...form, spec: { ...form.spec, hot_cold: e.target.value } })} placeholder="Nóng lạnh 0.1-0.5 MPa" />
              </div>
              <div>
                <label className="text-ink-secondary block mb-1">Thiết bị điện: Nguồn cấp</label>
                <Input value={form.spec.power_supply} onChange={(e) => setForm({ ...form, spec: { ...form.spec, power_supply: e.target.value } })} placeholder="220V - 2500W" />
              </div>
              <div>
                <label className="text-ink-secondary block mb-1">Mã thay thế tương đương</label>
                <Input value={form.replacement_sku} onChange={(e) => setForm({ ...form, replacement_sku: e.target.value })} placeholder="SKU thay thế" />
              </div>
              <div className="md:col-span-2 flex items-center gap-3 pt-4">
                <label className="flex items-center gap-2 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={Boolean(form.spec.needs_tech_check)}
                    onChange={(e) => setForm({ ...form, spec: { ...form.spec, needs_tech_check: e.target.checked } })}
                  />
                  <span className="font-semibold text-amber-700">Yêu cầu thợ khảo sát kỹ thuật trước khi chốt</span>
                </label>
              </div>
            </div>
          </div>

          {/* Combo Components Builder (if combo_assembled) */}
          {form.product_type === 'combo_assembled' && (
            <div className="p-4 rounded-xl border border-primary/30 bg-primary-50/40 dark:bg-primary/10 space-y-2.5">
              <div className="flex items-center justify-between">
                <span className="font-bold text-primary inline-flex items-center gap-1.5">
                  <Layers className="w-4 h-4" /> Danh sách linh kiện trong Bộ ghép (tự trừ từng món khi bán)
                </span>
                <Button
                  size="sm"
                  variant="secondary"
                  onClick={() =>
                    setForm((f) => ({
                      ...f,
                      combo_items: [...f.combo_items, { component_product_id: allSimpleProds?.items[0]?.id || 1, quantity: 1, is_included_in_box: 1 }],
                    }))
                  }
                >
                  + Thêm linh kiện
                </Button>
              </div>
              {form.combo_items.map((ci, idx) => (
                <div key={idx} className="grid grid-cols-12 gap-2 items-center">
                  <div className="col-span-8">
                    <Select
                      value={ci.component_product_id}
                      onChange={(e) => {
                        const next = [...form.combo_items];
                        next[idx] = { ...next[idx], component_product_id: Number(e.target.value) };
                        setForm({ ...form, combo_items: next });
                      }}
                    >
                      {(allSimpleProds?.items || []).filter((x) => x.product_type !== 'combo_assembled').map((x) => (
                        <option key={x.id} value={x.id}>{x.sku} — {x.name}</option>
                      ))}
                    </Select>
                  </div>
                  <div className="col-span-2">
                    <Input
                      type="number"
                      min={1}
                      value={ci.quantity}
                      onChange={(e) => {
                        const next = [...form.combo_items];
                        next[idx] = { ...next[idx], quantity: Math.max(1, Number(e.target.value) || 1) };
                        setForm({ ...form, combo_items: next });
                      }}
                    />
                  </div>
                  <div className="col-span-2 text-right">
                    <Button size="sm" variant="ghost" onClick={() => setForm({ ...form, combo_items: form.combo_items.filter((_, i) => i !== idx) })}>
                      Xóa
                    </Button>
                  </div>
                </div>
              ))}
            </div>
          )}

          {/* Accessories Builder */}
          <div className="p-4 rounded-xl border border-border bg-surface-muted space-y-2.5">
            <div className="flex items-center justify-between">
              <span className="font-bold text-ink inline-flex items-center gap-1.5">
                <Sparkles className="w-4 h-4 text-primary" /> Phụ kiện đi kèm / gợi ý bán thêm (xi phông, dây cấp, van khóa)
              </span>
              <Button
                size="sm"
                variant="outline"
                onClick={() =>
                  setForm((f) => ({
                    ...f,
                    accessories: [...f.accessories, { accessory_product_id: allSimpleProds?.items[0]?.id || 1, relation_type: 'recommended', default_qty: 1, note: '' }],
                  }))
                }
              >
                + Gắn phụ kiện
              </Button>
            </div>
            {form.accessories.map((acc, idx) => (
              <div key={idx} className="grid grid-cols-12 gap-2 items-center">
                <div className="col-span-6">
                  <Select
                    value={acc.accessory_product_id}
                    onChange={(e) => {
                      const next = [...form.accessories];
                      next[idx] = { ...next[idx], accessory_product_id: Number(e.target.value) };
                      setForm({ ...form, accessories: next });
                    }}
                  >
                    {(allSimpleProds?.items || []).map((x) => (
                      <option key={x.id} value={x.id}>{x.sku} — {x.name}</option>
                    ))}
                  </Select>
                </div>
                <div className="col-span-3">
                  <Select
                    value={acc.relation_type}
                    onChange={(e) => {
                      const next = [...form.accessories];
                      next[idx] = { ...next[idx], relation_type: e.target.value as 'included' | 'recommended' | 'compatible' };
                      setForm({ ...form, accessories: next });
                    }}
                  >
                    <option value="recommended">Gợi ý bán thêm</option>
                    <option value="compatible">Tương thích</option>
                    <option value="included">Đi kèm trong hộp</option>
                  </Select>
                </div>
                <div className="col-span-2">
                  <Input
                    type="number"
                    min={1}
                    value={acc.default_qty}
                    onChange={(e) => {
                      const next = [...form.accessories];
                      next[idx] = { ...next[idx], default_qty: Math.max(1, Number(e.target.value) || 1) };
                      setForm({ ...form, accessories: next });
                    }}
                  />
                </div>
                <div className="col-span-1 text-right">
                  <Button size="sm" variant="ghost" onClick={() => setForm({ ...form, accessories: form.accessories.filter((_, i) => i !== idx) })}>Xóa</Button>
                </div>
              </div>
            ))}
          </div>

          <div className="flex justify-end gap-2 pt-3 border-t border-border">
            <Button variant="outline" onClick={() => setModalOpen(false)}>Hủy</Button>
            <Button variant="primary" size="touch" disabled={saving} onClick={handleSave}>
              {saving ? 'Đang lưu...' : editingId ? 'Lưu cập nhật' : 'Tạo sản phẩm'}
            </Button>
          </div>
        </div>
      </Modal>

      {/* BULK EDIT MODAL */}
      <Modal open={bulkOpen} onClose={() => setBulkOpen(false)} title={`Chỉnh sửa hàng loạt (${selectedIds.length} sản phẩm)`} size="sm">
        <div className="space-y-3 text-xs">
          <div>
            <label className="font-semibold block mb-1">Đổi danh mục (bỏ trống nếu giữ nguyên)</label>
            <Select value={bulkCatId} onChange={(e) => setBulkCatId(e.target.value)}>
              <option value="">— Giữ nguyên —</option>
              {categories.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
            </Select>
          </div>
          <div>
            <label className="font-semibold block mb-1">Thời gian bảo hành (tháng)</label>
            <Input type="number" value={bulkWarranty} onChange={(e) => setBulkWarranty(e.target.value)} placeholder="VD: 24" />
          </div>
          <div>
            <label className="font-semibold block mb-1">Định mức tồn tối thiểu</label>
            <Input type="number" value={bulkMinStock} onChange={(e) => setBulkMinStock(e.target.value)} placeholder="VD: 3" />
          </div>
          <div className="flex justify-end gap-2 pt-3">
            <Button variant="outline" onClick={() => setBulkOpen(false)}>Hủy</Button>
            <Button
              variant="primary"
              onClick={async () => {
                await api.put('/api/products/bulk-edit', {
                  productIds: selectedIds,
                  patch: {
                    category_id: bulkCatId ? Number(bulkCatId) : undefined,
                    warranty_months: bulkWarranty ? Number(bulkWarranty) : undefined,
                    min_stock: bulkMinStock ? Number(bulkMinStock) : undefined,
                  },
                });
                setBulkOpen(false);
                setSelectedIds([]);
                qc.invalidateQueries({ queryKey: ['products-page'] });
                addToast({ type: 'success', title: 'Đã lưu cập nhật hàng loạt thành công' });
              }}
            >
              Áp dụng hàng loạt
            </Button>
          </div>
        </div>
      </Modal>

      {/* EXCEL IMPORT PREVIEW MODAL */}
      <Modal open={importOpen} onClose={() => setImportOpen(false)} title="Xem trước dữ liệu nhập Excel & Đối chiếu tồn đầu kỳ" size="xl">
        {importPreview && (
          <div className="space-y-4 text-xs">
            <div className="grid grid-cols-2 md:grid-cols-5 gap-2.5">
              <div className="p-3 rounded-lg bg-surface-muted border border-border">
                <div className="text-ink-secondary">Tổng số dòng</div>
                <div className="text-lg font-bold">{importPreview.summary.totalRows}</div>
              </div>
              <div className="p-3 rounded-lg bg-success-soft">
                <div className="text-success">Dòng hợp lệ</div>
                <div className="text-lg font-bold text-success">{importPreview.summary.validRows}</div>
              </div>
              <div className="p-3 rounded-lg bg-danger-soft">
                <div className="text-danger">Dòng lỗi / trùng SKU</div>
                <div className="text-lg font-bold text-danger">{importPreview.summary.errorCount}</div>
              </div>
              <div className="p-3 rounded-lg bg-surface-muted border border-border">
                <div className="text-ink-secondary">Tổng SL tồn nhập</div>
                <div className="text-lg font-bold tabular-nums">{importPreview.summary.totalQty}</div>
              </div>
              <div className="p-3 rounded-lg bg-primary-50">
                <div className="text-primary">Tổng giá trị tồn</div>
                <div className="text-lg font-bold text-primary tabular-nums">{formatVND(importPreview.summary.totalInventoryValue)}</div>
              </div>
            </div>

            <div className="flex items-center gap-3">
              <span className="font-semibold">Kho nhập tồn đầu kỳ:</span>
              <Select value={importWhId} onChange={(e) => setImportWhId(Number(e.target.value))} className="w-56">
                {warehouses.map((w) => <option key={w.id} value={w.id}>{w.name}</option>)}
              </Select>
            </div>

            <div className="max-h-72 overflow-auto border border-border rounded-lg">
              <table className="w-full text-left">
                <thead className="bg-surface-muted border-b border-border">
                  <tr>
                    <th className="p-2">Dòng</th>
                    <th className="p-2">SKU</th>
                    <th className="p-2">Tên sản phẩm</th>
                    <th className="p-2 text-right">Giá vốn</th>
                    <th className="p-2 text-right">Giá bán</th>
                    <th className="p-2 text-right">Tồn</th>
                    <th className="p-2">Kiểm tra lỗi / cảnh báo</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border">
                  {importPreview.rows.map((r, i) => (
                    <tr key={i} className={cn(r.errors.length > 0 && 'bg-danger-soft/50')}>
                      <td className="p-2">{String(r.rowNumber)}</td>
                      <td className="p-2 font-mono font-bold">{String(r.sku)}</td>
                      <td className="p-2">{String(r.name)}</td>
                      <td className="p-2 text-right tabular-nums">{formatVND(Number(r.cost_price), false)}</td>
                      <td className="p-2 text-right tabular-nums">{formatVND(Number(r.retail_price), false)}</td>
                      <td className="p-2 text-right tabular-nums">{String(r.initial_stock)}</td>
                      <td className="p-2">
                        {r.errors.length > 0 ? (
                          <span className="text-danger font-semibold">{r.errors.join('; ')}</span>
                        ) : r.warnings.length > 0 ? (
                          <span className="text-amber-700">{r.warnings.join('; ')}</span>
                        ) : (
                          <span className="text-success font-semibold">Hợp lệ</span>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            <div className="flex justify-end gap-2">
              <Button variant="outline" onClick={() => setImportOpen(false)}>Đóng</Button>
              <Button variant="primary" disabled={importPreview.summary.validRows === 0} onClick={handleCommitImport}>
                Duyệt & Nhập {importPreview.summary.validRows} dòng hợp lệ
              </Button>
            </div>
          </div>
        )}
      </Modal>
    </div>
  );
};
