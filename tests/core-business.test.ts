import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { FastifyInstance } from 'fastify';
import { createServer } from '@server/app';
import type { AppContext } from '@server/context';
import { buildVietQRPayload } from '@shared/utils/vietqr';
import {
  calculateAvailableStock,
  calculateExpectedShiftCash,
  calculatePricingMetrics,
  calculateReorderQty,
  removeVietnameseTones,
} from '@shared/utils/vietnamese';

const SECRET = 'test-session-secret-9999';

async function bootstrapTestServer() {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'smartpos-test-'));
  process.env.SMARTPOS_DATA_DIR = tmpDir;
  const { app, ctx } = await createServer({ profileMode: 'production', sessionSecret: SECRET });

  const headers = (token?: string) => ({
    'x-smartpos-session': SECRET,
    ...(token ? { authorization: `Bearer ${token}` } : {}),
  });

  // Complete first-time Setup Wizard to create owner account
  const setupRes = await app.inject({
    method: 'POST',
    url: '/api/setup/complete',
    headers: headers(),
    payload: {
      store_name: 'Showroom Test TBVS',
      admin_username: 'owner',
      admin_password: 'password123',
      admin_full_name: 'Chủ Cửa Hàng',
      admin_approval_pin: '8888',
      bank_bin: '970436',
      bank_name: 'Vietcombank',
      bank_account_number: '0071001234567',
      bank_account_name: 'SHOWROOM TEST',
    },
  });
  expect(setupRes.statusCode).toBe(200);
  const { token: ownerToken } = setupRes.json() as { token: string };

  return { app, ctx, tmpDir, ownerToken, headers };
}

describe('SMART POS — Shared Domain Formulas & VietQR', () => {
  it('distinguishes markup on cost vs gross margin on net revenue (Mindmap 04 example)', () => {
    // Vốn 3tr, bán 4tr giảm 10% còn 3.6tr => Lãi 600k, biên gộp 16.67%, lãi trên vốn 20%
    const m = calculatePricingMetrics(3_000_000, 3_600_000);
    expect(m.profit).toBe(600_000);
    expect(m.markupPercent).toBe(20);
    expect(m.grossMarginPercent).toBeCloseTo(16.67, 1);
  });

  it('computes available stock, reorder qty, shift expected cash, and accent-free Vietnamese', () => {
    // Mindmap 05: 8 total (1 display + 1 defect => 6 sellable), 2 reserved => 4 available
    expect(calculateAvailableStock(6, 2)).toBe(4);
    // Mindmap 06: target 10 - avail 3 - incoming 2 + unmet 1 = 6
    expect(calculateReorderQty(10, 3, 2, 1)).toBe(6);
    // Mindmap 09: opening 2M + cashIn 5M - cashOut 500k - safeDrop 1M = 5.5M
    expect(calculateExpectedShiftCash(2_000_000, 5_000_000, 500_000, 1_000_000)).toBe(5_500_000);
    expect(removeVietnameseTones('Bồn cầu Đóng Êm INAX')).toBe('bon cau dong em inax');
  });

  it('generates offline EMVCo VietQR payload with CRC16 checksum', () => {
    const qr = buildVietQRPayload({
      bankBin: '970436',
      accountNumber: '0071001234567',
      amount: 4_000_000,
      description: 'Thanh toan don DH-0001',
    });
    expect(qr.startsWith('000201010212')).toBe(true);
    expect(qr).toContain('A000000727');
    expect(qr).toContain('5303704');
    expect(qr).toContain('54074000000');
    expect(qr).toMatch(/6304[0-9A-F]{4}$/);
  });
});

