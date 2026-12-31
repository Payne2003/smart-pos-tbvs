import React from 'react';
import {
  Banknote,
  ClipboardList,
  FileText,
  Hash,
  Minus,
  Plus,
  Printer,
  Save,
  Sparkles,
  Trash2,
  UserPlus,
  Wallet,
  X,
} from 'lucide-react';
import { Button, Select, cn } from '@renderer/components/ui/Primitives';
import { formatVND, toIntVND } from '@shared/utils/vietnamese';

export interface CartItem {
  productId: number;
  sku: string;
  name: string;
  unit: string;
  roomName: string;
  qty: number;
  unitPrice: number;
  floorPrice: number;
  discountAmount: number;
  availableQty: number;
  trackSerial?: number;
  serialNumbers: string[];
  specsWarning?: string;
}

export interface CartTab {
  id: string;
  label: string;
  customerId: number | null;
  customerName: string;
  customerPhone: string;
  projectId: number | null;
  priceListId: number | null;
  items: CartItem[];
  orderDiscountType: 'amount' | 'percent';
  orderDiscountValue: number;
  shippingFee: number;
  installFee: number;
  taxRate: number;
  notes: string;
}

const ROOM_PRESETS = ['Chung', 'Phòng tắm tầng 1', 'Phòng tắm tầng 2', 'Phòng tắm master', 'Phòng bếp', 'Sân phơi'];

interface Props {
  tabs: CartTab[];
  activeTabIdx: number;
  activeTab: CartTab;
  lastScannedId: number | null;
  totals: { grandTotal: number };
  canChangePrice: boolean;
  custSelectRef: React.RefObject<HTMLSelectElement | null>;
  priceListSelectRef: React.RefObject<HTMLSelectElement | null>;
  customers: Array<{ id: number; name: string; phone: string; price_list_id: number | null }>;
  priceLists: Array<{ id: number; name: string }>;
  projects: Array<{ id: number; name: string; price_list_id: number | null }>;
  onSelectTab: (idx: number) => void;
  onAddTab: () => void;
  onCloseTab: (idx: number) => void;
  onCustomerChange: (id: number | null) => void;
  onOpenQuickCustomer: () => void;
  onPriceListChange: (id: number | null) => void;
  onProjectChange: (id: number | null) => void;
  onUpdateTab: (updater: (t: CartTab) => CartTab) => void;
  onOpenAccessories: (productId: number, productName: string) => void;
  onOpenSerialPicker: (itemIdx: number, item: CartItem) => void;
  onSaveDraft: () => void;
  onSaveQuotation: () => void;
  onOpenCheckout: (mode: 'pos_invoice' | 'sales_order', printAfter: boolean) => void;
}

