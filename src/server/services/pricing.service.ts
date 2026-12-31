import type Database from 'better-sqlite3';
import {
  allocateOrderDiscount,
  calculatePricingMetrics,
  roundPrice,
  toIntVND,
} from '@shared/utils/vietnamese';

export interface PriceResolution {
  productId: number;
  listPrice: number;
  resolvedPrice: number;
  floorPrice: number;
  costPrice: number;
  source:
    | 'selected_price_list'
    | 'project_price_list'
    | 'customer_override'
    | 'customer_group_price_list'
    | 'retail_default';
  sourceLabel: string;
}

function isEffectiveNow(from?: string | null, to?: string | null): boolean {
  const now = new Date().toISOString().slice(0, 19).replace('T', ' ');
  if (from && from > now) return false;
  if (to && to < now) return false;
  return true;
}

function lookupPriceListItem(
  db: Database.Database,
  priceListId: number,
  productId: number
): { price: number; listName: string } | null {
  const row = db
    .prepare(
      `SELECT pli.price, pli.effective_from as item_from, pli.effective_to as item_to,
              pl.name as list_name, pl.is_active, pl.effective_from as list_from, pl.effective_to as list_to
       FROM price_list_items pli
       JOIN price_lists pl ON pl.id = pli.price_list_id
       WHERE pli.price_list_id = ? AND pli.product_id = ?`
    )
    .get(priceListId, productId) as
    | {
        price: number;
        item_from: string | null;
        item_to: string | null;
        list_name: string;
        is_active: number;
        list_from: string | null;
        list_to: string | null;
      }
    | undefined;

  if (!row || !row.is_active) return null;
  if (!isEffectiveNow(row.list_from, row.list_to)) return null;
  if (!isEffectiveNow(row.item_from, row.item_to)) return null;
  return { price: row.price, listName: row.list_name };
}

/**
 * Resolves unit price following the exact precedence from Mindmap 04:
 * 1. Explicitly selected price list (if provided)
 * 2. Project price list
 * 3. Customer-specific product override
 * 4. Customer's assigned price list / customer group price list
 * 5. Product retail_price
 */
export function resolveProductPrice(
  db: Database.Database,
  productId: number,
  ctx: { priceListId?: number | null; projectId?: number | null; customerId?: number | null } = {}
): PriceResolution {
  const prod = db
    .prepare('SELECT id, retail_price, floor_price, cost_price FROM products WHERE id = ?')
    .get(productId) as
    | { id: number; retail_price: number; floor_price: number; cost_price: number }
    | undefined;

  if (!prod) {
    throw new Error(`Không tìm thấy sản phẩm ID=${productId}.`);
  }

  // 1. Explicitly selected price list
  if (ctx.priceListId) {
    const found = lookupPriceListItem(db, ctx.priceListId, productId);
    if (found) {
      return {
        productId,
        listPrice: prod.retail_price,
        resolvedPrice: found.price,
        floorPrice: prod.floor_price,
        costPrice: prod.cost_price,
        source: 'selected_price_list',
        sourceLabel: found.listName,
      };
    }
  }

  // 2. Project price list
  if (ctx.projectId) {
    const proj = db
      .prepare('SELECT price_list_id, name FROM projects WHERE id = ?')
      .get(ctx.projectId) as { price_list_id: number | null; name: string } | undefined;
    if (proj?.price_list_id) {
      const found = lookupPriceListItem(db, proj.price_list_id, productId);
      if (found) {
        return {
          productId,
          listPrice: prod.retail_price,
          resolvedPrice: found.price,
          floorPrice: prod.floor_price,
          costPrice: prod.cost_price,
          source: 'project_price_list',
          sourceLabel: `Giá công trình (${found.listName})`,
        };
      }
    }
  }

  // 3. Customer-specific product override
  if (ctx.customerId) {
    const ov = db
      .prepare(
        `SELECT price, effective_from, effective_to
         FROM customer_price_overrides
         WHERE customer_id = ? AND product_id = ?`
      )
      .get(ctx.customerId, productId) as
      | { price: number; effective_from: string | null; effective_to: string | null }
      | undefined;
    if (ov && isEffectiveNow(ov.effective_from, ov.effective_to)) {
      return {
        productId,
        listPrice: prod.retail_price,
        resolvedPrice: ov.price,
        floorPrice: prod.floor_price,
        costPrice: prod.cost_price,
        source: 'customer_override',
        sourceLabel: 'Giá riêng khách hàng',
      };
    }

    // 4. Customer assigned price list or group price list
    const cust = db
      .prepare('SELECT price_list_id, customer_group FROM customers WHERE id = ?')
      .get(ctx.customerId) as { price_list_id: number | null; customer_group: string } | undefined;
    if (cust) {
      let targetPlId = cust.price_list_id;
      if (!targetPlId && cust.customer_group && cust.customer_group !== 'retail') {
        const groupPl = db
          .prepare('SELECT id FROM price_lists WHERE customer_group = ? AND is_active = 1 ORDER BY priority DESC LIMIT 1')
          .get(cust.customer_group) as { id: number } | undefined;
        targetPlId = groupPl?.id ?? null;
      }
      if (targetPlId) {
        const found = lookupPriceListItem(db, targetPlId, productId);
        if (found) {
          return {
            productId,
            listPrice: prod.retail_price,
            resolvedPrice: found.price,
            floorPrice: prod.floor_price,
            costPrice: prod.cost_price,
            source: 'customer_group_price_list',
            sourceLabel: found.listName,
          };
        }
      }
    }
  }

  return {
    productId,
    listPrice: prod.retail_price,
    resolvedPrice: prod.retail_price,
    floorPrice: prod.floor_price,
    costPrice: prod.cost_price,
    source: 'retail_default',
    sourceLabel: 'Giá bán lẻ mặc định',
  };
}

