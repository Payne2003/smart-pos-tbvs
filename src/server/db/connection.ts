import Database from 'better-sqlite3';
import fs from 'node:fs';
import path from 'node:path';
import { DEFAULT_CATEGORIES, DEFAULT_PRICE_LISTS, DEFAULT_WAREHOUSES } from '@shared/constants/domain';
import { DEFAULT_ROLES } from '@shared/constants/permissions';
import type { StoreSettings } from '@shared/types';
import { MIGRATION_001, type MigrationDef } from './migrations/001_initial_schema';
import { resolveDataPaths, type DataPaths, type ProfileMode } from './paths';
import { sha256 } from './crypto';

const ALL_MIGRATIONS: MigrationDef[] = [MIGRATION_001];

export const DEFAULT_SETTINGS: StoreSettings = {
  store_name: 'SHOWROOM THIẾT BỊ VỆ SINH SMART POS',
  store_tagline: 'Thiết bị phòng tắm & nội thất vệ sinh chính hãng',
  store_phone: '',
  store_address: '',
  store_tax_code: '',
  store_email: '',
  logo_path: '',
  receipt_footer: 'Cảm ơn Quý khách đã mua hàng! Hàng chính hãng bảo hành theo tiêu chuẩn nhà sản xuất.',
  bank_bin: '970436',
  bank_name: 'Vietcombank',
  bank_account_number: '',
  bank_account_name: '',
  printer_receipt_name: '',
  printer_receipt_width: '80mm',
  printer_a4_name: '',
  printer_barcode_name: '',
  silent_print: false,
  cash_drawer_enabled: false,
  backup_dir: '',
  auto_backup_daily: true,
  auto_backup_shift_close: true,
  allow_negative_stock: false,
  default_tax_rate: 0,
  theme_mode: 'light',
  reduced_motion: false,
  setup_completed: false,
  profile_mode: 'production',
  auto_launch_windows: true,
  idle_lock_minutes: 15,
};

export interface DatabaseContext {
  db: Database.Database;
  paths: DataPaths;
  integrityOk: boolean;
}

export function openDatabase(profileMode: ProfileMode = 'production'): DatabaseContext {
  const paths = resolveDataPaths(profileMode);
  const dbExistsBefore = fs.existsSync(paths.dbPath);

  const db = new Database(paths.dbPath);
  db.pragma('journal_mode = WAL');
  db.pragma('foreign_keys = ON');
  db.pragma('synchronous = NORMAL');
  db.pragma('busy_timeout = 5000');
  db.pragma('cache_size = -32000');
  db.pragma('temp_store = MEMORY');

  // Verify integrity on startup
  const integrityRows = db.pragma('integrity_check') as Array<{ integrity_check: string }>;
  const integrityOk = integrityRows.length > 0 && integrityRows[0].integrity_check === 'ok';

  // Ensure migration tracking table
  db.exec(`
    CREATE TABLE IF NOT EXISTS schema_migrations (
      version INTEGER PRIMARY KEY,
      name TEXT NOT NULL,
      checksum TEXT NOT NULL,
      applied_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime'))
    );
  `);

  const appliedVersions = new Set<number>(
    (db.prepare('SELECT version FROM schema_migrations').all() as Array<{ version: number }>).map(
      (r) => r.version
    )
  );

  const pending = ALL_MIGRATIONS.filter((m) => !appliedVersions.has(m.version));
  if (pending.length > 0) {
    // Pre-upgrade automatic snapshot if database already existed with older schema
    if (dbExistsBefore && appliedVersions.size > 0) {
      const stamp = new Date().toISOString().replace(/[:.]/g, '-');
      const snapPath = path.join(paths.backupsDir, `pre-upgrade-${stamp}.db`);
      try {
        db.exec(`VACUUM INTO '${snapPath.replace(/'/g, "''")}'`);
      } catch {
        // non-fatal during migration backup
      }
    }

    for (const mig of pending) {
      const runMig = db.transaction(() => {
        db.exec(mig.sql);
        db.prepare(
          'INSERT INTO schema_migrations (version, name, checksum) VALUES (?, ?, ?)'
        ).run(mig.version, mig.name, sha256(mig.sql));
      });
      runMig();
    }
  }

  seedSystemDefaults(db, paths);

  return { db, paths, integrityOk };
}

