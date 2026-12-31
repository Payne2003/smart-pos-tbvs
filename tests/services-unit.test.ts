import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { FastifyInstance } from 'fastify';
import { createServer } from '@server/app';
import type { AppContext } from '@server/context';
import {
  checkStockAvailability,
  ensureBalanceRow,
  expandProductForStock,
  getAvailableQty,
  mutateStock,
  updateMovingAverageCost,
} from '@server/services/inventory.service';
import {
  evaluateOrderFloorPrices,
  previewBulkPriceUpdate,
  resolveProductPrice,
} from '@server/services/pricing.service';
import {
  appendCustomerDebtLedger,
  collectCustomerDebt,
  createOrderOrInvoice,
  deliverOrderBatch,
  processReturnOrder,
  recordPaymentAndCashbook,
  settleExchangeExcess,
  voidOrder,
} from '@server/services/sales.service';
import {
  createFullBackup,
  restoreFromBackupArchive,
  verifyBackupArchive,
} from '@server/db/backup';
import { startDailyBackupScheduler } from '@server/db/scheduler';
import {
  detectBackupDrives,
  getBaseDataDir,
  getFreeDiskBytes,
  resolveDataPaths,
} from '@server/db/paths';
import { getAllSettings, openDatabase, saveSettings } from '@server/db/connection';
import { ALL_PERMISSIONS } from '@shared/constants/permissions';
import type { AuthUser } from '@shared/types';

const SECRET = 'unit-test-secret-2026';

const OWNER_USER: AuthUser = {
  id: 1,
  username: 'owner',
  full_name: 'Chủ Showroom Test',
  phone: '0909000000',
  role_id: 1,
  role_code: 'owner',
  role_name: 'Chủ doanh nghiệp',
  permissions: ALL_PERMISSIONS,
  is_active: 1,
};

async function bootFreshEnv() {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'smartpos-unit-'));
  process.env.SMARTPOS_DATA_DIR = tmpDir;
  const { app, ctx } = await createServer({ profileMode: 'production', sessionSecret: SECRET });

  const headers = (token?: string) => ({
    'x-smartpos-session': SECRET,
    ...(token ? { authorization: `Bearer ${token}` } : {}),
  });

  const setupRes = await app.inject({
    method: 'POST',
    url: '/api/setup/complete',
    headers: headers(),
    payload: {
      store_name: 'Showroom Unit Test',
      admin_username: 'owner',
      admin_password: 'password123',
      admin_full_name: 'Chủ Showroom Test',
      admin_approval_pin: '8888',
    },
  });
  expect(setupRes.statusCode).toBe(200);
  const { token } = setupRes.json() as { token: string };
  const ownerRow = ctx.db.prepare("SELECT id FROM users WHERE username = 'owner'").get() as { id: number };
  const ownerUser: AuthUser = { ...OWNER_USER, id: ownerRow.id };
  const whId = (ctx.db.prepare('SELECT id FROM warehouses WHERE is_default = 1').get() as { id: number }).id;

  return { app, ctx, tmpDir, token, headers, ownerUser, whId };
}

describe('Direct Unit Tests — paths.ts, backup.ts & scheduler.ts', () => {
  let tmpDir: string;
  let app: FastifyInstance;
  let ctx: AppContext;

  beforeEach(async () => {
    const env = await bootFreshEnv();
    tmpDir = env.tmpDir;
    app = env.app;
    ctx = env.ctx;
  });

  afterEach(async () => {
    await app.close();
    if (ctx.db.open) ctx.db.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
    delete process.env.SMARTPOS_DATA_DIR;
  });

  it('resolveDataPaths separates production vs demo folders and reports free disk / drives', () => {
    expect(getBaseDataDir()).toBe(path.resolve(tmpDir));
    const prodPaths = resolveDataPaths('production');
    const demoPaths = resolveDataPaths('demo');

    expect(prodPaths.profileDir).toBe(path.resolve(tmpDir));
    expect(demoPaths.profileDir).toBe(path.join(path.resolve(tmpDir), 'demo'));
    expect(fs.existsSync(prodPaths.databaseDir)).toBe(true);
    expect(fs.existsSync(demoPaths.databaseDir)).toBe(true);
    expect(getFreeDiskBytes(prodPaths.rootDir)).toBeGreaterThan(0);
    expect(Array.isArray(detectBackupDrives())).toBe(true);
  });

  it('createFullBackup + verifyBackupArchive + restoreFromBackupArchive safely handles valid & corrupt archives', async () => {
    // Seed a recognizable setting before backup
    saveSettings(ctx.db, { store_name: 'Showroom Truoc Backup' });
    const bak = await createFullBackup(ctx.db, ctx.paths, { destinationType: 'local', createdBy: 1 });
    expect(fs.existsSync(bak.file_path)).toBe(true);
    expect(bak.integrity_ok).toBe(true);

    const validCheck = verifyBackupArchive(bak.file_path);
    expect(validCheck.valid).toBe(true);
    expect(validCheck.manifest?.app).toBe('SMART POS');

    // Corrupt archive check
    const badZip = path.join(tmpDir, 'corrupt.zip');
    fs.writeFileSync(badZip, 'not-a-valid-zip');
    expect(verifyBackupArchive(badZip).valid).toBe(false);
    expect(verifyBackupArchive(path.join(tmpDir, 'does-not-exist.zip')).valid).toBe(false);

    // Mutate DB then restore
    saveSettings(ctx.db, { store_name: 'Showroom Sau Ghi De' });
    const restoreRes = await restoreFromBackupArchive(ctx.db, ctx.paths, bak.file_path, 1);
    expect(fs.existsSync(restoreRes.preRestoreBackupPath)).toBe(true);

    // Reopen restored DB and confirm store_name rolled back
    const reopened = openDatabase('production');
    const restoredName = getAllSettings(reopened.db).store_name;
    expect(restoredName).toBe('Showroom Truoc Backup');
    reopened.db.close();
  });

  it('startDailyBackupScheduler runs daily backup when due and skips when recent backup exists', async () => {
    const scheduler = startDailyBackupScheduler(ctx, 60_000);
    try {
      const firstRun = await scheduler.runCheckNow();
      expect(firstRun.ran).toBe(true);
      expect(firstRun.filename).toContain('auto_daily');

      // Second immediate check should skip because a fresh valid backup < 24h exists
      const secondRun = await scheduler.runCheckNow();
      expect(secondRun.ran).toBe(false);
      expect(secondRun.reason).toBe('recent_backup_exists');
    } finally {
      scheduler.stop();
    }
  });
});