export const PosCartPanel: React.FC<Props> = React.memo(
  ({
    tabs,
    activeTabIdx,
    activeTab,
    lastScannedId,
    totals,
    canChangePrice,
    custSelectRef,
    priceListSelectRef,
    customers,
    priceLists,
    projects,
    onSelectTab,
    onAddTab,
    onCloseTab,
    onCustomerChange,
    onOpenQuickCustomer,
    onPriceListChange,
    onProjectChange,
    onUpdateTab,
    onOpenAccessories,
    onOpenSerialPicker,
    onSaveDraft,
    onSaveQuotation,
    onOpenCheckout,
  }) => {
    return (
      <section className="w-[42%] xl:w-[40%] flex flex-col bg-surface min-h-0">
        {/* Open Invoice Tabs */}
        <div className="flex items-center gap-1 px-2.5 pt-2 bg-surface-muted border-b border-border overflow-x-auto shrink-0">
          {tabs.map((t, idx) => (
            <div
              key={t.id}
              onClick={() => onSelectTab(idx)}
              className={cn(
                'flex items-center gap-1.5 px-3 h-9 rounded-t-lg text-xs font-bold cursor-pointer border-t border-x shrink-0',
                idx === activeTabIdx
                  ? 'bg-surface text-primary border-border -mb-px'
                  : 'bg-transparent text-ink-secondary border-transparent hover:text-ink'
              )}
            >
              <span>{t.label}</span>
              {t.items.length > 0 && (
                <span className="px-1.5 rounded-full bg-primary-50 text-primary text-[10px]">{t.items.length}</span>
              )}
              {tabs.length > 1 && (
                <button
                  onClick={(e) => {
                    e.stopPropagation();
                    onCloseTab(idx);
                  }}
                  className="hover:text-danger"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              )}
            </div>
          ))}
          <button
            onClick={onAddTab}
            className="w-8 h-8 rounded-lg flex items-center justify-center text-primary hover:bg-primary-50 shrink-0"
            title="Mở thêm hóa đơn mới"
          >
            <Plus className="w-4 h-4" />
          </button>
        </div>

        {/* Customer, Price List, Project */}
        <div className="p-2.5 border-b border-border space-y-2 shrink-0">
          <div className="flex gap-1.5">
            <Select
              ref={custSelectRef}
              value={activeTab.customerId ?? ''}
              onChange={(e) => onCustomerChange(e.target.value ? Number(e.target.value) : null)}
              className="h-9 text-xs font-medium flex-1"
            >
              <option value="">Khách lẻ (F3)</option>
              {customers.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name} — {c.phone}
                </option>
              ))}
            </Select>
            <Button variant="outline" size="sm" onClick={onOpenQuickCustomer} title="Thêm khách hàng nhanh">
              <UserPlus className="w-4 h-4" />
            </Button>
          </div>
          <div className="grid grid-cols-2 gap-1.5">
            <Select
              ref={priceListSelectRef}
              value={activeTab.priceListId ?? ''}
              onChange={(e) => onPriceListChange(e.target.value ? Number(e.target.value) : null)}
              className="h-9 text-xs"
            >
              <option value="">Bảng giá tự động (F4)</option>
              {priceLists.map((pl) => (
                <option key={pl.id} value={pl.id}>{pl.name}</option>
              ))}
            </Select>
            <Select
              value={activeTab.projectId ?? ''}
              onChange={(e) => onProjectChange(e.target.value ? Number(e.target.value) : null)}
              className="h-9 text-xs"
            >
              <option value="">— Chọn công trình —</option>
              {projects.map((pr) => (
                <option key={pr.id} value={pr.id}>{pr.name}</option>
              ))}
            </Select>
          </div>
        </div>

        {/* Cart Items */}
        <div className="flex-1 overflow-y-auto divide-y divide-border">
          {activeTab.items.length === 0 ? (
            <div className="h-full flex flex-col items-center justify-center text-ink-secondary text-xs gap-1.5 p-6 text-center">
              <ClipboardList className="w-10 h-10 opacity-35" />
              <div className="font-semibold text-sm text-ink">Giỏ hàng chưa có sản phẩm</div>
              <div>Quét mã vạch hoặc chạm vào sản phẩm bên trái để thêm vào đơn</div>
            </div>
          ) : (
            activeTab.items.map((item, idx) => (
              <div
                key={`${item.productId}-${idx}`}
                className={cn(
                  'p-2.5 space-y-1.5 transition-colors',
                  lastScannedId === item.productId && 'animate-scan-flash'
                )}
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0 flex-1">
                    <div className="text-xs font-bold text-ink leading-snug">{item.name}</div>
                    <div className="flex flex-wrap items-center gap-2 text-[11px] text-ink-secondary mt-0.5">
                      <span className="font-mono">{item.sku}</span>
                      <select
                        value={item.roomName}
                        onChange={(e) =>
                          onUpdateTab((t) => ({
                            ...t,
                            items: t.items.map((x, i) => (i === idx ? { ...x, roomName: e.target.value } : x)),
                          }))
                        }
                        className="h-5 px-1 rounded border border-border bg-surface-muted text-[10px] text-ink"
                        title="Phân chia phòng cho báo giá/công trình"
                      >
                        {ROOM_PRESETS.map((r) => (
                          <option key={r} value={r}>{r}</option>
                        ))}
                      </select>
                      <button
                        onClick={() => onOpenAccessories(item.productId, item.name)}
                        className="text-primary font-semibold hover:underline inline-flex items-center gap-0.5"
                      >
                        <Sparkles className="w-3 h-3" /> Phụ kiện
                      </button>
                      {item.trackSerial === 1 && (
                        <button
                          onClick={() => onOpenSerialPicker(idx, item)}
                          className="text-amber-700 font-semibold hover:underline inline-flex items-center gap-0.5"
                        >
                          <Hash className="w-3 h-3" /> Serial ({item.serialNumbers.length}/{item.qty})
                        </button>
                      )}
                    </div>
                    {item.specsWarning && (
                      <div className="text-[11px] text-amber-700 font-medium mt-0.5">Lưu ý lắp đặt: {item.specsWarning}</div>
                    )}
                  </div>
                  <button
                    onClick={() => onUpdateTab((t) => ({ ...t, items: t.items.filter((_, i) => i !== idx) }))}
                    className="p-1.5 text-ink-secondary hover:text-danger rounded"
                  >
                    <Trash2 className="w-4 h-4" />
                  </button>
                </div>

                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center border border-border rounded-lg overflow-hidden">
                    <button
                      onClick={() =>
                        onUpdateTab((t) => ({
                          ...t,
                          items: t.items
                            .map((x, i) => (i === idx ? { ...x, qty: x.qty - 1 } : x))
                            .filter((x) => x.qty > 0),
                        }))
                      }
                      className="w-9 h-9 flex items-center justify-center bg-surface-muted hover:bg-border text-ink"
                    >
                      <Minus className="w-3.5 h-3.5" />
                    </button>
                    <input
                      type="number"
                      min={1}
                      value={item.qty}
                      onChange={(e) => {
                        const v = Math.max(1, Number(e.target.value) || 1);
                        onUpdateTab((t) => ({
                          ...t,
                          items: t.items.map((x, i) => (i === idx ? { ...x, qty: v } : x)),
                        }));
                      }}
                      className="w-11 h-9 text-center text-xs font-bold bg-surface tabular-nums focus:outline-none"
                    />
                    <button
                      onClick={() =>
                        onUpdateTab((t) => ({
                          ...t,
                          items: t.items.map((x, i) => (i === idx ? { ...x, qty: x.qty + 1 } : x)),
                        }))
                      }
                      className="w-9 h-9 flex items-center justify-center bg-surface-muted hover:bg-border text-ink"
                    >
                      <Plus className="w-3.5 h-3.5" />
                    </button>
                  </div>

                  <div className="flex items-center gap-1.5">
                    <input
                      type="number"
                      disabled={!canChangePrice}
                      value={item.unitPrice}
                      onChange={(e) => {
                        const p = Math.max(0, toIntVND(e.target.value));
                        onUpdateTab((t) => ({
                          ...t,
                          items: t.items.map((x, i) => (i === idx ? { ...x, unitPrice: p } : x)),
                        }));
                      }}
                      className="w-24 h-9 px-2 text-right text-xs font-semibold border border-border rounded-md bg-surface tabular-nums disabled:bg-surface-muted"
                    />
                    <div className="w-24 text-right text-xs font-bold text-ink tabular-nums">
                      {formatVND(item.unitPrice * item.qty - item.discountAmount, false)} ₫
                    </div>
                  </div>
                </div>
              </div>
            ))
          )}
        </div>

        {/* Summary & Checkout Controls */}
        <div className="p-3 border-t border-border bg-surface-muted/60 space-y-2 shrink-0">
          <div className="grid grid-cols-2 gap-2 text-xs">
            <div className="flex items-center gap-1">
              <span className="text-ink-secondary whitespace-nowrap">Giảm đơn:</span>
              <input
                type="number"
                min={0}
                value={activeTab.orderDiscountValue}
                onChange={(e) =>
                  onUpdateTab((t) => ({ ...t, orderDiscountValue: Number(e.target.value) || 0 }))
                }
                className="w-full h-8 px-2 text-right border border-border rounded bg-surface tabular-nums"
              />
              <button
                onClick={() =>
                  onUpdateTab((t) => ({
                    ...t,
                    orderDiscountType: t.orderDiscountType === 'amount' ? 'percent' : 'amount',
                    orderDiscountValue: 0,
                  }))
                }
                className="h-8 px-2 rounded border border-border bg-surface font-bold text-primary shrink-0"
              >
                {activeTab.orderDiscountType === 'percent' ? '%' : '₫'}
              </button>
            </div>
            <div className="flex items-center gap-1">
              <span className="text-ink-secondary whitespace-nowrap">VAT %:</span>
              <input
                type="number"
                min={0}
                max={20}
                value={activeTab.taxRate}
                onChange={(e) => onUpdateTab((t) => ({ ...t, taxRate: Number(e.target.value) || 0 }))}
                className="w-full h-8 px-2 text-right border border-border rounded bg-surface tabular-nums"
              />
            </div>
            <div className="flex items-center gap-1">
              <span className="text-ink-secondary whitespace-nowrap">Vận chuyển:</span>
              <input
                type="number"
                min={0}
                value={activeTab.shippingFee}
                onChange={(e) => onUpdateTab((t) => ({ ...t, shippingFee: toIntVND(e.target.value) }))}
                className="w-full h-8 px-2 text-right border border-border rounded bg-surface tabular-nums"
              />
            </div>
            <div className="flex items-center gap-1">
              <span className="text-ink-secondary whitespace-nowrap">Công lắp:</span>
              <input
                type="number"
                min={0}
                value={activeTab.installFee}
                onChange={(e) => onUpdateTab((t) => ({ ...t, installFee: toIntVND(e.target.value) }))}
                className="w-full h-8 px-2 text-right border border-border rounded bg-surface tabular-nums"
              />
            </div>
          </div>

          <div className="flex items-center justify-between pt-2 border-t border-border">
            <div className="text-xs font-bold uppercase text-ink-secondary">Tổng thanh toán</div>
            <div className="text-2xl font-bold text-primary tabular-nums">{formatVND(totals.grandTotal)}</div>
          </div>

          <div className="grid grid-cols-4 gap-1.5">
            <Button variant="outline" size="sm" onClick={onSaveDraft} className="h-10 text-xs">
              <Save className="w-3.5 h-3.5" /> Lưu tạm
            </Button>
            <Button variant="outline" size="sm" onClick={onSaveQuotation} className="h-10 text-xs">
              <FileText className="w-3.5 h-3.5" /> Báo giá
            </Button>
            <Button variant="secondary" size="sm" onClick={() => onOpenCheckout('sales_order', true)} className="h-10 text-xs">
              <Wallet className="w-3.5 h-3.5" /> Đặt / Cọc
            </Button>
            <Button
              variant="outline"
              size="sm"
              onClick={() => onUpdateTab((t) => ({ ...t, items: [], orderDiscountValue: 0, shippingFee: 0, installFee: 0 }))}
              className="h-10 text-xs text-danger hover:bg-danger-soft"
            >
              <Trash2 className="w-3.5 h-3.5" /> Hủy đơn
            </Button>
          </div>

          <div className="grid grid-cols-2 gap-2">
            <Button
              variant="primary"
              size="touch"
              disabled={activeTab.items.length === 0}
              onClick={() => onOpenCheckout('pos_invoice', false)}
            >
              <Banknote className="w-5 h-5" /> Thanh toán (F8)
            </Button>
            <Button
              variant="success"
              size="touch"
              disabled={activeTab.items.length === 0}
              onClick={() => onOpenCheckout('pos_invoice', true)}
            >
              <Printer className="w-5 h-5" /> Thanh toán & In (F9)
            </Button>
          </div>
        </div>
      </section>
    );
  }
);
PosCartPanel.displayName = 'PosCartPanel';
