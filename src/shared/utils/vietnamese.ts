export function removeVietnameseTones(input: string): string {
  if (!input) return '';
  return input
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/g, 'd')
    .replace(/Đ/g, 'D')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();
}

export function toIntVND(value: number | string | null | undefined): number {
  if (value === null || value === undefined || value === '') return 0;
  const num = typeof value === 'string' ? Number(value.replace(/[^\d.-]/g, '')) : value;
  if (!Number.isFinite(num)) return 0;
  return Math.round(num);
}

export function formatVND(amount: number | null | undefined, withSymbol = true): string {
  const value = Math.round(Number(amount ?? 0));
  const sign = value < 0 ? '-' : '';
  const absFormatted = Math.abs(value)
    .toString()
    .replace(/\B(?=(\d{3})+(?!\d))/g, '.');
  return withSymbol ? `${sign}${absFormatted} ₫` : `${sign}${absFormatted}`;
}

export function formatNumberVN(value: number | null | undefined): string {
  const num = Number(value ?? 0);
  if (!Number.isFinite(num)) return '0';
  return new Intl.NumberFormat('vi-VN').format(num);
}

export function formatDateVN(iso: string | Date | null | undefined): string {
  if (!iso) return '—';
  const d = typeof iso === 'string' ? new Date(iso) : iso;
  if (Number.isNaN(d.getTime())) return String(iso);
  const dd = String(d.getDate()).padStart(2, '0');
  const mm = String(d.getMonth() + 1).padStart(2, '0');
  const yyyy = d.getFullYear();
  return `${dd}/${mm}/${yyyy}`;
}

export function formatDateTimeVN(iso: string | Date | null | undefined): string {
  if (!iso) return '—';
  const d = typeof iso === 'string' ? new Date(iso) : iso;
  if (Number.isNaN(d.getTime())) return String(iso);
  const dd = String(d.getDate()).padStart(2, '0');
  const mm = String(d.getMonth() + 1).padStart(2, '0');
  const yyyy = d.getFullYear();
  const hh = String(d.getHours()).padStart(2, '0');
  const mi = String(d.getMinutes()).padStart(2, '0');
  return `${dd}/${mm}/${yyyy} ${hh}:${mi}`;
}

export function roundPrice(amount: number, step: number): number {
  const safe = toIntVND(amount);
  if (!step || step <= 1) return safe;
  return Math.round(safe / step) * step;
}

export interface PricingMetrics {
  profit: number;
  /** Tỷ lệ lãi trên giá vốn: (Giá bán ròng - Giá vốn) / Giá vốn * 100 */
  markupPercent: number;
  /** Biên lợi nhuận gộp trên doanh thu: (Giá bán ròng - Giá vốn) / Giá bán ròng * 100 */
  grossMarginPercent: number;
}

export function calculatePricingMetrics(costPrice: number, netSellPrice: number): PricingMetrics {
  const cost = toIntVND(costPrice);
  const sell = toIntVND(netSellPrice);
  const profit = sell - cost;
  const markupPercent = cost > 0 ? Number(((profit / cost) * 100).toFixed(2)) : sell > 0 ? 100 : 0;
  const grossMarginPercent = sell > 0 ? Number(((profit / sell) * 100).toFixed(2)) : 0;
  return { profit, markupPercent, grossMarginPercent };
}

/** Tồn khả dụng = Tồn đạt chuẩn - Số lượng đã giữ */
export function calculateAvailableStock(sellable: number, reserved: number): number {
  return Math.max(0, Math.round(sellable) - Math.round(reserved));
}

/** Đề xuất nhập hàng = max(0, mức mục tiêu - khả dụng - đang về + nhu cầu đơn thiếu chưa giữ) */
export function calculateReorderQty(
  targetStock: number,
  available: number,
  incoming: number,
  unmetDemand = 0
): number {
  return Math.max(0, Math.round(targetStock - available - incoming + unmetDemand));
}

/** Tiền dự kiến chốt ca = đầu ca + thu mặt - chi mặt - nộp quỹ */
export function calculateExpectedShiftCash(
  openingCash: number,
  cashIn: number,
  cashOut: number,
  safeDrop: number
): number {
  return toIntVND(openingCash) + toIntVND(cashIn) - toIntVND(cashOut) - toIntVND(safeDrop);
}

/** Phân bổ chiết khấu toàn đơn theo tỷ lệ giá trị từng dòng (tổng phân bổ khớp chính xác số nguyên VND) */
export function allocateOrderDiscount(
  lineTotals: number[],
  orderDiscountAmount: number
): number[] {
  const total = lineTotals.reduce((s, v) => s + Math.max(0, toIntVND(v)), 0);
  const discount = Math.min(total, Math.max(0, toIntVND(orderDiscountAmount)));
  if (total <= 0 || discount <= 0) {
    return lineTotals.map(() => 0);
  }
  const raw = lineTotals.map((line) => (Math.max(0, toIntVND(line)) * discount) / total);
  const floors = raw.map((v) => Math.floor(v));
  let remainder = discount - floors.reduce((s, v) => s + v, 0);
  const order = raw
    .map((v, idx) => ({ idx, frac: v - floors[idx] }))
    .sort((a, b) => b.frac - a.frac);
  for (let i = 0; i < order.length && remainder > 0; i++) {
    floors[order[i].idx] += 1;
    remainder -= 1;
  }
  return floors;
}