export interface FloorPriceViolation {
  productId: number;
  sku: string;
  name: string;
  netUnitPrice: number;
  floorPrice: number;
  costPrice: number;
  belowCost: boolean;
}

export interface OrderPricingEvaluation {
  lines: Array<{
    productId: number;
    sku: string;
    name: string;
    qty: number;
    unitPrice: number;
    itemDiscount: number;
    preOrderLineTotal: number;
    allocatedOrderDiscount: number;
    netLineTotal: number;
    netUnitPrice: number;
    floorPrice: number;
    costPrice: number;
    metrics: ReturnType<typeof calculatePricingMetrics>;
  }>;
  violations: FloorPriceViolation[];
  belowCostWarnings: FloorPriceViolation[];
}

/**
 * Evaluates effective unit prices AFTER item discounts AND allocated order-level discounts,
 * checking against floor_price and cost_price (Mindmap 04 rule).
 */
export function evaluateOrderFloorPrices(
  db: Database.Database,
  items: Array<{ productId: number; qty: number; unitPrice: number; discountAmount?: number }>,
  orderDiscountAmount: number
): OrderPricingEvaluation {
  const preLines = items.map((item) => {
    const prod = db
      .prepare('SELECT id, sku, name, floor_price, cost_price FROM products WHERE id = ?')
      .get(item.productId) as
      | { id: number; sku: string; name: string; floor_price: number; cost_price: number }
      | undefined;
    if (!prod) throw new Error(`Không tìm thấy sản phẩm ID=${item.productId}.`);
    const itemDiscount = Math.max(0, toIntVND(item.discountAmount ?? 0));
    const preTotal = Math.max(0, toIntVND(item.unitPrice) * item.qty - itemDiscount);
    return { item, prod, itemDiscount, preTotal };
  });

  const allocations = allocateOrderDiscount(
    preLines.map((l) => l.preTotal),
    orderDiscountAmount
  );

  const violations: FloorPriceViolation[] = [];
  const belowCostWarnings: FloorPriceViolation[] = [];

  const lines = preLines.map((l, idx) => {
    const alloc = allocations[idx] ?? 0;
    const netLineTotal = Math.max(0, l.preTotal - alloc);
    const netUnitPrice = l.item.qty > 0 ? Math.floor(netLineTotal / l.item.qty) : 0;
    const metrics = calculatePricingMetrics(l.prod.cost_price, netUnitPrice);

    if (l.prod.floor_price > 0 && netUnitPrice < l.prod.floor_price) {
      violations.push({
        productId: l.prod.id,
        sku: l.prod.sku,
        name: l.prod.name,
        netUnitPrice,
        floorPrice: l.prod.floor_price,
        costPrice: l.prod.cost_price,
        belowCost: netUnitPrice < l.prod.cost_price,
      });
    } else if (l.prod.cost_price > 0 && netUnitPrice < l.prod.cost_price) {
      belowCostWarnings.push({
        productId: l.prod.id,
        sku: l.prod.sku,
        name: l.prod.name,
        netUnitPrice,
        floorPrice: l.prod.floor_price,
        costPrice: l.prod.cost_price,
        belowCost: true,
      });
    }

    return {
      productId: l.prod.id,
      sku: l.prod.sku,
      name: l.prod.name,
      qty: l.item.qty,
      unitPrice: toIntVND(l.item.unitPrice),
      itemDiscount: l.itemDiscount,
      preOrderLineTotal: l.preTotal,
      allocatedOrderDiscount: alloc,
      netLineTotal,
      netUnitPrice,
      floorPrice: l.prod.floor_price,
      costPrice: l.prod.cost_price,
      metrics,
    };
  });

  return { lines, violations, belowCostWarnings };
}

