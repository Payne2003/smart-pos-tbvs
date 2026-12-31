import type { FastifyInstance } from 'fastify';
import * as XLSX from 'xlsx';
import { PERMISSIONS } from '@shared/constants/permissions';
import type { AppContext } from '../context';

function resolveDateRange(
  preset: string,
  fromDate?: string,
  toDate?: string
): { start: string; end: string; prevStart: string; prevEnd: string } {
  const now = new Date();
  const fmt = (d: Date) =>
    `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

  let s = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  let e = new Date(now.getFullYear(), now.getMonth(), now.getDate());

  switch (preset) {
    case 'yesterday':
      s.setDate(s.getDate() - 1);
      e.setDate(e.getDate() - 1);
      break;
    case 'week':
      s.setDate(s.getDate() - 6);
      break;
    case 'month':
      s = new Date(now.getFullYear(), now.getMonth(), 1);
      break;
    case 'quarter': {
      const qMonth = Math.floor(now.getMonth() / 3) * 3;
      s = new Date(now.getFullYear(), qMonth, 1);
      break;
    }
    case 'year':
      s = new Date(now.getFullYear(), 0, 1);
      break;
    case 'custom':
      if (fromDate) s = new Date(fromDate);
      if (toDate) e = new Date(toDate);
      break;
    case 'today':
    default:
      break;
  }

  const days = Math.max(1, Math.round((e.getTime() - s.getTime()) / 86400000) + 1);
  const ps = new Date(s.getTime() - days * 86400000);
  const pe = new Date(s.getTime() - 86400000);

  return { start: fmt(s), end: fmt(e), prevStart: fmt(ps), prevEnd: fmt(pe) };
}

export function registerDashboardReportsRoutes(app: FastifyInstance, ctx: AppContext): void {
  // Full Enterprise Dashboard (10 real KPI cards + 8 real ECharts datasets!)
  app.get('/api/dashboard', { preHandler: ctx.requireAuth }, async (req) => {
    const q = req.query as { preset?: string; fromDate?: string; toDate?: string };
    const { start, end, prevStart, prevEnd } = resolveDateRange(q.preset || 'month', q.fromDate, q.toDate);
    const db = ctx.db;

    const canSeeProfit = req.authUser!.permissions.includes(PERMISSIONS.VIEW_PROFIT);
    const canSeeAll = req.authUser!.permissions.includes(PERMISSIONS.VIEW_ALL_REVENUE);
    const userFilter = canSeeAll ? '' : 'AND o.created_by = ?';
    const userArgs = canSeeAll ? [] : [req.authUser!.id];

    // 1. Period sales summary & previous period comparison
    const curSales = db
      .prepare(
        `SELECT COUNT(*) as order_count,
                COALESCE(SUM(o.grand_total), 0) as revenue,
                COALESCE(SUM(o.gross_profit), 0) as gross_profit,
                COALESCE(SUM(o.cost_total), 0) as cost_total
         FROM sales_orders o
         WHERE o.status != 'cancelled' AND date(o.created_at) BETWEEN date(?) AND date(?) ${userFilter}`
      )
      .get(start, end, ...userArgs) as { order_count: number; revenue: number; gross_profit: number; cost_total: number };

    const prevSales = db
      .prepare(
        `SELECT COUNT(*) as order_count,
                COALESCE(SUM(o.grand_total), 0) as revenue,
                COALESCE(SUM(o.gross_profit), 0) as gross_profit
         FROM sales_orders o
         WHERE o.status != 'cancelled' AND date(o.created_at) BETWEEN date(?) AND date(?) ${userFilter}`
      )
      .get(prevStart, prevEnd, ...userArgs) as { order_count: number; revenue: number; gross_profit: number };

    // 2. Cash at counter & Bank transfer collected in period
    const paySummary = db
      .prepare(
        `SELECT COALESCE(SUM(CASE WHEN direction = 'in' THEN cash_amount ELSE -cash_amount END), 0) as net_cash,
                COALESCE(SUM(CASE WHEN direction = 'in' THEN cash_amount ELSE 0 END), 0) as cash_in,
                COALESCE(SUM(CASE WHEN direction = 'in' THEN bank_amount ELSE 0 END), 0) as bank_in,
                COALESCE(SUM(CASE WHEN direction = 'in' THEN card_amount ELSE 0 END), 0) as card_in
         FROM payments
         WHERE date(created_at) BETWEEN date(?) AND date(?)`
      )
      .get(start, end) as { net_cash: number; cash_in: number; bank_in: number; card_in: number };

    // Live cash drawer balance from open shift or cashbook
    const cashBookBal = db
      .prepare(
        `SELECT COALESCE(SUM(CASE WHEN direction = 'in' THEN amount ELSE -amount END), 0) as bal
         FROM cashbook_entries WHERE account = 'cash'`
      )
      .get() as { bal: number };

    // 3. Inventory value, low stock count, pending deliveries, customer/supplier debt
    const invVal = db
      .prepare(
        `SELECT COALESCE(SUM(ib.qty_sellable * p.cost_price), 0) as total_value,
                COALESCE(SUM(ib.qty_sellable), 0) as total_units
         FROM inventory_balances ib JOIN products p ON p.id = ib.product_id
         WHERE p.is_active = 1`
      )
      .get() as { total_value: number; total_units: number };

    const lowStockCount = (
      db
        .prepare(
          `SELECT COUNT(*) as c FROM (
            SELECT p.id, p.min_stock, COALESCE(SUM(MAX(0, ib.qty_sellable - ib.qty_reserved)), 0) as avail
            FROM products p
            LEFT JOIN inventory_balances ib ON ib.product_id = p.id
            WHERE p.is_active = 1 AND p.product_type NOT IN ('service', 'combo_assembled') AND p.min_stock > 0
            GROUP BY p.id
            HAVING avail <= p.min_stock
          )`
        )
        .get() as { c: number }
    ).c;

    const customerDebt = (
      db.prepare('SELECT COALESCE(SUM(debt_balance), 0) as s FROM customers').get() as { s: number }
    ).s;
    const supplierDebt = (
      db.prepare('SELECT COALESCE(SUM(debt_balance), 0) as s FROM suppliers').get() as { s: number }
    ).s;
    const pendingDeliveryOrders = (
      db
        .prepare("SELECT COUNT(*) as c FROM sales_orders WHERE status != 'cancelled' AND delivery_status != 'delivered'")
        .get() as { c: number }
    ).c;
    const overdueWarranties = (
      db
        .prepare("SELECT COUNT(*) as c FROM warranties WHERE status != 'closed' AND promised_return_date IS NOT NULL AND date(promised_return_date) < date('now', 'localtime')")
        .get() as { c: number }
    ).c;
    const todayInstalls = (
      db
        .prepare("SELECT COUNT(*) as c FROM installations WHERE status IN ('scheduled', 'in_progress') AND date(scheduled_date) = date('now', 'localtime')")
        .get() as { c: number }
    ).c;

    // CHART 1 & 2: Revenue by day (current vs previous period)
    const revenueByDay = db
      .prepare(
        `SELECT date(o.created_at) as day,
                COALESCE(SUM(o.grand_total), 0) as revenue,
                COALESCE(SUM(o.gross_profit), 0) as profit,
                COUNT(*) as orders
         FROM sales_orders o
         WHERE o.status != 'cancelled' AND date(o.created_at) BETWEEN date(?) AND date(?) ${userFilter}
         GROUP BY date(o.created_at)
         ORDER BY day ASC`
      )
      .all(start, end, ...userArgs);

    const prevRevenueByDay = db
      .prepare(
        `SELECT date(o.created_at) as day, COALESCE(SUM(o.grand_total), 0) as revenue
         FROM sales_orders o
         WHERE o.status != 'cancelled' AND date(o.created_at) BETWEEN date(?) AND date(?) ${userFilter}
         GROUP BY date(o.created_at)
         ORDER BY day ASC`
      )
      .all(prevStart, prevEnd, ...userArgs);

    // CHART 3: Profit by month (last 12 months)
    const profitByMonth = db
      .prepare(
        `SELECT strftime('%Y-%m', o.created_at) as month,
                COALESCE(SUM(o.grand_total), 0) as revenue,
                COALESCE(SUM(o.gross_profit), 0) as profit
         FROM sales_orders o
         WHERE o.status != 'cancelled' AND date(o.created_at) >= date('now', 'localtime', '-11 months', 'start of month') ${userFilter}
         GROUP BY strftime('%Y-%m', o.created_at)
         ORDER BY month ASC`
      )
      .all(...userArgs);

    // CHART 4: Top selling products
    const topProducts = db
      .prepare(
        `SELECT oi.product_sku as sku, oi.product_name as name,
                SUM(oi.qty_ordered) as qty_sold,
                SUM(oi.line_total) as revenue
         FROM sales_order_items oi
         JOIN sales_orders o ON o.id = oi.order_id
         WHERE o.status != 'cancelled' AND date(o.created_at) BETWEEN date(?) AND date(?) ${userFilter}
         GROUP BY oi.product_id
         ORDER BY revenue DESC LIMIT 10`
      )
      .all(start, end, ...userArgs);

    // CHART 5: Revenue by Brand
    const revenueByBrand = db
      .prepare(
        `SELECT COALESCE(b.name, 'Khác') as brand_name,
                SUM(oi.line_total) as revenue,
                SUM(oi.qty_ordered) as qty_sold
         FROM sales_order_items oi
         JOIN sales_orders o ON o.id = oi.order_id
         JOIN products p ON p.id = oi.product_id
         LEFT JOIN brands b ON b.id = p.brand_id
         WHERE o.status != 'cancelled' AND date(o.created_at) BETWEEN date(?) AND date(?) ${userFilter}
         GROUP BY COALESCE(b.name, 'Khác')
         ORDER BY revenue DESC LIMIT 10`
      )
      .all(start, end, ...userArgs);

    // CHART 6: Revenue by Staff
    const revenueByStaff = db
      .prepare(
        `SELECT COALESCE(u.full_name, 'Hệ thống') as staff_name,
                COUNT(*) as order_count,
                COALESCE(SUM(o.grand_total), 0) as revenue
         FROM sales_orders o
         LEFT JOIN users u ON u.id = o.created_by
         WHERE o.status != 'cancelled' AND date(o.created_at) BETWEEN date(?) AND date(?) ${userFilter}
         GROUP BY o.created_by
         ORDER BY revenue DESC LIMIT 10`
      )
      .all(start, end, ...userArgs);

    // CHART 7: Payment Method Share
    const paymentMix = [
      { name: 'Tiền mặt', value: paySummary.cash_in },
      { name: 'Chuyển khoản / VietQR', value: paySummary.bank_in },
      { name: 'Thẻ', value: paySummary.card_in },
    ];

    // CHART 8: Slow-moving / Aging Inventory (30 / 60 / 90+ days)
    const agingBuckets = db
      .prepare(
        `SELECT
           CASE
             WHEN days >= 90 THEN 'Trên 90 ngày'
             WHEN days >= 60 THEN '60 - 89 ngày'
             WHEN days >= 30 THEN '30 - 59 ngày'
             ELSE 'Dưới 30 ngày'
           END as bucket,
           COUNT(*) as sku_count,
           COALESCE(SUM(stock_val), 0) as capital_tied
         FROM (
           SELECT p.id,
                  CAST(julianday('now', 'localtime') - julianday(COALESCE(ib.last_movement_at, p.created_at)) AS INTEGER) as days,
                  (ib.qty_sellable * p.cost_price) as stock_val
           FROM inventory_balances ib
           JOIN products p ON p.id = ib.product_id
           WHERE ib.qty_sellable > 0 AND p.is_active = 1
         )
         GROUP BY bucket`
      )
      .all();

    return {
      range: { start, end, prevStart, prevEnd },
      kpis: {
        revenue: curSales.revenue,
        prevRevenue: prevSales.revenue,
        grossProfit: canSeeProfit ? curSales.gross_profit : null,
        prevGrossProfit: canSeeProfit ? prevSales.gross_profit : null,
        orderCount: curSales.order_count,
        cashAtCounter: cashBookBal.bal,
        bankTransferTotal: paySummary.bank_in,
        inventoryValue: canSeeProfit ? invVal.total_value : null,
        inventoryUnits: invVal.total_units,
        customerDebt,
        supplierDebt,
        lowStockCount,
        pendingDeliveryOrders,
        overdueWarranties,
        todayInstalls,
      },
      charts: {
        revenueByDay,
        prevRevenueByDay,
        profitByMonth: canSeeProfit ? profitByMonth : profitByMonth.map((r) => ({ ...(r as Record<string, unknown>), profit: 0 })),
        topProducts,
        revenueByBrand,
        revenueByStaff,
        paymentMix,
        agingBuckets,
      },
    };
  });

  // Decision Reports (by brand, SKU, staff, project, inventory aging 30/60/90 days)
  app.get('/api/reports/summary', { preHandler: ctx.requirePermission(PERMISSIONS.REPORTS_VIEW) }, async (req) => {
    const q = req.query as { fromDate?: string; toDate?: string; brandId?: string; staffId?: string };
    const { start, end } = resolveDateRange('custom', q.fromDate || '2000-01-01', q.toDate || '2099-12-31');
    const db = ctx.db;
    const canSeeProfit = req.authUser!.permissions.includes(PERMISSIONS.VIEW_PROFIT);

    const extraConds: string[] = [];
    const extraArgs: unknown[] = [];
    if (q.brandId) {
      extraConds.push('p.brand_id = ?');
      extraArgs.push(Number(q.brandId));
    }
    if (q.staffId) {
      extraConds.push('o.created_by = ?');
      extraArgs.push(Number(q.staffId));
    }
    const extraWhere = extraConds.length ? `AND ${extraConds.join(' AND ')}` : '';

    const byProduct = db
      .prepare(
        `SELECT oi.product_sku as sku, oi.product_name as name, COALESCE(b.name, '—') as brand_name,
                SUM(oi.qty_ordered) as qty_sold,
                SUM(oi.line_total) as revenue,
                SUM(oi.cost_price_snapshot * oi.qty_ordered) as cost_total,
                SUM(oi.line_total - oi.cost_price_snapshot * oi.qty_ordered) as gross_profit
         FROM sales_order_items oi
         JOIN sales_orders o ON o.id = oi.order_id
         JOIN products p ON p.id = oi.product_id
         LEFT JOIN brands b ON b.id = p.brand_id
         WHERE o.status != 'cancelled' AND date(o.created_at) BETWEEN date(?) AND date(?) ${extraWhere}
         GROUP BY oi.product_id
         ORDER BY revenue DESC LIMIT 200`
      )
      .all(start, end, ...extraArgs) as Array<Record<string, unknown>>;

    const byProject = db
      .prepare(
        `SELECT pr.code, pr.name as project_name, c.name as customer_name, pr.status,
                COALESCE(SUM(o.grand_total), 0) as revenue,
                COALESCE(SUM(o.cost_total), 0) as cogs,
                COALESCE(SUM(o.shipping_fee), 0) as shipping_fee,
                COALESCE(SUM(o.install_fee), 0) as install_fee,
                COALESCE((SELECT SUM(i.technician_labor_cost) FROM installations i WHERE i.project_id = pr.id), 0) as labor_cost,
                COALESCE(SUM(o.paid_total), 0) as collected,
                COALESCE(SUM(o.debt_amount), 0) as debt
         FROM projects pr
         JOIN customers c ON c.id = pr.customer_id
         LEFT JOIN sales_orders o ON o.project_id = pr.id AND o.status != 'cancelled'
         GROUP BY pr.id
         ORDER BY revenue DESC`
      )
      .all() as Array<Record<string, unknown>>;

    const agingItems = db
      .prepare(
        `SELECT p.sku, p.name, COALESCE(b.name, '—') as brand_name, w.name as warehouse_name,
                ib.qty_sellable, p.cost_price, (ib.qty_sellable * p.cost_price) as capital_tied,
                ib.last_movement_at,
                CAST(julianday('now', 'localtime') - julianday(COALESCE(ib.last_movement_at, p.created_at)) AS INTEGER) as age_days
         FROM inventory_balances ib
         JOIN products p ON p.id = ib.product_id
         JOIN warehouses w ON w.id = ib.warehouse_id
         LEFT JOIN brands b ON b.id = p.brand_id
         WHERE ib.qty_sellable > 0 AND p.is_active = 1
         ORDER BY age_days DESC LIMIT 200`
      )
      .all() as Array<Record<string, unknown>>;

    return {
      byProduct: byProduct.map((r) => (canSeeProfit ? r : { ...r, cost_total: null, gross_profit: null })),
      byProject: byProject.map((r) => {
        const netProfit = Number(r.revenue) - Number(r.cogs) - Number(r.labor_cost);
        return canSeeProfit ? { ...r, net_profit: netProfit } : { ...r, cogs: null, labor_cost: null, net_profit: null };
      }),
      agingItems: agingItems.map((r) => (canSeeProfit ? r : { ...r, cost_price: null, capital_tied: null })),
    };
  });

  // Export Accounting Excel Report
  app.get('/api/reports/export', { preHandler: ctx.requirePermission(PERMISSIONS.REPORTS_EXPORT) }, async (req, reply) => {
    const q = req.query as { fromDate?: string; toDate?: string };
    const { start, end } = resolveDateRange('custom', q.fromDate || '2000-01-01', q.toDate || '2099-12-31');
    const canSeeProfit = req.authUser!.permissions.includes(PERMISSIONS.VIEW_PROFIT);

    const orders = ctx.db
      .prepare(
        `SELECT o.code as MaChungTu, o.created_at as NgayLap, o.doc_type as Loai,
                COALESCE(c.name, 'Khách lẻ') as KhachHang, COALESCE(c.phone, '') as DienThoai,
                o.subtotal as TienHang, o.order_discount_amount as GiamGia, o.tax_amount as Thue,
                o.shipping_fee as PhiVanChuyen, o.install_fee as CongLapDat, o.grand_total as TongCong,
                o.paid_total as DaThu, o.debt_amount as ConNo,
                o.cost_total as GiaVon, o.gross_profit as LaiGop, o.status as TrangThai
         FROM sales_orders o
         LEFT JOIN customers c ON c.id = o.customer_id
         WHERE date(o.created_at) BETWEEN date(?) AND date(?)
         ORDER BY o.id DESC`
      )
      .all(start, end) as Array<Record<string, unknown>>;

    const cleanOrders = orders.map((r) => {
      if (!canSeeProfit) {
        const copy = { ...r };
        delete copy.GiaVon;
        delete copy.LaiGop;
        return copy;
      }
      return r;
    });

    const cashbook = ctx.db
      .prepare(
        `SELECT code as MaPhieu, created_at as ThoiGian, account as TaiKhoan, direction as Chieu,
                amount as SoTien, category as HangMuc, reference_code as ChungTuGoc, note as DienGiai
         FROM cashbook_entries
         WHERE date(created_at) BETWEEN date(?) AND date(?)
         ORDER BY id DESC`
      )
      .all(start, end);

    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(cleanOrders), 'BanHang');
    XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(cashbook), 'SoQuy');
    const buf = XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' });

    ctx.writeAuditLog({
      userId: req.authUser!.id,
      userName: req.authUser!.full_name,
      action: 'EXPORT_REPORT_EXCEL',
      entityType: 'report',
      after: { start, end, orderRows: cleanOrders.length },
    });

    reply.header('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    reply.header('Content-Disposition', `attachment; filename="SmartPOS-BaoCao-${start}-${end}.xlsx"`);
    return reply.send(buf);
  });
}
