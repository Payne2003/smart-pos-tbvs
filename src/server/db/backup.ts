import Database from 'better-sqlite3';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import AdmZip from 'adm-zip';
import type { DataPaths } from './paths';

export interface BackupResult {
  id: number;
  filename: string;
  file_path: string;
  size_bytes: number;
  integrity_ok: boolean;
  created_at: string;
}

export async function createFullBackup(
  db: Database.Database,
  paths: DataPaths,
  options: {
    destinationDir?: string;
    destinationType?: 'local' | 'usb' | 'drive_d' | 'pre_upgrade' | 'shift_close' | 'auto_daily' | 'pre_restore';
    createdBy?: number | null;
  } = {}
): Promise<BackupResult> {
  const destDir = options.destinationDir || paths.backupsDir;
  fs.mkdirSync(destDir, { recursive: true });

  const now = new Date();
  const stamp = [
    now.getFullYear(),
    String(now.getMonth() + 1).padStart(2, '0'),
    String(now.getDate()).padStart(2, '0'),
    '_',
    String(now.getHours()).padStart(2, '0'),
    String(now.getMinutes()).padStart(2, '0'),
    String(now.getSeconds()).padStart(2, '0'),
  ].join('');
  const tag = options.destinationType || 'local';
  const filename = `SmartPOS_${paths.profileMode}_${tag}_${stamp}.zip`;
  const zipPath = path.join(destDir, filename);

  // Step 1: WAL-safe consistent snapshot via SQLite Online Backup API
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'smartpos-bak-'));
  const tmpDbPath = path.join(tmpDir, 'smartpos.db');

  try {
    await db.backup(tmpDbPath);

    // Step 2: Verify integrity of the snapshot itself
    const verifyDb = new Database(tmpDbPath, { readonly: true });
    let integrityOk = false;
    try {
      const res = verifyDb.pragma('integrity_check') as Array<{ integrity_check: string }>;
      integrityOk = res.length > 0 && res[0].integrity_check === 'ok';
    } finally {
      verifyDb.close();
    }

    if (!integrityOk) {
      throw new Error('Kiểm tra toàn vẹn bản sao lưu thất bại (integrity_check failed).');
    }

    // Step 3: Pack DB snapshot + product images + settings + manifest into ZIP
    const zip = new AdmZip();
    zip.addLocalFile(tmpDbPath, 'database');

    if (fs.existsSync(paths.productsDir)) {
      const files = fs.readdirSync(paths.productsDir);
      for (const f of files) {
        const full = path.join(paths.productsDir, f);
        if (fs.statSync(full).isFile()) {
          zip.addLocalFile(full, 'products');
        }
      }
    }

    if (fs.existsSync(paths.settingsDir)) {
      const files = fs.readdirSync(paths.settingsDir);
      for (const f of files) {
        const full = path.join(paths.settingsDir, f);
        if (fs.statSync(full).isFile()) {
          zip.addLocalFile(full, 'settings');
        }
      }
    }

    const schemaRow = db
      .prepare('SELECT MAX(version) as v FROM schema_migrations')
      .get() as { v: number | null };

    const manifest = {
      app: 'SMART POS',
      profileMode: paths.profileMode,
      schemaVersion: schemaRow?.v ?? 1,
      createdAt: new Date().toISOString(),
      destinationType: tag,
      integrityOk: true,
    };
    zip.addFile('manifest.json', Buffer.from(JSON.stringify(manifest, null, 2), 'utf8'));
    zip.writeZip(zipPath);

    const stat = fs.statSync(zipPath);
    const info = db
      .prepare(
        `INSERT INTO backup_logs (filename, file_path, destination_type, size_bytes, integrity_ok, includes_media, created_by)
         VALUES (?, ?, ?, ?, 1, 1, ?)`
      )
      .run(filename, zipPath, tag, stat.size, options.createdBy ?? null);

    return {
      id: Number(info.lastInsertRowid),
      filename,
      file_path: zipPath,
      size_bytes: stat.size,
      integrity_ok: true,
      created_at: new Date().toISOString(),
    };
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
}

