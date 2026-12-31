import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import * as XLSX from 'xlsx';
import { PERMISSIONS } from '@shared/constants/permissions';
import {
  calculateAvailableStock,
  calculatePricingMetrics,
  removeVietnameseTones,
  toIntVND,
} from '@shared/utils/vietnamese';
import type { AppContext } from '../context';
import { getAvailableQty, mutateStock } from '../services/inventory.service';
import { previewBulkPriceUpdate, resolveProductPrice } from '../services/pricing.service';

export function registerProductsPricingRoutes(app: FastifyInstance, ctx: AppContext): void {
  // Categories & Brands
  app.get('/api/categories', { preHandler: ctx.requireAuth }, async () => {
    return ctx.db.prepare('SELECT * FROM categories ORDER BY sort_order ASC, name ASC').all();
  });

  app.post('/api/categories', { preHandler: ctx.requirePermission(PERMISSIONS.PRODUCTS_MANAGE) }, async (req) => {
    const body = z
      .object({
        code: z.string().min(1),
        name: z.string().min(1),
        spec_group: z.string().default('general'),
      })
      .parse(req.body);
    const res = ctx.db
      .prepare('INSERT INTO categories (code, name, spec_group) VALUES (?, ?, ?)')
      .run(body.code.trim().toUpperCase(), body.name.trim(), body.spec_group);
    return { id: Number(res.lastInsertRowid) };
  });

  app.get('/api/brands', { preHandler: ctx.requireAuth }, async () => {
    return ctx.db.prepare('SELECT * FROM brands ORDER BY name ASC').all();
  });

  app.post('/api/brands', { preHandler: ctx.requirePermission(PERMISSIONS.PRODUCTS_MANAGE) }, async (req) => {
    const body = z
      .object({
        code: z.string().min(1),
        name: z.string().min(1),
        country: z.string().optional(),
        warranty_default_months: z.number().int().min(0).default(24),
        notes: z.string().optional(),
      })
      .parse(req.body);
    const res = ctx.db
      .prepare('INSERT INTO brands (code, name, country, warranty_default_months, notes) VALUES (?, ?, ?, ?, ?)')
      .run(body.code.trim().toUpperCase(), body.name.trim(), body.country ?? '', body.warranty_default_months, body.notes ?? '');
    return { id: Number(res.lastInsertRowid) };
  });

  // Products paginated & fast search (supports barcode exact hit, SKU, manufacturer_code, unsigned name, category, brand, color, dimensions, stock filter, priceListId!)
  app.get('/api/products', { preHandler: ctx.requireAuth }, async (req) => {
    const q = req.query as {
      search?: string;
      categoryId?: string;
      brandId?: string;
      warehouseId?: string;
      priceListId?: string;
      customerId?: string;
      projectId?: string;
      color?: string;
      dimensions?: string;
      productType?: string;
      stockFilter?: string; // all | in_stock | low_stock | out_of_stock
      specFlushCenter?: string;
      specMountType?: string;
      specHotCold?: string;
      includeInactive?: string;
      page?: string;
      limit?: string;
    };

    const page = Math.max(1, Number(q.page || 1));
    const limit = Math.min(200, Math.max(10, Number(q.limit || 40)));
    const offset = (page - 1) * limit;

    const defaultWh = ctx.db
      .prepare('SELECT id FROM warehouses WHERE is_default = 1 ORDER BY id ASC LIMIT 1')
      .get() as { id: number } | undefined;
    const warehouseId = Number(q.warehouseId || defaultWh?.id || 1);

    const conds: string[] = [];
    const args: unknown[] = [];

    if (q.includeInactive !== '1') {
      conds.push('p.is_active = 1');
    }

    if (q.search && q.search.trim()) {
      const raw = q.search.trim();
      // Fast O(log N) exact barcode/SKU index hit when scanning a barcode or exact SKU without spaces
      if (!raw.includes(' ') && !q.categoryId && !q.brandId && !q.color && !q.dimensions) {
        const exactHit = ctx.db
          .prepare('SELECT id FROM products WHERE is_active = 1 AND (barcode = ? OR sku = ?) LIMIT 1')
          .get(raw, raw) as { id: number } | undefined;
        if (exactHit) {
          conds.push('p.id = ?');
          args.push(exactHit.id);
        } else {
          const unsigned = removeVietnameseTones(raw);
          conds.push('(p.sku LIKE ? OR p.manufacturer_code LIKE ? OR p.name_unsigned LIKE ?)');
          args.push(`%${raw}%`, `%${raw}%`, `%${unsigned}%`);
        }
      } else {
        const unsigned = removeVietnameseTones(raw);
        conds.push(
          '(p.barcode = ? OR p.sku = ? OR p.sku LIKE ? OR p.manufacturer_code LIKE ? OR p.name_unsigned LIKE ?)'
        );
        args.push(raw, raw, `%${raw}%`, `%${raw}%`, `%${unsigned}%`);
      }
    }
    if (q.categoryId) {
      conds.push('p.category_id = ?');
      args.push(Number(q.categoryId));
    }
    if (q.brandId) {
      conds.push('p.brand_id = ?');
      args.push(Number(q.brandId));
    }
    if (q.color) {
      conds.push('p.color LIKE ?');
      args.push(`%${q.color}%`);
    }
    if (q.dimensions) {
      conds.push('p.dimensions LIKE ?');
      args.push(`%${q.dimensions}%`);
    }
    if (q.productType) {
      conds.push('p.product_type = ?');
      args.push(q.productType);
    }
    if (q.specFlushCenter) {
      conds.push('p.spec_json LIKE ?');
      args.push(`%${q.specFlushCenter}%`);
    }
    if (q.specMountType) {
      conds.push('p.spec_json LIKE ?');
      args.push(`%${q.specMountType}%`);
    }
    if (q.specHotCold) {
      conds.push('p.spec_json LIKE ?');
      args.push(`%${q.specHotCold}%`);
    }

    const where = conds.length > 0 ? conds.join(' AND ') : '1=1';

    const countRow = ctx.db
      .prepare(`SELECT COUNT(*) as c FROM products p WHERE ${where}`)
      .get(...args) as { c: number };

    const rows = ctx.db
      .prepare(
        `SELECT p.*,
                c.name as category_name, c.spec_group,
                b.name as brand_name,
                s.name as supplier_name,
                COALESCE(ib.qty_sellable, 0) as qty_sellable,
                COALESCE(ib.qty_display, 0) as qty_display,
                COALESCE(ib.qty_defective, 0) as qty_defective,
                COALESCE(ib.qty_reserved, 0) as qty_reserved,
                COALESCE(ib.qty_incoming, 0) as qty_incoming,
                COALESCE((SELECT SUM(MAX(0, ib2.qty_sellable - ib2.qty_reserved)) FROM inventory_balances ib2 WHERE ib2.product_id = p.id AND ib2.warehouse_id != ?), 0) as other_warehouses_available
         FROM products p
         LEFT JOIN categories c ON c.id = p.category_id
         LEFT JOIN brands b ON b.id = p.brand_id
         LEFT JOIN suppliers s ON s.id = p.supplier_id
         LEFT JOIN inventory_balances ib ON ib.product_id = p.id AND ib.warehouse_id = ?
         WHERE ${where}
         ORDER BY p.updated_at DESC, p.id DESC
         LIMIT ? OFFSET ?`
      )
      .all(warehouseId, warehouseId, ...args, limit, offset) as Array<Record<string, unknown>>;

    const canSeeCost = req.authUser!.permissions.includes(PERMISSIONS.VIEW_COST_PRICE);
    const priceListId = q.priceListId ? Number(q.priceListId) : undefined;
    const customerId = q.customerId ? Number(q.customerId) : undefined;
    const projectId = q.projectId ? Number(q.projectId) : undefined;

    let enriched = rows.map((r) => {
      const pid = Number(r.id);
      const avail =
        r.product_type === 'combo_assembled'
          ? getAvailableQty(ctx.db, pid, warehouseId)
          : calculateAvailableStock(Number(r.qty_sellable), Number(r.qty_reserved));

      let effectivePrice = Number(r.retail_price);
      let priceSource = 'Giá bán lẻ mặc định';
      if (priceListId || customerId || projectId) {
        const res = resolveProductPrice(ctx.db, pid, { priceListId, customerId, projectId });
        effectivePrice = res.resolvedPrice;
        priceSource = res.sourceLabel;
      }

      const item: Record<string, unknown> = {
        ...r,
        available_qty: avail,
        effective_price: effectivePrice,
        price_source: priceSource,
        spec: (() => {
          try {
            return JSON.parse(String(r.spec_json || '{}'));
          } catch {
            return {};
          }
        })(),
      };

      if (!canSeeCost) {
        delete item.cost_price;
        delete item.purchase_price;
      }
      return item;
    });

    if (q.stockFilter === 'in_stock') {
      enriched = enriched.filter((i) => Number(i.available_qty) > 0);
    } else if (q.stockFilter === 'out_of_stock') {
      enriched = enriched.filter((i) => Number(i.available_qty) <= 0);
    } else if (q.stockFilter === 'low_stock') {
      enriched = enriched.filter((i) => Number(i.available_qty) <= Number(i.min_stock));
    }

    return { items: enriched, total: countRow.c, page, limit, warehouseId };
  });

  // Single product detail (with combo components, compatible accessories, balances across all warehouses, serials)
  app.get('/api/products/:id', { preHandler: ctx.requireAuth }, async (req, reply) => {
    const id = Number((req.params as { id: string }).id);
    const prod = ctx.db
      .prepare(
        `SELECT p.*, c.name as category_name, b.name as brand_name, s.name as supplier_name
         FROM products p
         LEFT JOIN categories c ON c.id = p.category_id
         LEFT JOIN brands b ON b.id = p.brand_id
         LEFT JOIN suppliers s ON s.id = p.supplier_id
         WHERE p.id = ?`
      )
      .get(id) as Record<string, unknown> | undefined;
    if (!prod) return reply.code(404).send({ error: 'NOT_FOUND', message: 'Không tìm thấy sản phẩm.' });

    const comboItems = ctx.db
      .prepare(
        `SELECT ci.*, p.sku, p.name, p.unit, p.retail_price, p.cost_price
         FROM product_combo_items ci
         JOIN products p ON p.id = ci.component_product_id
         WHERE ci.combo_product_id = ?`
      )
      .all(id);

    const accessories = ctx.db
      .prepare(
        `SELECT pa.*, p.sku, p.name, p.unit, p.retail_price,
                COALESCE((SELECT SUM(MAX(0, ib.qty_sellable - ib.qty_reserved)) FROM inventory_balances ib WHERE ib.product_id = p.id), 0) as available_qty
         FROM product_accessories pa
         JOIN products p ON p.id = pa.accessory_product_id
         WHERE pa.product_id = ?`
      )
      .all(id);

    const balances = ctx.db
      .prepare(
        `SELECT ib.*, w.code as warehouse_code, w.name as warehouse_name, w.type as warehouse_type
         FROM inventory_balances ib
         JOIN warehouses w ON w.id = ib.warehouse_id
         WHERE ib.product_id = ?`
      )
      .all(id);

    const serials = ctx.db
      .prepare('SELECT * FROM product_serials WHERE product_id = ? ORDER BY id DESC LIMIT 100')
      .all(id);

    const canSeeCost = req.authUser!.permissions.includes(PERMISSIONS.VIEW_COST_PRICE);
    if (!canSeeCost) {
      delete prod.cost_price;
      delete prod.purchase_price;
    }

    return {
      ...prod,
      spec: JSON.parse(String(prod.spec_json || '{}')),
      comboItems,
      accessories,
      balances,
      serials,
    };
  });

  const productSchema = z.object({
    sku: z.string().min(1),
    barcode: z.string().optional().nullable(),
    manufacturer_code: z.string().optional(),
    name: z.string().min(1),
    category_id: z.number().int().positive().optional().nullable(),
    brand_id: z.number().int().positive().optional().nullable(),
    supplier_id: z.number().int().positive().optional().nullable(),
    product_type: z.enum(['standard', 'variant', 'combo_bundled', 'combo_assembled', 'service']).default('standard'),
    parent_product_id: z.number().int().positive().optional().nullable(),
    color: z.string().optional(),
    material: z.string().optional(),
    dimensions: z.string().optional(),
    unit: z.string().default('Cái'),
    spec: z.record(z.unknown()).optional(),
    tech_drawing_url: z.string().optional(),
    guide_url: z.string().optional(),
    replacement_sku: z.string().optional(),
    image_path: z.string().optional(),
    purchase_price: z.number().min(0).default(0),
    cost_price: z.number().min(0).default(0),
    retail_price: z.number().min(0).default(0),
    floor_price: z.number().min(0).default(0),
    min_stock: z.number().int().min(0).default(0),
    target_stock: z.number().int().min(0).default(0),
    default_location_code: z.string().optional(),
    warranty_months: z.number().int().min(0).default(24),
    track_serial: z.number().int().min(0).max(1).default(0),
    is_active: z.number().int().min(0).max(1).default(1),
    notes: z.string().optional(),
    initial_stock: z.number().int().min(0).optional(),
    initial_warehouse_id: z.number().int().positive().optional(),
    combo_items: z
      .array(
        z.object({
          component_product_id: z.number().int().positive(),
          quantity: z.number().int().positive(),
          is_included_in_box: z.number().int().min(0).max(1).default(1),
        })
      )
      .optional(),
    accessories: z
      .array(
        z.object({
          accessory_product_id: z.number().int().positive(),
          relation_type: z.enum(['included', 'recommended', 'compatible']).default('recommended'),
          default_qty: z.number().int().positive().default(1),
          note: z.string().optional(),
        })
      )
      .optional(),
  });

  app.post('/api/products', { preHandler: ctx.requirePermission(PERMISSIONS.PRODUCTS_MANAGE) }, async (req) => {
    const body = productSchema.parse(req.body);
    const tx = ctx.db.transaction(() => {
      const unsigned = removeVietnameseTones(
        `${body.name} ${body.sku} ${body.manufacturer_code ?? ''} ${body.color ?? ''} ${body.dimensions ?? ''}`
      );
      const res = ctx.db
        .prepare(
          `INSERT INTO products (
            sku, barcode, manufacturer_code, name, name_unsigned, category_id, brand_id, supplier_id,
            product_type, parent_product_id, color, material, dimensions, unit, spec_json,
            tech_drawing_url, guide_url, replacement_sku, image_path,
            purchase_price, cost_price, retail_price, floor_price, min_stock, target_stock,
            default_location_code, warranty_months, track_serial, is_active, notes
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
        )
        .run(
          body.sku.trim(),
          body.barcode?.trim() || null,
          body.manufacturer_code ?? '',
          body.name.trim(),
          unsigned,
          body.category_id ?? null,
          body.brand_id ?? null,
          body.supplier_id ?? null,
          body.product_type,
          body.parent_product_id ?? null,
          body.color ?? '',
          body.material ?? '',
          body.dimensions ?? '',
          body.unit,
          JSON.stringify(body.spec ?? {}),
          body.tech_drawing_url ?? '',
          body.guide_url ?? '',
          body.replacement_sku ?? '',
          body.image_path ?? '',
          toIntVND(body.purchase_price),
          toIntVND(body.cost_price || body.purchase_price),
          toIntVND(body.retail_price),
          toIntVND(body.floor_price),
          body.min_stock,
          body.target_stock,
          body.default_location_code ?? '',
          body.warranty_months,
          body.track_serial,
          body.is_active,
          body.notes ?? ''
        );
      const productId = Number(res.lastInsertRowid);

      if (body.combo_items && body.combo_items.length > 0) {
        const ins = ctx.db.prepare(
          'INSERT INTO product_combo_items (combo_product_id, component_product_id, quantity, is_included_in_box) VALUES (?, ?, ?, ?)'
        );
        for (const ci of body.combo_items) {
          ins.run(productId, ci.component_product_id, ci.quantity, ci.is_included_in_box);
        }
      }

      if (body.accessories && body.accessories.length > 0) {
        const insAcc = ctx.db.prepare(
          'INSERT INTO product_accessories (product_id, accessory_product_id, relation_type, default_qty, note) VALUES (?, ?, ?, ?, ?)'
        );
        for (const acc of body.accessories) {
          insAcc.run(productId, acc.accessory_product_id, acc.relation_type, acc.default_qty, acc.note ?? '');
        }
      }

      if (body.initial_stock && body.initial_stock > 0 && body.product_type !== 'combo_assembled' && body.product_type !== 'service') {
        const whId =
          body.initial_warehouse_id ||
          ((ctx.db.prepare('SELECT id FROM warehouses WHERE is_default = 1 LIMIT 1').get() as { id: number } | undefined)?.id ?? 1);
        mutateStock(ctx.db, {
          productId,
          warehouseId: whId,
          bucket: 'sellable',
          qtyDelta: body.initial_stock,
          voucherType: 'initial_import',
          voucherCode: `NK-KHOITAO-${productId}`,
          unitCost: toIntVND(body.cost_price || body.purchase_price),
          reason: 'Khai báo tồn kho ban đầu khi tạo sản phẩm',
          createdBy: req.authUser!.id,
        });
      }

      ctx.writeAuditLog({
        userId: req.authUser!.id,
        userName: req.authUser!.full_name,
        action: 'CREATE_PRODUCT',
        entityType: 'product',
        entityId: body.sku,
        after: { id: productId, name: body.name, retail_price: body.retail_price },
      });

      return ctx.db.prepare('SELECT * FROM products WHERE id = ?').get(productId);
    });
    return tx();
  });

  app.put('/api/products/:id', { preHandler: ctx.requirePermission(PERMISSIONS.PRODUCTS_MANAGE) }, async (req) => {
    const id = Number((req.params as { id: string }).id);
    const body = productSchema.partial().parse(req.body);
    const existing = ctx.db.prepare('SELECT * FROM products WHERE id = ?').get(id) as Record<string, unknown> | undefined;
    if (!existing) throw new Error('Không tìm thấy sản phẩm.');

    const tx = ctx.db.transaction(() => {
      const nextName = body.name ?? String(existing.name);
      const nextSku = body.sku ?? String(existing.sku);
      const nextMfg = body.manufacturer_code ?? String(existing.manufacturer_code ?? '');
      const nextColor = body.color ?? String(existing.color ?? '');
      const nextDim = body.dimensions ?? String(existing.dimensions ?? '');
      const unsigned = removeVietnameseTones(`${nextName} ${nextSku} ${nextMfg} ${nextColor} ${nextDim}`);

      ctx.db
        .prepare(
          `UPDATE products SET
            sku = ?, barcode = ?, manufacturer_code = ?, name = ?, name_unsigned = ?,
            category_id = ?, brand_id = ?, supplier_id = ?, product_type = ?,
            color = ?, material = ?, dimensions = ?, unit = ?, spec_json = ?,
            tech_drawing_url = ?, guide_url = ?, replacement_sku = ?, image_path = ?,
            purchase_price = ?, cost_price = ?, retail_price = ?, floor_price = ?,
            min_stock = ?, target_stock = ?, default_location_code = ?, warranty_months = ?,
            track_serial = ?, is_active = ?, notes = ?, updated_at = datetime('now', 'localtime')
           WHERE id = ?`
        )
        .run(
          nextSku,
          body.barcode !== undefined ? body.barcode : existing.barcode,
          nextMfg,
          nextName,
          unsigned,
          body.category_id !== undefined ? body.category_id : existing.category_id,
          body.brand_id !== undefined ? body.brand_id : existing.brand_id,
          body.supplier_id !== undefined ? body.supplier_id : existing.supplier_id,
          body.product_type ?? existing.product_type,
          nextColor,
          body.material ?? existing.material,
          nextDim,
          body.unit ?? existing.unit,
          body.spec !== undefined ? JSON.stringify(body.spec) : existing.spec_json,
          body.tech_drawing_url ?? existing.tech_drawing_url,
          body.guide_url ?? existing.guide_url,
          body.replacement_sku ?? existing.replacement_sku,
          body.image_path ?? existing.image_path,
          body.purchase_price !== undefined ? toIntVND(body.purchase_price) : existing.purchase_price,
          body.cost_price !== undefined ? toIntVND(body.cost_price) : existing.cost_price,
          body.retail_price !== undefined ? toIntVND(body.retail_price) : existing.retail_price,
          body.floor_price !== undefined ? toIntVND(body.floor_price) : existing.floor_price,
          body.min_stock ?? existing.min_stock,
          body.target_stock ?? existing.target_stock,
          body.default_location_code ?? existing.default_location_code,
          body.warranty_months ?? existing.warranty_months,
          body.track_serial ?? existing.track_serial,
          body.is_active ?? existing.is_active,
          body.notes ?? existing.notes,
          id
        );

      if (body.combo_items !== undefined) {
        ctx.db.prepare('DELETE FROM product_combo_items WHERE combo_product_id = ?').run(id);
        const ins = ctx.db.prepare(
          'INSERT INTO product_combo_items (combo_product_id, component_product_id, quantity, is_included_in_box) VALUES (?, ?, ?, ?)'
        );
        for (const ci of body.combo_items) {
          ins.run(id, ci.component_product_id, ci.quantity, ci.is_included_in_box);
        }
      }

      if (body.accessories !== undefined) {
        ctx.db.prepare('DELETE FROM product_accessories WHERE product_id = ?').run(id);
        const insAcc = ctx.db.prepare(
          'INSERT INTO product_accessories (product_id, accessory_product_id, relation_type, default_qty, note) VALUES (?, ?, ?, ?, ?)'
        );
        for (const acc of body.accessories) {
          insAcc.run(id, acc.accessory_product_id, acc.relation_type, acc.default_qty, acc.note ?? '');
        }
      }

      ctx.writeAuditLog({
        userId: req.authUser!.id,
        userName: req.authUser!.full_name,
        action: 'UPDATE_PRODUCT',
        entityType: 'product',
        entityId: nextSku,
        before: { retail_price: existing.retail_price, floor_price: existing.floor_price, cost_price: existing.cost_price },
        after: { retail_price: body.retail_price ?? existing.retail_price, floor_price: body.floor_price ?? existing.floor_price },
      });

      return ctx.db.prepare('SELECT * FROM products WHERE id = ?').get(id);
    });
    return tx();
  });

  // Duplicate product
  app.post('/api/products/:id/duplicate', { preHandler: ctx.requirePermission(PERMISSIONS.PRODUCTS_MANAGE) }, async (req) => {
    const id = Number((req.params as { id: string }).id);
    const src = ctx.db.prepare('SELECT * FROM products WHERE id = ?').get(id) as Record<string, unknown> | undefined;
    if (!src) throw new Error('Không tìm thấy sản phẩm gốc.');
    const newSku = `${src.sku}-COPY-${Date.now().toString().slice(-4)}`;
    const newName = `${src.name} (Bản sao)`;
    const res = ctx.db
      .prepare(
        `INSERT INTO products (
          sku, barcode, manufacturer_code, name, name_unsigned, category_id, brand_id, supplier_id,
          product_type, color, material, dimensions, unit, spec_json,
          tech_drawing_url, guide_url, replacement_sku, image_path,
          purchase_price, cost_price, retail_price, floor_price, min_stock, target_stock,
          default_location_code, warranty_months, track_serial, is_active, notes
        ) VALUES (?, NULL, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?)`
      )
      .run(
        newSku,
        src.manufacturer_code,
        newName,
        removeVietnameseTones(`${newName} ${newSku}`),
        src.category_id,
        src.brand_id,
        src.supplier_id,
        src.product_type,
        src.color,
        src.material,
        src.dimensions,
        src.unit,
        src.spec_json,
        src.tech_drawing_url,
        src.guide_url,
        src.replacement_sku,
        src.image_path,
        src.purchase_price,
        src.cost_price,
        src.retail_price,
        src.floor_price,
        src.min_stock,
        src.target_stock,
        src.default_location_code,
        src.warranty_months,
        src.track_serial,
        src.notes
      );
    return ctx.db.prepare('SELECT * FROM products WHERE id = ?').get(Number(res.lastInsertRowid));
  });

  // Bulk edit products
  app.put('/api/products/bulk-edit', { preHandler: ctx.requirePermission(PERMISSIONS.PRODUCTS_MANAGE) }, async (req) => {
    const body = z
      .object({
        productIds: z.array(z.number().int().positive()).min(1),
        patch: z.object({
          category_id: z.number().int().positive().optional(),
          brand_id: z.number().int().positive().optional(),
          warranty_months: z.number().int().min(0).optional(),
          min_stock: z.number().int().min(0).optional(),
          target_stock: z.number().int().min(0).optional(),
          is_active: z.number().int().min(0).max(1).optional(),
        }),
      })
      .parse(req.body);

    const sets: string[] = ["updated_at = datetime('now', 'localtime')"];
    const args: unknown[] = [];
    for (const [k, v] of Object.entries(body.patch)) {
      if (v !== undefined) {
        sets.push(`${k} = ?`);
        args.push(v);
      }
    }
    if (sets.length === 1) return { updated: 0 };

    const placeholders = body.productIds.map(() => '?').join(',');
    const res = ctx.db
      .prepare(`UPDATE products SET ${sets.join(', ')} WHERE id IN (${placeholders})`)
      .run(...args, ...body.productIds);

    ctx.writeAuditLog({
      userId: req.authUser!.id,
      userName: req.authUser!.full_name,
      action: 'BULK_EDIT_PRODUCTS',
      entityType: 'product',
      after: { count: res.changes, patch: body.patch },
    });
    return { updated: res.changes };
  });

  // Excel Template Download
  app.get('/api/products/template', async (_req, reply) => {
    const rows = [
      {
        SKU: 'BC-TOTO-001',
        MaVach: '8936001123456',
        MaHang: 'MS885DT8',
        TenSanPham: 'Bồn cầu 1 khối TOTO MS885DT8',
        DanhMuc: 'Bồn cầu',
        ThuongHieu: 'TOTO',
        DonViTinh: 'Cái',
        MauSac: 'Trắng sứ',
        KichThuoc: '701x387x645mm',
        GiaVon: 2400000,
        GiaBanLe: 3200000,
        GiaSan: 2800000,
        TonDauKy: 10,
        DinhMucToiThieu: 3,
        ViTriKho: 'SR-A01-K01-O01',
        BaoHanhThang: 24,
      },
    ];
    const ws = XLSX.utils.json_to_sheet(rows);
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, 'SanPham');
    const buf = XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' });
    reply.header('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    reply.header('Content-Disposition', 'attachment; filename="SmartPOS-Mau-Nhap-San-Pham.xlsx"');
    return reply.send(buf);
  });

  // Excel Export
  app.get('/api/products/export', { preHandler: ctx.requirePermission(PERMISSIONS.PRODUCTS_IMPORT_EXPORT) }, async (req, reply) => {
    const canSeeCost = req.authUser!.permissions.includes(PERMISSIONS.VIEW_COST_PRICE);
    const rows = ctx.db
      .prepare(
        `SELECT p.sku as SKU, p.barcode as MaVach, p.manufacturer_code as MaHang, p.name as TenSanPham,
                c.name as DanhMuc, b.name as ThuongHieu, p.unit as DonViTinh, p.color as MauSac,
                p.dimensions as KichThuoc, p.cost_price as GiaVon, p.retail_price as GiaBanLe,
                p.floor_price as GiaSan, p.min_stock as DinhMucToiThieu, p.default_location_code as ViTriKho,
                p.warranty_months as BaoHanhThang,
                COALESCE((SELECT SUM(ib.qty_sellable) FROM inventory_balances ib WHERE ib.product_id = p.id), 0) as TonDatChuan
         FROM products p
         LEFT JOIN categories c ON c.id = p.category_id
         LEFT JOIN brands b ON b.id = p.brand_id
         ORDER BY p.sku ASC`
      )
      .all() as Array<Record<string, unknown>>;

    const clean = rows.map((r) => {
      if (!canSeeCost) {
        const copy = { ...r };
        delete copy.GiaVon;
        return copy;
      }
      return r;
    });

    const ws = XLSX.utils.json_to_sheet(clean);
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, 'HangHoa');
    const buf = XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' });

    ctx.writeAuditLog({
      userId: req.authUser!.id,
      userName: req.authUser!.full_name,
      action: 'EXPORT_PRODUCTS_EXCEL',
      entityType: 'product',
      after: { rows: clean.length },
    });

    reply.header('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    reply.header('Content-Disposition', 'attachment; filename="SmartPOS-Danh-Sach-San-Pham.xlsx"');
    return reply.send(buf);
  });

  // Excel Import Preview (detects duplicate SKUs, missing cost, invalid units, reconciles totals!)
  app.post('/api/products/import/preview', { preHandler: ctx.requirePermission(PERMISSIONS.PRODUCTS_IMPORT_EXPORT) }, async (req) => {
    const body = z
      .object({
        rows: z.array(z.record(z.unknown())),
      })
      .parse(req.body);

    const existingSkus = new Set<string>(
      (ctx.db.prepare('SELECT sku FROM products').all() as Array<{ sku: string }>).map((r) => r.sku.toUpperCase())
    );
    const seenInFile = new Set<string>();

    let totalQty = 0;
    let totalInventoryValue = 0;
    let errorCount = 0;
    let warningCount = 0;

    const preview = body.rows.map((raw, idx) => {
      const sku = String(raw.SKU ?? raw.sku ?? '').trim();
      const name = String(raw.TenSanPham ?? raw.name ?? '').trim();
      const unit = String(raw.DonViTinh ?? raw.unit ?? 'Cái').trim();
      const cost = toIntVND(raw.GiaVon as number | string);
      const retail = toIntVND(raw.GiaBanLe as number | string);
      const floor = toIntVND(raw.GiaSan as number | string);
      const qty = Math.max(0, Math.round(Number(raw.TonDauKy ?? raw.initial_stock ?? 0) || 0));

      const errors: string[] = [];
      const warnings: string[] = [];

      if (!sku) errors.push('Thiếu mã SKU');
      if (!name) errors.push('Thiếu tên sản phẩm');
      if (!unit) errors.push('Thiếu đơn vị tính');
      if (sku && seenInFile.has(sku.toUpperCase())) errors.push(`Trùng mã SKU trong file (${sku})`);
      if (sku && existingSkus.has(sku.toUpperCase())) errors.push(`Mã SKU đã tồn tại trong hệ thống (${sku})`);
      if (sku) seenInFile.add(sku.toUpperCase());

      if (cost <= 0) warnings.push('Chưa có giá vốn (= 0)');
      if (retail <= 0) warnings.push('Chưa có giá bán lẻ (= 0)');
      if (floor > retail && retail > 0) warnings.push('Giá sàn cao hơn giá bán lẻ');

      if (errors.length > 0) errorCount += 1;
      if (warnings.length > 0) warningCount += 1;
      if (errors.length === 0) {
        totalQty += qty;
        totalInventoryValue += qty * cost;
      }

      return {
        rowNumber: idx + 2,
        sku,
        barcode: String(raw.MaVach ?? raw.barcode ?? '').trim(),
        manufacturer_code: String(raw.MaHang ?? raw.manufacturer_code ?? '').trim(),
        name,
        category: String(raw.DanhMuc ?? raw.category ?? '').trim(),
        brand: String(raw.ThuongHieu ?? raw.brand ?? '').trim(),
        unit: unit || 'Cái',
        color: String(raw.MauSac ?? raw.color ?? '').trim(),
        dimensions: String(raw.KichThuoc ?? raw.dimensions ?? '').trim(),
        cost_price: cost,
        retail_price: retail,
        floor_price: floor,
        initial_stock: qty,
        min_stock: Math.max(0, Math.round(Number(raw.DinhMucToiThieu ?? 0) || 0)),
        location_code: String(raw.ViTriKho ?? '').trim(),
        warranty_months: Math.max(0, Math.round(Number(raw.BaoHanhThang ?? 24) || 24)),
        errors,
        warnings,
      };
    });

    return {
      rows: preview,
      summary: {
        totalRows: preview.length,
        validRows: preview.length - errorCount,
        errorCount,
        warningCount,
        totalQty,
        totalInventoryValue,
      },
    };
  });

  app.post('/api/products/import/commit', { preHandler: ctx.requirePermission(PERMISSIONS.PRODUCTS_IMPORT_EXPORT) }, async (req) => {
    const body = z
      .object({
        warehouseId: z.number().int().positive(),
        skipInvalid: z.boolean().default(true),
        rows: z.array(
          z.object({
            sku: z.string().min(1),
            barcode: z.string().optional(),
            manufacturer_code: z.string().optional(),
            name: z.string().min(1),
            category: z.string().optional(),
            brand: z.string().optional(),
            unit: z.string().default('Cái'),
            color: z.string().optional(),
            dimensions: z.string().optional(),
            cost_price: z.number().min(0).default(0),
            retail_price: z.number().min(0).default(0),
            floor_price: z.number().min(0).default(0),
            initial_stock: z.number().int().min(0).default(0),
            min_stock: z.number().int().min(0).default(0),
            location_code: z.string().optional(),
            warranty_months: z.number().int().min(0).default(24),
          })
        ),
      })
      .parse(req.body);

    const tx = ctx.db.transaction(() => {
      let imported = 0;
      const skipped: Array<{ sku: string; reason: string }> = [];

      const findCat = ctx.db.prepare('SELECT id FROM categories WHERE LOWER(name) = LOWER(?) OR LOWER(code) = LOWER(?)');
      const findBrand = ctx.db.prepare('SELECT id FROM brands WHERE LOWER(name) = LOWER(?) OR LOWER(code) = LOWER(?)');
      const checkSku = ctx.db.prepare('SELECT id FROM products WHERE LOWER(sku) = LOWER(?)');

      for (const r of body.rows) {
        if (checkSku.get(r.sku.trim())) {
          if (body.skipInvalid) {
            skipped.push({ sku: r.sku, reason: 'Trùng mã SKU đã tồn tại' });
            continue;
          }
          throw new Error(`Mã SKU "${r.sku}" đã tồn tại trong hệ thống.`);
        }

        let categoryId: number | null = null;
        if (r.category) {
          const c = findCat.get(r.category, r.category) as { id: number } | undefined;
          categoryId = c?.id ?? null;
        }
        let brandId: number | null = null;
        if (r.brand) {
          const b = findBrand.get(r.brand, r.brand) as { id: number } | undefined;
          if (b) {
            brandId = b.id;
          } else {
            const bCode = removeVietnameseTones(r.brand).replace(/[^a-z0-9]/g, '').toUpperCase().slice(0, 12) || `BR${Date.now()}`;
            brandId = Number(
              ctx.db.prepare('INSERT OR IGNORE INTO brands (code, name) VALUES (?, ?)').run(bCode, r.brand).lastInsertRowid
            );
            if (!brandId) {
              brandId = (ctx.db.prepare('SELECT id FROM brands WHERE code = ?').get(bCode) as { id: number }).id;
            }
          }
        }

        const unsigned = removeVietnameseTones(`${r.name} ${r.sku} ${r.manufacturer_code ?? ''} ${r.color ?? ''}`);
        const ins = ctx.db
          .prepare(
            `INSERT INTO products (
              sku, barcode, manufacturer_code, name, name_unsigned, category_id, brand_id,
              color, dimensions, unit, purchase_price, cost_price, retail_price, floor_price,
              min_stock, default_location_code, warranty_months
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
          )
          .run(
            r.sku.trim(),
            r.barcode?.trim() || null,
            r.manufacturer_code ?? '',
            r.name.trim(),
            unsigned,
            categoryId,
            brandId,
            r.color ?? '',
            r.dimensions ?? '',
            r.unit || 'Cái',
            toIntVND(r.cost_price),
            toIntVND(r.cost_price),
            toIntVND(r.retail_price),
            toIntVND(r.floor_price),
            r.min_stock,
            r.location_code ?? '',
            r.warranty_months
          );
        const productId = Number(ins.lastInsertRowid);

        if (r.initial_stock > 0) {
          mutateStock(ctx.db, {
            productId,
            warehouseId: body.warehouseId,
            bucket: 'sellable',
            qtyDelta: r.initial_stock,
            voucherType: 'initial_import',
            voucherCode: `EXCEL-${Date.now()}`,
            unitCost: toIntVND(r.cost_price),
            reason: 'Nhập tồn đầu kỳ từ Excel',
            createdBy: req.authUser!.id,
          });
        }
        imported += 1;
      }

      ctx.writeAuditLog({
        userId: req.authUser!.id,
        userName: req.authUser!.full_name,
        action: 'IMPORT_PRODUCTS_EXCEL',
        entityType: 'product',
        after: { imported, skippedCount: skipped.length },
      });

      return { imported, skipped };
    });

    return tx();
  });

  // ==========================================================
  // PRICING ENGINE ROUTES
  // ==========================================================
  app.get('/api/price-lists', { preHandler: ctx.requireAuth }, async () => {
    return ctx.db
      .prepare(
        `SELECT pl.*, (SELECT COUNT(*) FROM price_list_items pli WHERE pli.price_list_id = pl.id) as item_count
         FROM price_lists pl ORDER BY pl.priority ASC, pl.id ASC`
      )
      .all();
  });

  app.post('/api/price-lists', { preHandler: ctx.requirePermission(PERMISSIONS.PRICING_MANAGE) }, async (req) => {
    const body = z
      .object({
        code: z.string().min(1),
        name: z.string().min(1),
        type: z.string().default('retail'),
        customer_group: z.string().nullable().optional(),
        priority: z.number().int().default(50),
        allow_stacking: z.number().int().min(0).max(1).default(0),
        effective_from: z.string().nullable().optional(),
        effective_to: z.string().nullable().optional(),
        notes: z.string().optional(),
      })
      .parse(req.body);
    const res = ctx.db
      .prepare(
        `INSERT INTO price_lists (code, name, type, customer_group, priority, allow_stacking, effective_from, effective_to, notes)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        body.code.trim().toUpperCase(),
        body.name.trim(),
        body.type,
        body.customer_group ?? null,
        body.priority,
        body.allow_stacking,
        body.effective_from ?? null,
        body.effective_to ?? null,
        body.notes ?? ''
      );
    return { id: Number(res.lastInsertRowid) };
  });

  app.get('/api/price-lists/:id/items', { preHandler: ctx.requirePermission(PERMISSIONS.PRICING_VIEW) }, async (req) => {
    const id = Number((req.params as { id: string }).id);
    const canSeeCost = req.authUser!.permissions.includes(PERMISSIONS.VIEW_COST_PRICE);
    const rows = ctx.db
      .prepare(
        `SELECT p.id as product_id, p.sku, p.name, p.unit, p.cost_price, p.retail_price, p.floor_price,
                COALESCE(pli.price, p.retail_price) as list_price,
                CASE WHEN pli.id IS NOT NULL THEN 1 ELSE 0 END as has_custom_price,
                pli.effective_from, pli.effective_to, b.name as brand_name, c.name as category_name
         FROM products p
         LEFT JOIN price_list_items pli ON pli.product_id = p.id AND pli.price_list_id = ?
         LEFT JOIN brands b ON b.id = p.brand_id
         LEFT JOIN categories c ON c.id = p.category_id
         WHERE p.is_active = 1
         ORDER BY p.sku ASC LIMIT 500`
      )
      .all(id) as Array<Record<string, unknown>>;

    return rows.map((r) => {
      const m = calculatePricingMetrics(Number(r.cost_price), Number(r.list_price));
      const item: Record<string, unknown> = {
        ...r,
        profit: canSeeCost ? m.profit : undefined,
        markup_percent: canSeeCost ? m.markupPercent : undefined,
        gross_margin_percent: canSeeCost ? m.grossMarginPercent : undefined,
      };
      if (!canSeeCost) delete item.cost_price;
      return item;
    });
  });

  app.put('/api/price-lists/:id/items', { preHandler: ctx.requirePermission(PERMISSIONS.PRICING_MANAGE) }, async (req) => {
    const priceListId = Number((req.params as { id: string }).id);
    const body = z
      .object({
        items: z.array(
          z.object({
            product_id: z.number().int().positive(),
            price: z.number().min(0),
            effective_from: z.string().nullable().optional(),
            effective_to: z.string().nullable().optional(),
          })
        ),
        reason: z.string().optional(),
      })
      .parse(req.body);

    const batchId = `PRICE-${Date.now()}`;
    const tx = ctx.db.transaction(() => {
      for (const item of body.items) {
        const prev = ctx.db
          .prepare('SELECT price FROM price_list_items WHERE price_list_id = ? AND product_id = ?')
          .get(priceListId, item.product_id) as { price: number } | undefined;
        const prod = ctx.db.prepare('SELECT retail_price FROM products WHERE id = ?').get(item.product_id) as {
          retail_price: number;
        };
        const oldPrice = prev?.price ?? prod.retail_price;
        const newPrice = toIntVND(item.price);

        ctx.db
          .prepare(
            `INSERT INTO price_list_items (price_list_id, product_id, price, effective_from, effective_to, updated_by, updated_at)
             VALUES (?, ?, ?, ?, ?, ?, datetime('now', 'localtime'))
             ON CONFLICT(price_list_id, product_id) DO UPDATE SET
               price = excluded.price, effective_from = excluded.effective_from,
               effective_to = excluded.effective_to, updated_by = excluded.updated_by,
               updated_at = excluded.updated_at`
          )
          .run(priceListId, item.product_id, newPrice, item.effective_from ?? null, item.effective_to ?? null, req.authUser!.id);

        ctx.db
          .prepare(
            `INSERT INTO price_change_history (batch_id, price_list_id, product_id, old_price, new_price, reason, effective_at, changed_by)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
          )
          .run(batchId, priceListId, item.product_id, oldPrice, newPrice, body.reason ?? 'Cập nhật thủ công', item.effective_from ?? null, req.authUser!.id);
      }

      ctx.db
        .prepare("UPDATE price_lists SET version = version + 1, updated_at = datetime('now', 'localtime') WHERE id = ?")
        .run(priceListId);

      ctx.writeAuditLog({
        userId: req.authUser!.id,
        userName: req.authUser!.full_name,
        action: 'UPDATE_PRICE_LIST',
        entityType: 'price_list',
        entityId: priceListId,
        after: { batchId, count: body.items.length },
        reason: body.reason,
      });
    });
    tx();
    return { ok: true, batchId };
  });

  app.post('/api/pricing/resolve', { preHandler: ctx.requireAuth }, async (req) => {
    const body = z
      .object({
        productIds: z.array(z.number().int().positive()),
        priceListId: z.number().int().positive().nullable().optional(),
        customerId: z.number().int().positive().nullable().optional(),
        projectId: z.number().int().positive().nullable().optional(),
      })
      .parse(req.body);
    return body.productIds.map((pid) =>
      resolveProductPrice(ctx.db, pid, {
        priceListId: body.priceListId,
        customerId: body.customerId,
        projectId: body.projectId,
      })
    );
  });

  app.post('/api/pricing/bulk-preview', { preHandler: ctx.requirePermission(PERMISSIONS.PRICING_MANAGE) }, async (req) => {
    const body = z
      .object({
        priceListId: z.union([z.number().int().positive(), z.literal('retail')]),
        categoryId: z.number().int().positive().optional(),
        brandId: z.number().int().positive().optional(),
        productIds: z.array(z.number().int().positive()).optional(),
        mode: z.enum(['percent', 'fixed_amount']),
        value: z.number(),
        roundingStep: z.number().int().min(1).default(1000),
      })
      .parse(req.body);
    return previewBulkPriceUpdate(ctx.db, body);
  });

  app.post('/api/pricing/bulk-apply', { preHandler: ctx.requirePermission(PERMISSIONS.PRICING_MANAGE) }, async (req) => {
    const body = z
      .object({
        priceListId: z.union([z.number().int().positive(), z.literal('retail')]),
        items: z.array(
          z.object({
            product_id: z.number().int().positive(),
            old_price: z.number().min(0),
            new_price: z.number().min(0),
          })
        ),
        effectiveFrom: z.string().nullable().optional(),
        reason: z.string().min(1),
      })
      .parse(req.body);

    const batchId = `BULK-${Date.now()}`;
    const tx = ctx.db.transaction(() => {
      for (const item of body.items) {
        const newPrice = toIntVND(item.new_price);
        if (body.priceListId === 'retail') {
          ctx.db
            .prepare("UPDATE products SET retail_price = ?, updated_at = datetime('now', 'localtime') WHERE id = ?")
            .run(newPrice, item.product_id);
        } else {
          ctx.db
            .prepare(
              `INSERT INTO price_list_items (price_list_id, product_id, price, effective_from, updated_by, updated_at)
               VALUES (?, ?, ?, ?, ?, datetime('now', 'localtime'))
               ON CONFLICT(price_list_id, product_id) DO UPDATE SET
                 price = excluded.price, effective_from = excluded.effective_from,
                 updated_by = excluded.updated_by, updated_at = excluded.updated_at`
            )
            .run(body.priceListId, item.product_id, newPrice, body.effectiveFrom ?? null, req.authUser!.id);
        }

        ctx.db
          .prepare(
            `INSERT INTO price_change_history (batch_id, price_list_id, product_id, old_price, new_price, reason, effective_at, changed_by)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
          )
          .run(
            batchId,
            body.priceListId === 'retail' ? null : body.priceListId,
            item.product_id,
            toIntVND(item.old_price),
            newPrice,
            body.reason,
            body.effectiveFrom ?? null,
            req.authUser!.id
          );
      }

      if (body.priceListId !== 'retail') {
        ctx.db
          .prepare("UPDATE price_lists SET version = version + 1, updated_at = datetime('now', 'localtime') WHERE id = ?")
          .run(body.priceListId);
      }

      ctx.writeAuditLog({
        userId: req.authUser!.id,
        userName: req.authUser!.full_name,
        action: 'BULK_PRICE_UPDATE',
        entityType: 'price_list',
        entityId: String(body.priceListId),
        after: { batchId, count: body.items.length, effectiveFrom: body.effectiveFrom },
        reason: body.reason,
      });
    });
    tx();
    return { ok: true, batchId, updated: body.items.length };
  });

  app.get('/api/pricing/history', { preHandler: ctx.requirePermission(PERMISSIONS.PRICING_VIEW) }, async () => {
    return ctx.db
      .prepare(
        `SELECT h.batch_id, h.price_list_id, pl.name as price_list_name, h.reason, h.effective_at,
                u.full_name as changed_by_name, COUNT(*) as product_count, MIN(h.created_at) as created_at
         FROM price_change_history h
         LEFT JOIN price_lists pl ON pl.id = h.price_list_id
         LEFT JOIN users u ON u.id = h.changed_by
         GROUP BY h.batch_id
         ORDER BY MAX(h.id) DESC LIMIT 100`
      )
      .all();
  });

  // Restore / rollback a previous price batch!
  app.post('/api/pricing/rollback/:batchId', { preHandler: ctx.requirePermission(PERMISSIONS.PRICING_MANAGE) }, async (req) => {
    const batchId = (req.params as { batchId: string }).batchId;
    const rows = ctx.db
      .prepare('SELECT * FROM price_change_history WHERE batch_id = ?')
      .all(batchId) as Array<{
      price_list_id: number | null;
      product_id: number;
      old_price: number;
      new_price: number;
    }>;
    if (rows.length === 0) throw new Error('Không tìm thấy lịch sử đợt cập nhật giá.');

    const rollbackBatchId = `ROLLBACK-${Date.now()}`;
    const tx = ctx.db.transaction(() => {
      for (const r of rows) {
        if (r.price_list_id === null) {
          ctx.db
            .prepare("UPDATE products SET retail_price = ?, updated_at = datetime('now', 'localtime') WHERE id = ?")
            .run(r.old_price, r.product_id);
        } else {
          ctx.db
            .prepare(
              `INSERT INTO price_list_items (price_list_id, product_id, price, updated_by, updated_at)
               VALUES (?, ?, ?, ?, datetime('now', 'localtime'))
               ON CONFLICT(price_list_id, product_id) DO UPDATE SET price = excluded.price, updated_by = excluded.updated_by, updated_at = excluded.updated_at`
            )
            .run(r.price_list_id, r.product_id, r.old_price, req.authUser!.id);
        }
        ctx.db
          .prepare(
            `INSERT INTO price_change_history (batch_id, price_list_id, product_id, old_price, new_price, reason, changed_by)
             VALUES (?, ?, ?, ?, ?, ?, ?)`
          )
          .run(rollbackBatchId, r.price_list_id, r.product_id, r.new_price, r.old_price, `Khôi phục từ đợt ${batchId}`, req.authUser!.id);
      }

      ctx.writeAuditLog({
        userId: req.authUser!.id,
        userName: req.authUser!.full_name,
        action: 'ROLLBACK_PRICE_BATCH',
        entityType: 'price_list',
        entityId: batchId,
        after: { rollbackBatchId, restoredCount: rows.length },
      });
    });
    tx();
    return { ok: true, restoredCount: rows.length, rollbackBatchId };
  });

  // Customer-specific product price overrides
  app.get('/api/customers/:id/price-overrides', { preHandler: ctx.requirePermission(PERMISSIONS.PRICING_VIEW) }, async (req) => {
    const customerId = Number((req.params as { id: string }).id);
    return ctx.db
      .prepare(
        `SELECT cpo.*, p.sku, p.name as product_name, p.retail_price, p.floor_price
         FROM customer_price_overrides cpo
         JOIN products p ON p.id = cpo.product_id
         WHERE cpo.customer_id = ?`
      )
      .all(customerId);
  });

  app.post('/api/customers/:id/price-overrides', { preHandler: ctx.requirePermission(PERMISSIONS.PRICING_MANAGE) }, async (req) => {
    const customerId = Number((req.params as { id: string }).id);
    const body = z
      .object({
        product_id: z.number().int().positive(),
        price: z.number().min(0),
        effective_from: z.string().nullable().optional(),
        effective_to: z.string().nullable().optional(),
      })
      .parse(req.body);
    ctx.db
      .prepare(
        `INSERT INTO customer_price_overrides (customer_id, product_id, price, effective_from, effective_to, updated_by, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, datetime('now', 'localtime'))
         ON CONFLICT(customer_id, product_id) DO UPDATE SET price = excluded.price, effective_from = excluded.effective_from, effective_to = excluded.effective_to, updated_by = excluded.updated_by, updated_at = excluded.updated_at`
      )
      .run(customerId, body.product_id, toIntVND(body.price), body.effective_from ?? null, body.effective_to ?? null, req.authUser!.id);
    return { ok: true };
  });

  app.delete('/api/customers/:id/price-overrides/:productId', { preHandler: ctx.requirePermission(PERMISSIONS.PRICING_MANAGE) }, async (req) => {
    const { id, productId } = req.params as { id: string; productId: string };
    ctx.db
      .prepare('DELETE FROM customer_price_overrides WHERE customer_id = ? AND product_id = ?')
      .run(Number(id), Number(productId));
    return { ok: true };
  });

  app.get('/api/products/:id/serials/available', { preHandler: ctx.requireAuth }, async (req) => {
    const productId = Number((req.params as { id: string }).id);
    const warehouseId = (req.query as { warehouseId?: string }).warehouseId;
    if (warehouseId) {
      return ctx.db
        .prepare("SELECT * FROM product_serials WHERE product_id = ? AND warehouse_id = ? AND status = 'in_stock' ORDER BY id ASC")
        .all(productId, Number(warehouseId));
    }
    return ctx.db
      .prepare("SELECT * FROM product_serials WHERE product_id = ? AND status = 'in_stock' ORDER BY id ASC")
      .all(productId);
  });
}