export interface BulkPricePreviewItem {
  product_id: number;
  sku: string;
  name: string;
  cost_price: number;
  floor_price: number;
  old_price: number;
  new_price: number;
  diff_amount: number;
  markup_percent: number;
  gross_margin_percent: number;
  below_cost: boolean;
  below_floor: boolean;
}

export function previewBulkPriceUpdate(
  db: Database.Database,
  params: {
    priceListId: number | 'retail';
    categoryId?: number;
    brandId?: number;
    productIds?: number[];
    mode: 'percent' | 'fixed_amount';
    value: number; // e.g., +5 (%) or -100000 (VND)
    roundingStep?: number; // e.g., 1000, 10000, 50000
  }
): BulkPricePreviewItem[] {
  const conds = ['p.is_active = 1'];
  const args: unknown[] = [];
  if (params.categoryId) {
    conds.push('p.category_id = ?');
    args.push(params.categoryId);
  }
  if (params.brandId) {
    conds.push('p.brand_id = ?');
    args.push(params.brandId);
  }
  if (params.productIds && params.productIds.length > 0) {
    conds.push(`p.id IN (${params.productIds.map(() => '?').join(',')})`);
    args.push(...params.productIds);
  }

  const products = db
    .prepare(
      `SELECT p.id, p.sku, p.name, p.cost_price, p.floor_price, p.retail_price
       FROM products p WHERE ${conds.join(' AND ')} ORDER BY p.sku ASC LIMIT 1000`
    )
    .all(...args) as Array<{
    id: number;
    sku: string;
    name: string;
    cost_price: number;
    floor_price: number;
    retail_price: number;
  }>;

  const getItemPrice =
    params.priceListId !== 'retail'
      ? db.prepare('SELECT price FROM price_list_items WHERE price_list_id = ? AND product_id = ?')
      : null;

  return products.map((p) => {
    let oldPrice = p.retail_price;
    if (getItemPrice && params.priceListId !== 'retail') {
      const pli = getItemPrice.get(params.priceListId, p.id) as { price: number } | undefined;
      if (pli) oldPrice = pli.price;
    }

    const rawNew =
      params.mode === 'percent'
        ? oldPrice * (1 + params.value / 100)
        : oldPrice + params.value;
    const newPrice = Math.max(0, roundPrice(rawNew, params.roundingStep ?? 1000));
    const metrics = calculatePricingMetrics(p.cost_price, newPrice);

    return {
      product_id: p.id,
      sku: p.sku,
      name: p.name,
      cost_price: p.cost_price,
      floor_price: p.floor_price,
      old_price: oldPrice,
      new_price: newPrice,
      diff_amount: newPrice - oldPrice,
      markup_percent: metrics.markupPercent,
      gross_margin_percent: metrics.grossMarginPercent,
      below_cost: p.cost_price > 0 && newPrice < p.cost_price,
      below_floor: p.floor_price > 0 && newPrice < p.floor_price,
    };
  });
}