export function verifyBackupArchive(zipPath: string): {
  valid: boolean;
  error?: string;
  manifest?: Record<string, unknown>;
} {
  if (!fs.existsSync(zipPath)) {
    return { valid: false, error: 'Không tìm thấy file sao lưu.' };
  }
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'smartpos-verify-'));
  try {
    const zip = new AdmZip(zipPath);
    const dbEntry = zip.getEntry('database/smartpos.db');
    if (!dbEntry) {
      return { valid: false, error: 'File sao lưu không chứa cơ sở dữ liệu smartpos.db hợp lệ.' };
    }
    zip.extractEntryTo(dbEntry, tmpDir, false, true);
    const extractedDb = path.join(tmpDir, 'smartpos.db');
    const checkDb = new Database(extractedDb, { readonly: true });
    try {
      const rows = checkDb.pragma('integrity_check') as Array<{ integrity_check: string }>;
      const ok = rows.length > 0 && rows[0].integrity_check === 'ok';
      if (!ok) {
        return { valid: false, error: 'Cơ sở dữ liệu trong bản sao lưu bị hỏng (integrity_check lỗi).' };
      }
      // Verify core SMART POS tables exist
      const tbl = checkDb
        .prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='products'")
        .get();
      if (!tbl) {
        return { valid: false, error: 'Bản sao lưu không phải dữ liệu SMART POS.' };
      }
    } finally {
      checkDb.close();
    }

    let manifest: Record<string, unknown> | undefined;
    const manifestEntry = zip.getEntry('manifest.json');
    if (manifestEntry) {
      try {
        manifest = JSON.parse(manifestEntry.getData().toString('utf8'));
      } catch {
        // ignore invalid manifest json
      }
    }
    return { valid: true, manifest };
  } catch (err) {
    return {
      valid: false,
      error: err instanceof Error ? err.message : 'Lỗi đọc file sao lưu.',
    };
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
}

export async function restoreFromBackupArchive(
  currentDb: Database.Database,
  paths: DataPaths,
  zipPath: string,
  userId?: number | null
): Promise<{ preRestoreBackupPath: string }> {
  // 1. Verify archive before touching anything
  const check = verifyBackupArchive(zipPath);
  if (!check.valid) {
    throw new Error(check.error || 'File sao lưu không hợp lệ.');
  }

  // 2. Always create a safety backup of current live state before overwriting!
  const safetyBackup = await createFullBackup(currentDb, paths, {
    destinationDir: paths.backupsDir,
    destinationType: 'pre_restore',
    createdBy: userId ?? null,
  });

  // 3. Extract backup into temp dir
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'smartpos-restore-'));
  try {
    const zip = new AdmZip(zipPath);
    zip.extractAllTo(tmpDir, true);

    const extractedDb = path.join(tmpDir, 'database', 'smartpos.db');
    if (!fs.existsSync(extractedDb)) {
      throw new Error('Không tìm thấy file database/smartpos.db sau khi giải nén.');
    }

    // 4. Close current DB cleanly so WAL/SHM files are checkpointed and released
    try {
      currentDb.pragma('wal_checkpoint(TRUNCATE)');
    } catch {
      // ignore
    }
    currentDb.close();

    // Remove WAL/SHM leftovers if any
    for (const suffix of ['-wal', '-shm']) {
      const f = paths.dbPath + suffix;
      if (fs.existsSync(f)) fs.unlinkSync(f);
    }

    // 5. Replace DB file
    fs.copyFileSync(extractedDb, paths.dbPath);

    // 6. Restore product images and settings if included
    const extractedProducts = path.join(tmpDir, 'products');
    if (fs.existsSync(extractedProducts)) {
      fs.mkdirSync(paths.productsDir, { recursive: true });
      for (const f of fs.readdirSync(extractedProducts)) {
        fs.copyFileSync(path.join(extractedProducts, f), path.join(paths.productsDir, f));
      }
    }
    const extractedSettings = path.join(tmpDir, 'settings');
    if (fs.existsSync(extractedSettings)) {
      fs.mkdirSync(paths.settingsDir, { recursive: true });
      for (const f of fs.readdirSync(extractedSettings)) {
        fs.copyFileSync(path.join(extractedSettings, f), path.join(paths.settingsDir, f));
      }
    }

    return { preRestoreBackupPath: safetyBackup.file_path };
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
}
