import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { PERMISSIONS } from '@shared/constants/permissions';
import { removeVietnameseTones, toIntVND } from '@shared/utils/vietnamese';
import { generateCode } from '../db/connection';
import type { AppContext } from '../context';
import {
  appendCustomerDebtLedger,
  createOrderOrInvoice,
  deliverOrderBatch,
  processReturnOrder,
  settleExchangeExcess,
} from '../services/sales.service';
import { expandProductForStock, mutateStock } from '../services/inventory.service';

export function registerCrmFulfillmentRoutes(app: FastifyInstance, ctx: AppContext): void {
  // ==========================================================
  // CUSTOMERS
  // ==========================================================
  app.get('/api/customers', { preHandler: ctx.requireAuth }, async (req) => {
    const q = req.query as { search?: string; group?: string; page?: string; limit?: string };
    const page = Math.max(1, Number(q.page || 1));
    const limit = Math.min(200, Math.max(10, Number(q.limit || 50)));
    const offset = (page - 1) * limit;

    const conds = ['c.is_active = 1'];
    const args: unknown[] = [];
    if (q.group) {
      conds.push('c.customer_group = ?');
      args.push(q.group);
    }
    if (q.search && q.search.trim()) {
      const raw = q.search.trim();
      const pat = `%${raw}%`;
      const uPat = `%${removeVietnameseTones(raw)}%`;
      conds.push('(c.phone LIKE ? OR c.code LIKE ? OR c.name_unsigned LIKE ? OR c.tax_code LIKE ?)');
      args.push(pat, pat, uPat, pat);
    }
    const where = conds.join(' AND ');
    const total = (ctx.db.prepare(`SELECT COUNT(*) as c FROM customers c WHERE ${where}`).get(...args) as { c: number }).c;
    const items = ctx.db
      .prepare(
        `SELECT c.*, pl.name as price_list_name,
                (SELECT COUNT(*) FROM projects p WHERE p.customer_id = c.id) as project_count,
                (SELECT COUNT(*) FROM sales_orders o WHERE o.customer_id = c.id AND o.status != 'cancelled') as order_count
         FROM customers c
         LEFT JOIN price_lists pl ON pl.id = c.price_list_id
         WHERE ${where}
         ORDER BY c.id DESC
         LIMIT ? OFFSET ?`
      )
      .all(...args, limit, offset);
    return { items, total, page, limit };
  });

  app.get('/api/customers/check-phone', { preHandler: ctx.requireAuth }, async (req) => {
    const phone = ((req.query as { phone?: string }).phone || '').trim();
    if (!phone) return { exists: false, matches: [] };
    const matches = ctx.db
      .prepare('SELECT id, code, name, phone, customer_group FROM customers WHERE phone = ?')
      .all(phone);
    return { exists: matches.length > 0, matches };
  });

  const customerSchema = z.object({
    name: z.string().min(2),
    phone: z.string().default(''),
    email: z.string().optional(),
    address: z.string().optional(),
    tax_code: z.string().optional(),
    invoice_company_name: z.string().optional(),
    invoice_address: z.string().optional(),
    customer_group: z.enum(['retail', 'plumber', 'contractor', 'dealer', 'vip']).default('retail'),
    price_list_id: z.number().int().positive().nullable().optional(),
    debt_limit: z.number().min(0).default(0),
    notes: z.string().optional(),
  });

  app.post('/api/customers', { preHandler: ctx.requirePermission(PERMISSIONS.CUSTOMERS_MANAGE) }, async (req) => {
    const body = customerSchema.parse(req.body);
    const code = generateCode(ctx.db, 'KH', 'customers');
    const res = ctx.db
      .prepare(
        `INSERT INTO customers (code, name, name_unsigned, phone, email, address, tax_code, invoice_company_name, invoice_address, customer_group, price_list_id, debt_limit, notes)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        code,
        body.name.trim(),
        removeVietnameseTones(`${body.name} ${body.phone}`),
        body.phone.trim(),
        body.email ?? '',
        body.address ?? '',
        body.tax_code ?? '',
        body.invoice_company_name ?? '',
        body.invoice_address ?? '',
        body.customer_group,
        body.price_list_id ?? null,
        toIntVND(body.debt_limit),
        body.notes ?? ''
      );
    return ctx.db.prepare('SELECT * FROM customers WHERE id = ?').get(Number(res.lastInsertRowid));
  });

  app.put('/api/customers/:id', { preHandler: ctx.requirePermission(PERMISSIONS.CUSTOMERS_MANAGE) }, async (req) => {
    const id = Number((req.params as { id: string }).id);
    const body = customerSchema.partial().parse(req.body);
    const prev = ctx.db.prepare('SELECT * FROM customers WHERE id = ?').get(id) as Record<string, unknown> | undefined;
    if (!prev) throw new Error('Không tìm thấy khách hàng.');

    const nextName = body.name ?? String(prev.name);
    const nextPhone = body.phone ?? String(prev.phone);
    ctx.db
      .prepare(
        `UPDATE customers
         SET name = ?, name_unsigned = ?, phone = ?, email = ?, address = ?, tax_code = ?,
             invoice_company_name = ?, invoice_address = ?, customer_group = ?, price_list_id = ?,
             debt_limit = ?, notes = ?, updated_at = datetime('now', 'localtime')
         WHERE id = ?`
      )
      .run(
        nextName.trim(),
        removeVietnameseTones(`${nextName} ${nextPhone}`),
        nextPhone.trim(),
        body.email ?? prev.email,
        body.address ?? prev.address,
        body.tax_code ?? prev.tax_code,
        body.invoice_company_name ?? prev.invoice_company_name,
        body.invoice_address ?? prev.invoice_address,
        body.customer_group ?? prev.customer_group,
        body.price_list_id !== undefined ? body.price_list_id : prev.price_list_id,
        body.debt_limit !== undefined ? toIntVND(body.debt_limit) : prev.debt_limit,
        body.notes ?? prev.notes,
        id
      );
    return ctx.db.prepare('SELECT * FROM customers WHERE id = ?').get(id);
  });

  // ==========================================================
  // PROJECTS (CÔNG TRÌNH) & QUOTATIONS (BÁO GIÁ)
  // ==========================================================
  app.get('/api/projects', { preHandler: ctx.requireAuth }, async (req) => {
    const customerId = (req.query as { customerId?: string }).customerId;
    const cond = customerId ? 'WHERE p.customer_id = ?' : '';
    const args = customerId ? [Number(customerId)] : [];
    const canSeeProfit = req.authUser!.permissions.includes(PERMISSIONS.VIEW_PROFIT);

    const rows = ctx.db
      .prepare(
        `SELECT p.*, c.name as customer_name, c.phone as customer_phone, pl.name as price_list_name,
                COALESCE((SELECT SUM(o.grand_total) FROM sales_orders o WHERE o.project_id = p.id AND o.status != 'cancelled'), 0) as contract_total,
                COALESCE((SELECT SUM(o.deposit_received) FROM sales_orders o WHERE o.project_id = p.id AND o.status != 'cancelled'), 0) as deposit_total,
                COALESCE((SELECT SUM(o.paid_total) FROM sales_orders o WHERE o.project_id = p.id AND o.status != 'cancelled'), 0) as paid_total,
                COALESCE((SELECT SUM(o.debt_amount) FROM sales_orders o WHERE o.project_id = p.id AND o.status != 'cancelled'), 0) as debt_total,
                COALESCE((SELECT SUM(o.cost_total) FROM sales_orders o WHERE o.project_id = p.id AND o.status != 'cancelled'), 0) as cost_total,
                COALESCE((SELECT SUM(o.shipping_fee) FROM sales_orders o WHERE o.project_id = p.id AND o.status != 'cancelled'), 0) as shipping_total,
                COALESCE((SELECT SUM(o.install_fee) FROM sales_orders o WHERE o.project_id = p.id AND o.status != 'cancelled'), 0) as install_revenue_total,
                COALESCE((SELECT SUM(i.technician_labor_cost) FROM installations i WHERE i.project_id = p.id), 0) as direct_labor_cost,
                COALESCE((SELECT SUM(oi.qty_ordered) FROM sales_order_items oi JOIN sales_orders o ON o.id = oi.order_id WHERE o.project_id = p.id AND o.status != 'cancelled'), 0) as qty_ordered,
                COALESCE((SELECT SUM(oi.qty_delivered) FROM sales_order_items oi JOIN sales_orders o ON o.id = oi.order_id WHERE o.project_id = p.id AND o.status != 'cancelled'), 0) as qty_delivered
         FROM projects p
         JOIN customers c ON c.id = p.customer_id
         LEFT JOIN price_lists pl ON pl.id = p.price_list_id
         ${cond}
         ORDER BY p.id DESC`
      )
      .all(...args) as Array<Record<string, unknown>>;

    return rows.map((r) => {
      const netProfit = Number(r.contract_total) - Number(r.cost_total) - Number(r.direct_labor_cost);
      const out: Record<string, unknown> = {
        ...r,
        qty_remaining: Math.max(0, Number(r.qty_ordered) - Number(r.qty_delivered)),
        project_profit: canSeeProfit ? netProfit : undefined,
      };
      if (!canSeeProfit) delete out.cost_total;
      return out;
    });
  });

  app.post('/api/projects', { preHandler: ctx.requirePermission(PERMISSIONS.PROJECTS_MANAGE) }, async (req) => {
    const body = z
      .object({
        customer_id: z.number().int().positive(),
        name: z.string().min(2),
        address: z.string().optional(),
        receiver_name: z.string().optional(),
        receiver_phone: z.string().optional(),
        price_list_id: z.number().int().positive().nullable().optional(),
        status: z.enum(['quoting', 'confirmed', 'in_progress', 'completed', 'cancelled']).default('quoting'),
        estimated_shipping_fee: z.number().min(0).default(0),
        estimated_install_fee: z.number().min(0).default(0),
        notes: z.string().optional(),
      })
      .parse(req.body);
    const code = generateCode(ctx.db, 'CT', 'projects');
    const res = ctx.db
      .prepare(
        `INSERT INTO projects (code, customer_id, name, address, receiver_name, receiver_phone, price_list_id, status, estimated_shipping_fee, estimated_install_fee, notes, created_by)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        code,
        body.customer_id,
        body.name.trim(),
        body.address ?? '',
        body.receiver_name ?? '',
        body.receiver_phone ?? '',
        body.price_list_id ?? null,
        body.status,
        toIntVND(body.estimated_shipping_fee),
        toIntVND(body.estimated_install_fee),
        body.notes ?? '',
        req.authUser!.id
      );
    return ctx.db.prepare('SELECT * FROM projects WHERE id = ?').get(Number(res.lastInsertRowid));
  });

  app.put('/api/projects/:id', { preHandler: ctx.requirePermission(PERMISSIONS.PROJECTS_MANAGE) }, async (req) => {
    const id = Number((req.params as { id: string }).id);
    const body = z
      .object({
        name: z.string().min(2).optional(),
        address: z.string().optional(),
        receiver_name: z.string().optional(),
        receiver_phone: z.string().optional(),
        price_list_id: z.number().int().positive().nullable().optional(),
        status: z.enum(['quoting', 'confirmed', 'in_progress', 'completed', 'cancelled']).optional(),
        estimated_shipping_fee: z.number().min(0).optional(),
        estimated_install_fee: z.number().min(0).optional(),
        notes: z.string().optional(),
      })
      .parse(req.body);
    const prev = ctx.db.prepare('SELECT * FROM projects WHERE id = ?').get(id) as Record<string, unknown> | undefined;
    if (!prev) throw new Error('Không tìm thấy công trình.');
    ctx.db
      .prepare(
        `UPDATE projects SET name = ?, address = ?, receiver_name = ?, receiver_phone = ?, price_list_id = ?,
         status = ?, estimated_shipping_fee = ?, estimated_install_fee = ?, notes = ?, updated_at = datetime('now', 'localtime')
         WHERE id = ?`
      )
      .run(
        body.name ?? prev.name,
        body.address ?? prev.address,
        body.receiver_name ?? prev.receiver_name,
        body.receiver_phone ?? prev.receiver_phone,
        body.price_list_id !== undefined ? body.price_list_id : prev.price_list_id,
        body.status ?? prev.status,
        body.estimated_shipping_fee !== undefined ? toIntVND(body.estimated_shipping_fee) : prev.estimated_shipping_fee,
        body.estimated_install_fee !== undefined ? toIntVND(body.estimated_install_fee) : prev.estimated_install_fee,
        body.notes ?? prev.notes,
        id
      );
    return ctx.db.prepare('SELECT * FROM projects WHERE id = ?').get(id);
  });

  // Quotations (Báo giá theo phòng — KHÔNG trừ tồn kho, hỗ trợ lưu phiên bản & chuyển thành đơn hàng!)
  app.get('/api/quotations', { preHandler: ctx.requireAuth }, async (req) => {
    const projectId = (req.query as { projectId?: string }).projectId;
    const cond = projectId ? 'WHERE q.project_id = ?' : '';
    const args = projectId ? [Number(projectId)] : [];
    const quotes = ctx.db
      .prepare(
        `SELECT q.*, c.name as customer_name, c.phone as customer_phone, c.address as customer_address,
                pr.name as project_name, u.full_name as created_by_name
         FROM quotations q
         LEFT JOIN customers c ON c.id = q.customer_id
         LEFT JOIN projects pr ON pr.id = q.project_id
         LEFT JOIN users u ON u.id = q.created_by
         ${cond}
         ORDER BY q.id DESC LIMIT 100`
      )
      .all(...args) as Array<Record<string, unknown>>;

    return quotes.map((q) => ({
      ...q,
      items: ctx.db
        .prepare(
          `SELECT qi.*, p.image_path, p.dimensions, p.color, p.spec_json
           FROM quotation_items qi LEFT JOIN products p ON p.id = qi.product_id
           WHERE qi.quotation_id = ?`
        )
        .all(Number(q.id)),
    }));
  });

  const quotationSchema = z.object({
    customerId: z.number().int().positive().nullable().optional(),
    projectId: z.number().int().positive().nullable().optional(),
    priceListId: z.number().int().positive().nullable().optional(),
    warehouseId: z.number().int().positive().optional(),
    validUntil: z.string().optional(),
    depositTerms: z.string().optional(),
    installScope: z.string().optional(),
    discountAmount: z.number().min(0).default(0),
    taxRate: z.number().min(0).default(0),
    shippingFee: z.number().min(0).default(0),
    installFee: z.number().min(0).default(0),
    notes: z.string().optional(),
    parentQuotationId: z.number().int().positive().optional(),
    items: z
      .array(
        z.object({
          roomName: z.string().default('Chung'),
          productId: z.number().int().positive(),
          qty: z.number().int().positive(),
          unitPrice: z.number().min(0),
          discountAmount: z.number().min(0).default(0),
          note: z.string().optional(),
        })
      )
      .min(1),
  });

  app.post('/api/quotations', { preHandler: ctx.requirePermission(PERMISSIONS.QUOTATIONS_MANAGE) }, async (req) => {
    const body = quotationSchema.parse(req.body);
    const tx = ctx.db.transaction(() => {
      let version = 1;
      if (body.parentQuotationId) {
        const prev = ctx.db.prepare('SELECT version FROM quotations WHERE id = ?').get(body.parentQuotationId) as
          | { version: number }
          | undefined;
        version = (prev?.version ?? 1) + 1;
      }
      const code = generateCode(ctx.db, 'BG', 'quotations');
      const subtotal = body.items.reduce(
        (s, i) => s + Math.max(0, toIntVND(i.unitPrice) * i.qty - toIntVND(i.discountAmount)),
        0
      );
      const netGoods = Math.max(0, subtotal - toIntVND(body.discountAmount));
      const taxAmount = Math.round((netGoods * body.taxRate) / 100);
      const total = netGoods + taxAmount + toIntVND(body.shippingFee) + toIntVND(body.installFee);
      const defaultWh = (ctx.db.prepare('SELECT id FROM warehouses WHERE is_default = 1 LIMIT 1').get() as { id: number } | undefined)?.id ?? 1;

      const qId = Number(
        ctx.db
          .prepare(
            `INSERT INTO quotations (
              code, version, parent_quotation_id, customer_id, project_id, price_list_id, warehouse_id,
              valid_until, deposit_terms, install_scope, subtotal, discount_amount, tax_rate, tax_amount,
              shipping_fee, install_fee, total_amount, status, notes, created_by
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'sent', ?, ?)`
          )
          .run(
            code,
            version,
            body.parentQuotationId ?? null,
            body.customerId ?? null,
            body.projectId ?? null,
            body.priceListId ?? null,
            body.warehouseId ?? defaultWh,
            body.validUntil ?? new Date(Date.now() + 15 * 86400000).toISOString().slice(0, 10),
            body.depositTerms ?? 'Đặt cọc 30% khi xác nhận đơn hàng',
            body.installScope ?? 'Lắp đặt hoàn thiện tại công trình theo điểm chờ tiêu chuẩn',
            subtotal,
            toIntVND(body.discountAmount),
            body.taxRate,
            taxAmount,
            toIntVND(body.shippingFee),
            toIntVND(body.installFee),
            total,
            body.notes ?? '',
            req.authUser!.id
          ).lastInsertRowid
      );

      for (const item of body.items) {
        const prod = ctx.db
          .prepare('SELECT sku, name, unit, spec_json FROM products WHERE id = ?')
          .get(item.productId) as { sku: string; name: string; unit: string; spec_json: string };
        let specsWarning = '';
        try {
          const sp = JSON.parse(prod.spec_json || '{}') as { needs_tech_check?: boolean; tech_check_note?: string };
          if (sp.needs_tech_check) {
            specsWarning = sp.tech_check_note || 'Yêu cầu kỹ thuật khảo sát điểm chờ trước khi chốt';
          }
        } catch {
          // ignore
        }
        const lineTotal = Math.max(0, toIntVND(item.unitPrice) * item.qty - toIntVND(item.discountAmount));
        ctx.db
          .prepare(
            `INSERT INTO quotation_items (quotation_id, room_name, product_id, product_sku, product_name, unit, quantity, unit_price, discount_amount, line_total, specs_warning, note)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
          )
          .run(
            qId,
            item.roomName || 'Chung',
            item.productId,
            prod.sku,
            prod.name,
            prod.unit,
            item.qty,
            toIntVND(item.unitPrice),
            toIntVND(item.discountAmount),
            lineTotal,
            specsWarning,
            item.note ?? ''
          );
      }

      return ctx.db.prepare('SELECT * FROM quotations WHERE id = ?').get(qId);
    });
    return tx();
  });

  // Convert approved quotation into a confirmed Sales Order with optional Deposit!
  app.post('/api/quotations/:id/convert', { preHandler: ctx.requirePermission(PERMISSIONS.ORDERS_MANAGE) }, async (req) => {
    const qId = Number((req.params as { id: string }).id);
    const body = z
      .object({
        warehouseId: z.number().int().positive().optional(),
        depositCash: z.number().min(0).default(0),
        depositBank: z.number().min(0).default(0),
        bankConfirmed: z.boolean().default(false),
        dueDate: z.string().nullable().optional(),
        notes: z.string().optional(),
        idempotencyKey: z.string().optional(),
      })
      .parse(req.body ?? {});

    const q = ctx.db.prepare('SELECT * FROM quotations WHERE id = ?').get(qId) as Record<string, unknown> | undefined;
    if (!q) throw new Error('Không tìm thấy báo giá.');
    if (q.status === 'converted') throw new Error('Báo giá này đã được chuyển thành đơn đặt hàng.');

    const qItems = ctx.db.prepare('SELECT * FROM quotation_items WHERE quotation_id = ?').all(qId) as Array<
      Record<string, unknown>
    >;

    const defaultWh = (ctx.db.prepare('SELECT id FROM warehouses WHERE is_default = 1 LIMIT 1').get() as { id: number } | undefined)?.id ?? 1;

    return createOrderOrInvoice(
      ctx,
      {
        docType: 'sales_order',
        customerId: q.customer_id ? Number(q.customer_id) : null,
        projectId: q.project_id ? Number(q.project_id) : null,
        quotationId: qId,
        warehouseId: body.warehouseId ?? (Number(q.warehouse_id) || defaultWh),
        priceListId: q.price_list_id ? Number(q.price_list_id) : null,
        items: qItems.map((i) => ({
          productId: Number(i.product_id),
          roomName: String(i.room_name || 'Chung'),
          qty: Number(i.quantity),
          unitPrice: Number(i.unit_price),
          discountAmount: Number(i.discount_amount || 0),
          note: String(i.note || ''),
        })),
        orderDiscountType: 'amount',
        orderDiscountValue: Number(q.discount_amount || 0),
        taxRate: Number(q.tax_rate || 0),
        shippingFee: Number(q.shipping_fee || 0),
        installFee: Number(q.install_fee || 0),
        cashAmount: body.depositCash,
        bankAmount: body.depositBank,
        bankConfirmed: body.bankConfirmed,
        dueDate: body.dueDate ?? null,
        notes: body.notes || `Chuyển từ báo giá ${q.code} (v${q.version})`,
        idempotencyKey: body.idempotencyKey,
      },
      req.authUser!
    );
  });

  // ==========================================================
  // DELIVERIES (GIAO HÀNG NHIỀU ĐỢT + PHIẾU SOẠN + ĐỐI SOÁT COD)
  // ==========================================================
  app.get('/api/deliveries', { preHandler: ctx.requirePermission(PERMISSIONS.DELIVERY_VIEW) }, async () => {
    const list = ctx.db
      .prepare(
        `SELECT d.*, o.code as order_code, c.name as customer_name, c.phone as customer_phone,
                pr.name as project_name, u.full_name as driver_name, w.name as warehouse_name
         FROM deliveries d
         JOIN sales_orders o ON o.id = d.order_id
         LEFT JOIN customers c ON c.id = o.customer_id
         LEFT JOIN projects pr ON pr.id = o.project_id
         LEFT JOIN users u ON u.id = d.driver_id
         LEFT JOIN warehouses w ON w.id = d.warehouse_id
         ORDER BY d.id DESC LIMIT 100`
      )
      .all() as Array<Record<string, unknown>>;

    return list.map((d) => ({
      ...d,
      items: ctx.db
        .prepare(
          `SELECT di.*, p.sku, p.name as product_name, p.unit
           FROM delivery_items di JOIN products p ON p.id = di.product_id
           WHERE di.delivery_id = ?
           ORDER BY di.location_code ASC`
        )
        .all(Number(d.id)),
    }));
  });

  app.post('/api/deliveries/batch', { preHandler: ctx.requirePermission(PERMISSIONS.DELIVERY_MANAGE) }, async (req) => {
    const body = z
      .object({
        orderId: z.number().int().positive(),
        items: z
          .array(
            z.object({
              orderItemId: z.number().int().positive(),
              qtyToDeliver: z.number().int().positive(),
              packageCount: z.number().int().positive().optional(),
            })
          )
          .min(1),
        driverId: z.number().int().positive().nullable().optional(),
        tripCode: z.string().optional(),
        scheduledDate: z.string().optional(),
        timeSlot: z.string().optional(),
        address: z.string().optional(),
        receiverName: z.string().optional(),
        receiverPhone: z.string().optional(),
        packageCount: z.number().int().positive().optional(),
        preDeliveryPhoto: z.string().optional(),
        proofPhoto: z.string().optional(),
        receiverSignature: z.string().optional(),
        confirmInstallFee: z.boolean().optional(),
        paymentMethod: z.enum(['cash', 'bank_qr', 'card', 'mixed']).optional(),
        cashAmount: z.number().min(0).optional(),
        bankAmount: z.number().min(0).optional(),
        cardAmount: z.number().min(0).optional(),
        bankConfirmed: z.boolean().optional(),
        paymentReference: z.string().optional(),
        dueDate: z.string().nullable().optional(),
        idempotencyKey: z.string().optional(),
        notes: z.string().optional(),
      })
      .parse(req.body);
    return deliverOrderBatch(ctx, body, req.authUser!);
  });

  app.post('/api/deliveries/:id/reconcile-cod', { preHandler: ctx.requirePermission(PERMISSIONS.DELIVERY_MANAGE) }, async (req) => {
    const id = Number((req.params as { id: string }).id);
    ctx.db.prepare('UPDATE deliveries SET cod_reconciled = 1 WHERE id = ?').run(id);
    return { ok: true };
  });

  // Delivery failed -> move items to inspection zone & reschedule (Mindmap 08)
  app.post('/api/deliveries/:id/fail', { preHandler: ctx.requirePermission(PERMISSIONS.DELIVERY_MANAGE) }, async (req) => {
    const id = Number((req.params as { id: string }).id);
    const body = z
      .object({
        failedReason: z.string().min(2),
        rescheduledDate: z.string().optional(),
      })
      .parse(req.body);

    const tx = ctx.db.transaction(() => {
      const del = ctx.db.prepare('SELECT * FROM deliveries WHERE id = ?').get(id) as Record<string, unknown> | undefined;
      if (!del) throw new Error('Không tìm thấy phiếu giao hàng.');
      if (del.status === 'failed' || del.status === 'rescheduled') {
        throw new Error('Phiếu giao này đã được đánh dấu thất bại/hẹn lại trước đó.');
      }

      const items = ctx.db.prepare('SELECT * FROM delivery_items WHERE delivery_id = ?').all(id) as Array<
        Record<string, unknown>
      >;
      for (const item of items) {
        const qty = Number(item.qty_delivered || item.qty_planned);
        if (qty <= 0) continue;
        // Return failed delivery goods into inspection zone until verified
        for (const comp of expandProductForStock(ctx.db, Number(item.product_id), qty)) {
          mutateStock(ctx.db, {
            productId: comp.productId,
            warehouseId: Number(del.warehouse_id),
            bucket: 'inspection',
            qtyDelta: comp.qty,
            voucherType: 'delivery_failed_return',
            voucherId: id,
            voucherCode: `FAIL-${del.code}`,
            unitCost: comp.costPrice,
            reason: `Giao hàng thất bại đưa về khu kiểm tra: ${body.failedReason}`,
            createdBy: req.authUser!.id,
          });
        }
        ctx.db
          .prepare('UPDATE sales_order_items SET qty_delivered = MAX(0, qty_delivered - ?) WHERE id = ?')
          .run(qty, Number(item.order_item_id));
      }

      const nextStatus = body.rescheduledDate ? 'rescheduled' : 'failed';
      ctx.db
        .prepare('UPDATE deliveries SET status = ?, failed_reason = ?, scheduled_date = COALESCE(?, scheduled_date) WHERE id = ?')
        .run(nextStatus, body.failedReason, body.rescheduledDate ?? null, id);

      ctx.db
        .prepare("UPDATE sales_orders SET delivery_status = 'partial', status = 'partial_delivered' WHERE id = ?")
        .run(Number(del.order_id));

      return ctx.db.prepare('SELECT * FROM deliveries WHERE id = ?').get(id);
    });
    return tx();
  });

  app.put('/api/deliveries/:id/photos', { preHandler: ctx.requirePermission(PERMISSIONS.DELIVERY_MANAGE) }, async (req) => {
    const id = Number((req.params as { id: string }).id);
    const body = z
      .object({
        preDeliveryPhoto: z.string().optional(),
        proofPhoto: z.string().optional(),
        receiverSignature: z.string().optional(),
      })
      .parse(req.body);
    ctx.db
      .prepare(
        `UPDATE deliveries
         SET pre_delivery_photo = COALESCE(?, pre_delivery_photo),
             proof_photo = COALESCE(?, proof_photo),
             receiver_signature = COALESCE(?, receiver_signature)
         WHERE id = ?`
      )
      .run(body.preDeliveryPhoto ?? null, body.proofPhoto ?? null, body.receiverSignature ?? null, id);
    return { ok: true };
  });

  // Link short sales order item to a Purchase Order & expected arrival date (Mindmap 07)
  app.post('/api/sales/orders/:id/link-po', { preHandler: ctx.requirePermission(PERMISSIONS.ORDERS_MANAGE) }, async (req) => {
    const orderId = Number((req.params as { id: string }).id);
    const body = z
      .object({
        orderItemId: z.number().int().positive(),
        linkedPoId: z.number().int().positive(),
        expectedArrivalDate: z.string().optional(),
      })
      .parse(req.body);
    ctx.db
      .prepare('UPDATE sales_order_items SET linked_po_id = ?, expected_arrival_date = ? WHERE id = ? AND order_id = ?')
      .run(body.linkedPoId, body.expectedArrivalDate ?? null, body.orderItemId, orderId);
    return { ok: true };
  });

  // One-step Product Exchange with net price difference settlement (Mindmap 08)
  app.post('/api/returns/exchange', { preHandler: ctx.requirePermission(PERMISSIONS.RETURNS_MANAGE) }, async (req) => {
    const body = z
      .object({
        originalOrderId: z.number().int().positive(),
        returnItems: z
          .array(
            z.object({
              orderItemId: z.number().int().positive(),
              quantity: z.number().int().positive(),
              condition: z.enum(['sellable', 'defective', 'inspection']).default('sellable'),
            })
          )
          .min(1),
        newItems: z
          .array(
            z.object({
              productId: z.number().int().positive(),
              qty: z.number().int().positive(),
              unitPrice: z.number().min(0),
            })
          )
          .min(1),
        reason: z.string().min(2),
        cashPaidDiff: z.number().min(0).default(0),
        bankPaidDiff: z.number().min(0).default(0),
        bankConfirmed: z.boolean().default(false),
        excessRefundMethod: z.enum(['cash', 'bank_qr', 'reduce_debt']).optional(),
        managerApproval: z.object({ username: z.string().min(1), secret: z.string().min(1) }).optional(),
      })
      .parse(req.body);

    // Both services use nested SQLite savepoints. Commit only after linking both documents.
    return ctx.db.transaction(() => {
      const orig = ctx.db.prepare('SELECT * FROM sales_orders WHERE id = ?').get(body.originalOrderId) as Record<string, unknown> | undefined;
      if (!orig) throw new Error('Không tìm thấy hóa đơn gốc.');

      const retRecord = processReturnOrder(
        ctx,
        {
          originalOrderId: body.originalOrderId,
          returnType: 'exchange',
          refundMethod: 'exchange_offset',
          items: body.returnItems,
          reason: body.reason,
        },
        req.authUser!
      );

      const returnCredit = Number(retRecord.total_return_value || 0);
      const newTotal = body.newItems.reduce((s, i) => s + toIntVND(i.unitPrice) * i.qty, 0);
      const netDiff = newTotal - returnCredit;
      const appliedCredit = Math.min(newTotal, returnCredit);
      const excessCredit = Math.max(0, returnCredit - newTotal);

      const exchangeSale = createOrderOrInvoice(
        ctx,
        {
          docType: 'pos_invoice',
          customerId: orig.customer_id ? Number(orig.customer_id) : null,
          projectId: orig.project_id ? Number(orig.project_id) : null,
          warehouseId: Number(orig.warehouse_id),
          items: body.newItems,
          exchangeCreditAmount: appliedCredit,
          cashAmount: netDiff > 0 ? Math.max(0, toIntVND(body.cashPaidDiff)) : 0,
          bankAmount: netDiff > 0 ? Math.max(0, toIntVND(body.bankPaidDiff)) : 0,
          bankConfirmed: body.bankConfirmed,
          notes: `Đơn đổi hàng từ phiếu trả ${retRecord.code} (cấn trừ ${appliedCredit}đ)`,
        },
        req.authUser!
      );

      let excessSettlement = { debtReduced: 0, cashOrBankRefund: 0, approvedBy: null as number | null };
      if (excessCredit > 0) {
        const defaultExcessMethod: 'cash' | 'bank_qr' | 'reduce_debt' =
          Number(orig.debt_amount || 0) > 0 ? 'reduce_debt' : 'cash';
        excessSettlement = settleExchangeExcess(
          ctx,
          {
            returnId: Number(retRecord.id),
            returnCode: String(retRecord.code),
            originalOrderId: body.originalOrderId,
            originalOrderCode: String(orig.code),
            originalOrderDebt: Number(orig.debt_amount || 0),
            customerId: orig.customer_id ? Number(orig.customer_id) : null,
            projectId: orig.project_id ? Number(orig.project_id) : null,
            excessCredit,
            refundMethod: body.excessRefundMethod ?? defaultExcessMethod,
            managerApproval: body.managerApproval,
          },
          req.authUser!
        );
      }

      ctx.db
        .prepare('UPDATE returns SET exchange_order_id = ? WHERE id = ?')
        .run(Number(exchangeSale.order.id), Number(retRecord.id));

      const updatedReturn = ctx.db.prepare('SELECT * FROM returns WHERE id = ?').get(Number(retRecord.id));

      return {
        returnRecord: updatedReturn ?? retRecord,
        exchangeOrder: exchangeSale.order,
        returnCredit,
        appliedCredit,
        excessCredit,
        debtReduced: excessSettlement.debtReduced,
        refundedExcess: excessSettlement.cashOrBankRefund,
        newTotal,
        netDifference: netDiff,
      };
    })();
  });

  // ==========================================================
  // INSTALLATIONS (LẮP ĐẶT + VẬT TƯ PHÁT SINH + NGHIỆM THU)
  // ==========================================================
  app.get('/api/installations', { preHandler: ctx.requirePermission(PERMISSIONS.INSTALL_VIEW) }, async () => {
    return ctx.db
      .prepare(
        `SELECT i.*, o.code as order_code, o.install_fee as order_install_fee,
                c.name as customer_name, c.phone as customer_phone,
                pr.name as project_name, pr.address as project_address,
                u.full_name as technician_name
         FROM installations i
         JOIN sales_orders o ON o.id = i.order_id
         LEFT JOIN customers c ON c.id = o.customer_id
         LEFT JOIN projects pr ON pr.id = i.project_id
         LEFT JOIN users u ON u.id = i.technician_id
         ORDER BY i.id DESC LIMIT 100`
      )
      .all();
  });

  app.post('/api/installations', { preHandler: ctx.requirePermission(PERMISSIONS.INSTALL_MANAGE) }, async (req) => {
    const body = z
      .object({
        orderId: z.number().int().positive(),
        technicianId: z.number().int().positive().nullable().optional(),
        scheduledDate: z.string().optional(),
        technicianLaborCost: z.number().min(0).default(0),
        notes: z.string().optional(),
      })
      .parse(req.body);
    const ord = ctx.db.prepare('SELECT id, project_id FROM sales_orders WHERE id = ?').get(body.orderId) as
      | { id: number; project_id: number | null }
      | undefined;
    if (!ord) throw new Error('Không tìm thấy đơn hàng.');
    const code = generateCode(ctx.db, 'LD', 'installations');
    const res = ctx.db
      .prepare(
        `INSERT INTO installations (code, order_id, project_id, technician_id, scheduled_date, technician_labor_cost, acceptance_notes, status, created_by)
         VALUES (?, ?, ?, ?, ?, ?, ?, 'scheduled', ?)`
      )
      .run(
        code,
        body.orderId,
        ord.project_id,
        body.technicianId ?? null,
        body.scheduledDate ?? new Date().toISOString().slice(0, 10),
        toIntVND(body.technicianLaborCost),
        body.notes ?? '',
        req.authUser!.id
      );
    ctx.db.prepare("UPDATE sales_orders SET install_status = 'scheduled' WHERE id = ?").run(body.orderId);
    return ctx.db.prepare('SELECT * FROM installations WHERE id = ?').get(Number(res.lastInsertRowid));
  });

  app.post('/api/installations/:id/accept', { preHandler: ctx.requirePermission(PERMISSIONS.INSTALL_MANAGE) }, async (req) => {
    const id = Number((req.params as { id: string }).id);
    const body = z
      .object({
        technicianId: z.number().int().positive().nullable().optional(),
        siteReadyChecked: z.boolean().default(true),
        waterPointsChecked: z.boolean().default(true),
        leakTestPassed: z.boolean().default(true),
        extraMaterials: z
          .array(z.object({ name: z.string(), qty: z.number(), unitPrice: z.number() }))
          .default([]),
        customerApprovedExtra: z.boolean().default(false),
        technicianLaborCost: z.number().min(0).default(0),
        acceptanceNotes: z.string().optional(),
        acceptancePhoto: z.string().optional(),
      })
      .parse(req.body);

    const tx = ctx.db.transaction(() => {
      const inst = ctx.db.prepare('SELECT * FROM installations WHERE id = ?').get(id) as Record<string, unknown> | undefined;
      if (!inst) throw new Error('Không tìm thấy phiếu lắp đặt.');
      if (inst.status === 'accepted') throw new Error('Phiếu lắp đặt này đã nghiệm thu.');

      const order = ctx.db.prepare('SELECT * FROM sales_orders WHERE id = ?').get(Number(inst.order_id)) as Record<string, unknown>;
      const extraTotal = body.customerApprovedExtra
        ? body.extraMaterials.reduce((s, m) => s + Math.round(m.qty * m.unitPrice), 0)
        : 0;
      const installFeeToConfirm = Math.max(0, Number(order.install_fee) - Number(order.confirmed_service_total));
      const additionalCharge = installFeeToConfirm + extraTotal;

      ctx.db
        .prepare(
          `UPDATE installations
           SET technician_id = COALESCE(?, technician_id),
               site_ready_checked = ?, water_points_checked = ?, leak_test_passed = ?,
               extra_materials_json = ?, extra_material_total = ?, customer_approved_extra = ?,
               install_fee_confirmed = ?, technician_labor_cost = ?, acceptance_notes = ?,
               acceptance_photo = ?, status = 'accepted', accepted_at = datetime('now', 'localtime'),
               updated_at = datetime('now', 'localtime')
           WHERE id = ?`
        )
        .run(
          body.technicianId ?? null,
          body.siteReadyChecked ? 1 : 0,
          body.waterPointsChecked ? 1 : 0,
          body.leakTestPassed ? 1 : 0,
          JSON.stringify(body.extraMaterials),
          extraTotal,
          body.customerApprovedExtra ? 1 : 0,
          Number(order.install_fee) + extraTotal,
          toIntVND(body.technicianLaborCost),
          body.acceptanceNotes ?? '',
          body.acceptancePhoto ?? '',
          id
        );

      if (additionalCharge > 0) {
        ctx.db
          .prepare(
            `UPDATE sales_orders
             SET confirmed_service_total = confirmed_service_total + ?,
                 grand_total = grand_total + ?,
                 debt_amount = debt_amount + ?,
                 install_status = 'accepted',
                 updated_at = datetime('now', 'localtime')
             WHERE id = ?`
          )
          .run(additionalCharge, extraTotal, additionalCharge, Number(order.id));

        if (order.customer_id) {
          appendCustomerDebtLedger(ctx.db, {
            customerId: Number(order.customer_id),
            projectId: order.project_id ? Number(order.project_id) : null,
            orderId: Number(order.id),
            entryType: 'service_charge',
            debtDelta: additionalCharge,
            depositDelta: 0,
            note: `Nghiệm thu lắp đặt ${inst.code} (công lắp + vật tư phát sinh)`,
            createdBy: req.authUser!.id,
          });
        }
      } else {
        ctx.db.prepare("UPDATE sales_orders SET install_status = 'accepted' WHERE id = ?").run(Number(order.id));
      }

      return ctx.db.prepare('SELECT * FROM installations WHERE id = ?').get(id);
    });
    return tx();
  });

  // ==========================================================
  // RETURNS & EXCHANGES (ĐỔI TRẢ HÀNG)
  // ==========================================================
  app.get('/api/returns', { preHandler: ctx.requireAuth }, async () => {
    const list = ctx.db
      .prepare(
        `SELECT r.*, o.code as order_code, c.name as customer_name, u.full_name as created_by_name
         FROM returns r
         JOIN sales_orders o ON o.id = r.original_order_id
         LEFT JOIN customers c ON c.id = r.customer_id
         LEFT JOIN users u ON u.id = r.created_by
         ORDER BY r.id DESC LIMIT 100`
      )
      .all() as Array<Record<string, unknown>>;
    return list.map((r) => ({
      ...r,
      items: ctx.db
        .prepare(
          'SELECT ri.*, p.sku, p.name as product_name FROM return_items ri JOIN products p ON p.id = ri.product_id WHERE ri.return_id = ?'
        )
        .all(Number(r.id)),
    }));
  });

  app.post('/api/returns', { preHandler: ctx.requirePermission(PERMISSIONS.RETURNS_MANAGE) }, async (req) => {
    const body = z
      .object({
        originalOrderId: z.number().int().positive(),
        returnType: z.enum(['return', 'exchange']).default('return'),
        refundMethod: z.enum(['cash', 'bank_qr', 'reduce_debt', 'exchange_offset']).default('cash'),
        reason: z.string().min(2),
        items: z
          .array(
            z.object({
              orderItemId: z.number().int().positive(),
              quantity: z.number().int().positive(),
              condition: z.enum(['sellable', 'defective', 'inspection']).default('sellable'),
              note: z.string().optional(),
            })
          )
          .min(1),
        managerApproval: z.object({ username: z.string().min(1), secret: z.string().min(1) }).optional(),
      })
      .parse(req.body);
    return processReturnOrder(ctx, body, req.authUser!);
  });

  // ==========================================================
  // WARRANTIES (BẢO HÀNH — TRA CỨU SĐT / SERIAL / SKU)
  // ==========================================================
  app.get('/api/warranties', { preHandler: ctx.requirePermission(PERMISSIONS.WARRANTY_VIEW) }, async (req) => {
    const q = req.query as { search?: string; status?: string };
    const conds = ['1=1'];
    const args: unknown[] = [];
    if (q.status) {
      conds.push('w.status = ?');
      args.push(q.status);
    }
    if (q.search && q.search.trim()) {
      const pat = `%${q.search.trim()}%`;
      conds.push('(w.code LIKE ? OR w.customer_phone LIKE ? OR w.serial_number LIKE ? OR w.product_name LIKE ? OR w.customer_name LIKE ?)');
      args.push(pat, pat, pat, pat, pat);
    }
    const list = ctx.db
      .prepare(
        `SELECT w.*, p.sku as product_sku, u.full_name as assigned_to_name, o.code as order_code
         FROM warranties w
         LEFT JOIN products p ON p.id = w.product_id
         LEFT JOIN users u ON u.id = w.assigned_to
         LEFT JOIN sales_orders o ON o.id = w.original_order_id
         WHERE ${conds.join(' AND ')}
         ORDER BY w.id DESC LIMIT 100`
      )
      .all(...args) as Array<Record<string, unknown>>;

    return list.map((w) => ({
      ...w,
      logs: ctx.db
        .prepare(
          `SELECT wl.*, u.full_name as created_by_name
           FROM warranty_logs wl LEFT JOIN users u ON u.id = wl.created_by
           WHERE wl.warranty_id = ? ORDER BY wl.id ASC`
        )
        .all(Number(w.id)),
    }));
  });

  // Lookup purchase history & serial warranty coverage by phone or serial number
  app.get('/api/warranties/lookup', { preHandler: ctx.requirePermission(PERMISSIONS.WARRANTY_VIEW) }, async (req) => {
    const q = ((req.query as { q?: string }).q || '').trim();
    if (!q) return { serials: [], purchasedItems: [] };
    const serials = ctx.db
      .prepare(
        `SELECT ps.*, p.sku, p.name as product_name, p.warranty_months, c.name as customer_name, c.phone as customer_phone, o.code as order_code
         FROM product_serials ps
         JOIN products p ON p.id = ps.product_id
         LEFT JOIN customers c ON c.id = ps.customer_id
         LEFT JOIN sales_orders o ON o.id = ps.order_id
         WHERE ps.serial_number LIKE ? OR c.phone LIKE ?`
      )
      .all(`%${q}%`, `%${q}%`);

    const purchasedItems = ctx.db
      .prepare(
        `SELECT oi.id, oi.product_id, oi.product_sku, oi.product_name, oi.qty_delivered, o.id as order_id, o.code as order_code, o.created_at as purchase_date,
                c.id as customer_id, c.name as customer_name, c.phone as customer_phone, p.warranty_months
         FROM sales_order_items oi
         JOIN sales_orders o ON o.id = oi.order_id
         JOIN products p ON p.id = oi.product_id
         LEFT JOIN customers c ON c.id = o.customer_id
         WHERE (c.phone LIKE ? OR o.code LIKE ? OR oi.serial_numbers_json LIKE ?) AND o.status != 'cancelled'
         ORDER BY o.id DESC LIMIT 30`
      )
      .all(`%${q}%`, `%${q}%`, `%${q}%`);

    return { serials, purchasedItems };
  });

  app.post('/api/warranties', { preHandler: ctx.requirePermission(PERMISSIONS.WARRANTY_MANAGE) }, async (req) => {
    const body = z
      .object({
        customerId: z.number().int().positive().nullable().optional(),
        customerName: z.string().min(2),
        customerPhone: z.string().min(5),
        productId: z.number().int().positive().nullable().optional(),
        productName: z.string().min(2),
        serialNumber: z.string().optional(),
        originalOrderId: z.number().int().positive().nullable().optional(),
        purchaseDate: z.string().optional(),
        brandWarrantyUntil: z.string().optional(),
        componentWarrantyNotes: z.string().optional(),
        activationDoc: z.string().optional(),
        issueDescription: z.string().min(3),
        assignedTo: z.number().int().positive().nullable().optional(),
        promisedReturnDate: z.string().optional(),
      })
      .parse(req.body);

    const tx = ctx.db.transaction(() => {
      const code = generateCode(ctx.db, 'BH', 'warranties');
      const wId = Number(
        ctx.db
          .prepare(
            `INSERT INTO warranties (
              code, customer_id, customer_name, customer_phone, product_id, product_name,
              serial_number, original_order_id, purchase_date, brand_warranty_until,
              component_warranty_notes, activation_doc, issue_description, status,
              assigned_to, promised_return_date, created_by
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'received', ?, ?, ?)`
          )
          .run(
            code,
            body.customerId ?? null,
            body.customerName,
            body.customerPhone,
            body.productId ?? null,
            body.productName,
            body.serialNumber ?? '',
            body.originalOrderId ?? null,
            body.purchaseDate ?? null,
            body.brandWarrantyUntil ?? null,
            body.componentWarrantyNotes ?? '',
            body.activationDoc ?? '',
            body.issueDescription,
            body.assignedTo ?? null,
            body.promisedReturnDate ?? null,
            req.authUser!.id
          ).lastInsertRowid
      );

      ctx.db
        .prepare(
          "INSERT INTO warranty_logs (warranty_id, status_from, status_to, note, created_by) VALUES (?, NULL, 'received', ?, ?)"
        )
        .run(wId, `Tiếp nhận bảo hành: ${body.issueDescription}`, req.authUser!.id);

      return ctx.db.prepare('SELECT * FROM warranties WHERE id = ?').get(wId);
    });
    return tx();
  });

  app.post('/api/warranties/:id/transition', { preHandler: ctx.requirePermission(PERMISSIONS.WARRANTY_MANAGE) }, async (req) => {
    const id = Number((req.params as { id: string }).id);
    const body = z
      .object({
        status: z.enum(['received', 'sent_to_brand', 'assigned_tech', 'ready', 'closed']),
        assignedTo: z.number().int().positive().nullable().optional(),
        brandTicketNo: z.string().optional(),
        promisedReturnDate: z.string().optional(),
        repairCostDelta: z.number().min(0).default(0),
        customerFeeDelta: z.number().min(0).default(0),
        note: z.string().min(2),
      })
      .parse(req.body);

    const tx = ctx.db.transaction(() => {
      const prev = ctx.db.prepare('SELECT * FROM warranties WHERE id = ?').get(id) as Record<string, unknown> | undefined;
      if (!prev) throw new Error('Không tìm thấy phiếu bảo hành.');

      ctx.db
        .prepare(
          `UPDATE warranties
           SET status = ?, assigned_to = COALESCE(?, assigned_to),
               brand_ticket_no = CASE WHEN ? != '' THEN ? ELSE brand_ticket_no END,
               promised_return_date = COALESCE(?, promised_return_date),
               repair_cost = repair_cost + ?,
               customer_fee = customer_fee + ?,
               resolution_notes = CASE WHEN ? = 'closed' THEN ? ELSE resolution_notes END,
               updated_at = datetime('now', 'localtime')
           WHERE id = ?`
        )
        .run(
          body.status,
          body.assignedTo ?? null,
          body.brandTicketNo ?? '',
          body.brandTicketNo ?? '',
          body.promisedReturnDate ?? null,
          toIntVND(body.repairCostDelta),
          toIntVND(body.customerFeeDelta),
          body.status,
          body.note,
          id
        );

      ctx.db
        .prepare(
          'INSERT INTO warranty_logs (warranty_id, status_from, status_to, note, cost_delta, created_by) VALUES (?, ?, ?, ?, ?, ?)'
        )
        .run(id, String(prev.status), body.status, body.note, toIntVND(body.repairCostDelta), req.authUser!.id);

      return ctx.db.prepare('SELECT * FROM warranties WHERE id = ?').get(id);
    });
    return tx();
  });
}