function seedSystemDefaults(db: Database.Database, paths: DataPaths): void {
  const tx = db.transaction(() => {
    // 1. Roles & Permissions
    const insertRole = db.prepare(
      'INSERT OR IGNORE INTO roles (code, name, description, is_system) VALUES (?, ?, ?, 1)'
    );
    const getRole = db.prepare('SELECT id FROM roles WHERE code = ?');
    const insertPerm = db.prepare(
      'INSERT OR IGNORE INTO role_permissions (role_id, permission_code) VALUES (?, ?)'
    );
    const countPerms = db.prepare('SELECT COUNT(*) as c FROM role_permissions WHERE role_id = ?');

    for (const role of DEFAULT_ROLES) {
      insertRole.run(role.code, role.name, role.description);
      const row = getRole.get(role.code) as { id: number };
      const existing = (countPerms.get(row.id) as { c: number }).c;
      if (existing === 0) {
        for (const perm of role.permissions) {
          insertPerm.run(row.id, perm);
        }
      }
    }

    // 2. Default Sanitary Ware Categories (master reference data)
    const catCount = (db.prepare('SELECT COUNT(*) as c FROM categories').get() as { c: number }).c;
    if (catCount === 0) {
      const insertCat = db.prepare(
        'INSERT OR IGNORE INTO categories (code, name, spec_group, sort_order) VALUES (?, ?, ?, ?)'
      );
      DEFAULT_CATEGORIES.forEach((cat, idx) => {
        insertCat.run(cat.code, cat.name, cat.spec_group, idx + 1);
      });
    }

    // 3. Default Warehouses
    const whCount = (db.prepare('SELECT COUNT(*) as c FROM warehouses').get() as { c: number }).c;
    if (whCount === 0) {
      const insertWh = db.prepare(
        'INSERT OR IGNORE INTO warehouses (code, name, type, is_default) VALUES (?, ?, ?, ?)'
      );
      for (const wh of DEFAULT_WAREHOUSES) {
        insertWh.run(wh.code, wh.name, wh.type, wh.is_default);
      }
    }

    // 4. Default Price Lists
    const plCount = (db.prepare('SELECT COUNT(*) as c FROM price_lists').get() as { c: number }).c;
    if (plCount === 0) {
      const insertPl = db.prepare(
        'INSERT OR IGNORE INTO price_lists (code, name, type, customer_group, priority) VALUES (?, ?, ?, ?, ?)'
      );
      for (const pl of DEFAULT_PRICE_LISTS) {
        const groupMap: Record<string, string | null> = {
          retail: 'retail',
          plumber: 'plumber',
          contractor: 'contractor',
          dealer: 'dealer',
          vip: 'vip',
        };
        insertPl.run(pl.code, pl.name, pl.type, groupMap[pl.type] ?? null, pl.priority);
      }
    }

    // 5. Default Settings
    const insertSetting = db.prepare(
      'INSERT OR IGNORE INTO settings (key, value_json) VALUES (?, ?)'
    );
    const initialSettings: StoreSettings = {
      ...DEFAULT_SETTINGS,
      backup_dir: paths.backupsDir,
      profile_mode: paths.profileMode,
    };
    for (const [k, v] of Object.entries(initialSettings)) {
      insertSetting.run(k, JSON.stringify(v));
    }
  });
  tx();
}

export function getAllSettings(db: Database.Database): StoreSettings {
  const rows = db.prepare('SELECT key, value_json FROM settings').all() as Array<{
    key: string;
    value_json: string;
  }>;
  const result: Record<string, unknown> = { ...DEFAULT_SETTINGS };
  for (const r of rows) {
    try {
      result[r.key] = JSON.parse(r.value_json);
    } catch {
      result[r.key] = r.value_json;
    }
  }
  return result as unknown as StoreSettings;
}

export function saveSettings(
  db: Database.Database,
  patch: Partial<StoreSettings>
): StoreSettings {
  const stmt = db.prepare(
    `INSERT INTO settings (key, value_json, updated_at)
     VALUES (?, ?, datetime('now', 'localtime'))
     ON CONFLICT(key) DO UPDATE SET value_json = excluded.value_json, updated_at = excluded.updated_at`
  );
  const tx = db.transaction(() => {
    for (const [k, v] of Object.entries(patch)) {
      if (v !== undefined) {
        stmt.run(k, JSON.stringify(v));
      }
    }
  });
  tx();
  return getAllSettings(db);
}

export function generateCode(db: Database.Database, prefix: string, table: string): string {
  const now = new Date();
  const ymd = `${now.getFullYear()}${String(now.getMonth() + 1).padStart(2, '0')}${String(
    now.getDate()
  ).padStart(2, '0')}`;
  const likePattern = `${prefix}-${ymd}-%`;
  const row = db
    .prepare(`SELECT code FROM ${table} WHERE code LIKE ? ORDER BY id DESC LIMIT 1`)
    .get(likePattern) as { code: string } | undefined;
  let seq = 1;
  if (row?.code) {
    const parts = row.code.split('-');
    const lastNum = Number(parts[parts.length - 1]);
    if (Number.isFinite(lastNum)) seq = lastNum + 1;
  }
  return `${prefix}-${ymd}-${String(seq).padStart(4, '0')}`;
}
