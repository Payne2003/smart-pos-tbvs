import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { PERMISSIONS } from '@shared/constants/permissions';
import {
  allocateOrderDiscount,
  calculateAvailableStock,
  calculateReorderQty,
  removeVietnameseTones,
  toIntVND,
} from '@shared/utils/vietnamese';
import { generateCode } from '../db/connection';
import type { AppContext } from '../context';
import { mutateStock, updateMovingAverageCost } from '../services/inventory.service';
import { recordPaymentAndCashbook } from '../services/sales.service';

export function registerInventoryPurchasingRoutes(app: FastifyInstance, ctx: AppContext): void {
  // Warehouses & Rack/Shelf/Bin Locations
  app.get('/api/warehouses', { preHandler: ctx.requireAuth }, async () => {
    return ctx.db.prepare('SELECT * FROM warehouses WHERE is_active = 1 ORDER BY is_default DESC, id ASC').all();
  });

  app.post('/api/warehouses', { preHandler: ctx.requirePermission(PERMISSIONS.INVENTORY_MANAGE) }, async (req) => {
    const body = z
      .object({
        code: z.string().min(1),
        name: z.string().min(1),
        type: z.enum(['showroom', 'sellable', 'display', 'defective', 'warranty']).default('sellable'),
        address: z.string().optional(),
      })
      .parse(req.body);
    const res = ctx.db
      .prepare('INSERT INTO warehouses (code, name, type, address) VALUES (?, ?, ?, ?)')
      .run(body.code.trim().toUpperCase(), body.name.trim(), body.type, body.address ?? '');
    return { id: Number(res.lastInsertRowid) };
  });

  app.get('/api/warehouses/:id/locations', { preHandler: ctx.requireAuth }, async (req) => {
    const warehouseId = Number((req.params as { id: string }).id);
    return ctx.db
      .prepare('SELECT * FROM warehouse_locations WHERE warehouse_id = ? ORDER BY location_code ASC')
      .all(warehouseId);
  });

  app.post('/api/warehouses/:id/locations', { preHandler: ctx.requirePermission(PERMISSIONS.INVENTORY_MANAGE) }, async (req) => {
    const warehouseId = Number((req.params as { id: string }).id);
    const body = z
      .object({
        zone: z.string().min(1),
        aisle: z.string().min(1),
        rack: z.string().min(1),
        bin: z.string().min(1),
        location_code: z.string().min(1),
        description: z.string().optional(),
      })
      .parse(req.body);
    const res = ctx.db
      .prepare(
        'INSERT INTO warehouse_locations (warehouse_id, zone, aisle, rack, bin, location_code, description) VALUES (?, ?, ?, ?, ?, ?, ?)'
      )
      .run(warehouseId, body.zone, body.aisle, body.rack, body.bin, body.location_code.toUpperCase(), body.description ?? '');
    return { id: Number(res.lastInsertRowid) };
  });

  // Inventory Balances across all buckets (sellable, display, defective, inspection, warranty, reserved, incoming, in_transit)
  app.get('/api/inventory/balances', { preHandler: ctx.requirePermission(PERMISSIONS.INVENTORY_VIEW) }, async (req) => {
    const q = req.query as { warehouseId?: string; search?: string; filter?: string; page?: string; limit?: string };
    const page = Math.max(1, Number(q.page || 1));
    const limit = Math.min(200, Math.max(10, Number(q.limit || 50)));
    const offset = (page - 1) * limit;

    const conds: string[] = ["p.is_active = 1 AND p.product_type NOT IN ('service', 'combo_assembled')"];
    const args: unknown[] = [];

    if (q.warehouseId) {
      conds.push('w.id = ?');
      args.push(Number(q.warehouseId));
    }
    if (q.search && q.search.trim()) {
      const pat = `%${q.search.trim()}%`;
      const uPat = `%${removeVietnameseTones(q.search.trim())}%`;
      conds.push('(p.sku LIKE ? OR p.barcode = ? OR p.name_unsigned LIKE ?)');
      args.push(pat, q.search.trim(), uPat);
    }

    const where = conds.join(' AND ');
    const canSeeCost = req.authUser!.permissions.includes(PERMISSIONS.VIEW_COST_PRICE);

    const rows = ctx.db
      .prepare(
        `SELECT p.id as product_id, p.sku, p.barcode, p.name, p.unit, p.cost_price, p.retail_price,
                p.min_stock, p.target_stock, p.default_location_code,
                c.name as category_name, b.name as brand_name,
                w.id as warehouse_id, w.name as warehouse_name, w.type as warehouse_type,
                COALESCE(ib.location_code, p.default_location_code) as location_code,
                COALESCE(ib.qty_sellable, 0) as qty_sellable,
                COALESCE(ib.qty_display, 0) as qty_display,
                COALESCE(ib.qty_defective, 0) as qty_defective,
                COALESCE(ib.qty_inspection, 0) as qty_inspection,
                COALESCE(ib.qty_warranty, 0) as qty_warranty,
                COALESCE(ib.qty_reserved, 0) as qty_reserved,
                COALESCE(ib.qty_incoming, 0) as qty_incoming,
                COALESCE(ib.qty_in_transit, 0) as qty_in_transit,
                ib.last_movement_at,
                CAST(julianday('now', 'localtime') - julianday(COALESCE(ib.last_movement_at, p.created_at)) AS INTEGER) as days_since_movement
         FROM products p
         CROSS JOIN warehouses w
         LEFT JOIN inventory_balances ib ON ib.product_id = p.id AND ib.warehouse_id = w.id
         LEFT JOIN categories c ON c.id = p.category_id
         LEFT JOIN brands b ON b.id = p.brand_id
         WHERE ${where}
           AND (ib.id IS NOT NULL OR w.is_default = 1)
         ORDER BY p.sku ASC
         LIMIT ? OFFSET ?`
      )
      .all(...args, limit, offset) as Array<Record<string, unknown>>;

    let items = rows.map((r) => {
      const available = calculateAvailableStock(Number(r.qty_sellable), Number(r.qty_reserved));
      const totalPhysical =
        Number(r.qty_sellable) +
        Number(r.qty_display) +
        Number(r.qty_defective) +
        Number(r.qty_inspection) +
        Number(r.qty_warranty);
      const item: Record<string, unknown> = {
        ...r,
        available_qty: available,
        total_physical: totalPhysical,
        stock_value: canSeeCost ? Number(r.qty_sellable) * Number(r.cost_price) : undefined,
      };
      if (!canSeeCost) delete item.cost_price;
      return item;
    });

    if (q.filter === 'low') {
      items = items.filter((i) => Number(i.available_qty) <= Number(i.min_stock));
    } else if (q.filter === 'aging') {
      items = items.filter((i) => Number(i.qty_sellable) > 0 && Number(i.days_since_movement) >= 30);
    } else if (q.filter === 'defective') {
      items = items.filter((i) => Number(i.qty_defective) > 0 || Number(i.qty_inspection) > 0);
    }

    return { items, page, limit };
  });

  // Thẻ kho (Stock ledger movements)
  app.get('/api/inventory/movements', { preHandler: ctx.requirePermission(PERMISSIONS.INVENTORY_VIEW) }, async (req) => {
    const q = req.query as { productId?: string; warehouseId?: string; voucherCode?: string; limit?: string };
    const limit = Math.min(300, Number(q.limit || 100));
    const conds = ['1=1'];
    const args: unknown[] = [];
    if (q.productId) {
      conds.push('m.product_id = ?');
      args.push(Number(q.productId));
    }
    if (q.warehouseId) {
      conds.push('m.warehouse_id = ?');
      args.push(Number(q.warehouseId));
    }
    if (q.voucherCode) {
      conds.push('m.voucher_code LIKE ?');
      args.push(`%${q.voucherCode}%`);
    }
    return ctx.db
      .prepare(
        `SELECT m.*, p.sku, p.name as product_name, w.name as warehouse_name,
                u.full_name as created_by_name, u2.full_name as approved_by_name
         FROM inventory_movements m
         JOIN products p ON p.id = m.product_id
         JOIN warehouses w ON w.id = m.warehouse_id
         LEFT JOIN users u ON u.id = m.created_by
         LEFT JOIN users u2 ON u2.id = m.approved_by
         WHERE ${conds.join(' AND ')}
         ORDER BY m.id DESC LIMIT ?`
      )
      .all(...args, limit);
  });

  // Reorder suggestions: max(0, target_stock - available - incoming + unmet_demand)
  app.get('/api/inventory/reorder-suggestions', { preHandler: ctx.requirePermission(PERMISSIONS.INVENTORY_VIEW) }, async (req) => {
    const q = req.query as { warehouseId?: string };
    const defaultWh = ctx.db.prepare('SELECT id FROM warehouses WHERE is_default = 1 LIMIT 1').get() as { id: number };
    const warehouseId = Number(q.warehouseId || defaultWh?.id || 1);

    const rows = ctx.db
      .prepare(
        `SELECT p.id as product_id, p.sku, p.name, p.unit, p.cost_price, p.min_stock, p.target_stock,
                s.id as supplier_id, s.name as supplier_name,
                COALESCE(ib.qty_sellable, 0) as qty_sellable,
                COALESCE(ib.qty_reserved, 0) as qty_reserved,
                COALESCE(ib.qty_incoming, 0) as qty_incoming,
                COALESCE((
                  SELECT SUM(MAX(0, oi.qty_ordered - oi.qty_delivered - oi.qty_reserved))
                  FROM sales_order_items oi
                  JOIN sales_orders o ON o.id = oi.order_id
                  WHERE oi.product_id = p.id AND o.warehouse_id = ? AND o.status IN ('confirmed', 'partial_delivered')
                ), 0) as unmet_demand
         FROM products p
         LEFT JOIN suppliers s ON s.id = p.supplier_id
         LEFT JOIN inventory_balances ib ON ib.product_id = p.id AND ib.warehouse_id = ?
         WHERE p.is_active = 1 AND p.product_type NOT IN ('service', 'combo_assembled')`
      )
      .all(warehouseId, warehouseId) as Array<Record<string, unknown>>;

    return rows
      .map((r) => {
        const available = calculateAvailableStock(Number(r.qty_sellable), Number(r.qty_reserved));
        const incoming = Number(r.qty_incoming);
        const unmet = Number(r.unmet_demand);
        const target = Math.max(Number(r.target_stock), Number(r.min_stock));
        const suggestedQty = calculateReorderQty(target, available, incoming, unmet);
        return {
          ...r,
          available_qty: available,
          suggested_qty: suggestedQty,
          below_min: available <= Number(r.min_stock),
        };
      })
      .filter((r) => r.suggested_qty > 0 || r.below_min);
  });

  // Approve display item to sellable stock (Mindmap 05: "Hàng trưng bày chỉ bán sau khi duyệt tình trạng")
  app.post(
    '/api/inventory/display-approve',
    { preHandler: ctx.requirePermission(PERMISSIONS.INVENTORY_APPROVE_ADJUST) },
    async (req) => {
      const body = z
        .object({
          productId: z.number().int().positive(),
          warehouseId: z.number().int().positive(),
          quantity: z.number().int().positive(),
          reason: z.string().min(2),
        })
        .parse(req.body);

      const tx = ctx.db.transaction(() => {
        const code = `DUYET-TB-${Date.now()}`;
        mutateStock(ctx.db, {
          productId: body.productId,
          warehouseId: body.warehouseId,
          bucket: 'display',
          qtyDelta: -body.quantity,
          voucherType: 'display_approve',
          voucherCode: code,
          reason: `Xuất hàng trưng bày sau duyệt tình trạng: ${body.reason}`,
          createdBy: req.authUser!.id,
          approvedBy: req.authUser!.id,
        });
        mutateStock(ctx.db, {
          productId: body.productId,
          warehouseId: body.warehouseId,
          bucket: 'sellable',
          qtyDelta: body.quantity,
          voucherType: 'display_approve',
          voucherCode: code,
          reason: `Chuyển hàng trưng bày sang hàng đạt chuẩn: ${body.reason}`,
          createdBy: req.authUser!.id,
          approvedBy: req.authUser!.id,
        });
        ctx.writeAuditLog({
          userId: req.authUser!.id,
          userName: req.authUser!.full_name,
          action: 'APPROVE_DISPLAY_TO_SELLABLE',
          entityType: 'inventory',
          entityId: code,
          after: body,
          reason: body.reason,
          approvedBy: req.authUser!.id,
        });
      });
      tx();
      return { ok: true };
    }
  );

  // Two-step Stock Transfers (Send -> Receive with discrepancy handling)
  app.get('/api/inventory/transfers', { preHandler: ctx.requirePermission(PERMISSIONS.INVENTORY_VIEW) }, async () => {
    const transfers = ctx.db
      .prepare(
        `SELECT t.*, w1.name as from_warehouse_name, w2.name as to_warehouse_name,
                u1.full_name as sent_by_name, u2.full_name as received_by_name
         FROM stock_transfers t
         JOIN warehouses w1 ON w1.id = t.from_warehouse_id
         JOIN warehouses w2 ON w2.id = t.to_warehouse_id
         LEFT JOIN users u1 ON u1.id = t.sent_by
         LEFT JOIN users u2 ON u2.id = t.received_by
         ORDER BY t.id DESC LIMIT 100`
      )
      .all() as Array<Record<string, unknown>>;

    return transfers.map((t) => ({
      ...t,
      items: ctx.db
        .prepare(
          `SELECT ti.*, p.sku, p.name as product_name, p.unit
           FROM stock_transfer_items ti JOIN products p ON p.id = ti.product_id
           WHERE ti.transfer_id = ?`
        )
        .all(Number(t.id)),
    }));
  });

  app.post('/api/inventory/transfers', { preHandler: ctx.requirePermission(PERMISSIONS.INVENTORY_MANAGE) }, async (req) => {
    const body = z
      .object({
        fromWarehouseId: z.number().int().positive(),
        toWarehouseId: z.number().int().positive(),
        notes: z.string().optional(),
        items: z
          .array(z.object({ productId: z.number().int().positive(), qty: z.number().int().positive(), note: z.string().optional() }))
          .min(1),
      })
      .parse(req.body);
    if (body.fromWarehouseId === body.toWarehouseId) {
      throw new Error('Kho xuất và kho nhận phải khác nhau.');
    }

    const tx = ctx.db.transaction(() => {
      const code = generateCode(ctx.db, 'CK', 'stock_transfers');
      const ins = ctx.db
        .prepare('INSERT INTO stock_transfers (code, from_warehouse_id, to_warehouse_id, status, sent_by, notes) VALUES (?, ?, ?, ?, ?, ?)')
        .run(code, body.fromWarehouseId, body.toWarehouseId, 'sent', req.authUser!.id, body.notes ?? '');
      const transferId = Number(ins.lastInsertRowid);

      for (const item of body.items) {
        ctx.db
          .prepare('INSERT INTO stock_transfer_items (transfer_id, product_id, qty_sent, note) VALUES (?, ?, ?, ?)')
          .run(transferId, item.productId, item.qty, item.note ?? '');

        mutateStock(ctx.db, {
          productId: item.productId,
          warehouseId: body.fromWarehouseId,
          bucket: 'sellable',
          qtyDelta: -item.qty,
          voucherType: 'transfer_out',
          voucherId: transferId,
          voucherCode: code,
          reason: `Xuất chuyển kho ${code}`,
          createdBy: req.authUser!.id,
        });
        mutateStock(ctx.db, {
          productId: item.productId,
          warehouseId: body.toWarehouseId,
          bucket: 'in_transit',
          qtyDelta: item.qty,
          voucherType: 'transfer_out',
          voucherId: transferId,
          voucherCode: code,
          reason: `Hàng đang chuyển về kho nhận ${code}`,
          createdBy: req.authUser!.id,
        });
      }
      return { id: transferId, code };
    });
    return tx();
  });

  app.post('/api/inventory/transfers/:id/receive', { preHandler: ctx.requirePermission(PERMISSIONS.INVENTORY_MANAGE) }, async (req) => {
    const id = Number((req.params as { id: string }).id);
    const body = z
      .object({
        items: z.array(z.object({ transferItemId: z.number().int().positive(), qtyReceived: z.number().int().min(0), note: z.string().optional() })),
        discrepancyNote: z.string().optional(),
      })
      .parse(req.body);

    const tx = ctx.db.transaction(() => {
      const tr = ctx.db.prepare('SELECT * FROM stock_transfers WHERE id = ?').get(id) as Record<string, unknown> | undefined;
      if (!tr || tr.status !== 'sent') throw new Error('Phiếu chuyển kho không ở trạng thái đang vận chuyển.');

      let hasDiscrepancy = false;
      for (const reqItem of body.items) {
        const ti = ctx.db
          .prepare('SELECT * FROM stock_transfer_items WHERE id = ? AND transfer_id = ?')
          .get(reqItem.transferItemId, id) as { id: number; product_id: number; qty_sent: number } | undefined;
        if (!ti) continue;

        const diff = reqItem.qtyReceived - ti.qty_sent;
        if (diff !== 0) hasDiscrepancy = true;

        ctx.db
          .prepare('UPDATE stock_transfer_items SET qty_received = ?, qty_discrepancy = ?, note = ? WHERE id = ?')
          .run(reqItem.qtyReceived, diff, reqItem.note ?? '', ti.id);

        // Clear in_transit at destination
        mutateStock(ctx.db, {
          productId: ti.product_id,
          warehouseId: Number(tr.to_warehouse_id),
          bucket: 'in_transit',
          qtyDelta: -ti.qty_sent,
          voucherType: 'transfer_in',
          voucherId: id,
          voucherCode: String(tr.code),
          reason: `Hoàn tất vận chuyển phiếu ${tr.code}`,
          createdBy: req.authUser!.id,
          allowNegativeOverride: true,
        });
        if (reqItem.qtyReceived > 0) {
          mutateStock(ctx.db, {
            productId: ti.product_id,
            warehouseId: Number(tr.to_warehouse_id),
            bucket: 'sellable',
            qtyDelta: reqItem.qtyReceived,
            voucherType: 'transfer_in',
            voucherId: id,
            voucherCode: String(tr.code),
            reason: `Nhận hàng chuyển kho ${tr.code}`,
            createdBy: req.authUser!.id,
          });
        }
      }

      const finalStatus = hasDiscrepancy ? 'discrepancy' : 'received';
      ctx.db
        .prepare(
          `UPDATE stock_transfers SET status = ?, received_by = ?, received_at = datetime('now', 'localtime'), discrepancy_note = ? WHERE id = ?`
        )
        .run(finalStatus, req.authUser!.id, body.discrepancyNote ?? '', id);

      return { ok: true, status: finalStatus };
    });
    return tx();
  });

  // Stock Counts (Kiểm kê + duyệt điều chỉnh, không sửa trực tiếp số dư!)
  app.get('/api/inventory/counts', { preHandler: ctx.requirePermission(PERMISSIONS.INVENTORY_VIEW) }, async () => {
    const counts = ctx.db
      .prepare(
        `SELECT sc.*, w.name as warehouse_name, u1.full_name as created_by_name, u2.full_name as approved_by_name
         FROM stock_counts sc
         JOIN warehouses w ON w.id = sc.warehouse_id
         LEFT JOIN users u1 ON u1.id = sc.created_by
         LEFT JOIN users u2 ON u2.id = sc.approved_by
         ORDER BY sc.id DESC LIMIT 100`
      )
      .all() as Array<Record<string, unknown>>;
    return counts.map((sc) => ({
      ...sc,
      items: ctx.db
        .prepare(
          `SELECT sci.*, p.sku, p.name as product_name, p.unit
           FROM stock_count_items sci JOIN products p ON p.id = sci.product_id
           WHERE sci.stock_count_id = ?`
        )
        .all(Number(sc.id)),
    }));
  });

  app.post('/api/inventory/counts', { preHandler: ctx.requirePermission(PERMISSIONS.INVENTORY_ADJUST) }, async (req) => {
    const body = z
      .object({
        warehouseId: z.number().int().positive(),
        zoneFilter: z.string().optional(),
        notes: z.string().optional(),
        items: z
          .array(
            z.object({
              productId: z.number().int().positive(),
              bucket: z.enum(['sellable', 'display', 'defective', 'inspection']).default('sellable'),
              countedQty: z.number().int().min(0),
              recountQty: z.number().int().min(0).optional(),
              reason: z.string().optional(),
              evidenceImage: z.string().optional(),
            })
          )
          .min(1),
      })
      .parse(req.body);

    const tx = ctx.db.transaction(() => {
      const code = generateCode(ctx.db, 'KK', 'stock_counts');
      const ins = ctx.db
        .prepare('INSERT INTO stock_counts (code, warehouse_id, zone_filter, status, notes, created_by) VALUES (?, ?, ?, ?, ?, ?)')
        .run(code, body.warehouseId, body.zoneFilter ?? '', 'draft', body.notes ?? '', req.authUser!.id);
      const countId = Number(ins.lastInsertRowid);

      for (const item of body.items) {
        const col = `qty_${item.bucket}`;
        const bal = ctx.db
          .prepare(`SELECT ${col} as qty FROM inventory_balances WHERE product_id = ? AND warehouse_id = ?`)
          .get(item.productId, body.warehouseId) as { qty: number } | undefined;
        const prod = ctx.db.prepare('SELECT cost_price FROM products WHERE id = ?').get(item.productId) as { cost_price: number };
        const systemQty = bal?.qty ?? 0;
        const finalCounted = item.recountQty ?? item.countedQty;
        const diffQty = finalCounted - systemQty;

        ctx.db
          .prepare(
            `INSERT INTO stock_count_items (stock_count_id, product_id, bucket, system_qty, counted_qty, recount_qty, diff_qty, unit_cost, reason, evidence_image)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
          )
          .run(
            countId,
            item.productId,
            item.bucket,
            systemQty,
            item.countedQty,
            item.recountQty ?? null,
            diffQty,
            prod?.cost_price ?? 0,
            item.reason ?? '',
            item.evidenceImage ?? ''
          );
      }
      return { id: countId, code };
    });
    return tx();
  });

  app.post('/api/inventory/counts/:id/approve', { preHandler: ctx.requirePermission(PERMISSIONS.INVENTORY_APPROVE_ADJUST) }, async (req) => {
    const id = Number((req.params as { id: string }).id);
    const tx = ctx.db.transaction(() => {
      const sc = ctx.db.prepare('SELECT * FROM stock_counts WHERE id = ?').get(id) as Record<string, unknown> | undefined;
      if (!sc || sc.status === 'approved') throw new Error('Phiếu kiểm kho không hợp lệ hoặc đã duyệt.');

      const items = ctx.db
        .prepare('SELECT * FROM stock_count_items WHERE stock_count_id = ?')
        .all(id) as Array<Record<string, unknown>>;

      for (const item of items) {
        const diff = Number(item.diff_qty);
        if (diff === 0) continue;
        mutateStock(ctx.db, {
          productId: Number(item.product_id),
          warehouseId: Number(sc.warehouse_id),
          bucket: item.bucket as 'sellable' | 'display' | 'defective' | 'inspection',
          qtyDelta: diff,
          voucherType: 'stock_count',
          voucherId: id,
          voucherCode: String(sc.code),
          unitCost: Number(item.unit_cost),
          reason: `Cân bằng kiểm kho ${sc.code}: ${item.reason || 'Chênh lệch kiểm đếm'}`,
          createdBy: req.authUser!.id,
          approvedBy: req.authUser!.id,
          allowNegativeOverride: true,
        });
      }

      ctx.db
        .prepare("UPDATE stock_counts SET status = 'approved', approved_by = ?, approved_at = datetime('now', 'localtime') WHERE id = ?")
        .run(req.authUser!.id, id);

      ctx.writeAuditLog({
        userId: req.authUser!.id,
        userName: req.authUser!.full_name,
        action: 'APPROVE_STOCK_COUNT',
        entityType: 'stock_count',
        entityId: String(sc.code),
        after: { itemCount: items.length },
        approvedBy: req.authUser!.id,
      });

      return { ok: true };
    });
    return tx();
  });

  // Stock Write-offs (Phiếu hủy hàng / Sứ nứt vỡ)
  app.get('/api/inventory/writeoffs', { preHandler: ctx.requirePermission(PERMISSIONS.INVENTORY_VIEW) }, async () => {
    const rows = ctx.db
      .prepare(
        `SELECT sw.*, w.name as warehouse_name, u1.full_name as created_by_name, u2.full_name as approved_by_name
         FROM stock_writeoffs sw
         JOIN warehouses w ON w.id = sw.warehouse_id
         LEFT JOIN users u1 ON u1.id = sw.created_by
         LEFT JOIN users u2 ON u2.id = sw.approved_by
         ORDER BY sw.id DESC LIMIT 100`
      )
      .all() as Array<Record<string, unknown>>;
    return rows.map((r) => ({
      ...r,
      items: ctx.db
        .prepare(
          'SELECT swi.*, p.sku, p.name as product_name FROM stock_writeoff_items swi JOIN products p ON p.id = swi.product_id WHERE swi.writeoff_id = ?'
        )
        .all(Number(r.id)),
    }));
  });

  app.post('/api/inventory/writeoffs', { preHandler: ctx.requirePermission(PERMISSIONS.INVENTORY_APPROVE_ADJUST) }, async (req) => {
    const body = z
      .object({
        warehouseId: z.number().int().positive(),
        writeoffType: z.enum(['breakage', 'defect', 'expired', 'other']).default('breakage'),
        reason: z.string().min(2),
        evidenceImage: z.string().optional(),
        items: z
          .array(
            z.object({
              productId: z.number().int().positive(),
              bucket: z.enum(['sellable', 'display', 'defective', 'inspection']).default('sellable'),
              quantity: z.number().int().positive(),
              note: z.string().optional(),
            })
          )
          .min(1),
      })
      .parse(req.body);

    const tx = ctx.db.transaction(() => {
      const code = generateCode(ctx.db, 'XH', 'stock_writeoffs');
      let totalVal = 0;
      const resolved = body.items.map((i) => {
        const prod = ctx.db.prepare('SELECT cost_price FROM products WHERE id = ?').get(i.productId) as { cost_price: number };
        const lineVal = (prod?.cost_price ?? 0) * i.quantity;
        totalVal += lineVal;
        return { ...i, unitCost: prod?.cost_price ?? 0, lineVal };
      });

      const ins = ctx.db
        .prepare(
          `INSERT INTO stock_writeoffs (code, warehouse_id, writeoff_type, reason, evidence_image, total_value, status, created_by, approved_by)
           VALUES (?, ?, ?, ?, ?, ?, 'approved', ?, ?)`
        )
        .run(code, body.warehouseId, body.writeoffType, body.reason, body.evidenceImage ?? '', totalVal, req.authUser!.id, req.authUser!.id);
      const woId = Number(ins.lastInsertRowid);

      for (const item of resolved) {
        ctx.db
          .prepare('INSERT INTO stock_writeoff_items (writeoff_id, product_id, bucket, quantity, unit_cost, line_value, note) VALUES (?, ?, ?, ?, ?, ?, ?)')
          .run(woId, item.productId, item.bucket, item.quantity, item.unitCost, item.lineVal, item.note ?? '');

        mutateStock(ctx.db, {
          productId: item.productId,
          warehouseId: body.warehouseId,
          bucket: item.bucket,
          qtyDelta: -item.quantity,
          voucherType: 'writeoff',
          voucherId: woId,
          voucherCode: code,
          unitCost: item.unitCost,
          reason: `Hủy hàng (${body.writeoffType}): ${body.reason}`,
          createdBy: req.authUser!.id,
          approvedBy: req.authUser!.id,
        });
      }

      ctx.writeAuditLog({
        userId: req.authUser!.id,
        userName: req.authUser!.full_name,
        action: 'STOCK_WRITEOFF',
        entityType: 'stock_writeoff',
        entityId: code,
        after: { totalVal, writeoffType: body.writeoffType },
        reason: body.reason,
        approvedBy: req.authUser!.id,
      });

      return { id: woId, code, totalValue: totalVal };
    });
    return tx();
  });

  // ==========================================================
  // SUPPLIERS & PURCHASING ROUTES
  // ==========================================================
  app.get('/api/suppliers', { preHandler: ctx.requirePermission(PERMISSIONS.SUPPLIERS_VIEW) }, async (req) => {
    const q = ((req.query as { search?: string }).search || '').trim();
    if (!q) return ctx.db.prepare('SELECT * FROM suppliers ORDER BY id DESC').all();
    const pat = `%${q}%`;
    const uPat = `%${removeVietnameseTones(q)}%`;
    return ctx.db
      .prepare('SELECT * FROM suppliers WHERE code LIKE ? OR phone LIKE ? OR name_unsigned LIKE ? ORDER BY id DESC')
      .all(pat, pat, uPat);
  });

  app.post('/api/suppliers', { preHandler: ctx.requirePermission(PERMISSIONS.SUPPLIERS_MANAGE) }, async (req) => {
    const body = z
      .object({
        code: z.string().optional(),
        name: z.string().min(2),
        phone: z.string().optional(),
        email: z.string().optional(),
        address: z.string().optional(),
        tax_code: z.string().optional(),
        contact_person: z.string().optional(),
        payment_terms_days: z.number().int().min(0).default(0),
        breakage_policy: z.string().optional(),
        notes: z.string().optional(),
      })
      .parse(req.body);
    const code = body.code?.trim() || generateCode(ctx.db, 'NCC', 'suppliers');
    const res = ctx.db
      .prepare(
        `INSERT INTO suppliers (code, name, name_unsigned, phone, email, address, tax_code, contact_person, payment_terms_days, breakage_policy, notes)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        code,
        body.name.trim(),
        removeVietnameseTones(body.name),
        body.phone ?? '',
        body.email ?? '',
        body.address ?? '',
        body.tax_code ?? '',
        body.contact_person ?? '',
        body.payment_terms_days,
        body.breakage_policy ?? '',
        body.notes ?? ''
      );
    return ctx.db.prepare('SELECT * FROM suppliers WHERE id = ?').get(Number(res.lastInsertRowid));
  });

  app.put('/api/suppliers/:id', { preHandler: ctx.requirePermission(PERMISSIONS.SUPPLIERS_MANAGE) }, async (req) => {
    const id = Number((req.params as { id: string }).id);
    const body = z
      .object({
        name: z.string().min(2),
        phone: z.string().optional(),
        email: z.string().optional(),
        address: z.string().optional(),
        tax_code: z.string().optional(),
        contact_person: z.string().optional(),
        payment_terms_days: z.number().int().min(0).optional(),
        breakage_policy: z.string().optional(),
        notes: z.string().optional(),
      })
      .parse(req.body);
    ctx.db
      .prepare(
        `UPDATE suppliers SET name = ?, name_unsigned = ?, phone = ?, email = ?, address = ?, tax_code = ?,
         contact_person = ?, payment_terms_days = COALESCE(?, payment_terms_days), breakage_policy = ?, notes = ?,
         updated_at = datetime('now', 'localtime') WHERE id = ?`
      )
      .run(
        body.name.trim(),
        removeVietnameseTones(body.name),
        body.phone ?? '',
        body.email ?? '',
        body.address ?? '',
        body.tax_code ?? '',
        body.contact_person ?? '',
        body.payment_terms_days ?? null,
        body.breakage_policy ?? '',
        body.notes ?? '',
        id
      );
    return ctx.db.prepare('SELECT * FROM suppliers WHERE id = ?').get(id);
  });

  // Purchase Orders & Multi-batch Goods Receipts (with freight allocation + moving average cost + defective quarantine!)
  app.get('/api/purchase-orders', { preHandler: ctx.requirePermission(PERMISSIONS.PURCHASING_VIEW) }, async () => {
    const pos = ctx.db
      .prepare(
        `SELECT po.*, s.name as supplier_name, w.name as warehouse_name, u.full_name as created_by_name
         FROM purchase_orders po
         JOIN suppliers s ON s.id = po.supplier_id
         JOIN warehouses w ON w.id = po.warehouse_id
         LEFT JOIN users u ON u.id = po.created_by
         ORDER BY po.id DESC LIMIT 100`
      )
      .all() as Array<Record<string, unknown>>;

    return pos.map((po) => ({
      ...po,
      items: ctx.db
        .prepare(
          `SELECT poi.*, p.sku, p.name as product_name, p.unit
           FROM purchase_order_items poi JOIN products p ON p.id = poi.product_id
           WHERE poi.purchase_order_id = ?`
        )
        .all(Number(po.id)),
      receipts: ctx.db
        .prepare('SELECT * FROM goods_receipts WHERE purchase_order_id = ? ORDER BY id DESC')
        .all(Number(po.id)),
    }));
  });

  app.post('/api/purchase-orders', { preHandler: ctx.requirePermission(PERMISSIONS.PURCHASING_MANAGE) }, async (req) => {
    const body = z
      .object({
        supplierId: z.number().int().positive(),
        warehouseId: z.number().int().positive(),
        expectedDate: z.string().optional(),
        discountAmount: z.number().min(0).default(0),
        freightCost: z.number().min(0).default(0),
        advancePaid: z.number().min(0).default(0),
        advanceMethod: z.enum(['cash', 'bank_qr']).default('bank_qr'),
        dueDate: z.string().optional(),
        breakageTerms: z.string().optional(),
        notes: z.string().optional(),
        autoApprove: z.boolean().default(true),
        items: z
          .array(
            z.object({
              productId: z.number().int().positive(),
              qtyOrdered: z.number().int().positive(),
              unitPrice: z.number().min(0),
              discountAmount: z.number().min(0).default(0),
            })
          )
          .min(1),
      })
      .parse(req.body);

    const tx = ctx.db.transaction(() => {
      const code = generateCode(ctx.db, 'PO', 'purchase_orders');
      const subtotal = body.items.reduce((s, i) => s + toIntVND(i.unitPrice) * i.qtyOrdered - toIntVND(i.discountAmount), 0);
      const total = Math.max(0, subtotal - toIntVND(body.discountAmount) + toIntVND(body.freightCost));
      const status = body.autoApprove ? 'approved' : 'draft';

      const ins = ctx.db
        .prepare(
          `INSERT INTO purchase_orders (
            code, supplier_id, warehouse_id, status, expected_date, subtotal, discount_amount,
            freight_cost, total_amount, advance_paid, paid_amount, due_date, breakage_terms, notes, created_by, approved_by
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
        )
        .run(
          code,
          body.supplierId,
          body.warehouseId,
          status,
          body.expectedDate ?? null,
          subtotal,
          toIntVND(body.discountAmount),
          toIntVND(body.freightCost),
          total,
          toIntVND(body.advancePaid),
          toIntVND(body.advancePaid),
          body.dueDate ?? null,
          body.breakageTerms ?? '',
          body.notes ?? '',
          req.authUser!.id,
          body.autoApprove ? req.authUser!.id : null
        );
      const poId = Number(ins.lastInsertRowid);

      for (const item of body.items) {
        const lineTotal = Math.max(0, toIntVND(item.unitPrice) * item.qtyOrdered - toIntVND(item.discountAmount));
        ctx.db
          .prepare(
            `INSERT INTO purchase_order_items (purchase_order_id, product_id, qty_ordered, unit_price, discount_amount, line_total)
             VALUES (?, ?, ?, ?, ?, ?)`
          )
          .run(poId, item.productId, item.qtyOrdered, toIntVND(item.unitPrice), toIntVND(item.discountAmount), lineTotal);

        if (status === 'approved') {
          mutateStock(ctx.db, {
            productId: item.productId,
            warehouseId: body.warehouseId,
            bucket: 'incoming',
            qtyDelta: item.qtyOrdered,
            voucherType: 'purchase_order',
            voucherId: poId,
            voucherCode: code,
            unitCost: toIntVND(item.unitPrice),
            reason: `Hàng đang về theo đơn đặt mua ${code}`,
            createdBy: req.authUser!.id,
          });
        }
      }

      if (body.advancePaid > 0) {
        const adv = toIntVND(body.advancePaid);
        const isBank = body.advanceMethod === 'bank_qr';
        const pay = recordPaymentAndCashbook(ctx.db, {
          paymentType: 'supplier_advance',
          direction: 'out',
          method: body.advanceMethod,
          cashAmount: isBank ? 0 : adv,
          bankAmount: isBank ? adv : 0,
          cardAmount: 0,
          supplierId: body.supplierId,
          purchaseOrderId: poId,
          referenceCode: code,
          category: 'Ứng trước nhà cung cấp',
          note: `Ứng trước tiền hàng đơn mua ${code}`,
          createdBy: req.authUser!.id,
        });
        ctx.db.prepare('UPDATE suppliers SET advance_balance = advance_balance + ? WHERE id = ?').run(adv, body.supplierId);
        const sup = ctx.db.prepare('SELECT debt_balance, advance_balance FROM suppliers WHERE id = ?').get(body.supplierId) as {
          debt_balance: number;
          advance_balance: number;
        };
        ctx.db
          .prepare(
            `INSERT INTO debt_ledger (entity_type, entity_id, purchase_order_id, payment_id, entry_type, debt_delta, deposit_delta, debt_balance_after, deposit_balance_after, note, created_by)
             VALUES ('supplier', ?, ?, ?, 'supplier_advance', 0, ?, ?, ?, ?, ?)`
          )
          .run(body.supplierId, poId, pay.paymentId, adv, sup.debt_balance, sup.advance_balance, `Ứng trước PO ${code}`, req.authUser!.id);
      }

      return ctx.db.prepare('SELECT * FROM purchase_orders WHERE id = ?').get(poId);
    });
    return tx();
  });

  // Receive Goods (Partial or Full batch — separates good vs defective, allocates freight by value, updates moving average cost & supplier payable!)
  app.post('/api/purchase-orders/:id/receive', { preHandler: ctx.requirePermission(PERMISSIONS.PURCHASING_MANAGE) }, async (req) => {
    const poId = Number((req.params as { id: string }).id);
    const body = z
      .object({
        supplierInvoiceNo: z.string().optional(),
        freightCost: z.number().min(0).default(0),
        discountAmount: z.number().min(0).default(0),
        paidNow: z.number().min(0).default(0),
        paymentMethod: z.enum(['cash', 'bank_qr']).default('bank_qr'),
        notes: z.string().optional(),
        items: z
          .array(
            z.object({
              purchaseOrderItemId: z.number().int().positive(),
              qtyGood: z.number().int().min(0),
              qtyDefective: z.number().int().min(0).default(0),
              unitPrice: z.number().min(0),
              serials: z.array(z.string()).optional(),
              defectClaimNote: z.string().optional(),
            })
          )
          .min(1),
      })
      .parse(req.body);

    const tx = ctx.db.transaction(() => {
      const po = ctx.db.prepare('SELECT * FROM purchase_orders WHERE id = ?').get(poId) as Record<string, unknown> | undefined;
      if (!po) throw new Error('Không tìm thấy đơn đặt mua.');
      if (po.status === 'cancelled') throw new Error('Đơn đặt mua đã hủy.');

      const grCode = generateCode(ctx.db, 'PN', 'goods_receipts');
      const warehouseId = Number(po.warehouse_id);
      const supplierId = Number(po.supplier_id);

      const lineGoodTotals = body.items.map((i) => toIntVND(i.unitPrice) * i.qtyGood);
      const goodsTotal = lineGoodTotals.reduce((s, v) => s + v, 0);
      const freightAlloc = allocateOrderDiscount(lineGoodTotals, toIntVND(body.freightCost));
      const discAlloc = allocateOrderDiscount(lineGoodTotals, toIntVND(body.discountAmount));
      const netPayable = Math.max(0, goodsTotal - toIntVND(body.discountAmount) + toIntVND(body.freightCost));
      const paidNow = Math.min(netPayable, toIntVND(body.paidNow));

      const grIns = ctx.db
        .prepare(
          `INSERT INTO goods_receipts (
            code, purchase_order_id, supplier_id, warehouse_id, supplier_invoice_no,
            freight_cost, discount_amount, goods_total, net_payable, paid_now, payment_method, notes, created_by
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
        )
        .run(
          grCode,
          poId,
          supplierId,
          warehouseId,
          body.supplierInvoiceNo ?? '',
          toIntVND(body.freightCost),
          toIntVND(body.discountAmount),
          goodsTotal,
          netPayable,
          paidNow,
          body.paymentMethod,
          body.notes ?? '',
          req.authUser!.id
        );
      const grId = Number(grIns.lastInsertRowid);

      for (let idx = 0; idx < body.items.length; idx++) {
        const reqItem = body.items[idx];
        if (reqItem.qtyGood === 0 && reqItem.qtyDefective === 0) continue;

        const poi = ctx.db
          .prepare('SELECT * FROM purchase_order_items WHERE id = ? AND purchase_order_id = ?')
          .get(reqItem.purchaseOrderItemId, poId) as { id: number; product_id: number; qty_ordered: number; qty_received_good: number; qty_received_defective: number } | undefined;
        if (!poi) throw new Error(`Không tìm thấy dòng đặt mua ID=${reqItem.purchaseOrderItemId}`);

        const totalLineCost = Math.max(0, lineGoodTotals[idx] + (freightAlloc[idx] ?? 0) - (discAlloc[idx] ?? 0));
        const landedUnitCost = reqItem.qtyGood > 0 ? Math.round(totalLineCost / reqItem.qtyGood) : toIntVND(reqItem.unitPrice);

        ctx.db
          .prepare(
            `INSERT INTO goods_receipt_items (
              goods_receipt_id, purchase_order_item_id, product_id, qty_good, qty_defective,
              unit_price, allocated_freight, allocated_discount, landed_unit_cost, serials_json, defect_claim_note
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
          )
          .run(
            grId,
            poi.id,
            poi.product_id,
            reqItem.qtyGood,
            reqItem.qtyDefective,
            toIntVND(reqItem.unitPrice),
            freightAlloc[idx] ?? 0,
            discAlloc[idx] ?? 0,
            landedUnitCost,
            JSON.stringify(reqItem.serials ?? []),
            reqItem.defectClaimNote ?? ''
          );

        ctx.db
          .prepare(
            `UPDATE purchase_order_items
             SET qty_received_good = qty_received_good + ?, qty_received_defective = qty_received_defective + ?
             WHERE id = ?`
          )
          .run(reqItem.qtyGood, reqItem.qtyDefective, poi.id);

        // Decrease incoming quantity
        const totalRecv = reqItem.qtyGood + reqItem.qtyDefective;
        if (po.status !== 'draft') {
          mutateStock(ctx.db, {
            productId: poi.product_id,
            warehouseId,
            bucket: 'incoming',
            qtyDelta: -Math.min(totalRecv, Math.max(0, poi.qty_ordered - poi.qty_received_good - poi.qty_received_defective)),
            voucherType: 'goods_receipt',
            voucherId: grId,
            voucherCode: grCode,
            unitCost: landedUnitCost,
            reason: `Hàng về kho theo phiếu nhập ${grCode}`,
            createdBy: req.authUser!.id,
            allowNegativeOverride: true,
          });
        }

        // Good quantity -> moving weighted average cost + sellable stock
        if (reqItem.qtyGood > 0) {
          const totalPrevSellable = (
            ctx.db
              .prepare('SELECT COALESCE(SUM(qty_sellable), 0) as s FROM inventory_balances WHERE product_id = ?')
              .get(poi.product_id) as { s: number }
          ).s;
          const nextCost = updateMovingAverageCost(ctx.db, poi.product_id, totalPrevSellable, reqItem.qtyGood, landedUnitCost);

          mutateStock(ctx.db, {
            productId: poi.product_id,
            warehouseId,
            bucket: 'sellable',
            qtyDelta: reqItem.qtyGood,
            voucherType: 'goods_receipt',
            voucherId: grId,
            voucherCode: grCode,
            unitCost: nextCost,
            reason: `Nhập kho đạt chuẩn từ PO ${po.code} (${grCode})`,
            createdBy: req.authUser!.id,
          });

          if (reqItem.serials && reqItem.serials.length > 0) {
            for (const sn of reqItem.serials) {
              if (!sn.trim()) continue;
              ctx.db
                .prepare("INSERT OR IGNORE INTO product_serials (product_id, serial_number, warehouse_id, status) VALUES (?, ?, ?, 'in_stock')")
                .run(poi.product_id, sn.trim(), warehouseId);
            }
          }
        }

        // Defective quantity -> quarantined directly into defective bucket!
        if (reqItem.qtyDefective > 0) {
          mutateStock(ctx.db, {
            productId: poi.product_id,
            warehouseId,
            bucket: 'defective',
            qtyDelta: reqItem.qtyDefective,
            voucherType: 'goods_receipt',
            voucherId: grId,
            voucherCode: grCode,
            unitCost: toIntVND(reqItem.unitPrice),
            reason: `Cách ly hàng lỗi/vỡ khi nhận hàng NCC (${reqItem.defectClaimNote || 'Chờ đổi bù'})`,
            createdBy: req.authUser!.id,
          });
        }
      }

      // Offset supplier advance first, then add remaining to supplier debt_balance
      const sup = ctx.db.prepare('SELECT debt_balance, advance_balance FROM suppliers WHERE id = ?').get(supplierId) as {
        debt_balance: number;
        advance_balance: number;
      };
      const remainingAfterPaid = Math.max(0, netPayable - paidNow);
      const advanceOffset = Math.min(sup.advance_balance, remainingAfterPaid);
      const addedDebt = Math.max(0, remainingAfterPaid - advanceOffset);

      if (paidNow > 0) {
        const isBank = body.paymentMethod === 'bank_qr';
        recordPaymentAndCashbook(ctx.db, {
          paymentType: 'supplier_payment',
          direction: 'out',
          method: body.paymentMethod,
          cashAmount: isBank ? 0 : paidNow,
          bankAmount: isBank ? paidNow : 0,
          cardAmount: 0,
          supplierId,
          purchaseOrderId: poId,
          referenceCode: grCode,
          category: 'Thanh toán nhập hàng NCC',
          note: `Thanh toán phiếu nhập ${grCode} (PO ${po.code})`,
          createdBy: req.authUser!.id,
        });
      }

      const nextDebt = sup.debt_balance + addedDebt;
      const nextAdvance = sup.advance_balance - advanceOffset;
      ctx.db
        .prepare("UPDATE suppliers SET debt_balance = ?, advance_balance = ?, updated_at = datetime('now', 'localtime') WHERE id = ?")
        .run(nextDebt, nextAdvance, supplierId);

      if (addedDebt > 0 || advanceOffset > 0) {
        ctx.db
          .prepare(
            `INSERT INTO debt_ledger (entity_type, entity_id, purchase_order_id, entry_type, debt_delta, deposit_delta, debt_balance_after, deposit_balance_after, due_date, note, created_by)
             VALUES ('supplier', ?, ?, 'purchase_charge', ?, ?, ?, ?, ?, ?, ?)`
          )
          .run(
            supplierId,
            poId,
            addedDebt,
            -advanceOffset,
            nextDebt,
            nextAdvance,
            (po.due_date as string | null) ?? null,
            `Ghi nhận công nợ phiếu nhập ${grCode} (PO ${po.code})`,
            req.authUser!.id
          );
      }

      // Update PO status
      const totals = ctx.db
        .prepare('SELECT SUM(qty_ordered) as o, SUM(qty_received_good + qty_received_defective) as r FROM purchase_order_items WHERE purchase_order_id = ?')
        .get(poId) as { o: number; r: number };
      const nextStatus = totals.r >= totals.o ? 'received' : 'partial_received';
      ctx.db
        .prepare("UPDATE purchase_orders SET status = ?, paid_amount = paid_amount + ?, updated_at = datetime('now', 'localtime') WHERE id = ?")
        .run(nextStatus, paidNow, poId);

      return { id: grId, code: grCode, netPayable, addedDebt, status: nextStatus };
    });

    return tx();
  });

  // Direct quick goods receipt (without prior PO)
  app.post('/api/goods-receipts/direct', { preHandler: ctx.requirePermission(PERMISSIONS.PURCHASING_MANAGE) }, async (req) => {
    const body = z
      .object({
        supplierId: z.number().int().positive(),
        warehouseId: z.number().int().positive(),
        supplierInvoiceNo: z.string().optional(),
        freightCost: z.number().min(0).default(0),
        discountAmount: z.number().min(0).default(0),
        paidNow: z.number().min(0).default(0),
        paymentMethod: z.enum(['cash', 'bank_qr']).default('cash'),
        notes: z.string().optional(),
        items: z
          .array(
            z.object({
              productId: z.number().int().positive(),
              qtyGood: z.number().int().positive(),
              unitPrice: z.number().min(0),
            })
          )
          .min(1),
      })
      .parse(req.body);

    const tx = ctx.db.transaction(() => {
      const grCode = generateCode(ctx.db, 'PN', 'goods_receipts');
      const lineTotals = body.items.map((i) => toIntVND(i.unitPrice) * i.qtyGood);
      const goodsTotal = lineTotals.reduce((s, v) => s + v, 0);
      const freightAlloc = allocateOrderDiscount(lineTotals, toIntVND(body.freightCost));
      const discAlloc = allocateOrderDiscount(lineTotals, toIntVND(body.discountAmount));
      const netPayable = Math.max(0, goodsTotal - toIntVND(body.discountAmount) + toIntVND(body.freightCost));
      const paidNow = Math.min(netPayable, toIntVND(body.paidNow));

      const grId = Number(
        ctx.db
          .prepare(
            `INSERT INTO goods_receipts (code, supplier_id, warehouse_id, supplier_invoice_no, freight_cost, discount_amount, goods_total, net_payable, paid_now, payment_method, notes, created_by)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
          )
          .run(
            grCode,
            body.supplierId,
            body.warehouseId,
            body.supplierInvoiceNo ?? '',
            toIntVND(body.freightCost),
            toIntVND(body.discountAmount),
            goodsTotal,
            netPayable,
            paidNow,
            body.paymentMethod,
            body.notes ?? '',
            req.authUser!.id
          ).lastInsertRowid
      );

      for (let i = 0; i < body.items.length; i++) {
        const it = body.items[i];
        const landedTotal = Math.max(0, lineTotals[i] + (freightAlloc[i] ?? 0) - (discAlloc[i] ?? 0));
        const landedUnit = Math.round(landedTotal / it.qtyGood);
        ctx.db
          .prepare(
            `INSERT INTO goods_receipt_items (goods_receipt_id, product_id, qty_good, qty_defective, unit_price, allocated_freight, allocated_discount, landed_unit_cost)
             VALUES (?, ?, ?, 0, ?, ?, ?, ?)`
          )
          .run(grId, it.productId, it.qtyGood, toIntVND(it.unitPrice), freightAlloc[i] ?? 0, discAlloc[i] ?? 0, landedUnit);

        const prevQty = (
          ctx.db.prepare('SELECT COALESCE(SUM(qty_sellable), 0) as s FROM inventory_balances WHERE product_id = ?').get(it.productId) as {
            s: number;
          }
        ).s;
        const nextCost = updateMovingAverageCost(ctx.db, it.productId, prevQty, it.qtyGood, landedUnit);
        mutateStock(ctx.db, {
          productId: it.productId,
          warehouseId: body.warehouseId,
          bucket: 'sellable',
          qtyDelta: it.qtyGood,
          voucherType: 'goods_receipt',
          voucherId: grId,
          voucherCode: grCode,
          unitCost: nextCost,
          reason: `Nhập kho nhanh ${grCode}`,
          createdBy: req.authUser!.id,
        });
      }

      if (paidNow > 0) {
        const isBank = body.paymentMethod === 'bank_qr';
        recordPaymentAndCashbook(ctx.db, {
          paymentType: 'supplier_payment',
          direction: 'out',
          method: body.paymentMethod,
          cashAmount: isBank ? 0 : paidNow,
          bankAmount: isBank ? paidNow : 0,
          cardAmount: 0,
          supplierId: body.supplierId,
          referenceCode: grCode,
          category: 'Thanh toán nhập hàng NCC',
          note: `Thanh toán phiếu nhập nhanh ${grCode}`,
          createdBy: req.authUser!.id,
        });
      }
      const addedDebt = Math.max(0, netPayable - paidNow);
      if (addedDebt > 0) {
        ctx.db.prepare('UPDATE suppliers SET debt_balance = debt_balance + ? WHERE id = ?').run(addedDebt, body.supplierId);
        const sup = ctx.db.prepare('SELECT debt_balance, advance_balance FROM suppliers WHERE id = ?').get(body.supplierId) as {
          debt_balance: number;
          advance_balance: number;
        };
        ctx.db
          .prepare(
            `INSERT INTO debt_ledger (entity_type, entity_id, entry_type, debt_delta, deposit_delta, debt_balance_after, deposit_balance_after, note, created_by)
             VALUES ('supplier', ?, 'purchase_charge', ?, 0, ?, ?, ?, ?)`
          )
          .run(body.supplierId, addedDebt, sup.debt_balance, sup.advance_balance, `Công nợ phiếu nhập ${grCode}`, req.authUser!.id);
      }

      return { id: grId, code: grCode, netPayable, addedDebt };
    });
    return tx();
  });

  // Pay Supplier Debt
  app.post('/api/suppliers/:id/pay', { preHandler: ctx.requirePermission(PERMISSIONS.DEBT_COLLECT) }, async (req) => {
    const supplierId = Number((req.params as { id: string }).id);
    const body = z
      .object({
        amount: z.number().positive(),
        method: z.enum(['cash', 'bank_qr']).default('bank_qr'),
        referenceCode: z.string().optional(),
        note: z.string().optional(),
      })
      .parse(req.body);

    const tx = ctx.db.transaction(() => {
      const amt = toIntVND(body.amount);
      const isBank = body.method === 'bank_qr';
      const pay = recordPaymentAndCashbook(ctx.db, {
        paymentType: 'supplier_payment',
        direction: 'out',
        method: body.method,
        cashAmount: isBank ? 0 : amt,
        bankAmount: isBank ? amt : 0,
        cardAmount: 0,
        supplierId,
        referenceCode: body.referenceCode ?? '',
        category: 'Trả nợ nhà cung cấp',
        note: body.note || 'Thanh toán công nợ nhà cung cấp',
        createdBy: req.authUser!.id,
      });

      ctx.db.prepare('UPDATE suppliers SET debt_balance = MAX(0, debt_balance - ?) WHERE id = ?').run(amt, supplierId);
      const sup = ctx.db.prepare('SELECT debt_balance, advance_balance FROM suppliers WHERE id = ?').get(supplierId) as {
        debt_balance: number;
        advance_balance: number;
      };
      ctx.db
        .prepare(
          `INSERT INTO debt_ledger (entity_type, entity_id, payment_id, entry_type, debt_delta, deposit_delta, debt_balance_after, deposit_balance_after, note, created_by)
           VALUES ('supplier', ?, ?, 'supplier_payment', ?, 0, ?, ?, ?, ?)`
        )
        .run(supplierId, pay.paymentId, -amt, sup.debt_balance, sup.advance_balance, body.note || `Trả nợ NCC ${pay.code}`, req.authUser!.id);

      return { paymentCode: pay.code, remainingDebt: sup.debt_balance };
    });
    return tx();
  });

  // Supplier purchase price comparison for a product (Mindmap 06: "So giá gần nhất, thời gian giao và điều kiện đổi vỡ")
  app.get('/api/suppliers/price-comparison', { preHandler: ctx.requirePermission(PERMISSIONS.PURCHASING_VIEW) }, async (req) => {
    const productId = Number((req.query as { productId?: string }).productId || 0);
    if (!productId) return [];
    return ctx.db
      .prepare(
        `WITH all_prices AS (
           SELECT po.supplier_id, poi.unit_price as last_unit_price, po.code as last_po_code, po.created_at as last_order_date
           FROM purchase_order_items poi
           JOIN purchase_orders po ON po.id = poi.purchase_order_id
           WHERE poi.product_id = ? AND po.status != 'cancelled'
           UNION ALL
           SELECT gr.supplier_id, gri.unit_price as last_unit_price, gr.code as last_po_code, gr.created_at as last_order_date
           FROM goods_receipt_items gri
           JOIN goods_receipts gr ON gr.id = gri.goods_receipt_id
           WHERE gri.product_id = ?
         ),
         ranked AS (
           SELECT ap.*, ROW_NUMBER() OVER (PARTITION BY ap.supplier_id ORDER BY ap.last_order_date DESC) as rn
           FROM all_prices ap
         )
         SELECT s.id as supplier_id, s.name as supplier_name, s.payment_terms_days, s.breakage_policy,
                r.last_unit_price, r.last_po_code, r.last_order_date
         FROM ranked r
         JOIN suppliers s ON s.id = r.supplier_id
         WHERE r.rn = 1
         ORDER BY r.last_unit_price ASC`
      )
      .all(productId, productId);
  });
}
