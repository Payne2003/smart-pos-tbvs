import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { FastifyInstance } from 'fastify';
import { createServer } from '@server/app';
import type { AppContext } from '@server/context';

const SECRET = 'ext-test-secret';

describe('SMART POS — Extended Section 21 Acceptance Scenarios', () => {
  let app: FastifyInstance;
  let ctx: AppContext;
  let tmpDir: string;
  let token: string;

  const h = () => ({ 'x-smartpos-session': SECRET, authorization: `Bearer ${token}` });

  beforeEach(async () => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'smartpos-ext-'));
    process.env.SMARTPOS_DATA_DIR = tmpDir;
    const srv = await createServer({ profileMode: 'production', sessionSecret: SECRET });
    app = srv.app;
    ctx = srv.ctx;

    const setup = await app.inject({
      method: 'POST',
      url: '/api/setup/complete',
      headers: { 'x-smartpos-session': SECRET },
      payload: {
        store_name: 'Showroom Kiểm Thử',
        admin_username: 'owner',
        admin_password: 'password123',
        admin_full_name: 'Chủ Showroom',
        admin_approval_pin: '9999',
      },
    });
    token = setup.json().token as string;
  });

  afterEach(async () => {
    await app.close();
    if (ctx.db.open) ctx.db.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
    delete process.env.SMARTPOS_DATA_DIR;
  });

  it('blocks selling combo when 1 component is short and deducts exact components when sufficient', async () => {
    const pA = (
      await app.inject({
        method: 'POST', url: '/api/products', headers: h(),
        payload: { sku: 'COMP-A', name: 'Bồn cầu', cost_price: 2000000, retail_price: 3000000, initial_stock: 5, initial_warehouse_id: 1 },
      })
    ).json() as { id: number };
    const pB = (
      await app.inject({
        method: 'POST', url: '/api/products', headers: h(),
        payload: { sku: 'COMP-B', name: 'Vòi chậu', cost_price: 500000, retail_price: 900000, initial_stock: 1, initial_warehouse_id: 1 },
      })
    ).json() as { id: number };
    const combo = (
      await app.inject({
        method: 'POST', url: '/api/products', headers: h(),
        payload: {
          sku: 'CB-SHORT', name: 'Combo 2 món', product_type: 'combo_assembled',
          cost_price: 2500000, retail_price: 3800000,
          combo_items: [
            { component_product_id: pA.id, quantity: 1 },
            { component_product_id: pB.id, quantity: 1 },
          ],
        },
      })
    ).json() as { id: number };

    // Attempt selling 2 combos when COMP-B only has 1 => MUST FAIL with INSUFFICIENT_STOCK!
    const failRes = await app.inject({
      method: 'POST', url: '/api/sales/orders', headers: h(),
      payload: {
        docType: 'pos_invoice', warehouseId: 1,
        items: [{ productId: combo.id, qty: 2, unitPrice: 3800000 }],
        cashAmount: 7600000,
      },
    });
    expect(failRes.statusCode).toBe(422);
    expect(failRes.json().error).toBe('INSUFFICIENT_STOCK');

    // Selling 1 combo succeeds and deducts 1 COMP-A and 1 COMP-B (not double-deducted!)
    const okRes = await app.inject({
      method: 'POST', url: '/api/sales/orders', headers: h(),
      payload: {
        docType: 'pos_invoice', warehouseId: 1,
        items: [{ productId: combo.id, qty: 1, unitPrice: 3800000 }],
        cashAmount: 3800000,
      },
    });
    expect(okRes.statusCode).toBe(200);
    const balA = ctx.db.prepare('SELECT qty_sellable FROM inventory_balances WHERE product_id = ? AND warehouse_id = 1').get(pA.id) as { qty_sellable: number };
    const balB = ctx.db.prepare('SELECT qty_sellable FROM inventory_balances WHERE product_id = ? AND warehouse_id = 1').get(pB.id) as { qty_sellable: number };
    expect(balA.qty_sellable).toBe(4);
    expect(balB.qty_sellable).toBe(0);
  });

  it('keeps completed invoice prices immutable when updating price list and supports rollback', async () => {
    const p = (
      await app.inject({
        method: 'POST', url: '/api/products', headers: h(),
        payload: { sku: 'PRICE-01', name: 'Sen tắm', cost_price: 1000000, retail_price: 2000000, initial_stock: 10, initial_warehouse_id: 1 },
      })
    ).json() as { id: number };

    // Sell 1 at 2,000,000
    const sale = (
      await app.inject({
        method: 'POST', url: '/api/sales/orders', headers: h(),
        payload: { docType: 'pos_invoice', warehouseId: 1, items: [{ productId: p.id, qty: 1, unitPrice: 2000000 }], cashAmount: 2000000 },
      })
    ).json().order as { id: number; grand_total: number };
    expect(sale.grand_total).toBe(2000000);

    // Bulk increase retail price by +10% => 2,200,000
    const preview = (
      await app.inject({
        method: 'POST', url: '/api/pricing/bulk-preview', headers: h(),
        payload: { priceListId: 'retail', productIds: [p.id], mode: 'percent', value: 10, roundingStep: 1000 },
      })
    ).json() as Array<{ product_id: number; old_price: number; new_price: number }>;
    expect(preview[0].new_price).toBe(2200000);

    const apply = (
      await app.inject({
        method: 'POST', url: '/api/pricing/bulk-apply', headers: h(),
        payload: { priceListId: 'retail', items: preview, reason: 'Tăng giá hãng' },
      })
    ).json() as { batchId: string };

    // Verify completed invoice still has grand_total = 2,000,000!
    const oldOrder = ctx.db.prepare('SELECT grand_total FROM sales_orders WHERE id = ?').get(sale.id) as { grand_total: number };
    expect(oldOrder.grand_total).toBe(2000000);

    // Rollback batch => product returns to 2,000,000!
    await app.inject({ method: 'POST', url: `/api/pricing/rollback/${apply.batchId}`, headers: h() });
    const prodAfter = ctx.db.prepare('SELECT retail_price FROM products WHERE id = ?').get(p.id) as { retail_price: number };
    expect(prodAfter.retail_price).toBe(2000000);
  });

  it('persists POS draft carts in SQLite for power-loss recovery and handles partial payment + customer debt', async () => {
    const cust = (
      await app.inject({
        method: 'POST', url: '/api/customers', headers: h(),
        payload: { name: 'Chú Bảy Thầu', phone: '0909888777', customer_group: 'contractor', debt_limit: 20000000 },
      })
    ).json() as { id: number };
    const prod = (
      await app.inject({
        method: 'POST', url: '/api/products', headers: h(),
        payload: { sku: 'LAV-01', name: 'Tủ lavabo', cost_price: 2000000, retail_price: 5000000, initial_stock: 5, initial_warehouse_id: 1 },
      })
    ).json() as { id: number };

    // Save draft cart before simulated crash
    await app.inject({
      method: 'POST', url: '/api/pos/drafts', headers: h(),
      payload: {
        id: 'draft-crash-1', label: 'Đơn chú Bảy', customerId: cust.id, customerPhone: '0909888777',
        payload: { items: [{ productId: prod.id, qty: 2 }] },
      },
    });

    // Simulate full restart (reload DB from disk!)
    ctx.reloadDatabase('production');

    // Recover draft by phone
    const drafts = (await app.inject({ method: 'GET', url: '/api/pos/drafts?phone=0909888777', headers: h() })).json() as Array<{ id: string }>;
    expect(drafts.length).toBe(1);
    expect(drafts[0].id).toBe('draft-crash-1');

    // Partial payment: 10M invoice, pay 4M cash, 6M debt
    const saleRes = await app.inject({
      method: 'POST', url: '/api/sales/orders', headers: h(),
      payload: {
        docType: 'pos_invoice', customerId: cust.id, warehouseId: 1,
        items: [{ productId: prod.id, qty: 2, unitPrice: 5000000 }],
        cashAmount: 4000000, dueDate: '2027-02-01',
      },
    });
    expect(saleRes.statusCode).toBe(200);
    expect(saleRes.json().order.debt_amount).toBe(6000000);

    // Reprint MUST NOT create a new order or deduct stock again!
    const mark1 = await app.inject({ method: 'POST', url: `/api/sales/orders/${saleRes.json().order.id}/mark-printed`, headers: h() });
    const mark2 = await app.inject({ method: 'POST', url: `/api/sales/orders/${saleRes.json().order.id}/mark-printed`, headers: h() });
    expect(mark1.json().isReprint).toBe(false);
    expect(mark2.json().isReprint).toBe(true);
    const bal = ctx.db.prepare('SELECT qty_sellable FROM inventory_balances WHERE product_id = ? AND warehouse_id = 1').get(prod.id) as { qty_sellable: number };
    expect(bal.qty_sellable).toBe(3); // 5 - 2 = 3 (untouched by reprint!)
  });

  it('allocates freight cost by value, isolates defective items on goods receipt, and recalculates moving average cost', async () => {
    const sup = (
      await app.inject({
        method: 'POST', url: '/api/suppliers', headers: h(),
        payload: { name: 'NPP TOTO', phone: '028123456' },
      })
    ).json() as { id: number };
    const p = (
      await app.inject({
        method: 'POST', url: '/api/products', headers: h(),
        payload: { sku: 'AVG-01', name: 'Bồn cầu AVG', cost_price: 2000000, retail_price: 3000000, initial_stock: 2, initial_warehouse_id: 1 },
      })
    ).json() as { id: number };

    const po = (
      await app.inject({
        method: 'POST', url: '/api/purchase-orders', headers: h(),
        payload: {
          supplierId: sup.id, warehouseId: 1, autoApprove: true,
          items: [{ productId: p.id, qtyOrdered: 4, unitPrice: 2500000 }],
        },
      })
    ).json() as { id: number };
    const poi = ctx.db.prepare('SELECT id FROM purchase_order_items WHERE purchase_order_id = ?').get(po.id) as { id: number };

    // Receive 3 good + 1 cracked defective + 300,000 freight => landed unit cost = (7,500,000 + 300,000) / 3 = 2,600,000
    // Moving avg = (2 * 2,000,000 + 3 * 2,600,000) / 5 = (4,000,000 + 7,800,000) / 5 = 2,360,000!
    const recv = await app.inject({
      method: 'POST', url: `/api/purchase-orders/${po.id}/receive`, headers: h(),
      payload: {
        freightCost: 300000, paidNow: 0,
        items: [{ purchaseOrderItemId: poi.id, qtyGood: 3, qtyDefective: 1, unitPrice: 2500000, defectClaimNote: 'Vỡ két nước' }],
      },
    });
    expect(recv.statusCode).toBe(200);

    const updatedProd = ctx.db.prepare('SELECT cost_price FROM products WHERE id = ?').get(p.id) as { cost_price: number };
    expect(updatedProd.cost_price).toBe(2360000);
    const bal = ctx.db.prepare('SELECT qty_sellable, qty_defective FROM inventory_balances WHERE product_id = ? AND warehouse_id = 1').get(p.id) as { qty_sellable: number; qty_defective: number };
    expect(bal).toEqual({ qty_sellable: 5, qty_defective: 1 });
  });

  it('enforces manual bank confirmation (never simulates auto bank success)', async () => {
    const p = (
      await app.inject({
        method: 'POST', url: '/api/products', headers: h(),
        payload: { sku: 'QR-01', name: 'Gương LED', cost_price: 800000, retail_price: 1500000, initial_stock: 5, initial_warehouse_id: 1 },
      })
    ).json() as { id: number };

    const res = await app.inject({
      method: 'POST', url: '/api/sales/orders', headers: h(),
      payload: {
        docType: 'pos_invoice', warehouseId: 1,
        items: [{ productId: p.id, qty: 1, unitPrice: 1500000 }],
        bankAmount: 1500000, bankConfirmed: false,
      },
    });
    expect(res.statusCode).toBe(422);
    expect(res.json().error).toBe('BANK_CONFIRMATION_REQUIRED');
  });

  it('keeps Demo Mode completely isolated from Production Mode', async () => {
    await app.inject({
      method: 'POST', url: '/api/products', headers: h(),
      payload: { sku: 'PROD-REAL-ONLY', name: 'Hàng thật', retail_price: 1000000 },
    });

    // Switch to Demo profile
    await app.inject({ method: 'POST', url: '/api/system/switch-profile', headers: { 'x-smartpos-session': SECRET }, payload: { mode: 'demo' } });
    expect(ctx.db.prepare("SELECT id FROM products WHERE sku = 'PROD-REAL-ONLY'").get()).toBeUndefined();
    expect(ctx.db.prepare("SELECT id FROM products WHERE sku = 'CB-PT-TOTO01'").get()).toBeTruthy();

    // Switch back to Production profile => zero demo products leaked!
    await app.inject({ method: 'POST', url: '/api/system/switch-profile', headers: { 'x-smartpos-session': SECRET }, payload: { mode: 'production' } });
    expect(ctx.db.prepare("SELECT id FROM products WHERE sku = 'CB-PT-TOTO01'").get()).toBeUndefined();
    expect(ctx.db.prepare("SELECT id FROM products WHERE sku = 'PROD-REAL-ONLY'").get()).toBeTruthy();
  });
});
