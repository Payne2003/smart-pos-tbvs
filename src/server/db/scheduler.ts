import type { AppContext } from '../context';
import { getAllSettings } from './connection';
import { createFullBackup } from './backup';

export interface DailyBackupScheduler {
  runCheckNow: () => Promise<{ ran: boolean; filename?: string; reason: string }>;
  stop: () => void;
}

/**
 * Background daily backup scheduler (checks every 30 minutes).
 * Uses SQLite Online Backup API safely with WAL when auto_backup_daily is enabled
 * and no valid backup was recorded within the last 24 hours.
 */
export function startDailyBackupScheduler(ctx: AppContext, intervalMs = 30 * 60 * 1000): DailyBackupScheduler {
  let running = false;

  const runCheckNow = async (): Promise<{ ran: boolean; filename?: string; reason: string }> => {
    if (running) return { ran: false, reason: 'already_running' };
    if (!ctx.db.open) return { ran: false, reason: 'db_closed' };

    const settings = getAllSettings(ctx.db);
    if (!settings.setup_completed || !settings.auto_backup_daily) {
      return { ran: false, reason: 'disabled_or_uninitialized' };
    }

    const last = ctx.db
      .prepare("SELECT created_at FROM backup_logs WHERE integrity_ok = 1 ORDER BY id DESC LIMIT 1")
      .get() as { created_at: string } | undefined;

    if (last) {
      const ageHours = (Date.now() - new Date(last.created_at).getTime()) / (3600 * 1000);
      if (Number.isFinite(ageHours) && ageHours < 24) {
        return { ran: false, reason: 'recent_backup_exists' };
      }
    }

    running = true;
    try {
      const bak = await createFullBackup(ctx.db, ctx.paths, {
        destinationDir: settings.backup_dir || ctx.paths.backupsDir,
        destinationType: 'auto_daily',
        createdBy: null,
      });
      ctx.writeAuditLog({
        action: 'AUTO_DAILY_BACKUP',
        entityType: 'backup',
        entityId: bak.filename,
        after: { size_bytes: bak.size_bytes, file_path: bak.file_path },
      });
      return { ran: true, filename: bak.filename, reason: 'completed' };
    } catch (err) {
      return { ran: false, reason: err instanceof Error ? err.message : 'backup_error' };
    } finally {
      running = false;
    }
  };

  const timer = setInterval(() => {
    void runCheckNow();
  }, intervalMs);
  timer.unref();

  return {
    runCheckNow,
    stop: () => clearInterval(timer),
  };
}
