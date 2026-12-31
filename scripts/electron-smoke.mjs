import { _electron as electron } from 'playwright-core';
import assert from 'node:assert/strict';
import { mkdtempSync, existsSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { tmpdir } from 'node:os';

const root = mkdtempSync(join(tmpdir(), 'smartpos-ui-'));
const version = JSON.parse(readFileSync('package.json', 'utf8')).version;
const current = resolve(process.argv[2] || 'release/win-unpacked/SMART POS.exe');
const previous = process.argv[3];
console.log(root);

async function exercise(executablePath, old = false) {
  const app = await electron.launch({
    executablePath: resolve(executablePath),
    args: ['--user-data-dir=' + join(root, 'profile'), '--disable-gpu'],
    env: { ...process.env, SMARTPOS_DATA_DIR: root, APPDATA: root, LOCALAPPDATA: root },
    timeout: 25000,
  });
  const errors = [];
  app.process().stderr.on('data', data => {
    if (String(data).includes('Server STDERR')) console.error(String(data));
  });
  try {
    const page = await app.firstWindow({ timeout: 20000 });
    page.setDefaultTimeout(12000);
    page.on('pageerror', error => errors.push(error.message));
    page.on('response', res => {
      if (res.status() >= 400) errors.push(res.status() + ' ' + res.url().split('?')[0]);
    });
    const actual = await app.evaluate(({ app }) => app.getVersion());
    console.log('Version', actual);
    assert.equal(actual, old ? '1.0.0' : version);
    await page.getByRole('button', { name: /Trải nghiệm dữ liệu mẫu/ }).click();
    await page.getByRole('button', { name: /Đăng nhập vào hệ thống/ }).click();
    await page.locator('nav button').first().waitFor();
    assert.equal(await page.locator('nav button').count(), 20);
    if (old) return;
    await page.locator('main canvas').nth(6).waitFor({state:'attached'});
    await page.getByTitle('Khóa màn hình nhanh').click();
    const unlock = page.getByPlaceholder(/Nhập mật khẩu hoặc mã PIN/);
    await unlock.fill('admin123');
    await page.getByRole('button', { name: /Mở khóa tiếp tục/ }).click();
    await unlock.waitFor({ state: 'hidden' });
    const pages = await page.locator('nav button').evaluateAll(nodes => nodes.map(n => n.dataset.nav));
    for (const id of pages) {
      await page.locator('[data-nav="' + id + '"]').click();
      const view = page.locator('[data-page="' + id + '"]');
      await view.locator(':scope > *').first().waitFor();
      await page.waitForLoadState('networkidle');
      assert.ok((await view.innerText()).trim().length > 5, id);
      if (id === 'reports') {
        const staff = view.locator('select').nth(1);
        assert.ok(await staff.locator('option').count() > 1);
        await staff.selectOption({ index: 1 });
        await page.waitForLoadState('networkidle');
      }
      console.log('OK', id);
      if (id === 'pos') await page.getByRole('button', { name: 'Quản lý', exact: true }).click();
    }
    await page.getByTitle('Đăng xuất').click();
    await page.getByRole('button', { name: /Đăng nhập vào hệ thống/ }).waitFor();
    assert.deepEqual(errors, []);
  } catch (error) {
    console.error(errors, (await app.windows()[0]?.locator('body').innerText({ timeout: 1500 }))?.slice(0,350));
    throw error;
  } finally {
    const child = app.process();
    const timer = setTimeout(() => child.kill(), 5000);
    try {
      await app.close();
    } catch (error) {
      if (child.exitCode !== 0) throw error;
    } finally {
      clearTimeout(timer);
    }
  }
}

if (previous) await exercise(previous, true);
const db = join(root, 'demo', 'database', 'smartpos.db');
if (previous) {
  const oldDb = new DatabaseSync(db);
  oldDb.prepare("INSERT INTO settings (key, value_json) VALUES ('qa_upgrade', '123456')").run();
  oldDb.close();
}
await exercise(current);
assert.ok(existsSync(db));
const check = new DatabaseSync(db, { readOnly: true });
assert.equal(check.prepare('PRAGMA integrity_check').get().integrity_check, 'ok');
if (previous) assert.equal(check.prepare("SELECT value_json FROM settings WHERE key='qa_upgrade'").get().value_json, '123456');
check.close();
console.log('PASS');
