import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

export type ProfileMode = 'production' | 'demo';

export interface DataPaths {
  rootDir: string;
  profileDir: string;
  databaseDir: string;
  dbPath: string;
  backupsDir: string;
  productsDir: string;
  invoicesDir: string;
  reportsDir: string;
  logsDir: string;
  settingsDir: string;
  profileMode: ProfileMode;
}

export function getBaseDataDir(): string {
  if (process.env.SMARTPOS_DATA_DIR) {
    return path.resolve(process.env.SMARTPOS_DATA_DIR);
  }
  const localAppData =
    process.env.LOCALAPPDATA ||
    path.join(os.homedir(), 'AppData', 'Local');
  return path.join(localAppData, 'SmartPOS');
}

export function resolveDataPaths(profileMode: ProfileMode = 'production'): DataPaths {
  const rootDir = getBaseDataDir();
  const profileDir = profileMode === 'demo' ? path.join(rootDir, 'demo') : rootDir;
  const databaseDir = path.join(profileDir, 'database');
  const backupsDir = path.join(profileDir, 'backups');
  const productsDir = path.join(profileDir, 'products');
  const invoicesDir = path.join(profileDir, 'invoices');
  const reportsDir = path.join(profileDir, 'reports');
  const logsDir = path.join(profileDir, 'logs');
  const settingsDir = path.join(profileDir, 'settings');

  for (const dir of [
    rootDir,
    profileDir,
    databaseDir,
    backupsDir,
    productsDir,
    invoicesDir,
    reportsDir,
    logsDir,
    settingsDir,
  ]) {
    fs.mkdirSync(dir, { recursive: true });
  }

  return {
    rootDir,
    profileDir,
    databaseDir,
    dbPath: path.join(databaseDir, 'smartpos.db'),
    backupsDir,
    productsDir,
    invoicesDir,
    reportsDir,
    logsDir,
    settingsDir,
    profileMode,
  };
}

export function getFreeDiskBytes(targetDir: string): number {
  try {
    const stat = fs.statfsSync(targetDir);
    return Number(stat.bavail) * Number(stat.bsize);
  } catch {
    return 10 * 1024 * 1024 * 1024; // fallback 10GB if unavailable
  }
}

export function detectBackupDrives(): Array<{ label: string; path: string; type: 'drive_d' | 'usb' | 'local' }> {
  const drives: Array<{ label: string; path: string; type: 'drive_d' | 'usb' | 'local' }> = [];
  if (process.platform === 'win32') {
    for (const letter of ['D', 'E', 'F', 'G', 'H']) {
      const root = `${letter}:\\`;
      try {
        if (fs.existsSync(root)) {
          drives.push({
            label: letter === 'D' ? 'Ổ đĩa D (D:\\SmartPOS-Backups)' : `Ổ đĩa rời / phụ ${letter}: (${letter}:\\SmartPOS-Backups)`,
            path: path.join(root, 'SmartPOS-Backups'),
            type: letter === 'D' ? 'drive_d' : 'usb',
          });
        }
      } catch {
        // ignore inaccessible drives
      }
    }
  }
  return drives;
}