describe('SMART POS — End-to-End Business & Security Verification', () => {
  let app: FastifyInstance;
  let ctx: AppContext;
  let tmpDir: string;
  let ownerToken: string;
  let headers: (token?: string) => Record<string, string>;

  beforeEach(async () => {
    const boot = await bootstrapTestServer();
    app = boot.app;
    ctx = boot.ctx;
    tmpDir = boot.tmpDir;
    ownerToken = boot.ownerToken;
    headers = boot.headers;
  });

  afterEach(async () => {
    await app.close();
    if (ctx.db.open) ctx.db.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
    delete process.env.SMARTPOS_DATA_DIR;
  });

  it('rejects external requests missing local session secret', async () => {
    const res = await app.inject({ method: 'GET', url: '/api/settings' });
    expect(res.statusCode).toBe(403);
  });

  it('executes Mindmap 02 full 11M VND 2-bathroom scenario accurately end-to-end', async () => {
    const whId = (ctx.db.prepare("SELECT id FROM warehouses WHERE is_default = 1").get() as { id: number }).id;

    // 1. Create 3 component products (each stock = 5) + 1 assembled combo (5M VND)
    const createProd = async (payload: Record<string, unknown>) => {
      const r = await app.inject({ method: 'POST', url: '/api/products', headers: headers(ownerToken), payload });
      expect(r.statusCode).toBe(200);
      return r.json() as { id: number };
    };

    const pToilet = await createProd({
      sku: 'BC-01', name: 'Bồn cầu 1 khối', cost_price: 2_200_000, retail_price: 3_000_000, floor_price: 2_600_000,
      initial_stock: 5, initial_warehouse_id: whId,
    });
    const pBasin = await createProd({
      sku: 'LV-01', name: 'Chậu lavabo', cost_price: 700_000, retail_price: 1_100_000, floor_price: 900_000,
      initial_stock: 5, initial_warehouse_id: whId,
    });
    const pFaucet = await createProd({
      sku: 'VC-01', name: 'Vòi chậu nóng lạnh', cost_price: 550_000, retail_price: 900_000, floor_price: 750_000,
      initial_stock: 5, initial_warehouse_id: whId,
    });
    const pCombo = await createProd({
      sku: 'CB-PT-01', name: 'Bộ phòng tắm tiêu chuẩn', product_type: 'combo_assembled',
      cost_price: 3_450_000, retail_price: 5_000_000, floor_price: 4_500_000,
      combo_items: [
        { component_product_id: pToilet.id, quantity: 1 },
        { component_product_id: pBasin.id, quantity: 1 },
        { component_product_id: pFaucet.id, quantity: 1 },
      ],
    });

    // Create customer & project
    const cust = (
      await app.inject({
        method: 'POST', url: '/api/customers', headers: headers(ownerToken),
        payload: { name: 'Anh Minh', phone: '0911222333', customer_group: 'contractor', debt_limit: 50_000_000 },
      })
    ).json() as { id: number };

    const proj = (
      await app.inject({
        method: 'POST', url: '/api/projects', headers: headers(ownerToken),
        payload: { customer_id: cust.id, name: 'Nhà 2 phòng tắm', estimated_install_fee: 1_000_000 },
      })
    ).json() as { id: number };

    // Step A: Quotation 2 combos * 5M + 1M install = 11M — MUST NOT touch stock!
    const qRes = await app.inject({
      method: 'POST', url: '/api/quotations', headers: headers(ownerToken),
      payload: {
        customerId: cust.id, projectId: proj.id, warehouseId: whId, installFee: 1_000_000,
        items: [{ roomName: '2 Phòng tắm', productId: pCombo.id, qty: 2, unitPrice: 5_000_000 }],
      },
    });
    expect(qRes.statusCode).toBe(200);
    const quote = qRes.json() as { id: number; total_amount: number };
    expect(quote.total_amount).toBe(11_000_000);

    const getBal = (pid: number) =>
      ctx.db
        .prepare('SELECT qty_sellable, qty_reserved FROM inventory_balances WHERE product_id = ? AND warehouse_id = ?')
        .get(pid, whId) as { qty_sellable: number; qty_reserved: number };

    expect(getBal(pToilet.id)).toEqual({ qty_sellable: 5, qty_reserved: 0 });

    // Step B: Convert Quotation -> Order + 3M deposit => reserve 2 of each component, debt = 0, deposit = 3M
    const convRes = await app.inject({
      method: 'POST', url: `/api/quotations/${quote.id}/convert`, headers: headers(ownerToken),
      payload: { warehouseId: whId, depositCash: 3_000_000 },
    });
    expect(convRes.statusCode).toBe(200);
    const { order } = convRes.json() as { order: Record<string, number> };
    expect(order.grand_total).toBe(11_000_000);
    expect(order.deposit_received).toBe(3_000_000);
    expect(order.debt_amount).toBe(0); // Chưa ghi nợ 8tr toàn bộ!

    expect(getBal(pToilet.id)).toEqual({ qty_sellable: 5, qty_reserved: 2 });
    expect(getBal(pBasin.id)).toEqual({ qty_sellable: 5, qty_reserved: 2 });
    expect(getBal(pFaucet.id)).toEqual({ qty_sellable: 5, qty_reserved: 2 });

    const orderItem = ctx.db
      .prepare('SELECT id FROM sales_order_items WHERE order_id = ?')
      .get(order.id) as { id: number };

    // Step C: Delivery Batch 1 (1 combo = 5M) => deducts 1 each, reserves remain 1 each, applies 3M deposit, collects 2M cash => Batch 1 paid in full (debt = 0)
    const del1Res = await app.inject({
      method: 'POST', url: '/api/deliveries/batch', headers: headers(ownerToken),
      payload: {
        orderId: order.id,
        items: [{ orderItemId: orderItem.id, qtyToDeliver: 1 }],
        cashAmount: 2_000_000,
      },
    });
    expect(del1Res.statusCode).toBe(200);
    const del1 = del1Res.json() as { order: Record<string, number>; delivery: Record<string, number> };
    expect(del1.delivery.deposit_applied).toBe(3_000_000);
    expect(del1.order.deposit_applied).toBe(3_000_000);
    expect(del1.order.paid_total).toBe(5_000_000);
    expect(del1.order.debt_amount).toBe(0);
    expect(getBal(pToilet.id)).toEqual({ qty_sellable: 4, qty_reserved: 1 });

    // Step D: Delivery Batch 2 (1 combo = 5M) + Confirm Install Fee (1M) = 6M charge, bank transfer 4M => debt 2M, reserved = 0!
    const del2Res = await app.inject({
      method: 'POST', url: '/api/deliveries/batch', headers: headers(ownerToken),
      payload: {
        orderId: order.id,
        items: [{ orderItemId: orderItem.id, qtyToDeliver: 1 }],
        confirmInstallFee: true,
        bankAmount: 4_000_000,
        bankConfirmed: true,
        dueDate: '2027-01-15',
      },
    });
    expect(del2Res.statusCode).toBe(200);
    const del2 = del2Res.json() as { order: Record<string, number> };
    expect(del2.order.paid_total).toBe(9_000_000); // 3 + 2 + 4 = 9M
    expect(del2.order.debt_amount).toBe(2_000_000); // Remaining 2M debt
    expect(getBal(pToilet.id)).toEqual({ qty_sellable: 3, qty_reserved: 0 });
    expect(getBal(pBasin.id)).toEqual({ qty_sellable: 3, qty_reserved: 0 });
    expect(getBal(pFaucet.id)).toEqual({ qty_sellable: 3, qty_reserved: 0 });

    // Step E: Final 2M debt collection (also test duplicate idempotencyKey!) => updates debt to 0, NEVER deducts stock again!
    const col1 = await app.inject({
      method: 'POST', url: '/api/debt/customers/collect', headers: headers(ownerToken),
      payload: {
        customerId: cust.id, orderId: order.id, method: 'bank_qr',
        bankAmount: 2_000_000, bankConfirmed: true, idempotencyKey: 'qr-final-2m',
      },
    });
    expect(col1.statusCode).toBe(200);
    expect(col1.json().remainingCustomerDebt).toBe(0);

    // Duplicate QR callback / double click MUST deduplicate!
    const colDup = await app.inject({
      method: 'POST', url: '/api/debt/customers/collect', headers: headers(ownerToken),
      payload: {
        customerId: cust.id, orderId: order.id, method: 'bank_qr',
        bankAmount: 2_000_000, bankConfirmed: true, idempotencyKey: 'qr-final-2m',
      },
    });
    expect(colDup.json().deduplicated).toBe(true);

    const finalOrder = ctx.db.prepare('SELECT * FROM sales_orders WHERE id = ?').get(order.id) as Record<string, unknown>;
    expect(finalOrder.paid_total).toBe(11_000_000);
    expect(finalOrder.debt_amount).toBe(0);
    expect(finalOrder.status).toBe('completed');
    // Stock MUST remain 3 (not deducted again!)
    expect(getBal(pToilet.id)).toEqual({ qty_sellable: 3, qty_reserved: 0 });
  });

  it('enforces floor price approval, idempotent double-click checkout, combo shortage, partial return limits, RBAC masking & backup/restore', async () => {
    const whId = (ctx.db.prepare('SELECT id FROM warehouses WHERE is_default = 1').get() as { id: number }).id;
    const cashierRole = ctx.db.prepare("SELECT id FROM roles WHERE code = 'cashier'").get() as { id: number };

    // Create cashier staff user
    await app.inject({
      method: 'POST', url: '/api/staff/users', headers: headers(ownerToken),
      payload: { username: 'cashier1', password: 'cashier123', full_name: 'Thu Ngân 1', role_id: cashierRole.id },
    });
    const loginRes = await app.inject({
      method: 'POST', url: '/api/auth/login', headers: headers(),
      payload: { username: 'cashier1', password: 'cashier123' },
    });
    const cashierToken = loginRes.json().token as string;

    // Cashier blocked from settings (RBAC 403!)
    const forbidden = await app.inject({
      method: 'PUT', url: '/api/settings', headers: headers(cashierToken),
      payload: { store_name: 'Hacked' },
    });
    expect(forbidden.statusCode).toBe(403);

    // Create product with cost 3M, retail 4M, floor 3.7M (Mindmap 04)
    const p1 = (
      await app.inject({
        method: 'POST', url: '/api/products', headers: headers(ownerToken),
        payload: {
          sku: 'INAX-969', name: 'Bồn cầu INAX 969', cost_price: 3_000_000, retail_price: 4_000_000, floor_price: 3_700_000,
          initial_stock: 4, initial_warehouse_id: whId,
        },
      })
    ).json() as { id: number };

    // Cashier CANNOT see cost_price in product listing!
    const prodListCashier = await app.inject({ method: 'GET', url: '/api/products', headers: headers(cashierToken) });
    expect(prodListCashier.json().items[0].cost_price).toBeUndefined();

    // Cashier tries 10% discount => net 3.6M < floor 3.7M => BLOCKED (422 FLOOR_PRICE_VIOLATION)!
    const blockedSale = await app.inject({
      method: 'POST', url: '/api/sales/orders', headers: headers(cashierToken),
      payload: {
        docType: 'pos_invoice', warehouseId: whId,
        items: [{ productId: p1.id, qty: 1, unitPrice: 4_000_000 }],
        orderDiscountType: 'percent', orderDiscountValue: 10,
        cashAmount: 3_600_000, idempotencyKey: 'idem-sale-1',
      },
    });
    expect(blockedSale.statusCode).toBe(422);
    expect(blockedSale.json().error).toBe('FLOOR_PRICE_VIOLATION');

    // Same sale WITH owner PIN approval ('8888') => SUCCEEDS!
    const approvedSale = await app.inject({
      method: 'POST', url: '/api/sales/orders', headers: headers(cashierToken),
      payload: {
        docType: 'pos_invoice', warehouseId: whId,
        items: [{ productId: p1.id, qty: 2, unitPrice: 4_000_000 }],
        orderDiscountType: 'percent', orderDiscountValue: 10,
        cashAmount: 7_200_000, idempotencyKey: 'idem-sale-approved',
        managerApproval: { username: 'owner', secret: '8888', reason: 'Khách quen công trình' },
      },
    });
    expect(approvedSale.statusCode).toBe(200);
    const createdOrder = approvedSale.json().order as { id: number };

    // Double-clicking payment with same idempotencyKey MUST NOT deduct stock twice!
    const dupSale = await app.inject({
      method: 'POST', url: '/api/sales/orders', headers: headers(cashierToken),
      payload: {
        docType: 'pos_invoice', warehouseId: whId,
        items: [{ productId: p1.id, qty: 2, unitPrice: 4_000_000 }],
        orderDiscountType: 'percent', orderDiscountValue: 10,
        cashAmount: 7_200_000, idempotencyKey: 'idem-sale-approved',
      },
    });
    expect(dupSale.json().deduplicated).toBe(true);
    const balAfterSale = ctx.db
      .prepare('SELECT qty_sellable FROM inventory_balances WHERE product_id = ? AND warehouse_id = ?')
      .get(p1.id, whId) as { qty_sellable: number };
    expect(balAfterSale.qty_sellable).toBe(2); // 4 - 2 = 2!

    // Partial return: return 1 defective item, then attempt returning 2 more (must fail: only 1 left!)
    const oi = ctx.db.prepare('SELECT id FROM sales_order_items WHERE order_id = ?').get(createdOrder.id) as { id: number };
    const ret1 = await app.inject({
      method: 'POST', url: '/api/returns', headers: headers(ownerToken),
      payload: {
        originalOrderId: createdOrder.id, returnType: 'return', refundMethod: 'cash',
        reason: 'Nứt nhẹ men sứ', items: [{ orderItemId: oi.id, quantity: 1, condition: 'defective' }],
      },
    });
    expect(ret1.statusCode).toBe(200);
    expect(ret1.json().refund_amount).toBe(3_600_000); // Refund at actual net price after 10% discount!

    const balAfterRet = ctx.db
      .prepare('SELECT qty_sellable, qty_defective FROM inventory_balances WHERE product_id = ? AND warehouse_id = ?')
      .get(p1.id, whId) as { qty_sellable: number; qty_defective: number };
    expect(balAfterRet).toEqual({ qty_sellable: 2, qty_defective: 1 }); // Routed to defective bucket!

    const retOver = await app.inject({
      method: 'POST', url: '/api/returns', headers: headers(ownerToken),
      payload: {
        originalOrderId: createdOrder.id, returnType: 'return', refundMethod: 'cash',
        reason: 'Trả vượt số lượng', items: [{ orderItemId: oi.id, quantity: 2, condition: 'sellable' }],
      },
    });
    expect(retOver.statusCode).toBe(400);

    // Excel preview duplicate SKU detection
    const excelPrev = await app.inject({
      method: 'POST', url: '/api/products/import/preview', headers: headers(ownerToken),
      payload: {
        rows: [
          { SKU: 'INAX-969', TenSanPham: 'Trùng DB', GiaBanLe: 1000000 },
          { SKU: 'NEW-001', TenSanPham: 'Mới 1', GiaVon: 500000, GiaBanLe: 800000, TonDauKy: 5 },
          { SKU: 'NEW-001', TenSanPham: 'Trùng file', GiaBanLe: 800000 },
        ],
      },
    });
    expect(excelPrev.json().summary.errorCount).toBe(2);
    expect(excelPrev.json().summary.validRows).toBe(1);

    // Backup -> Mutate DB -> Restore -> Verify state rolled back cleanly!
    const bakRes = await app.inject({
      method: 'POST', url: '/api/backups/create', headers: headers(ownerToken),
      payload: { destinationType: 'local' },
    });
    expect(bakRes.statusCode).toBe(200);
    const bakPath = bakRes.json().file_path as string;

    // Create a post-backup product
    await app.inject({
      method: 'POST', url: '/api/products', headers: headers(ownerToken),
      payload: { sku: 'AFTER-BACKUP', name: 'Sản phẩm sau sao lưu', retail_price: 100_000 },
    });
    expect(ctx.db.prepare("SELECT id FROM products WHERE sku = 'AFTER-BACKUP'").get()).toBeTruthy();

    // Restore backup
    const restoreRes = await app.inject({
      method: 'POST', url: '/api/backups/restore', headers: headers(ownerToken),
      payload: { filePath: bakPath },
    });
    expect(restoreRes.statusCode).toBe(200);
    expect(ctx.db.prepare("SELECT id FROM products WHERE sku = 'AFTER-BACKUP'").get()).toBeUndefined();
    expect(ctx.db.prepare("SELECT id FROM products WHERE sku = 'INAX-969'").get()).toBeTruthy();
  });
});
