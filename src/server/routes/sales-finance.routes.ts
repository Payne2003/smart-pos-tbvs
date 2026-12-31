import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { PERMISSIONS } from '@shared/constants/permissions';
import { calculateExpectedShiftCash, toIntVND } from '@shared/utils/vietnamese';
import { buildVietQRPayload } from '@shared/utils/vietqr';
import { generateCode, getAllSettings } from '../db/connection';
import { createFullBackup } from '../db/backup';
import type { AppContext } from '../context';
import {
  collectCustomerDebt,
  createOrderOrInvoice,
  recordPaymentAndCashbook,
  voidOrder,
} from '../services/sales.service';
import { expandProductForStock, mutateStock } from '../services/inventory.service';

export function registerSalesFinanceRoutes(app: FastifyInstance, ctx: AppContext): void {
  // ==========================================================
  // POS DRAFT CARTS (Persisted in SQLite — survives power loss!)
  // ==========================================================
  app.get('/api/pos/drafts', { preHandler: ctx.requireAuth }, async (req) => {
    const phone = ((req.query as { phone?: string }).phone || '').trim();
    if (phone) {
      return ctx.db
        .prepare('SELECT * FROM pos_draft_carts WHERE customer_phone LIKE ? ORDER BY updated_at DESC')
        .all(`%${phone}%`);
    }
    return ctx.db.prepare('SELECT * FROM pos_draft_carts ORDER BY updated_at DESC LIMIT 50').all();
  });

  app.post('/api/pos/drafts', { preHandler: ctx.requireAuth }, async (req) => {
    const body = z
      .object({
        id: z.string().min(1),
        label: z.string().min(1),
        customerId: z.number().int().positive().nullable().optional(),
        customerPhone: z.string().optional(),
        projectId: z.number().int().positive().nullable().optional(),
        priceListId: z.number().int().positive().nullable().optional(),
        warehouseId: z.number().int().positive().nullable().optional(),
        payload: z.unknown(),
      })
      .parse(req.body);

    ctx.db
      .prepare(
        `INSERT INTO pos_draft_carts (id, user_id, label, customer_id, customer_phone, project_id, price_list_id, warehouse_id, payload_json, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, datetime('now', 'localtime'))
         ON CONFLICT(id) DO UPDATE SET
           label = excluded.label,
           customer_id = excluded.customer_id,
           customer_phone = excluded.customer_phone,
           project_id = excluded.project_id,
           price_list_id = excluded.price_list_id,
           warehouse_id = excluded.warehouse_id,
           payload_json = excluded.payload_json,
           updated_at = excluded.updated_at`
      )
      .run(
        body.id,
        req.authUser!.id,
        body.label,
        body.customerId ?? null,
        body.customerPhone ?? '',
        body.projectId ?? null,
        body.priceListId ?? null,
        body.warehouseId ?? null,
        JSON.stringify(body.payload)
      );
    return { ok: true, id: body.id };
  });

  app.delete('/api/pos/drafts/:id', { preHandler: ctx.requireAuth }, async (req) => {
    const id = (req.params as { id: string }).id;
    ctx.db.prepare('DELETE FROM pos_draft_carts WHERE id = ?').run(id);
    return { ok: true };
  });

  // ==========================================================
  // SHIFTS (Mở ca / Nộp quỹ / Đóng ca / Bàn giao / Tự động sao lưu đóng ca)
  // ==========================================================
  app.get('/api/shifts/current', { preHandler: ctx.requireAuth }, async (req) => {
    const shift = ctx.db
      .prepare(
        `SELECT s.*, u.full_name as user_name, w.name as warehouse_name
         FROM shifts s
         JOIN users u ON u.id = s.user_id
         JOIN warehouses w ON w.id = s.warehouse_id
         WHERE s.user_id = ? AND s.status = 'open'
         ORDER BY s.id DESC LIMIT 1`
      )
      .get(req.authUser!.id);
    return { shift: shift ?? null };
  });

  app.get('/api/shifts', { preHandler: ctx.requirePermission(PERMISSIONS.CASHBOOK_VIEW) }, async () => {
    return ctx.db
      .prepare(
        `SELECT s.*, u.full_name as user_name, w.name as warehouse_name
         FROM shifts s
         JOIN users u ON u.id = s.user_id
         JOIN warehouses w ON w.id = s.warehouse_id
         ORDER BY s.id DESC LIMIT 100`
      )
      .all();
  });

  app.post('/api/shifts/open', { preHandler: ctx.requirePermission(PERMISSIONS.SHIFT_MANAGE) }, async (req) => {
    const body = z
      .object({
        warehouseId: z.number().int().positive(),
        terminalName: z.string().default('POS-QUAY-01'),
        openingCash: z.number().min(0).default(0),
        handoverNote: z.string().optional(),
      })
      .parse(req.body);

    const existing = ctx.db
      .prepare("SELECT id, code FROM shifts WHERE user_id = ? AND status = 'open'")
      .get(req.authUser!.id) as { id: number; code: string } | undefined;
    if (existing) {
      throw new Error(`Bạn đang có ca mở (${existing.code}). Vui lòng chốt ca cũ trước khi mở ca mới.`);
    }

    const code = generateCode(ctx.db, 'CA', 'shifts');
    const opening = toIntVND(body.openingCash);
    const res = ctx.db
      .prepare(
        `INSERT INTO shifts (code, user_id, terminal_name, warehouse_id, opening_cash, expected_cash, handover_note, status)
         VALUES (?, ?, ?, ?, ?, ?, ?, 'open')`
      )
      .run(code, req.authUser!.id, body.terminalName, body.warehouseId, opening, opening, body.handoverNote ?? '');

    ctx.writeAuditLog({
      userId: req.authUser!.id,
      userName: req.authUser!.full_name,
      action: 'OPEN_SHIFT',
      entityType: 'shift',
      entityId: code,
      after: { openingCash: opening, warehouseId: body.warehouseId },
    });

    return ctx.db.prepare('SELECT * FROM shifts WHERE id = ?').get(Number(res.lastInsertRowid));
  });

  app.post('/api/shifts/:id/safe-drop', { preHandler: ctx.requirePermission(PERMISSIONS.SHIFT_MANAGE) }, async (req) => {
    const shiftId = Number((req.params as { id: string }).id);
    const body = z.object({ amount: z.number().positive(), note: z.string().optional() }).parse(req.body);
    const tx = ctx.db.transaction(() => {
      const amt = toIntVND(body.amount);
      recordPaymentAndCashbook(ctx.db, {
        paymentType: 'safe_drop',
        direction: 'out',
        method: 'cash',
        cashAmount: amt,
        bankAmount: 0,
        cardAmount: 0,
        shiftId,
        category: 'Nộp quỹ két sắt',
        note: body.note || 'Nộp tiền mặt từ ngăn kéo về quỹ két',
        createdBy: req.authUser!.id,
      });
      return ctx.db.prepare('SELECT * FROM shifts WHERE id = ?').get(shiftId);
    });
    return tx();
  });

  app.post('/api/shifts/:id/close', { preHandler: ctx.requirePermission(PERMISSIONS.SHIFT_MANAGE) }, async (req) => {
    const shiftId = Number((req.params as { id: string }).id);
    const body = z
      .object({
        actualCash: z.number().min(0),
        varianceNote: z.string().optional(),
        bankReconciled: z.number().min(0).optional(),
        cardReconciled: z.number().min(0).optional(),
        handoverNote: z.string().optional(),
      })
      .parse(req.body);

    const shift = ctx.db.prepare("SELECT * FROM shifts WHERE id = ? AND status = 'open'").get(shiftId) as
      | Record<string, unknown>
      | undefined;
    if (!shift) throw new Error('Không tìm thấy ca đang mở.');

    const expected = calculateExpectedShiftCash(
      Number(shift.opening_cash),
      Number(shift.cash_in_total),
      Number(shift.cash_out_total),
      Number(shift.cash_safe_drop)
    );
    const actual = toIntVND(body.actualCash);
    const variance = actual - expected;

    ctx.db
      .prepare(
        `UPDATE shifts
         SET expected_cash = ?, actual_cash = ?, variance = ?, variance_note = ?,
             bank_reconciled = ?, card_reconciled = ?, handover_note = ?,
             status = 'closed', closed_at = datetime('now', 'localtime')
         WHERE id = ?`
      )
      .run(
        expected,
        actual,
        variance,
        body.varianceNote ?? '',
        body.bankReconciled !== undefined ? toIntVND(body.bankReconciled) : Number(shift.bank_total),
        body.cardReconciled !== undefined ? toIntVND(body.cardReconciled) : Number(shift.card_total),
        body.handoverNote ?? '',
        shiftId
      );

    ctx.writeAuditLog({
      userId: req.authUser!.id,
      userName: req.authUser!.full_name,
      action: 'CLOSE_SHIFT',
      entityType: 'shift',
      entityId: String(shift.code),
      after: { expected, actual, variance, varianceNote: body.varianceNote },
    });

    // Auto-backup on shift close if enabled in settings
    const settings = getAllSettings(ctx.db);
    let backupFile: string | null = null;
    if (settings.auto_backup_shift_close) {
      try {
        const bak = await createFullBackup(ctx.db, ctx.paths, {
          destinationDir: settings.backup_dir || ctx.paths.backupsDir,
          destinationType: 'shift_close',
          createdBy: req.authUser!.id,
        });
        backupFile = bak.filename;
      } catch {
        // never block shift closing if backup disk is temporarily unreachable
      }
    }

    return {
      shift: ctx.db.prepare('SELECT * FROM shifts WHERE id = ?').get(shiftId),
      backupFile,
    };
  });

  // ==========================================================
  // SALES ORDERS & POS INVOICES
  // ==========================================================
  app.post('/api/sales/orders', { preHandler: ctx.requirePermission(PERMISSIONS.POS_SELL) }, async (req) => {
    const body = z
      .object({
        docType: z.enum(['pos_invoice', 'sales_order']).default('pos_invoice'),
        customerId: z.number().int().positive().nullable().optional(),
        projectId: z.number().int().positive().nullable().optional(),
        quotationId: z.number().int().positive().nullable().optional(),
        warehouseId: z.number().int().positive(),
        priceListId: z.number().int().positive().nullable().optional(),
        shiftId: z.number().int().positive().nullable().optional(),
        items: z
          .array(
            z.object({
              productId: z.number().int().positive(),
              roomName: z.string().optional(),
              qty: z.number().int().positive(),
              unitPrice: z.number().min(0),
              discountAmount: z.number().min(0).optional(),
              serialNumbers: z.array(z.string()).optional(),
              note: z.string().optional(),
            })
          )
          .min(1),
        orderDiscountType: z.enum(['amount', 'percent']).optional(),
        orderDiscountValue: z.number().min(0).optional(),
        taxRate: z.number().min(0).optional(),
        shippingFee: z.number().min(0).optional(),
        installFee: z.number().min(0).optional(),
        paymentMethod: z.enum(['cash', 'bank_qr', 'card', 'mixed']).optional(),
        cashAmount: z.number().min(0).optional(),
        bankAmount: z.number().min(0).optional(),
        cardAmount: z.number().min(0).optional(),
        tenderedAmount: z.number().min(0).optional(),
        bankConfirmed: z.boolean().optional(),
        paymentReference: z.string().optional(),
        dueDate: z.string().nullable().optional(),
        notes: z.string().optional(),
        idempotencyKey: z.string().optional(),
        managerApproval: z
          .object({ username: z.string().min(1), secret: z.string().min(1), reason: z.string().default('') })
          .optional(),
      })
      .parse(req.body);

    return createOrderOrInvoice(ctx, body, req.authUser!);
  });

  app.get('/api/sales/orders', { preHandler: ctx.requireAuth }, async (req) => {
    const q = req.query as {
      docType?: string;
      status?: string;
      deliveryStatus?: string;
      paymentStatus?: string;
      customerId?: string;
      projectId?: string;
      search?: string;
      fromDate?: string;
      toDate?: string;
      page?: string;
      limit?: string;
    };
    const page = Math.max(1, Number(q.page || 1));
    const limit = Math.min(200, Math.max(10, Number(q.limit || 40)));
    const offset = (page - 1) * limit;

    const conds = ['1=1'];
    const args: unknown[] = [];

    if (!req.authUser!.permissions.includes(PERMISSIONS.VIEW_ALL_REVENUE)) {
      conds.push('o.created_by = ?');
      args.push(req.authUser!.id);
    }
    if (q.docType) {
      conds.push('o.doc_type = ?');
      args.push(q.docType);
    }
    if (q.status) {
      conds.push('o.status = ?');
      args.push(q.status);
    }
    if (q.deliveryStatus) {
      conds.push('o.delivery_status = ?');
      args.push(q.deliveryStatus);
    }
    if (q.paymentStatus) {
      conds.push('o.payment_status = ?');
      args.push(q.paymentStatus);
    }
    if (q.customerId) {
      conds.push('o.customer_id = ?');
      args.push(Number(q.customerId));
    }
    if (q.projectId) {
      conds.push('o.project_id = ?');
      args.push(Number(q.projectId));
    }
    if (q.fromDate) {
      conds.push("date(o.created_at) >= date(?)");
      args.push(q.fromDate);
    }
    if (q.toDate) {
      conds.push("date(o.created_at) <= date(?)");
      args.push(q.toDate);
    }
    if (q.search && q.search.trim()) {
      const pat = `%${q.search.trim()}%`;
      conds.push('(o.code LIKE ? OR c.name LIKE ? OR c.phone LIKE ? OR pr.name LIKE ?)');
      args.push(pat, pat, pat, pat);
    }

    const where = conds.join(' AND ');
    const total = (
      ctx.db
        .prepare(
          `SELECT COUNT(*) as c
           FROM sales_orders o
           LEFT JOIN customers c ON c.id = o.customer_id
           LEFT JOIN projects pr ON pr.id = o.project_id
           WHERE ${where}`
        )
        .get(...args) as { c: number }
    ).c;

    const canSeeProfit = req.authUser!.permissions.includes(PERMISSIONS.VIEW_PROFIT);
    const rows = ctx.db
      .prepare(
        `SELECT o.*, c.name as customer_name, c.phone as customer_phone,
                pr.name as project_name, w.name as warehouse_name, u.full_name as seller_name
         FROM sales_orders o
         LEFT JOIN customers c ON c.id = o.customer_id
         LEFT JOIN projects pr ON pr.id = o.project_id
         LEFT JOIN warehouses w ON w.id = o.warehouse_id
         LEFT JOIN users u ON u.id = o.created_by
         WHERE ${where}
         ORDER BY o.id DESC
         LIMIT ? OFFSET ?`
      )
      .all(...args, limit, offset) as Array<Record<string, unknown>>;

    const items = rows.map((r) => {
      if (!canSeeProfit) {
        const copy = { ...r };
        delete copy.cost_total;
        delete copy.gross_profit;
        return copy;
      }
      return r;
    });

    return { items, total, page, limit };
  });

  app.get('/api/sales/orders/:id', { preHandler: ctx.requireAuth }, async (req, reply) => {
    const id = Number((req.params as { id: string }).id);
    const order = ctx.db
      .prepare(
        `SELECT o.*, c.name as customer_name, c.phone as customer_phone, c.address as customer_address,
                pr.name as project_name, pr.address as project_address,
                w.name as warehouse_name, u.full_name as seller_name
         FROM sales_orders o
         LEFT JOIN customers c ON c.id = o.customer_id
         LEFT JOIN projects pr ON pr.id = o.project_id
         LEFT JOIN warehouses w ON w.id = o.warehouse_id
         LEFT JOIN users u ON u.id = o.created_by
         WHERE o.id = ?`
      )
      .get(id) as Record<string, unknown> | undefined;

    if (!order) return reply.code(404).send({ error: 'NOT_FOUND', message: 'Không tìm thấy đơn hàng.' });

    const items = ctx.db.prepare('SELECT * FROM sales_order_items WHERE order_id = ?').all(id);
    const deliveries = ctx.db
      .prepare('SELECT * FROM deliveries WHERE order_id = ? ORDER BY id DESC')
      .all(id);
    const payments = ctx.db
      .prepare(
        `SELECT p.*, pa.allocated_amount, pa.allocation_type
         FROM payments p
         LEFT JOIN payment_allocations pa ON pa.payment_id = p.id AND pa.order_id = ?
         WHERE p.order_id = ? OR pa.order_id = ?
         GROUP BY p.id
         ORDER BY p.id ASC`
      )
      .all(id, id, id);
    const installations = ctx.db
      .prepare(
        `SELECT i.*, u.full_name as technician_name
         FROM installations i LEFT JOIN users u ON u.id = i.technician_id
         WHERE i.order_id = ?`
      )
      .all(id);
    const returns = ctx.db.prepare('SELECT * FROM returns WHERE original_order_id = ? ORDER BY id DESC').all(id);

    if (!req.authUser!.permissions.includes(PERMISSIONS.VIEW_PROFIT)) {
      delete order.cost_total;
      delete order.gross_profit;
    }

    return { order, items, deliveries, payments, installations, returns };
  });

  // Mark printed (increment print_count ONLY — NEVER deducts stock or creates a new transaction!)
  app.post('/api/sales/orders/:id/mark-printed', { preHandler: ctx.requireAuth }, async (req) => {
    const id = Number((req.params as { id: string }).id);
    ctx.db.prepare('UPDATE sales_orders SET print_count = print_count + 1 WHERE id = ?').run(id);
    const row = ctx.db.prepare('SELECT print_count FROM sales_orders WHERE id = ?').get(id) as { print_count: number };
    return { printCount: row?.print_count ?? 1, isReprint: (row?.print_count ?? 1) > 1 };
  });

  // Void / Reverse finalized order (no permanent deletion!)
  app.post('/api/sales/orders/:id/void', { preHandler: ctx.requirePermission(PERMISSIONS.INVOICES_VOID) }, async (req) => {
    const id = Number((req.params as { id: string }).id);
    const body = z.object({ reason: z.string().min(2) }).parse(req.body);
    return voidOrder(ctx, id, body.reason, req.authUser!);
  });

  // Swap undelivered product model on an active sales order (Mindmap 07: "Đổi mẫu phải cập nhật chênh giá và lượng giữ")
  app.post('/api/sales/orders/:id/swap-item', { preHandler: ctx.requirePermission(PERMISSIONS.ORDERS_MANAGE) }, async (req) => {
    const orderId = Number((req.params as { id: string }).id);
    const body = z
      .object({
        orderItemId: z.number().int().positive(),
        newProductId: z.number().int().positive(),
        newUnitPrice: z.number().min(0),
        reason: z.string().min(2),
      })
      .parse(req.body);

    const tx = ctx.db.transaction(() => {
      const order = ctx.db.prepare('SELECT * FROM sales_orders WHERE id = ?').get(orderId) as Record<string, unknown> | undefined;
      if (!order || order.status === 'cancelled') throw new Error('Đơn hàng không hợp lệ.');
      const oi = ctx.db
        .prepare('SELECT * FROM sales_order_items WHERE id = ? AND order_id = ?')
        .get(body.orderItemId, orderId) as Record<string, unknown> | undefined;
      if (!oi) throw new Error('Không tìm thấy dòng hàng cần đổi mẫu.');
      if (Number(oi.qty_delivered) > 0) {
        throw new Error('Sản phẩm này đã giao một phần. Vui lòng dùng nghiệp vụ Đổi trả cho phần đã giao.');
      }

      const newProd = ctx.db.prepare('SELECT * FROM products WHERE id = ?').get(body.newProductId) as Record<string, unknown> | undefined;
      if (!newProd) throw new Error('Không tìm thấy sản phẩm mới.');

      const qty = Number(oi.qty_ordered);
      const warehouseId = Number(order.warehouse_id);

      // Release old reservation
      if (Number(oi.qty_reserved) > 0) {
        for (const c of expandProductForStock(ctx.db, Number(oi.product_id), Number(oi.qty_reserved))) {
          mutateStock(ctx.db, {
            productId: c.productId,
            warehouseId,
            bucket: 'reserved',
            qtyDelta: -c.qty,
            voucherType: 'release',
            voucherId: orderId,
            voucherCode: `DOI-${order.code}`,
            reason: `Nhả giữ mẫu cũ khi đổi mẫu: ${body.reason}`,
            createdBy: req.authUser!.id,
          });
        }
      }
      // Reserve new product
      for (const c of expandProductForStock(ctx.db, body.newProductId, qty)) {
        mutateStock(ctx.db, {
          productId: c.productId,
          warehouseId,
          bucket: 'reserved',
          qtyDelta: c.qty,
          voucherType: 'reserve',
          voucherId: orderId,
          voucherCode: `DOI-${order.code}`,
          reason: `Giữ mẫu mới khi đổi mẫu: ${body.reason}`,
          createdBy: req.authUser!.id,
        });
      }

      const oldLineTotal = Number(oi.line_total);
      const newUnit = toIntVND(body.newUnitPrice);
      const newLineTotal = newUnit * qty;
      const priceDiff = newLineTotal - oldLineTotal;

      ctx.db
        .prepare(
          `UPDATE sales_order_items
           SET product_id = ?, product_sku = ?, product_name = ?, product_type = ?, unit = ?,
               unit_price = ?, net_unit_price = ?, floor_price = ?, cost_price_snapshot = ?, line_total = ?
           WHERE id = ?`
        )
        .run(
          body.newProductId,
          newProd.sku,
          newProd.name,
          newProd.product_type,
          newProd.unit,
          newUnit,
          newUnit,
          newProd.floor_price,
          newProd.cost_price,
          newLineTotal,
          body.orderItemId
        );

      ctx.db
        .prepare(
          `UPDATE sales_orders
           SET subtotal = subtotal + ?, grand_total = grand_total + ?, updated_at = datetime('now', 'localtime')
           WHERE id = ?`
        )
        .run(priceDiff, priceDiff, orderId);

      ctx.writeAuditLog({
        userId: req.authUser!.id,
        userName: req.authUser!.full_name,
        action: 'SWAP_ORDER_ITEM',
        entityType: 'sales_order',
        entityId: String(order.code),
        before: { product_sku: oi.product_sku, line_total: oldLineTotal },
        after: { product_sku: newProd.sku, line_total: newLineTotal, priceDiff },
        reason: body.reason,
      });

      return { ok: true, priceDiff };
    });
    return tx();
  });

  // Update E-Invoice metadata (strictly separated from internal sales receipt)
  app.put('/api/sales/orders/:id/einvoice', { preHandler: ctx.requirePermission(PERMISSIONS.INVOICES_VIEW) }, async (req) => {
    const id = Number((req.params as { id: string }).id);
    const body = z
      .object({
        einvoice_status: z.enum(['not_issued', 'pending', 'issued', 'error']),
        einvoice_number: z.string().optional(),
        einvoice_lookup_code: z.string().optional(),
        einvoice_error: z.string().optional(),
      })
      .parse(req.body);
    ctx.db
      .prepare(
        `UPDATE sales_orders
         SET doc_category = CASE WHEN ? = 'issued' THEN 'einvoice_linked' ELSE doc_category END,
             einvoice_status = ?, einvoice_number = ?, einvoice_lookup_code = ?, einvoice_error = ?,
             updated_at = datetime('now', 'localtime')
         WHERE id = ?`
      )
      .run(
        body.einvoice_status,
        body.einvoice_status,
        body.einvoice_number ?? '',
        body.einvoice_lookup_code ?? '',
        body.einvoice_error ?? '',
        id
      );
    return { ok: true };
  });

  // Generate offline VietQR EMVCo payload
  app.post('/api/sales/vietqr', { preHandler: ctx.requireAuth }, async (req, reply) => {
    const body = z
      .object({
        amount: z.number().min(0),
        description: z.string().optional(),
        bankBin: z.string().optional(),
        accountNumber: z.string().optional(),
      })
      .parse(req.body);
    const settings = getAllSettings(ctx.db);
    const bankBin = body.bankBin || settings.bank_bin;
    const accountNumber = body.accountNumber || settings.bank_account_number;
    if (!bankBin || !accountNumber) {
      return reply.code(400).send({
        error: 'BANK_NOT_CONFIGURED',
        message: 'Chưa cấu hình tài khoản ngân hàng nhận tiền trong Cài đặt.',
      });
    }
    const payload = buildVietQRPayload({
      bankBin,
      accountNumber,
      amount: body.amount,
      description: body.description || 'SMARTPOS',
    });
    return {
      payload,
      bankName: settings.bank_name,
      bankBin,
      accountNumber,
      accountName: settings.bank_account_name,
      amount: toIntVND(body.amount),
      description: body.description || 'SMARTPOS',
    };
  });

  // ==========================================================
  // DEBT LEDGER & CASHBOOK
  // ==========================================================
  app.get('/api/debt/customers', { preHandler: ctx.requirePermission(PERMISSIONS.DEBT_VIEW) }, async () => {
    return ctx.db
      .prepare(
        `SELECT c.*,
                (SELECT MIN(o.due_date) FROM sales_orders o WHERE o.customer_id = c.id AND o.debt_amount > 0 AND o.due_date IS NOT NULL) as nearest_due_date,
                (SELECT COUNT(*) FROM sales_orders o WHERE o.customer_id = c.id AND o.debt_amount > 0 AND o.due_date IS NOT NULL AND date(o.due_date) < date('now', 'localtime')) as overdue_orders
         FROM customers c
         WHERE c.debt_balance > 0 OR c.deposit_balance > 0
         ORDER BY c.debt_balance DESC, c.deposit_balance DESC`
      )
      .all();
  });

  app.get('/api/debt/customers/:id/statement', { preHandler: ctx.requirePermission(PERMISSIONS.DEBT_VIEW) }, async (req) => {
    const customerId = Number((req.params as { id: string }).id);
    const q = req.query as { fromDate?: string; toDate?: string };
    const customer = ctx.db.prepare('SELECT * FROM customers WHERE id = ?').get(customerId);
    const conds = ["entity_type = 'customer' AND entity_id = ?"];
    const args: unknown[] = [customerId];
    if (q.fromDate) {
      conds.push("date(created_at) >= date(?)");
      args.push(q.fromDate);
    }
    if (q.toDate) {
      conds.push("date(created_at) <= date(?)");
      args.push(q.toDate);
    }
    const openingRow = q.fromDate
      ? (ctx.db
          .prepare(
            `SELECT debt_balance_after, deposit_balance_after FROM debt_ledger
             WHERE entity_type = 'customer' AND entity_id = ? AND date(created_at) < date(?)
             ORDER BY id DESC LIMIT 1`
          )
          .get(customerId, q.fromDate) as { debt_balance_after: number; deposit_balance_after: number } | undefined)
      : undefined;

    const entries = ctx.db
      .prepare(
        `SELECT dl.*, o.code as order_code, pr.name as project_name, p.code as payment_code
         FROM debt_ledger dl
         LEFT JOIN sales_orders o ON o.id = dl.order_id
         LEFT JOIN projects pr ON pr.id = dl.project_id
         LEFT JOIN payments p ON p.id = dl.payment_id
         WHERE ${conds.join(' AND ')}
         ORDER BY dl.id ASC`
      )
      .all(...args) as Array<Record<string, unknown>>;

    const openingDebt = openingRow?.debt_balance_after ?? 0;
    const totalCharges = entries.filter((e) => Number(e.debt_delta) > 0).reduce((s, e) => s + Number(e.debt_delta), 0);
    const totalPaid = entries.filter((e) => Number(e.debt_delta) < 0).reduce((s, e) => s + Math.abs(Number(e.debt_delta)), 0);
    const unpaidOrders = ctx.db
      .prepare(
        `SELECT id, code, created_at, grand_total, paid_total, debt_amount, due_date, deposit_received, deposit_applied
         FROM sales_orders WHERE customer_id = ? AND (debt_amount > 0 OR deposit_received > deposit_applied) AND status != 'cancelled'
         ORDER BY created_at ASC`
      )
      .all(customerId);

    return {
      customer,
      summary: {
        openingDebt,
        totalCharges,
        totalPaid,
        closingDebt: openingDebt + totalCharges - totalPaid,
      },
      entries,
      unpaidOrders,
    };
  });

  app.post('/api/debt/customers/collect', { preHandler: ctx.requirePermission(PERMISSIONS.DEBT_COLLECT) }, async (req) => {
    const body = z
      .object({
        customerId: z.number().int().positive(),
        orderId: z.number().int().positive().nullable().optional(),
        projectId: z.number().int().positive().nullable().optional(),
        method: z.enum(['cash', 'bank_qr', 'card', 'mixed']).default('cash'),
        cashAmount: z.number().min(0).default(0),
        bankAmount: z.number().min(0).default(0),
        cardAmount: z.number().min(0).default(0),
        bankConfirmed: z.boolean().optional(),
        referenceCode: z.string().optional(),
        idempotencyKey: z.string().optional(),
        note: z.string().optional(),
      })
      .parse(req.body);
    return collectCustomerDebt(ctx, body, req.authUser!);
  });

  app.get('/api/debt/suppliers', { preHandler: ctx.requirePermission(PERMISSIONS.DEBT_VIEW) }, async () => {
    return ctx.db
      .prepare('SELECT * FROM suppliers WHERE debt_balance > 0 OR advance_balance > 0 ORDER BY debt_balance DESC')
      .all();
  });

  app.get('/api/debt/suppliers/:id/statement', { preHandler: ctx.requirePermission(PERMISSIONS.DEBT_VIEW) }, async (req) => {
    const supplierId = Number((req.params as { id: string }).id);
    const supplier = ctx.db.prepare('SELECT * FROM suppliers WHERE id = ?').get(supplierId);
    const entries = ctx.db
      .prepare(
        `SELECT dl.*, po.code as po_code, p.code as payment_code
         FROM debt_ledger dl
         LEFT JOIN purchase_orders po ON po.id = dl.purchase_order_id
         LEFT JOIN payments p ON p.id = dl.payment_id
         WHERE dl.entity_type = 'supplier' AND dl.entity_id = ?
         ORDER BY dl.id ASC`
      )
      .all(supplierId);
    return { supplier, entries };
  });

  // Cashbook (Sổ quỹ thu chi)
  app.get('/api/cashbook', { preHandler: ctx.requirePermission(PERMISSIONS.CASHBOOK_VIEW) }, async (req) => {
    const q = req.query as { account?: string; direction?: string; fromDate?: string; toDate?: string; limit?: string };
    const limit = Math.min(300, Number(q.limit || 100));
    const conds = ['1=1'];
    const args: unknown[] = [];
    if (q.account) {
      conds.push('cb.account = ?');
      args.push(q.account);
    }
    if (q.direction) {
      conds.push('cb.direction = ?');
      args.push(q.direction);
    }
    if (q.fromDate) {
      conds.push("date(cb.created_at) >= date(?)");
      args.push(q.fromDate);
    }
    if (q.toDate) {
      conds.push("date(cb.created_at) <= date(?)");
      args.push(q.toDate);
    }
    const where = conds.join(' AND ');

    const entries = ctx.db
      .prepare(
        `SELECT cb.*, u.full_name as created_by_name, p.payment_type, p.code as payment_code
         FROM cashbook_entries cb
         LEFT JOIN users u ON u.id = cb.created_by
         LEFT JOIN payments p ON p.id = cb.payment_id
         WHERE ${where}
         ORDER BY cb.id DESC LIMIT ?`
      )
      .all(...args, limit);

    const balances = ctx.db
      .prepare(
        `SELECT account,
                SUM(CASE WHEN direction = 'in' THEN amount ELSE 0 END) as total_in,
                SUM(CASE WHEN direction = 'out' THEN amount ELSE 0 END) as total_out,
                SUM(CASE WHEN direction = 'in' THEN amount ELSE -amount END) as net_balance
         FROM cashbook_entries
         GROUP BY account`
      )
      .all();

    return { entries, balances };
  });

  app.post('/api/cashbook/voucher', { preHandler: ctx.requirePermission(PERMISSIONS.CASHBOOK_MANAGE) }, async (req) => {
    const body = z
      .object({
        direction: z.enum(['in', 'out']),
        account: z.enum(['cash', 'bank', 'card']).default('cash'),
        amount: z.number().positive(),
        category: z.string().min(2),
        referenceCode: z.string().optional(),
        note: z.string().optional(),
      })
      .parse(req.body);

    const tx = ctx.db.transaction(() => {
      const openShift = ctx.db
        .prepare("SELECT id FROM shifts WHERE user_id = ? AND status = 'open' ORDER BY id DESC LIMIT 1")
        .get(req.authUser!.id) as { id: number } | undefined;
      const amt = toIntVND(body.amount);
      return recordPaymentAndCashbook(ctx.db, {
        paymentType: body.direction === 'in' ? 'other_income' : 'operating_expense',
        direction: body.direction,
        method: body.account === 'bank' ? 'bank_qr' : body.account,
        cashAmount: body.account === 'cash' ? amt : 0,
        bankAmount: body.account === 'bank' ? amt : 0,
        cardAmount: body.account === 'card' ? amt : 0,
        shiftId: openShift?.id ?? null,
        referenceCode: body.referenceCode ?? '',
        bankConfirmedBy: body.account === 'bank' ? req.authUser!.id : null,
        category: body.category,
        note: body.note ?? '',
        createdBy: req.authUser!.id,
      });
    });
    return tx();
  });
}
