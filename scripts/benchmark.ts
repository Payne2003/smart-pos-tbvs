import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { performance } from 'node:perf_hooks';
import { createServer } from '../src/server/app';
import { removeVietnameseTones } from '../src/shared/utils/vietnamese';

const SECRET = 'bench-secret';

async function runBenchmark() {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'smartpos-bench-'));
  process.env.SMARTPOS_DATA_DIR = tmpDir;

  const tBootStart = performance.now();
  const { app, ctx } = await createServer({ profileMode: 'production', sessionSecret: SECRET });
  const bootMs = performance.now() - tBootStart;

  const headers = (token?: string) => ({
    'x-smartpos-session': SECRET,
    ...(token ? { authorization: `Bearer ${token}` } : {}),
  });

  const setup = await app.inject({
    method: 'POST',
    url: '/api/setup/complete',
    headers: headers(),
    payload: {
      store_name: 'Benchmark Showroom',
      admin_username: 'admin',
      admin_password: 'password123',
      admin_full_name: 'Admin Bench',
    },
  });
  const token = setup.json().token as string;
  const db = ctx.db;

  console.log(`[BENCH] Server + SQLite cold boot: ${bootMs.toFixed(1)} ms`);

  // 1. Seed 50,000 products + balances
  console.log('[BENCH] Inserting 50,000 products...');
  const tProdStart = performance.now();
  const insProd = db.prepare(
    `INSERT INTO products (sku, barcode, manufacturer_code, name, name_unsigned, category_id, unit, cost_price, retail_price, floor_price, min_stock)
     VALUES (?, ?, ?, ?, ?, ?, 'Cái', ?, ?, ?, 2)`
  );
  const insBal = db.prepare(
    `INSERT INTO inventory_balances (product_id, warehouse_id, qty_sellable, qty_reserved) VALUES (?, 1, ?, 0)`
  );
  const txProd = db.transaction(() => {
    for (let i = 1; i <= 50000; i++) {
      const sku = `SKU-${String(i).padStart(6, '0')}`;
      const barcode = `893600${String(i).padStart(7, '0')}`;
      const name =
        i % 5 === 0
          ? `Bồn cầu 1 khối TOTO MS${i} nắp đóng êm`
          : i % 5 === 1
            ? `Chậu lavabo đặt bàn INAX AL${i}`
            : i % 5 === 2
              ? `Sen cây nhiệt độ Grohe GR${i}`
              : i % 5 === 3
                ? `Vòi chậu nóng lạnh Viglacera VG${i}`
                : `Phụ kiện phòng tắm Inox 304 PK${i}`;
      const info = insProd.run(
        sku,
        barcode,
        `MFG-${i}`,
        name,
        removeVietnameseTones(`${name} ${sku} MFG-${i}`),
        (i % 12) + 1,
        1500000 + (i % 50) * 50000,
        2200000 + (i % 50) * 70000,
        1900000 + (i % 50) * 50000
      );
      insBal.run(info.lastInsertRowid, 10 + (i % 25));
    }
  });
  txProd();
  console.log(`[BENCH] Inserted 50,000 products in ${(performance.now() - tProdStart).toFixed(0)} ms`);

  // 2. Seed 20,000 customers
  console.log('[BENCH] Inserting 20,000 customers...');
  const tCustStart = performance.now();
  const insCust = db.prepare(
    `INSERT INTO customers (code, name, name_unsigned, phone, customer_group, debt_balance)
     VALUES (?, ?, ?, ?, 'retail', ?)`
  );
  const txCust = db.transaction(() => {
    for (let i = 1; i <= 20000; i++) {
      const name = `Khách hàng Nguyễn Văn ${i}`;
      const phone = `09${String(10000000 + i)}`;
      insCust.run(`KH-${String(i).padStart(6, '0')}`, name, removeVietnameseTones(`${name} ${phone}`), phone, i % 20 === 0 ? 1500000 : 0);
    }
  });
  txCust();
  console.log(`[BENCH] Inserted 20,000 customers in ${(performance.now() - tCustStart).toFixed(0)} ms`);

  // 3. Seed 100,000 invoices
  console.log('[BENCH] Inserting 100,000 invoices...');
  const tInvStart = performance.now();
  const insInv = db.prepare(
    `INSERT INTO sales_orders (code, doc_type, status, delivery_status, payment_status, customer_id, warehouse_id, subtotal, grand_total, delivered_goods_total, paid_total, debt_amount, cost_total, gross_profit, created_by, created_at)
     VALUES (?, 'pos_invoice', 'completed', 'delivered', 'paid', ?, 1, 3200000, 3200000, 3200000, 3200000, 0, 2400000, 800000, 1, datetime('now', 'localtime', ?))`
  );
  const txInv = db.transaction(() => {
    for (let i = 1; i <= 100000; i++) {
      const dayOffset = `-${i % 365} days`;
      insInv.run(`HD-B-${String(i).padStart(7, '0')}`, (i % 20000) + 1, dayOffset);
    }
  });
  txInv();
  console.log(`[BENCH] Inserted 100,000 invoices in ${(performance.now() - tInvStart).toFixed(0)} ms`);

  db.pragma('optimize');

  // 4. Measure Real Queries!
  const measure = async (label: string, fn: () => Promise<void>, runs = 10) => {
    const times: number[] = [];
    for (let i = 0; i < runs; i++) {
      const s = performance.now();
      await fn();
      times.push(performance.now() - s);
    }
    times.sort((a, b) => a - b);
    const avg = times.reduce((a, b) => a + b, 0) / times.length;
    const p95 = times[Math.min(times.length - 1, Math.floor(times.length * 0.95))];
    console.log(`[BENCH RESULT] ${label}: avg=${avg.toFixed(2)}ms | p95=${p95.toFixed(2)}ms | min=${times[0].toFixed(2)}ms | max=${times[times.length - 1].toFixed(2)}ms`);
    return { avg, p95 };
  };

  const rBarcode = await measure('Exact Barcode Scan Lookup (50k products)', async () => {
    const res = await app.inject({ method: 'GET', url: '/api/products?search=8936000045678&limit=10', headers: headers(token) });
    if (res.statusCode !== 200) throw new Error('Failed barcode lookup');
  });

  const rSku = await measure('SKU Prefix Search (50k products)', async () => {
    const res = await app.inject({ method: 'GET', url: '/api/products?search=SKU-0499&limit=40', headers: headers(token) });
    if (res.statusCode !== 200) throw new Error('Failed SKU lookup');
  });

  const rName = await measure('Unsigned Vietnamese Name Search (50k products)', async () => {
    const res = await app.inject({ method: 'GET', url: '/api/products?search=bon%20cau%20toto%20ms4500&limit=40', headers: headers(token) });
    if (res.statusCode !== 200) throw new Error('Failed name search');
  });

  const rCust = await measure('Customer Phone Search (20k customers)', async () => {
    const res = await app.inject({ method: 'GET', url: '/api/customers?search=0910018888&limit=20', headers: headers(token) });
    if (res.statusCode !== 200) throw new Error('Failed customer search');
  });

  const rCheckout = await measure('Atomic POS Checkout Transaction (against 100k invoices DB)', async () => {
    const res = await app.inject({
      method: 'POST',
      url: '/api/sales/orders',
      headers: headers(token),
      payload: {
        docType: 'pos_invoice',
        warehouseId: 1,
        items: [{ productId: 100, qty: 1, unitPrice: 2500000 }],
        cashAmount: 2500000,
        idempotencyKey: `bench-${Date.now()}-${Math.random()}`,
      },
    });
    if (res.statusCode !== 200) throw new Error('Failed POS checkout: ' + res.body);
  }, 5);

  const rDash = await measure('Dashboard Real-Time Aggregation (100k invoices, 50k products)', async () => {
    const res = await app.inject({ method: 'GET', url: '/api/dashboard?preset=month', headers: headers(token) });
    if (res.statusCode !== 200) throw new Error('Failed dashboard');
  }, 5);

  const dbSizeMB = (fs.statSync(ctx.paths.dbPath).size / (1024 * 1024)).toFixed(2);
  console.log(`[BENCH] Final DB size with 50k products + 20k customers + 100k invoices: ${dbSizeMB} MB`);

  const report = {
    timestamp: new Date().toISOString(),
    dataset: { products: 50000, customers: 20000, invoices: 100000, dbSizeMB: Number(dbSizeMB) },
    coldBootMs: Number(bootMs.toFixed(1)),
    metrics: {
      exactBarcodeMs: rBarcode,
      skuSearchMs: rSku,
      unsignedNameSearchMs: rName,
      customerPhoneSearchMs: rCust,
      posCheckoutTxMs: rCheckout,
      dashboardMonthMs: rDash,
    },
  };
  fs.mkdirSync('samples', { recursive: true });
  fs.writeFileSync('samples/benchmark-results.json', JSON.stringify(report, null, 2));

  await app.close();
  if (ctx.db.open) ctx.db.close();
  fs.rmSync(tmpDir, { recursive: true, force: true });
}

runBenchmark().catch((e) => {
  console.error(e);
  process.exit(1);
});