describe('Direct Unit Tests — inventory.service.ts & pricing.service.ts', () => {
  let tmpDir: string;
  let app: FastifyInstance;
  let ctx: AppContext;
  let whId: number;

  beforeEach(async () => {
    const env = await bootFreshEnv();
    tmpDir = env.tmpDir;
    app = env.app;
    ctx = env.ctx;
    whId = env.whId;
  });

  afterEach(async () => {
    await app.close();
    if (ctx.db.open) ctx.db.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
    delete process.env.SMARTPOS_DATA_DIR;
  });

  it('exercises ensureBalanceRow, mutateStock, expandProductForStock, getAvailableQty, checkStockAvailability, updateMovingAverageCost', () => {
    // Insert 2 components + 1 assembled combo + 1 service
    const p1 = Number(
      ctx.db
        .prepare(
          `INSERT INTO products (sku, name, name_unsigned, product_type, cost_price, retail_price, floor_price)
           VALUES ('COMP-A', 'Chậu Lavabo', 'chau lavabo', 'standard', 1000000, 1800000, 1400000)`
        )
        .run().lastInsertRowid
    );
    const p2 = Number(
      ctx.db
        .prepare(
          `INSERT INTO products (sku, name, name_unsigned, product_type, cost_price, retail_price, floor_price)
           VALUES ('COMP-B', 'Vòi Lavabo', 'voi lavabo', 'standard', 500000, 900000, 700000)`
        )
        .run().lastInsertRowid
    );
    const combo = Number(
      ctx.db
        .prepare(
          `INSERT INTO products (sku, name, name_unsigned, product_type, cost_price, retail_price, floor_price)
           VALUES ('COMBO-LV', 'Bộ Chậu + Vòi', 'bo chau voi', 'combo_assembled', 1500000, 2500000, 2000000)`
        )
        .run().lastInsertRowid
    );
    ctx.db.prepare('INSERT INTO product_combo_items (combo_product_id, component_product_id, quantity) VALUES (?, ?, 1)').run(combo, p1);
    ctx.db.prepare('INSERT INTO product_combo_items (combo_product_id, component_product_id, quantity) VALUES (?, ?, 2)').run(combo, p2);

    const bal1 = ensureBalanceRow(ctx.db, p1, whId);
    expect(bal1.qty_sellable).toBe(0);

    // Add sellable stock: p1=5, p2=6 => combo can assemble min(5/1, 6/2) = 3 sets
    mutateStock(ctx.db, { productId: p1, warehouseId: whId, bucket: 'sellable', qtyDelta: 5, voucherType: 'test', voucherCode: 'T1' });
    mutateStock(ctx.db, { productId: p2, warehouseId: whId, bucket: 'sellable', qtyDelta: 6, voucherType: 'test', voucherCode: 'T2' });
    expect(getAvailableQty(ctx.db, combo, whId)).toBe(3);

    // Negative stock blocked by default
    expect(() =>
      mutateStock(ctx.db, { productId: p1, warehouseId: whId, bucket: 'sellable', qtyDelta: -10, voucherType: 'test', voucherCode: 'T3' })
    ).toThrow(/Tồn kho không đủ/);

    // Expand combo
    const expanded = expandProductForStock(ctx.db, combo, 2);
    expect(expanded).toHaveLength(2);
    expect(expanded.find((e) => e.productId === p2)?.qty).toBe(4);

    // Availability check detects shortage when requesting 4 combos (needs 8 of p2, only 6 available)
    const shortages = checkStockAvailability(ctx.db, whId, [{ productId: combo, qty: 4 }]);
    expect(shortages).toHaveLength(1);
    expect(shortages[0].productId).toBe(p2);
    expect(shortages[0].shortage).toBe(2);

    // Moving average cost: 5 * 1,000,000 + 5 * 1,400,000 = 12,000,000 / 10 = 1,200,000
    const nextCost = updateMovingAverageCost(ctx.db, p1, 5, 5, 1_400_000);
    expect(nextCost).toBe(1_200_000);
  });

  it('exercises resolveProductPrice across all 5 precedence levels, evaluateOrderFloorPrices & previewBulkPriceUpdate', () => {
    const pid = Number(
      ctx.db
        .prepare(
          `INSERT INTO products (sku, name, name_unsigned, product_type, cost_price, retail_price, floor_price)
           VALUES ('BC-TEST', 'Bồn cầu Test', 'bon cau test', 'standard', 3000000, 5000000, 4000000)`
        )
        .run().lastInsertRowid
    );
    const dealerList = ctx.db.prepare("SELECT id FROM price_lists WHERE type = 'dealer' LIMIT 1").get() as { id: number };
    const projectList = ctx.db.prepare("SELECT id FROM price_lists WHERE type = 'project' LIMIT 1").get() as { id: number };
    const vipList = ctx.db.prepare("SELECT id FROM price_lists WHERE type = 'vip' LIMIT 1").get() as { id: number };

    ctx.db.prepare('INSERT INTO price_list_items (price_list_id, product_id, price) VALUES (?, ?, ?)').run(dealerList.id, pid, 4_500_000);
    ctx.db.prepare('INSERT INTO price_list_items (price_list_id, product_id, price) VALUES (?, ?, ?)').run(projectList.id, pid, 4_300_000);
    ctx.db.prepare('INSERT INTO price_list_items (price_list_id, product_id, price) VALUES (?, ?, ?)').run(vipList.id, pid, 4_200_000);

    const custId = Number(
      ctx.db
        .prepare(
          `INSERT INTO customers (code, name, name_unsigned, phone, customer_group, price_list_id)
           VALUES ('KH-T1', 'Khách Đại Lý', 'khach dai ly', '0911111111', 'dealer', ?)`
        )
        .run(dealerList.id).lastInsertRowid
    );
    const projId = Number(
      ctx.db
        .prepare(
          `INSERT INTO projects (code, customer_id, name, price_list_id)
           VALUES ('CT-T1', ?, 'Công trình A', ?)`
        )
        .run(custId, projectList.id).lastInsertRowid
    );

    // Level 5: Retail default
    expect(resolveProductPrice(ctx.db, pid).resolvedPrice).toBe(5_000_000);
    // Level 4: Customer assigned/group price list
    expect(resolveProductPrice(ctx.db, pid, { customerId: custId }).resolvedPrice).toBe(4_500_000);
    // Level 3: Customer-specific product override beats group price list
    ctx.db.prepare('INSERT INTO customer_price_overrides (customer_id, product_id, price) VALUES (?, ?, ?)').run(custId, pid, 4_400_000);
    expect(resolveProductPrice(ctx.db, pid, { customerId: custId }).resolvedPrice).toBe(4_400_000);
    // Level 2: Project price list beats customer override
    expect(resolveProductPrice(ctx.db, pid, { customerId: custId, projectId: projId }).resolvedPrice).toBe(4_300_000);
    // Level 1: Explicitly selected price list beats project price list
    expect(resolveProductPrice(ctx.db, pid, { customerId: custId, projectId: projId, priceListId: vipList.id }).resolvedPrice).toBe(4_200_000);

    // Floor price evaluation after order-level discount allocation
    const evalRes = evaluateOrderFloorPrices(ctx.db, [{ productId: pid, qty: 2, unitPrice: 4_200_000 }], 600_000);
    // Net per unit = (8,400,000 - 600,000)/2 = 3,900,000 < floor 4,000,000
    expect(evalRes.violations).toHaveLength(1);
    expect(evalRes.violations[0].netUnitPrice).toBe(3_900_000);

    // Bulk price preview (-30% pushes below cost 3,000,000 -> flagged below_cost)
    const preview = previewBulkPriceUpdate(ctx.db, {
      priceListId: 'retail',
      productIds: [pid],
      mode: 'percent',
      value: -45,
      roundingStep: 10000,
    });
    expect(preview).toHaveLength(1);
    expect(preview[0].new_price).toBe(2_750_000);
    expect(preview[0].below_cost).toBe(true);
    expect(preview[0].below_floor).toBe(true);
  });
});

