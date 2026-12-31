import React from 'react';
import { Barcode, Grid, LayoutList, Package, X } from 'lucide-react';
import { resolveMediaUrl } from '@renderer/lib/api';
import { Button, Input, Select, cn } from '@renderer/components/ui/Primitives';
import { formatVND } from '@shared/utils/vietnamese';

export interface PosProduct {
  id: number;
  sku: string;
  barcode: string | null;
  manufacturer_code: string;
  name: string;
  unit: string;
  color: string;
  dimensions: string;
  product_type: string;
  image_path: string;
  retail_price: number;
  effective_price: number;
  floor_price: number;
  available_qty: number;
  other_warehouses_available: number;
  category_name: string;
  brand_name: string;
  track_serial?: number;
  spec: Record<string, string | boolean>;
}

interface Props {
  searchInputRef: React.RefObject<HTMLInputElement | null>;
  search: string;
  onSearchChange: (v: string) => void;
  onSearchKeyDown: (e: React.KeyboardEvent<HTMLInputElement>) => void;
  viewMode: 'grid' | 'list';
  onViewModeChange: (m: 'grid' | 'list') => void;
  categories: Array<{ id: number; name: string }>;
  categoryId: string;
  onCategoryChange: (id: string) => void;
  brands: Array<{ id: number; name: string }>;
  brandId: string;
  onBrandChange: (id: string) => void;
  colorFilter: string;
  onColorChange: (v: string) => void;
  specFlushCenter: string;
  onSpecFlushChange: (v: string) => void;
  specMountType: string;
  onSpecMountChange: (v: string) => void;
  products: PosProduct[];
  onAddProduct: (p: PosProduct) => void;
  onGoToProducts: () => void;
}

export const PosCatalogPanel: React.FC<Props> = React.memo(
  ({
    searchInputRef,
    search,
    onSearchChange,
    onSearchKeyDown,
    viewMode,
    onViewModeChange,
    categories,
    categoryId,
    onCategoryChange,
    brands,
    brandId,
    onBrandChange,
    colorFilter,
    onColorChange,
    specFlushCenter,
    onSpecFlushChange,
    specMountType,
    onSpecMountChange,
    products,
    onAddProduct,
    onGoToProducts,
  }) => {
    return (
      <section className="w-[58%] xl:w-[60%] flex flex-col border-r border-border bg-background min-h-0">
        <div className="p-3 bg-surface border-b border-border space-y-2 shrink-0">
          <div className="flex gap-2">
            <div className="relative flex-1">
              <Barcode className="w-5 h-5 text-primary absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                ref={searchInputRef}
                value={search}
                onChange={(e) => onSearchChange(e.target.value)}
                onKeyDown={onSearchKeyDown}
                placeholder="Quét mã vạch USB hoặc nhập tên không dấu, mã SKU, mã hãng (F2)..."
                className="w-full h-12 pl-11 pr-9 rounded-lg border-2 border-primary/40 bg-surface text-sm font-medium text-ink focus:border-primary focus:outline-none"
              />
              {search && (
                <button
                  onClick={() => onSearchChange('')}
                  className="absolute right-3 top-1/2 -translate-y-1/2 text-ink-secondary hover:text-ink"
                >
                  <X className="w-4 h-4" />
                </button>
              )}
            </div>
            <div className="flex rounded-lg border border-border overflow-hidden">
              <button
                onClick={() => onViewModeChange('grid')}
                className={cn(
                  'w-11 h-12 flex items-center justify-center',
                  viewMode === 'grid' ? 'bg-primary text-white' : 'bg-surface text-ink-secondary'
                )}
                title="Dạng lưới"
              >
                <Grid className="w-4 h-4" />
              </button>
              <button
                onClick={() => onViewModeChange('list')}
                className={cn(
                  'w-11 h-12 flex items-center justify-center',
                  viewMode === 'list' ? 'bg-primary text-white' : 'bg-surface text-ink-secondary'
                )}
                title="Dạng danh sách"
              >
                <LayoutList className="w-4 h-4" />
              </button>
            </div>
          </div>

          <div className="flex items-center gap-1.5 overflow-x-auto pb-0.5">
            <button
              onClick={() => onCategoryChange('')}
              className={cn(
                'px-3 h-8 rounded-full text-xs font-semibold shrink-0 border transition-colors',
                !categoryId
                  ? 'bg-primary text-white border-primary'
                  : 'bg-surface-muted text-ink-secondary border-border hover:text-ink'
              )}
            >
              Tất cả
            </button>
            {categories.map((cat) => (
              <button
                key={cat.id}
                onClick={() => onCategoryChange(String(cat.id))}
                className={cn(
                  'px-3 h-8 rounded-full text-xs font-semibold shrink-0 border transition-colors',
                  categoryId === String(cat.id)
                    ? 'bg-primary text-white border-primary'
                    : 'bg-surface-muted text-ink-secondary border-border hover:text-ink'
                )}
              >
                {cat.name}
              </button>
            ))}
          </div>

          {/* Brand, Color & Sanitary Ware Tech Consultation Filters */}
          <div className="flex flex-wrap gap-1.5">
            <Select value={brandId} onChange={(e) => onBrandChange(e.target.value)} className="h-8 text-xs w-36">
              <option value="">Thương hiệu</option>
              {brands.map((b) => (
                <option key={b.id} value={b.id}>{b.name}</option>
              ))}
            </Select>
            <Input
              value={colorFilter}
              onChange={(e) => onColorChange(e.target.value)}
              placeholder="Màu sắc / KT..."
              className="h-8 text-xs w-32"
            />
            <Select value={specFlushCenter} onChange={(e) => onSpecFlushChange(e.target.value)} className="h-8 text-xs w-36">
              <option value="">Tâm xả bồn cầu</option>
              <option value="300mm">Tâm xả 300mm</option>
              <option value="305mm">Tâm xả 305mm</option>
              <option value="400mm">Tâm xả 400mm</option>
            </Select>
            <Select value={specMountType} onChange={(e) => onSpecMountChange(e.target.value)} className="h-8 text-xs w-36">
              <option value="">Kiểu đặt chậu</option>
              <option value="Đặt bàn">Đặt bàn</option>
              <option value="Âm bàn">Âm bàn</option>
              <option value="Treo tường">Treo tường</option>
            </Select>
          </div>
        </div>

        <div className="flex-1 overflow-y-auto p-3">
          {products.length === 0 ? (
            <div className="h-full flex flex-col items-center justify-center text-ink-secondary gap-2">
              <Package className="w-12 h-12 opacity-40" />
              <div className="text-sm font-semibold">Không có sản phẩm phù hợp</div>
              <Button variant="outline" size="sm" onClick={onGoToProducts}>
                Thêm sản phẩm trong mục Hàng hóa
              </Button>
            </div>
          ) : viewMode === 'grid' ? (
            <div className="grid grid-cols-2 lg:grid-cols-3 2xl:grid-cols-4 gap-2.5">
              {products.map((p) => {
                const out = p.available_qty <= 0 && p.product_type !== 'service';
                const img = resolveMediaUrl(p.image_path);
                return (
                  <button
                    key={p.id}
                    onClick={() => onAddProduct(p)}
                    className={cn(
                      'text-left bg-surface border border-border rounded-xl p-2.5 flex flex-col justify-between hover:border-primary hover:shadow-md active:scale-[0.985] transition-all min-h-[156px]',
                      out && 'opacity-65'
                    )}
                  >
                    <div>
                      <div className="flex items-start gap-2">
                        <div className="w-12 h-12 rounded-lg bg-surface-muted border border-border flex items-center justify-center overflow-hidden shrink-0">
                          {img ? (
                            <img src={img} alt={p.name} className="w-full h-full object-cover" />
                          ) : (
                            <Package className="w-5 h-5 text-ink-secondary/60" />
                          )}
                        </div>
                        <div className="min-w-0 flex-1">
                          <div className="text-[11px] font-mono text-ink-secondary truncate">{p.sku}</div>
                          <div className="text-xs font-bold text-ink line-clamp-2 leading-snug mt-0.5">{p.name}</div>
                        </div>
                      </div>
                      <div className="flex flex-wrap gap-1 mt-2">
                        {p.brand_name && (
                          <span className="text-[10px] px-1.5 py-0.5 rounded bg-surface-muted text-ink-secondary">{p.brand_name}</span>
                        )}
                        {p.color && (
                          <span className="text-[10px] px-1.5 py-0.5 rounded bg-surface-muted text-ink-secondary">{p.color}</span>
                        )}
                        {p.product_type === 'combo_assembled' && (
                          <span className="text-[10px] px-1.5 py-0.5 rounded bg-primary-50 text-primary font-semibold">Combo</span>
                        )}
                        {p.track_serial === 1 && (
                          <span className="text-[10px] px-1.5 py-0.5 rounded bg-warning-soft text-amber-800 font-semibold">Serial</span>
                        )}
                      </div>
                    </div>
                    <div className="pt-2 mt-2 border-t border-border flex items-end justify-between gap-1">
                      <div className="text-sm font-bold text-primary tabular-nums">{formatVND(p.effective_price)}</div>
                      <div className="text-right leading-tight">
                        <div className={cn('text-[11px] font-bold tabular-nums', out ? 'text-danger' : 'text-success')}>
                          {out ? 'Hết hàng' : `Quầy: ${p.available_qty}`}
                        </div>
                        {p.other_warehouses_available > 0 && (
                          <div className="text-[10px] text-ink-secondary tabular-nums">
                            Kho sau: {p.other_warehouses_available}
                          </div>
                        )}
                      </div>
                    </div>
                  </button>
                );
              })}
            </div>
          ) : (
            <div className="bg-surface border border-border rounded-xl divide-y divide-border">
              {products.map((p) => (
                <button
                  key={p.id}
                  onClick={() => onAddProduct(p)}
                  className="w-full px-3.5 py-2.5 flex items-center justify-between gap-3 hover:bg-surface-muted text-left"
                >
                  <div className="min-w-0 flex-1">
                    <div className="text-sm font-semibold text-ink truncate">{p.name}</div>
                    <div className="text-xs text-ink-secondary">
                      SKU: {p.sku} {p.manufacturer_code ? `• Hãng: ${p.manufacturer_code}` : ''} {p.color ? `• ${p.color}` : ''} {p.dimensions ? `• ${p.dimensions}` : ''}
                    </div>
                  </div>
                  <div className="text-right shrink-0">
                    <div className="text-sm font-bold text-primary tabular-nums">{formatVND(p.effective_price)}</div>
                    <div className={cn('text-xs font-semibold tabular-nums', p.available_qty > 0 ? 'text-success' : 'text-danger')}>
                      Khả dụng: {p.available_qty} {p.other_warehouses_available > 0 ? `(+${p.other_warehouses_available} kho khác)` : ''}
                    </div>
                  </div>
                </button>
              ))}
            </div>
          )}
        </div>
      </section>
    );
  }
);
PosCatalogPanel.displayName = 'PosCatalogPanel';