describe('Direct Unit Tests — sales.service.ts & P0/P1 Upgrade APIs', () => {
  let tmpDir: string;
  let app: FastifyInstance;
  let ctx: AppContext;
  let token: string;
  let headers: (t?: string) => Record<string, string>;
  let ownerUser: AuthUser;
  let whId: number;

  beforeEach(async () => {
    const env = await bootFreshEnv();
    tmpDir = env.tmpDir;
    app = env.app;
    ctx = env.ctx;
    token = env.token;
    headers = env.headers;
    ownerUser = env.ownerUser;
    whId = env.whId;
  });

  afterEach(async () => {
    await app.close();
    if (ctx.db.open) ctx.db.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
    delete process.env.SMARTPOS_DATA_DIR;
  });

  describe('Return integrity', () => {
    function sell(qty = 1, cashAmount = qty * 4_000_000) {
      const productId = Number(ctx.db.prepare(
        "INSERT INTO products (sku, name, name_unsigned, product_type, retail_price) VALUES ('RET', 'Test', 'test', 'standard', 4000000)"
      ).run().lastInsertRowid);
      const customerId = Number(ctx.db.prepare(
        "INSERT INTO customers (code, name, name_unsigned, phone, customer_group) VALUES ('RET', 'Test', 'test', '0900000001', 'retail')"
      ).run().lastInsertRowid);
      mutateStock(ctx.db, { productId, warehouseId: whId, bucket: 'sellable', qtyDelta: 10, voucherType: 'init', voucherCode: 'INIT' });
      const { order } = createOrderOrInvoice(ctx, {
        docType: 'pos_invoice', warehouseId: whId, customerId, cashAmount,
        items: [{ productId, qty, unitPrice: 4_000_000 }],
      }, ownerUser);
      const { id } = ctx.db.prepare('SELECT id FROM sales_order_items WHERE order_id = ?').get(order.id) as { id: number };
      const item = { orderItemId: id, quantity: 1, condition: 'sellable' } as const;
      const request = {
        originalOrderId: Number(order.id), returnType: 'return' as const,
        refundMethod: 'reduce_debt' as const, reason: 'Test', items: [item],
      };
      const snapshot = () => [
        'sales_orders', 'sales_order_items', 'returns', 'return_items', 'payments',
        'cashbook_entries', 'customers', 'debt_ledger',
        'inventory_balances', 'inventory_movements', 'audit_logs',
      ].map(table => ctx.db.prepare('SELECT * FROM ' + table).all());
      return { request, item, snapshot, productId };
    }

    it('rejects cumulative excess across conditions after a partial return', () => {
      const { request, item, snapshot } = sell(2);
      processReturnOrder(ctx, request, ownerUser);
      const before = snapshot();
      expect(() => processReturnOrder(ctx, {
        ...request, items: [item, { ...item, condition: 'defective' }],
      }, ownerUser)).toThrow(/tối đa/);
      expect(snapshot()).toEqual(before);
    });

    it('accepts split conditions within the delivered quantity without cash approval for pure debt', () => {
      const { request, item, productId } = sell(2, 0);
      const result = processReturnOrder(ctx, {
        ...request, items: [item, { ...item, condition: 'defective' }],
      }, { ...ownerUser, permissions: [] });
      expect(result).toMatchObject({ refund_amount: 0, debt_reduced_amount: 8_000_000 });
      expect(ensureBalanceRow(ctx.db, productId, whId)).toMatchObject({ qty_sellable: 9, qty_defective: 1 });
    });

    it.each(['cash', 'bank_qr'] as const)('blocks unauthorized direct refunds via %s', (refundMethod) => {
      const { request, snapshot } = sell();
      const before = snapshot();
      expect(() => processReturnOrder(ctx, { ...request, refundMethod }, {
        ...ownerUser, permissions: ['returns.manage'],
      })).toThrow(expect.objectContaining({ statusCode: 403, code: 'REFUND_APPROVAL_REQUIRED' }));
      expect(snapshot()).toEqual(before);
    });

    it.each([4_000_000, 1_000_000])('requires approval for the cash remainder of %i', (paid) => {
      const { request, snapshot } = sell(1, paid);
      const staff = { ...ownerUser, permissions: ['returns.manage' as const] };
      const before = snapshot();
      expect(() => processReturnOrder(ctx, request, staff)).toThrow(/quản lý/);
      expect(() => processReturnOrder(ctx, {
        ...request, managerApproval: { username: 'owner', secret: 'bad' },
      }, staff)).toThrow();
      expect(snapshot()).toEqual(before);
      const result = processReturnOrder(ctx, {
        ...request, managerApproval: { username: 'owner', secret: '8888' },
      }, staff);
      expect(result).toMatchObject({ approved_by: ownerUser.id, refund_amount: paid, debt_reduced_amount: 4_000_000 - paid });
      expect(ctx.db.prepare("SELECT amount FROM cashbook_entries WHERE direction = 'out'").all()).toEqual([{ amount: paid }]);
    });

    it.each(['missing product', 'link failure'])('rolls back both sides of an exchange on %s', async (failure) => {
      const { request, snapshot, productId } = sell();
      if (failure === 'link failure') {
        ctx.db.exec(`
          CREATE TEMP TRIGGER fail_exchange_link BEFORE UPDATE OF exchange_order_id ON returns
          BEGIN SELECT RAISE(ABORT, 'forced link failure'); END;
        `);
      }
      const replacement = failure === 'missing product' ? 999999 : productId;
      const before = snapshot();
      const res = await app.inject({
        method: 'POST', url: '/api/returns/exchange', headers: headers(token),
        payload: {
          originalOrderId: request.originalOrderId, returnItems: request.items, reason: 'Test',
          newItems: [{ productId: replacement, qty: 1, unitPrice: 5_000_000 }], cashPaidDiff: 1_000_000,
        },
      });
      expect(res.statusCode).toBe(400);
      expect(res.body).toContain(failure === 'missing product' ? '999999' : 'forced link failure');
      expect(snapshot()).toEqual(before);
    });
  });

  it('directly exercises createOrderOrInvoice, deliverOrderBatch, collectCustomerDebt, processReturnOrder, voidOrder, recordPaymentAndCashbook & appendCustomerDebtLedger', () => {
    const pid = Number(
      ctx.db
        .prepare(
          `INSERT INTO products (sku, name, name_unsigned, product_type, cost_price, retail_price, floor_price)
           VALUES ('SEN-01', 'Sen cây đồng thau', 'sen cay dong thau', 'standard', 2000000, 4000000, 3000000)`
        )
        .run().lastInsertRowid
    );
    mutateStock(ctx.db, { productId: pid, warehouseId: whId, bucket: 'sellable', qtyDelta: 10, voucherType: 'init', voucherCode: 'INIT-1' });

    const custId = Number(
      ctx.db
        .prepare(
          `INSERT INTO customers (code, name, name_unsigned, phone, customer_group)
           VALUES ('KH-U1', 'Anh Nam', 'anh nam', '0922222222', 'retail')`
        )
        .run().lastInsertRowid
    );

    // 1. Direct payment + debt ledger helpers
    const pmt = recordPaymentAndCashbook(ctx.db, {
      paymentType: 'other_income',
      direction: 'in',
      method: 'cash',
      cashAmount: 100_000,
      bankAmount: 0,
      cardAmount: 0,
      category: 'Thu khác test',
      idempotencyKey: 'pmt-idem-1',
      createdBy: ownerUser.id,
    });
    expect(pmt.deduplicated).toBe(false);
    const pmtDup = recordPaymentAndCashbook(ctx.db, {
      paymentType: 'other_income',
      direction: 'in',
      method: 'cash',
      cashAmount: 100_000,
      bankAmount: 0,
      cardAmount: 0,
      category: 'Thu khác test',
      idempotencyKey: 'pmt-idem-1',
      createdBy: ownerUser.id,
    });
    expect(pmtDup.deduplicated).toBe(true);

    appendCustomerDebtLedger(ctx.db, {
      customerId: custId,
      entryType: 'adjustment',
      debtDelta: 0,
      depositDelta: 0,
      note: 'Kiểm tra sổ nợ',
      createdBy: ownerUser.id,
    });

    // 2. Create Sales Order with 3M deposit for 2 units (8M total) -> reserves 2 units
    const created = createOrderOrInvoice(
      ctx,
      {
        docType: 'sales_order',
        customerId: custId,
        warehouseId: whId,
        items: [{ productId: pid, qty: 2, unitPrice: 4_000_000, roomName: 'Phòng tắm 1' }],
        cashAmount: 3_000_000,
      },
      ownerUser
    );
    expect(Number(created.order.grand_total)).toBe(8_000_000);
    expect(getAvailableQty(ctx.db, pid, whId)).toBe(8);

    // 3. Deliver 1 unit (4M) -> applies 3M deposit, remaining 1M becomes debt
    const orderItem = ctx.db.prepare('SELECT id FROM sales_order_items WHERE order_id = ?').get(created.order.id) as { id: number };
    const delRes = deliverOrderBatch(
      ctx,
      {
        orderId: Number(created.order.id),
        items: [{ orderItemId: orderItem.id, qtyToDeliver: 1 }],
        cashAmount: 0,
      },
      ownerUser
    );
    expect(Number(delRes.delivery.deposit_applied)).toBe(3_000_000);
    expect(Number(delRes.order.debt_amount)).toBe(1_000_000);

    // 4. Collect 1M customer debt
    const debtRes = collectCustomerDebt(
      ctx,
      {
        customerId: custId,
        orderId: Number(created.order.id),
        method: 'cash',
        cashAmount: 1_000_000,
        bankAmount: 0,
        cardAmount: 0,
      },
      ownerUser
    );
    expect(debtRes.code).toMatch(/^PT-/);
    expect(debtRes.remainingCustomerDebt).toBe(0);

    // 5. Return 1 delivered unit back to defective bucket (quarantine)
    const retRes = processReturnOrder(
      ctx,
      {
        originalOrderId: Number(created.order.id),
        returnType: 'return',
        refundMethod: 'cash',
        reason: 'Lỗi mạ crom khi mở hộp',
        items: [{ orderItemId: orderItem.id, quantity: 1, condition: 'defective' }],
      },
      ownerUser
    );
    expect(Number(retRes.total_return_value)).toBe(4_000_000);
    const balAfterRet = ensureBalanceRow(ctx.db, pid, whId);
    expect(balAfterRet.qty_defective).toBe(1);

    // 6. Create another POS invoice and voidOrder it -> stock fully restored
    const posSale = createOrderOrInvoice(
      ctx,
      {
        docType: 'pos_invoice',
        warehouseId: whId,
        items: [{ productId: pid, qty: 1, unitPrice: 4_000_000 }],
        cashAmount: 4_000_000,
      },
      ownerUser
    );
    const sellableBeforeVoid = ensureBalanceRow(ctx.db, pid, whId).qty_sellable;
    voidOrder(ctx, Number(posSale.order.id), 'Hủy do nhập nhầm mã', ownerUser);
    expect(ensureBalanceRow(ctx.db, pid, whId).qty_sellable).toBe(sellableBeforeVoid + 1);
  });

  it('verifies new P0/P1 APIs: unlock, exchange, delivery fail, swap-item, link-po, supplier price-comparison, customer overrides', async () => {
    // 1. Auth screen unlock (supports password AND approval PIN)
    const badUnlock = await app.inject({
      method: 'POST',
      url: '/api/auth/unlock',
      headers: headers(token),
      payload: { secret: 'wrong' },
    });
    expect(badUnlock.statusCode).toBe(401);
    const okUnlockPw = await app.inject({
      method: 'POST',
      url: '/api/auth/unlock',
      headers: headers(token),
      payload: { secret: 'password123' },
    });
    expect(okUnlockPw.statusCode).toBe(200);
    const okUnlockPin = await app.inject({
      method: 'POST',
      url: '/api/auth/unlock',
      headers: headers(token),
      payload: { secret: '8888' },
    });
    expect(okUnlockPin.statusCode).toBe(200);

    // 2. Seed 2 products, 2 suppliers, 1 customer
    const p1 = (
      await app.inject({
        method: 'POST',
        url: '/api/products',
        headers: headers(token),
        payload: { sku: 'TB-A', name: 'Bồn cầu A', cost_price: 2_000_000, retail_price: 3_500_000, floor_price: 2_800_000, initial_stock: 5 },
      })
    ).json() as { id: number };
    const p2 = (
      await app.inject({
        method: 'POST',
        url: '/api/products',
        headers: headers(token),
        payload: { sku: 'TB-B', name: 'Bồn cầu B Cao Cấp', cost_price: 3_000_000, retail_price: 5_000_000, floor_price: 4_000_000, initial_stock: 5 },
      })
    ).json() as { id: number };
    const sup1 = (
      await app.inject({
        method: 'POST',
        url: '/api/suppliers',
        headers: headers(token),
        payload: { name: 'NCC Rẻ Nhất', payment_terms_days: 30, breakage_policy: 'Đổi mới 48h' },
      })
    ).json() as { id: number };
    const sup2 = (
      await app.inject({
        method: 'POST',
        url: '/api/suppliers',
        headers: headers(token),
        payload: { name: 'NCC Giá Cao', payment_terms_days: 15, breakage_policy: 'Đổi mới 24h' },
      })
    ).json() as { id: number };
    const cust = (
      await app.inject({
        method: 'POST',
        url: '/api/customers',
        headers: headers(token),
        payload: { name: 'Khách VIP Đổi Hàng', phone: '0933333333' },
      })
    ).json() as { id: number };

    // 3. Supplier price comparison (via PO + direct goods receipt)
    const po1 = (
      await app.inject({
        method: 'POST',
        url: '/api/purchase-orders',
        headers: headers(token),
        payload: { supplierId: sup1.id, warehouseId: whId, items: [{ productId: p1.id, qtyOrdered: 3, unitPrice: 1_900_000 }] },
      })
    ).json() as { id: number };
    await app.inject({
      method: 'POST',
      url: '/api/goods-receipts/direct',
      headers: headers(token),
      payload: { supplierId: sup2.id, warehouseId: whId, items: [{ productId: p1.id, qtyGood: 2, unitPrice: 2_100_000 }] },
    });
    const cmpRes = await app.inject({
      method: 'GET',
      url: `/api/suppliers/price-comparison?productId=${p1.id}`,
      headers: headers(token),
    });
    expect(cmpRes.statusCode).toBe(200);
    const cmpRows = cmpRes.json() as Array<{ supplier_id: number; last_unit_price: number }>;
    expect(cmpRows).toHaveLength(2);
    expect(cmpRows[0].supplier_id).toBe(sup1.id);
    expect(cmpRows[0].last_unit_price).toBe(1_900_000);

    // 4. Customer price overrides CRUD (POST -> GET -> DELETE)
    await app.inject({
      method: 'POST',
      url: `/api/customers/${cust.id}/price-overrides`,
      headers: headers(token),
      payload: { product_id: p1.id, price: 3_100_000 },
    });
    const ovGet = await app.inject({ method: 'GET', url: `/api/customers/${cust.id}/price-overrides`, headers: headers(token) });
    expect((ovGet.json() as Array<{ price: number }>)[0].price).toBe(3_100_000);
    await app.inject({ method: 'DELETE', url: `/api/customers/${cust.id}/price-overrides/${p1.id}`, headers: headers(token) });
    const ovAfterDel = await app.inject({ method: 'GET', url: `/api/customers/${cust.id}/price-overrides`, headers: headers(token) });
    expect(ovAfterDel.json() as unknown[]).toHaveLength(0);

    // 5. Sales order -> swap undelivered model + link-po -> deliver -> mark delivery failed (inspection bucket)
    const soRes = (
      await app.inject({
        method: 'POST',
        url: '/api/sales/orders',
        headers: headers(token),
        payload: {
          docType: 'sales_order',
          customerId: cust.id,
          warehouseId: whId,
          items: [{ productId: p1.id, qty: 1, unitPrice: 3_500_000 }],
        },
      })
    ).json() as { order: { id: number } };
    const oiRow = ctx.db.prepare('SELECT id FROM sales_order_items WHERE order_id = ?').get(soRes.order.id) as { id: number };

    const swapRes = await app.inject({
      method: 'POST',
      url: `/api/sales/orders/${soRes.order.id}/swap-item`,
      headers: headers(token),
      payload: { orderItemId: oiRow.id, newProductId: p2.id, newUnitPrice: 5_000_000, reason: 'Đổi sang mẫu B' },
    });
    expect(swapRes.statusCode).toBe(200);

    const linkRes = await app.inject({
      method: 'POST',
      url: `/api/sales/orders/${soRes.order.id}/link-po`,
      headers: headers(token),
      payload: { orderItemId: oiRow.id, linkedPoId: po1.id, expectedArrivalDate: '2026-12-31' },
    });
    expect(linkRes.statusCode).toBe(200);

    const batchDel = (
      await app.inject({
        method: 'POST',
        url: '/api/deliveries/batch',
        headers: headers(token),
        payload: { orderId: soRes.order.id, items: [{ orderItemId: oiRow.id, qtyToDeliver: 1 }] },
      })
    ).json() as { delivery: { id: number } };

    const failRes = await app.inject({
      method: 'POST',
      url: `/api/deliveries/${batchDel.delivery.id}/fail`,
      headers: headers(token),
      payload: { failedReason: 'Khách vắng mặt tại công trình', rescheduledDate: '2027-01-02' },
    });
    expect(failRes.statusCode).toBe(200);
    expect((failRes.json() as { status: string }).status).toBe('rescheduled');
    expect(ensureBalanceRow(ctx.db, p2.id, whId).qty_inspection).toBe(1);

    // 6. One-step product exchange (return 1 x p1 @ 3.5M, take 1 x p2 @ 5M -> net diff 1.5M cash)
    const inv = (
      await app.inject({
        method: 'POST',
        url: '/api/sales/orders',
        headers: headers(token),
        payload: {
          docType: 'pos_invoice',
          customerId: cust.id,
          warehouseId: whId,
          items: [{ productId: p1.id, qty: 1, unitPrice: 3_500_000 }],
          cashAmount: 3_500_000,
        },
      })
    ).json() as { order: { id: number } };
    const invItem = ctx.db.prepare('SELECT id FROM sales_order_items WHERE order_id = ?').get(inv.order.id) as { id: number };
    const exRes = await app.inject({
      method: 'POST',
      url: '/api/returns/exchange',
      headers: headers(token),
      payload: {
        originalOrderId: inv.order.id,
        returnItems: [{ orderItemId: invItem.id, quantity: 1, condition: 'sellable' }],
        newItems: [{ productId: p2.id, qty: 1, unitPrice: 5_000_000 }],
        reason: 'Nâng cấp mẫu cao cấp hơn',
        cashPaidDiff: 1_500_000,
      },
    });
    expect(exRes.statusCode).toBe(200);
    const exJson = exRes.json() as {
      returnCredit: number;
      appliedCredit: number;
      newTotal: number;
      netDifference: number;
      exchangeOrder: { id: number; grand_total: number; paid_total: number; debt_amount: number; gross_profit: number };
    };
    expect(exJson.returnCredit).toBe(3_500_000);
    expect(exJson.appliedCredit).toBe(3_500_000);
    expect(exJson.newTotal).toBe(5_000_000);
    expect(exJson.netDifference).toBe(1_500_000);
    // Replacement invoice preserves true grand_total (5M) & gross_profit (2M) while recording only 1.5M incremental cash!
    expect(exJson.exchangeOrder.grand_total).toBe(5_000_000);
    expect(exJson.exchangeOrder.paid_total).toBe(5_000_000);
    expect(exJson.exchangeOrder.debt_amount).toBe(0);
    expect(exJson.exchangeOrder.gross_profit).toBe(2_000_000);
    const exPay = ctx.db.prepare('SELECT amount FROM payments WHERE order_id = ?').get(exJson.exchangeOrder.id) as { amount: number };
    expect(exPay.amount).toBe(1_500_000);
  });

  describe('Exchange accounting, floor-price & downward refund settlement', () => {
    async function createCashierToken() {
      const cashierRole = ctx.db.prepare("SELECT id FROM roles WHERE code = 'cashier'").get() as { id: number };
      const createRes = await app.inject({
        method: 'POST',
        url: '/api/staff/users',
        headers: headers(token),
        payload: {
          username: 'cashier_ex',
          password: 'password123',
          full_name: 'Thu Ngân Đổi Hàng',
          role_id: cashierRole.id,
        },
      });
      expect(createRes.statusCode).toBe(200);
      const loginRes = await app.inject({
        method: 'POST',
        url: '/api/auth/login',
        headers: headers(),
        payload: { username: 'cashier_ex', password: 'password123' },
      });
      expect(loginRes.statusCode).toBe(200);
      return (loginRes.json() as { token: string }).token;
    }

    function snapshotAll() {
      return [
        'sales_orders', 'sales_order_items', 'returns', 'return_items', 'payments',
        'cashbook_entries', 'customers', 'debt_ledger',
        'inventory_balances', 'inventory_movements', 'audit_logs',
      ].map((t) => ctx.db.prepare('SELECT * FROM ' + t).all());
    }

    it('allows cashier without override_floor_price to run upward exchange without false floor-price violation', async () => {
      const cashierToken = await createCashierToken();
      const pCheap = (
        await app.inject({
          method: 'POST',
          url: '/api/products',
          headers: headers(token),
          payload: { sku: 'EX-CHEAP', name: 'Bồn cầu Phổ thông', cost_price: 2_000_000, retail_price: 3_500_000, floor_price: 2_800_000, initial_stock: 5 },
        })
      ).json() as { id: number };
      const pHigh = (
        await app.inject({
          method: 'POST',
          url: '/api/products',
          headers: headers(token),
          payload: { sku: 'EX-HIGH', name: 'Bồn cầu Cao cấp', cost_price: 3_000_000, retail_price: 5_000_000, floor_price: 4_000_000, initial_stock: 5 },
        })
      ).json() as { id: number };
      const cust = (
        await app.inject({
          method: 'POST',
          url: '/api/customers',
          headers: headers(token),
          payload: { name: 'Khách Đổi Nâng Cấp', phone: '0944444444' },
        })
      ).json() as { id: number };

      const orig = (
        await app.inject({
          method: 'POST',
          url: '/api/sales/orders',
          headers: headers(cashierToken),
          payload: {
            docType: 'pos_invoice',
            customerId: cust.id,
            warehouseId: whId,
            items: [{ productId: pCheap.id, qty: 1, unitPrice: 3_500_000 }],
            cashAmount: 3_500_000,
          },
        })
      ).json() as { order: { id: number } };
      const oi = ctx.db.prepare('SELECT id FROM sales_order_items WHERE order_id = ?').get(orig.order.id) as { id: number };

      // Cashier has NO pos.override_floor_price, yet exchanging 3.5M -> 5M (floor 4M) must succeed cleanly!
      const exRes = await app.inject({
        method: 'POST',
        url: '/api/returns/exchange',
        headers: headers(cashierToken),
        payload: {
          originalOrderId: orig.order.id,
          returnItems: [{ orderItemId: oi.id, quantity: 1, condition: 'sellable' }],
          newItems: [{ productId: pHigh.id, qty: 1, unitPrice: 5_000_000 }],
          reason: 'Khách đổi lên mẫu cao cấp hơn',
          cashPaidDiff: 1_500_000,
        },
      });
      expect(exRes.statusCode).toBe(200);
      const ex = exRes.json() as {
        appliedCredit: number;
        excessCredit: number;
        exchangeOrder: { id: number; grand_total: number; paid_total: number; debt_amount: number; gross_profit: number };
      };
      expect(ex.appliedCredit).toBe(3_500_000);
      expect(ex.excessCredit).toBe(0);
      expect(ex.exchangeOrder.grand_total).toBe(5_000_000);
      expect(ex.exchangeOrder.paid_total).toBe(5_000_000);
      expect(ex.exchangeOrder.debt_amount).toBe(0);
      expect(ex.exchangeOrder.gross_profit).toBe(2_000_000);
    });

    it('enforces manager approval & atomic rollback on downward exchange cash refund, and settles cleanly once approved', async () => {
      const cashierToken = await createCashierToken();
      const pCheap = (
        await app.inject({
          method: 'POST',
          url: '/api/products',
          headers: headers(token),
          payload: { sku: 'EX-DN-A', name: 'Mẫu Tiết Kiệm', cost_price: 2_000_000, retail_price: 3_500_000, floor_price: 2_800_000, initial_stock: 5 },
        })
      ).json() as { id: number };
      const pHigh = (
        await app.inject({
          method: 'POST',
          url: '/api/products',
          headers: headers(token),
          payload: { sku: 'EX-DN-B', name: 'Mẫu Cao Cấp', cost_price: 3_000_000, retail_price: 5_000_000, floor_price: 4_000_000, initial_stock: 5 },
        })
      ).json() as { id: number };
      const cust = (
        await app.inject({
          method: 'POST',
          url: '/api/customers',
          headers: headers(token),
          payload: { name: 'Khách Đổi Xuống Mẫu', phone: '0955555555' },
        })
      ).json() as { id: number };

      const orig = (
        await app.inject({
          method: 'POST',
          url: '/api/sales/orders',
          headers: headers(cashierToken),
          payload: {
            docType: 'pos_invoice',
            customerId: cust.id,
            warehouseId: whId,
            items: [{ productId: pHigh.id, qty: 1, unitPrice: 5_000_000 }],
            cashAmount: 5_000_000,
          },
        })
      ).json() as { order: { id: number } };
      const oi = ctx.db.prepare('SELECT id FROM sales_order_items WHERE order_id = ?').get(orig.order.id) as { id: number };

      const before = snapshotAll();
      // 1. Without manager approval, cashier downward exchange requiring 1.5M cash payout must fail 403 and roll back ALL tables!
      const blocked = await app.inject({
        method: 'POST',
        url: '/api/returns/exchange',
        headers: headers(cashierToken),
        payload: {
          originalOrderId: orig.order.id,
          returnItems: [{ orderItemId: oi.id, quantity: 1, condition: 'sellable' }],
          newItems: [{ productId: pCheap.id, qty: 1, unitPrice: 3_500_000 }],
          reason: 'Đổi xuống mẫu nhỏ hơn do phòng tắm hẹp',
          excessRefundMethod: 'cash',
        },
      });
      expect(blocked.statusCode).toBe(403);
      expect(snapshotAll()).toEqual(before);

      // 2. With valid owner PIN approval, downward exchange commits atomically & records 1.5M cash refund
      const ok = await app.inject({
        method: 'POST',
        url: '/api/returns/exchange',
        headers: headers(cashierToken),
        payload: {
          originalOrderId: orig.order.id,
          returnItems: [{ orderItemId: oi.id, quantity: 1, condition: 'sellable' }],
          newItems: [{ productId: pCheap.id, qty: 1, unitPrice: 3_500_000 }],
          reason: 'Đổi xuống mẫu nhỏ hơn do phòng tắm hẹp',
          excessRefundMethod: 'cash',
          managerApproval: { username: 'owner', secret: '8888' },
        },
      });
      expect(ok.statusCode).toBe(200);
      const body = ok.json() as {
        returnCredit: number;
        appliedCredit: number;
        excessCredit: number;
        refundedExcess: number;
        debtReduced: number;
        returnRecord: { refund_amount: number; approved_by: number };
        exchangeOrder: { grand_total: number; paid_total: number; debt_amount: number };
      };
      expect(body.returnCredit).toBe(5_000_000);
      expect(body.appliedCredit).toBe(3_500_000);
      expect(body.excessCredit).toBe(1_500_000);
      expect(body.refundedExcess).toBe(1_500_000);
      expect(body.debtReduced).toBe(0);
      expect(body.returnRecord.refund_amount).toBe(1_500_000);
      expect(body.returnRecord.approved_by).toBe(ownerUser.id);
      expect(body.exchangeOrder.grand_total).toBe(3_500_000);
      expect(body.exchangeOrder.paid_total).toBe(3_500_000);
      expect(body.exchangeOrder.debt_amount).toBe(0);
      const cashOut = ctx.db.prepare("SELECT amount FROM cashbook_entries WHERE direction = 'out'").all();
      expect(cashOut).toEqual([{ amount: 1_500_000 }]);
    });

    it('reduces original order debt on downward exchange without requiring cash refund approval, and handles zero-excess guard', async () => {
      const cashierToken = await createCashierToken();
      const pCheap = (
        await app.inject({
          method: 'POST',
          url: '/api/products',
          headers: headers(token),
          payload: { sku: 'EX-DB-A', name: 'Chậu Nhỏ', cost_price: 2_000_000, retail_price: 3_500_000, floor_price: 2_800_000, initial_stock: 5 },
        })
      ).json() as { id: number };
      const pHigh = (
        await app.inject({
          method: 'POST',
          url: '/api/products',
          headers: headers(token),
          payload: { sku: 'EX-DB-B', name: 'Chậu Lớn', cost_price: 3_000_000, retail_price: 5_000_000, floor_price: 4_000_000, initial_stock: 5 },
        })
      ).json() as { id: number };
      const cust = (
        await app.inject({
          method: 'POST',
          url: '/api/customers',
          headers: headers(token),
          payload: { name: 'Khách Còn Nợ Đổi Xuống', phone: '0966666666' },
        })
      ).json() as { id: number };

      // Sell 5M item, customer pays 3M, owes 2M debt
      const orig = (
        await app.inject({
          method: 'POST',
          url: '/api/sales/orders',
          headers: headers(cashierToken),
          payload: {
            docType: 'pos_invoice',
            customerId: cust.id,
            warehouseId: whId,
            items: [{ productId: pHigh.id, qty: 1, unitPrice: 5_000_000 }],
            cashAmount: 3_000_000,
          },
        })
      ).json() as { order: { id: number } };
      const oi = ctx.db.prepare('SELECT id FROM sales_order_items WHERE order_id = ?').get(orig.order.id) as { id: number };

      // Cashier exchanges down 5M -> 3.5M with reduce_debt (1.5M <= 2M debt -> 0 cash out -> no manager approval needed!)
      const res = await app.inject({
        method: 'POST',
        url: '/api/returns/exchange',
        headers: headers(cashierToken),
        payload: {
          originalOrderId: orig.order.id,
          returnItems: [{ orderItemId: oi.id, quantity: 1, condition: 'sellable' }],
          newItems: [{ productId: pCheap.id, qty: 1, unitPrice: 3_500_000 }],
          reason: 'Đổi xuống chậu nhỏ trừ vào công nợ',
          excessRefundMethod: 'reduce_debt',
        },
      });
      expect(res.statusCode).toBe(200);
      const data = res.json() as { debtReduced: number; refundedExcess: number };
      expect(data.debtReduced).toBe(1_500_000);
      expect(data.refundedExcess).toBe(0);
      const origAfter = ctx.db.prepare('SELECT debt_amount FROM sales_orders WHERE id = ?').get(orig.order.id) as { debt_amount: number };
      expect(origAfter.debt_amount).toBe(500_000);
      expect(ctx.db.prepare("SELECT * FROM cashbook_entries WHERE direction = 'out'").all()).toHaveLength(0);

      // Direct unit check for zero-excess guard on settleExchangeExcess
      const noop = settleExchangeExcess(
        ctx,
        {
          returnId: 1,
          returnCode: 'TH-NOOP',
          originalOrderId: orig.order.id,
          originalOrderCode: 'HD-NOOP',
          originalOrderDebt: 500_000,
          customerId: cust.id,
          projectId: null,
          excessCredit: 0,
          refundMethod: 'cash',
        },
        ownerUser
      );
      expect(noop).toEqual({ debtReduced: 0, cashOrBankRefund: 0, approvedBy: null });
    });
  });
});
