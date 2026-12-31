import type { FastifyInstance } from 'fastify';
import fs from 'node:fs';
import path from 'node:path';
import { z } from 'zod';
import { PERMISSIONS, PERMISSION_CATALOG } from '@shared/constants/permissions';
import { generateSecureToken, hashPassword, verifyPassword } from '../db/crypto';
import { getAllSettings, saveSettings } from '../db/connection';
import { createFullBackup, restoreFromBackupArchive, verifyBackupArchive } from '../db/backup';
import { detectBackupDrives, getFreeDiskBytes } from '../db/paths';
import type { AppContext } from '../context';
import { removeVietnameseTones } from '@shared/utils/vietnamese';

export function registerAuthSystemRoutes(app: FastifyInstance, ctx: AppContext): void {
  // Health check (accessible locally with session secret or Electron health probe)
  app.get('/api/health', async () => {
    const db = ctx.db;
    const settings = getAllSettings(db);
    const adminCount = (db.prepare('SELECT COUNT(*) as c FROM users').get() as { c: number }).c;
    const lastBackup = db
      .prepare('SELECT created_at FROM backup_logs WHERE integrity_ok = 1 ORDER BY id DESC LIMIT 1')
      .get() as { created_at: string } | undefined;

    let dbSizeBytes = 0;
    try {
      dbSizeBytes = fs.statSync(ctx.paths.dbPath).size;
    } catch {
      dbSizeBytes = 0;
    }

    const freeDiskBytes = getFreeDiskBytes(ctx.paths.profileDir);
    const diskWarning = freeDiskBytes < 1024 * 1024 * 1024; // < 1GB

    let backupOverdue = false;
    if (settings.setup_completed) {
      if (!lastBackup) {
        backupOverdue = true;
      } else {
        const diffMs = Date.now() - new Date(lastBackup.created_at).getTime();
        backupOverdue = diffMs > 48 * 3600 * 1000;
      }
    }

    return {
      ok: true,
      serverVersion: ctx.serverVersion,
      profileMode: ctx.paths.profileMode,
      dataDir: ctx.paths.profileDir,
      dbPath: ctx.paths.dbPath,
      dbIntegrityOk: ctx.dbCtx.integrityOk,
      dbSizeBytes,
      freeDiskBytes,
      diskWarning,
      lastBackupAt: lastBackup?.created_at ?? null,
      backupOverdue,
      uptimeSeconds: Math.floor((Date.now() - ctx.startedAt) / 1000),
      setupCompleted: Boolean(settings.setup_completed),
      hasAdminUser: adminCount > 0,
    };
  });

  // First-time Setup Wizard completion (only allowed when setup not completed OR no users exist)
  const setupSchema = z.object({
    store_name: z.string().min(2),
    store_tagline: z.string().optional(),
    store_phone: z.string().optional(),
    store_address: z.string().optional(),
    store_tax_code: z.string().optional(),
    logo_path: z.string().optional(),
    admin_username: z.string().min(3),
    admin_password: z.string().min(4),
    admin_full_name: z.string().min(2),
    admin_phone: z.string().optional(),
    admin_approval_pin: z.string().optional(),
    warehouses: z
      .array(z.object({ code: z.string().min(1), name: z.string().min(1), type: z.string() }))
      .optional(),
    printer_receipt_name: z.string().optional(),
    printer_receipt_width: z.enum(['80mm', '58mm']).optional(),
    printer_a4_name: z.string().optional(),
    printer_barcode_name: z.string().optional(),
    silent_print: z.boolean().optional(),
    bank_bin: z.string().optional(),
    bank_name: z.string().optional(),
    bank_account_number: z.string().optional(),
    bank_account_name: z.string().optional(),
    backup_dir: z.string().optional(),
    auto_backup_daily: z.boolean().optional(),
    auto_backup_shift_close: z.boolean().optional(),
  });

  app.post('/api/setup/complete', async (req, reply) => {
    const db = ctx.db;
    const settings = getAllSettings(db);
    const userCount = (db.prepare('SELECT COUNT(*) as c FROM users').get() as { c: number }).c;
    if (settings.setup_completed && userCount > 0) {
      return reply.code(400).send({ error: 'ALREADY_SETUP', message: 'Hệ thống đã hoàn tất cài đặt lần đầu.' });
    }

    const body = setupSchema.parse(req.body);
    const ownerRole = db.prepare("SELECT id FROM roles WHERE code = 'owner'").get() as { id: number };

    const tx = db.transaction(() => {
      const pwHash = hashPassword(body.admin_password);
      const pinHash = body.admin_approval_pin ? hashPassword(body.admin_approval_pin) : null;

      let adminId: number;
      const existing = db.prepare('SELECT id FROM users WHERE username = ?').get(body.admin_username.trim()) as
        | { id: number }
        | undefined;
      if (existing) {
        adminId = existing.id;
        db.prepare(
          'UPDATE users SET password_hash = ?, approval_pin_hash = ?, full_name = ?, phone = ?, role_id = ?, is_active = 1 WHERE id = ?'
        ).run(pwHash, pinHash, body.admin_full_name.trim(), body.admin_phone ?? '', ownerRole.id, adminId);
      } else {
        adminId = Number(
          db
            .prepare(
              `INSERT INTO users (username, password_hash, approval_pin_hash, full_name, phone, role_id)
               VALUES (?, ?, ?, ?, ?, ?)`
            )
            .run(body.admin_username.trim(), pwHash, pinHash, body.admin_full_name.trim(), body.admin_phone ?? '', ownerRole.id)
            .lastInsertRowid
        );
      }

      if (body.warehouses && body.warehouses.length > 0) {
        for (const wh of body.warehouses) {
          db.prepare(
            `INSERT INTO warehouses (code, name, type)
             VALUES (?, ?, ?)
             ON CONFLICT(code) DO UPDATE SET name = excluded.name, type = excluded.type`
          ).run(wh.code.trim().toUpperCase(), wh.name.trim(), wh.type);
        }
      }

      saveSettings(db, {
        store_name: body.store_name.trim(),
        store_tagline: body.store_tagline ?? '',
        store_phone: body.store_phone ?? '',
        store_address: body.store_address ?? '',
        store_tax_code: body.store_tax_code ?? '',
        logo_path: body.logo_path ?? '',
        printer_receipt_name: body.printer_receipt_name ?? '',
        printer_receipt_width: body.printer_receipt_width ?? '80mm',
        printer_a4_name: body.printer_a4_name ?? '',
        printer_barcode_name: body.printer_barcode_name ?? '',
        silent_print: body.silent_print ?? false,
        bank_bin: body.bank_bin ?? '970436',
        bank_name: body.bank_name ?? 'Vietcombank',
        bank_account_number: body.bank_account_number ?? '',
        bank_account_name: body.bank_account_name ?? '',
        backup_dir: body.backup_dir || ctx.paths.backupsDir,
        auto_backup_daily: body.auto_backup_daily ?? true,
        auto_backup_shift_close: body.auto_backup_shift_close ?? true,
        setup_completed: true,
      });

      const token = generateSecureToken(32);
      db.prepare(
        `INSERT INTO user_sessions (token, user_id, terminal_name, expires_at)
         VALUES (?, ?, 'POS-01', datetime('now', 'localtime', '+30 days'))`
      ).run(token, adminId);

      ctx.writeAuditLog({
        userId: adminId,
        userName: body.admin_full_name.trim(),
        action: 'SETUP_COMPLETED',
        entityType: 'system',
        entityId: 'wizard',
        after: { store_name: body.store_name },
      });

      return { token, user: ctx.getUserWithPermissions(adminId) };
    });

    return tx();
  });

  // Switch between Production and Isolated Demo Mode
  app.post('/api/system/switch-profile', async (req) => {
    const body = z.object({ mode: z.enum(['production', 'demo']) }).parse(req.body);
    ctx.reloadDatabase(body.mode);
    return { ok: true, profileMode: ctx.paths.profileMode };
  });

  // Login / Logout / Current user
  app.post('/api/auth/login', async (req, reply) => {
    const body = z
      .object({
        username: z.string().min(1),
        password: z.string().min(1),
        terminalName: z.string().optional(),
      })
      .parse(req.body);

    const row = ctx.db
      .prepare('SELECT id, password_hash, full_name, is_active FROM users WHERE username = ?')
      .get(body.username.trim()) as
      | { id: number; password_hash: string; full_name: string; is_active: number }
      | undefined;

    if (!row || !row.is_active || !verifyPassword(body.password, row.password_hash)) {
      ctx.writeAuditLog({
        action: 'LOGIN_FAILED',
        entityType: 'auth',
        entityId: body.username.trim(),
        reason: 'Sai tên đăng nhập hoặc mật khẩu',
      });
      return reply.code(401).send({ error: 'INVALID_CREDENTIALS', message: 'Tên đăng nhập hoặc mật khẩu không đúng.' });
    }

    const token = generateSecureToken(32);
    ctx.db
      .prepare(
        `INSERT INTO user_sessions (token, user_id, terminal_name, expires_at)
         VALUES (?, ?, ?, datetime('now', 'localtime', '+7 days'))`
      )
      .run(token, row.id, body.terminalName || 'POS-01');

    ctx.db
      .prepare("UPDATE users SET last_login_at = datetime('now', 'localtime') WHERE id = ?")
      .run(row.id);

    ctx.writeAuditLog({
      userId: row.id,
      userName: row.full_name,
      action: 'LOGIN',
      entityType: 'auth',
      entityId: row.id,
    });

    return {
      token,
      user: ctx.getUserWithPermissions(row.id),
      settings: getAllSettings(ctx.db),
    };
  });

  app.post('/api/auth/logout', { preHandler: ctx.requireAuth }, async (req) => {
    const authHeader = req.headers.authorization || '';
    const token = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';
    if (token) {
      ctx.db.prepare('DELETE FROM user_sessions WHERE token = ?').run(token);
    }
    ctx.writeAuditLog({
      userId: req.authUser!.id,
      userName: req.authUser!.full_name,
      action: 'LOGOUT',
      entityType: 'auth',
      entityId: req.authUser!.id,
    });
    return { ok: true };
  });

  app.get('/api/auth/me', { preHandler: ctx.requireAuth }, async (req) => {
    return {
      user: req.authUser,
      settings: getAllSettings(ctx.db),
    };
  });

  app.post('/api/auth/unlock', { preHandler: ctx.requireAuth }, async (req, reply) => {
    const body = z.object({ secret: z.string().min(1) }).parse(req.body);
    const row = ctx.db
      .prepare('SELECT password_hash, approval_pin_hash FROM users WHERE id = ?')
      .get(req.authUser!.id) as { password_hash: string; approval_pin_hash: string | null } | undefined;
    const valid =
      row &&
      (verifyPassword(body.secret, row.password_hash) ||
        (row.approval_pin_hash ? verifyPassword(body.secret, row.approval_pin_hash) : false));
    if (!valid) {
      return reply.code(401).send({ error: 'INVALID_SECRET', message: 'Mật khẩu hoặc mã PIN mở khóa không đúng.' });
    }
    return { ok: true };
  });

  app.post('/api/auth/verify-approval', { preHandler: ctx.requireAuth }, async (req, reply) => {
    const body = z
      .object({
        username: z.string().min(1),
        secret: z.string().min(1),
        permission: z.string().min(1),
      })
      .parse(req.body);
    const check = ctx.verifyManagerApproval(body.username, body.secret, body.permission as never);
    if (!check.ok) {
      return reply.code(403).send({ ok: false, message: check.error });
    }
    return { ok: true, approver: { id: check.approver!.id, full_name: check.approver!.full_name } };
  });

  // Public/Auth Settings
  app.get('/api/settings', async () => {
    return getAllSettings(ctx.db);
  });

  app.put('/api/settings', { preHandler: ctx.requirePermission(PERMISSIONS.SETTINGS_MANAGE) }, async (req) => {
    const before = getAllSettings(ctx.db);
    const patch = req.body as Record<string, unknown>;
    const updated = saveSettings(ctx.db, patch);
    ctx.writeAuditLog({
      userId: req.authUser!.id,
      userName: req.authUser!.full_name,
      action: 'UPDATE_SETTINGS',
      entityType: 'settings',
      before,
      after: updated,
    });
    return updated;
  });

  // Upload media (logo, product image, breakage photo, delivery proof) — stored offline in %LOCALAPPDATA%\SmartPOS\
  app.post('/api/upload', async (req, reply) => {
    const data = await req.file();
    if (!data) {
      return reply.code(400).send({ error: 'NO_FILE', message: 'Không có tệp tải lên.' });
    }
    const query = req.query as { folder?: string };
    const folder = query.folder === 'settings' ? 'settings' : 'products';
    const destDir = folder === 'settings' ? ctx.paths.settingsDir : ctx.paths.productsDir;
    const ext = path.extname(data.filename || '.png').toLowerCase() || '.png';
    const safeExt = ['.png', '.jpg', '.jpeg', '.webp', '.svg', '.pdf'].includes(ext) ? ext : '.png';
    const filename = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}${safeExt}`;
    const fullPath = path.join(destDir, filename);
    const buffer = await data.toBuffer();
    fs.writeFileSync(fullPath, buffer);
    return {
      ok: true,
      filename,
      relativeUrl: `/api/media/${folder}/${filename}`,
      fullPath,
    };
  });

  // Serve local media files safely (no path traversal)
  app.get('/api/media/:folder/:filename', async (req, reply) => {
    const params = req.params as { folder: string; filename: string };
    if (!['products', 'settings'].includes(params.folder)) {
      return reply.code(400).send({ error: 'INVALID_FOLDER' });
    }
    const baseName = path.basename(params.filename);
    const targetDir = params.folder === 'settings' ? ctx.paths.settingsDir : ctx.paths.productsDir;
    const fullPath = path.join(targetDir, baseName);
    if (!fs.existsSync(fullPath)) {
      return reply.code(404).send({ error: 'NOT_FOUND' });
    }
    const ext = path.extname(baseName).toLowerCase();
    const mimeMap: Record<string, string> = {
      '.png': 'image/png',
      '.jpg': 'image/jpeg',
      '.jpeg': 'image/jpeg',
      '.webp': 'image/webp',
      '.svg': 'image/svg+xml',
      '.pdf': 'application/pdf',
    };
    reply.header('Content-Type', mimeMap[ext] || 'application/octet-stream');
    reply.header('Cache-Control', 'public, max-age=86400');
    return reply.send(fs.createReadStream(fullPath));
  });

  // Staff & RBAC management
  app.get('/api/staff/roles', { preHandler: ctx.requirePermission(PERMISSIONS.STAFF_VIEW) }, async () => {
    const roles = ctx.db.prepare('SELECT * FROM roles ORDER BY id ASC').all() as Array<Record<string, unknown>>;
    const perms = ctx.db.prepare('SELECT role_id, permission_code FROM role_permissions').all() as Array<{
      role_id: number;
      permission_code: string;
    }>;
    const permMap = new Map<number, string[]>();
    for (const p of perms) {
      const list = permMap.get(p.role_id) ?? [];
      list.push(p.permission_code);
      permMap.set(p.role_id, list);
    }
    return {
      roles: roles.map((r) => ({ ...r, permissions: permMap.get(Number(r.id)) ?? [] })),
      catalog: PERMISSION_CATALOG,
    };
  });

  app.put(
    '/api/staff/roles/:id/permissions',
    { preHandler: ctx.requirePermission(PERMISSIONS.STAFF_MANAGE) },
    async (req) => {
      const roleId = Number((req.params as { id: string }).id);
      const body = z.object({ permissions: z.array(z.string()) }).parse(req.body);
      const before = (
        ctx.db.prepare('SELECT permission_code FROM role_permissions WHERE role_id = ?').all(roleId) as Array<{
          permission_code: string;
        }>
      ).map((r) => r.permission_code);

      const tx = ctx.db.transaction(() => {
        ctx.db.prepare('DELETE FROM role_permissions WHERE role_id = ?').run(roleId);
        const ins = ctx.db.prepare('INSERT OR IGNORE INTO role_permissions (role_id, permission_code) VALUES (?, ?)');
        for (const p of body.permissions) {
          ins.run(roleId, p);
        }
      });
      tx();

      ctx.writeAuditLog({
        userId: req.authUser!.id,
        userName: req.authUser!.full_name,
        action: 'UPDATE_ROLE_PERMISSIONS',
        entityType: 'role',
        entityId: roleId,
        before,
        after: body.permissions,
      });

      return { ok: true };
    }
  );

  app.get('/api/staff/users', { preHandler: ctx.requirePermission(PERMISSIONS.STAFF_VIEW) }, async () => {
    return ctx.db
      .prepare(
        `SELECT u.id, u.username, u.full_name, u.phone, u.email, u.role_id, u.is_active, u.last_login_at, u.created_at,
                r.code as role_code, r.name as role_name
         FROM users u
         JOIN roles r ON r.id = u.role_id
         ORDER BY u.id ASC`
      )
      .all();
  });

  app.post('/api/staff/users', { preHandler: ctx.requirePermission(PERMISSIONS.STAFF_MANAGE) }, async (req) => {
    const body = z
      .object({
        username: z.string().min(3),
        password: z.string().min(4),
        approval_pin: z.string().optional(),
        full_name: z.string().min(2),
        phone: z.string().optional(),
        email: z.string().optional(),
        role_id: z.number().int().positive(),
      })
      .parse(req.body);

    const pwHash = hashPassword(body.password);
    const pinHash = body.approval_pin ? hashPassword(body.approval_pin) : null;
    const res = ctx.db
      .prepare(
        `INSERT INTO users (username, password_hash, approval_pin_hash, full_name, phone, email, role_id)
         VALUES (?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        body.username.trim(),
        pwHash,
        pinHash,
        body.full_name.trim(),
        body.phone ?? '',
        body.email ?? '',
        body.role_id
      );

    ctx.writeAuditLog({
      userId: req.authUser!.id,
      userName: req.authUser!.full_name,
      action: 'CREATE_USER',
      entityType: 'user',
      entityId: Number(res.lastInsertRowid),
      after: { username: body.username, full_name: body.full_name, role_id: body.role_id },
    });

    return { id: Number(res.lastInsertRowid) };
  });

  app.put('/api/staff/users/:id', { preHandler: ctx.requirePermission(PERMISSIONS.STAFF_MANAGE) }, async (req) => {
    const id = Number((req.params as { id: string }).id);
    const body = z
      .object({
        full_name: z.string().min(2).optional(),
        phone: z.string().optional(),
        email: z.string().optional(),
        role_id: z.number().int().positive().optional(),
        is_active: z.number().int().min(0).max(1).optional(),
        password: z.string().min(4).optional(),
        approval_pin: z.string().min(4).optional(),
      })
      .parse(req.body);

    const before = ctx.db.prepare('SELECT id, username, full_name, role_id, is_active FROM users WHERE id = ?').get(id);
    const sets: string[] = ["updated_at = datetime('now', 'localtime')"];
    const args: unknown[] = [];

    if (body.full_name !== undefined) {
      sets.push('full_name = ?');
      args.push(body.full_name.trim());
    }
    if (body.phone !== undefined) {
      sets.push('phone = ?');
      args.push(body.phone);
    }
    if (body.email !== undefined) {
      sets.push('email = ?');
      args.push(body.email);
    }
    if (body.role_id !== undefined) {
      sets.push('role_id = ?');
      args.push(body.role_id);
    }
    if (body.is_active !== undefined) {
      sets.push('is_active = ?');
      args.push(body.is_active);
    }
    if (body.password) {
      sets.push('password_hash = ?');
      args.push(hashPassword(body.password));
    }
    if (body.approval_pin) {
      sets.push('approval_pin_hash = ?');
      args.push(hashPassword(body.approval_pin));
    }

    args.push(id);
    ctx.db.prepare(`UPDATE users SET ${sets.join(', ')} WHERE id = ?`).run(...args);

    ctx.writeAuditLog({
      userId: req.authUser!.id,
      userName: req.authUser!.full_name,
      action: 'UPDATE_USER',
      entityType: 'user',
      entityId: id,
      before,
      after: { ...body, password: body.password ? '***' : undefined, approval_pin: body.approval_pin ? '***' : undefined },
    });

    return { ok: true };
  });

  // Audit logs
  app.get('/api/audit-logs', { preHandler: ctx.requirePermission(PERMISSIONS.AUDIT_VIEW) }, async (req) => {
    const q = req.query as { action?: string; entity_type?: string; search?: string; page?: string; limit?: string };
    const page = Math.max(1, Number(q.page || 1));
    const limit = Math.min(200, Math.max(10, Number(q.limit || 50)));
    const offset = (page - 1) * limit;

    const conds: string[] = ['1=1'];
    const args: unknown[] = [];
    if (q.action) {
      conds.push('a.action = ?');
      args.push(q.action);
    }
    if (q.entity_type) {
      conds.push('a.entity_type = ?');
      args.push(q.entity_type);
    }
    if (q.search) {
      conds.push('(a.user_name LIKE ? OR a.entity_id LIKE ? OR a.reason LIKE ? OR a.action LIKE ?)');
      const pat = `%${q.search}%`;
      args.push(pat, pat, pat, pat);
    }

    const where = conds.join(' AND ');
    const total = (ctx.db.prepare(`SELECT COUNT(*) as c FROM audit_logs a WHERE ${where}`).get(...args) as { c: number }).c;
    const rows = ctx.db
      .prepare(
        `SELECT a.*, u2.full_name as approver_name
         FROM audit_logs a
         LEFT JOIN users u2 ON u2.id = a.approved_by
         WHERE ${where}
         ORDER BY a.id DESC
         LIMIT ? OFFSET ?`
      )
      .all(...args, limit, offset);

    return { items: rows, total, page, limit };
  });

  // Backups & Restore
  app.get('/api/backups', { preHandler: ctx.requireAuth }, async () => {
    const logs = ctx.db.prepare('SELECT * FROM backup_logs ORDER BY id DESC LIMIT 100').all();
    const drives = detectBackupDrives();
    const settings = getAllSettings(ctx.db);
    return {
      logs,
      drives,
      defaultBackupDir: settings.backup_dir || ctx.paths.backupsDir,
      dataDir: ctx.paths.profileDir,
    };
  });

  app.post('/api/backups/create', { preHandler: ctx.requirePermission(PERMISSIONS.BACKUP_RESTORE) }, async (req) => {
    const body = z
      .object({
        destinationDir: z.string().optional(),
        destinationType: z.enum(['local', 'usb', 'drive_d', 'shift_close', 'auto_daily']).optional(),
      })
      .parse(req.body ?? {});
    const settings = getAllSettings(ctx.db);
    const result = await createFullBackup(ctx.db, ctx.paths, {
      destinationDir: body.destinationDir || settings.backup_dir || ctx.paths.backupsDir,
      destinationType: body.destinationType ?? 'local',
      createdBy: req.authUser!.id,
    });
    ctx.writeAuditLog({
      userId: req.authUser!.id,
      userName: req.authUser!.full_name,
      action: 'CREATE_BACKUP',
      entityType: 'backup',
      entityId: result.filename,
      after: result,
    });
    return result;
  });

  app.post('/api/backups/verify', { preHandler: ctx.requirePermission(PERMISSIONS.BACKUP_RESTORE) }, async (req) => {
    const body = z.object({ filePath: z.string().min(1) }).parse(req.body);
    return verifyBackupArchive(body.filePath);
  });

  app.post('/api/backups/restore', { preHandler: ctx.requirePermission(PERMISSIONS.BACKUP_RESTORE) }, async (req) => {
    const body = z.object({ filePath: z.string().min(1) }).parse(req.body);
    const userId = req.authUser!.id;
    const userName = req.authUser!.full_name;
    const res = await restoreFromBackupArchive(ctx.db, ctx.paths, body.filePath, userId);
    // Re-open the restored database cleanly
    ctx.reloadDatabase(ctx.paths.profileMode);
    ctx.writeAuditLog({
      userId: null,
      userName,
      action: 'RESTORE_BACKUP',
      entityType: 'backup',
      entityId: path.basename(body.filePath),
      after: res,
    });
    return { ok: true, ...res };
  });

  // Global search in top bar
  app.get('/api/search/global', { preHandler: ctx.requireAuth }, async (req) => {
    const q = ((req.query as { q?: string }).q || '').trim();
    if (!q) return { products: [], orders: [], customers: [], projects: [], warranties: [] };
    const pat = `%${q}%`;
    const unsignedPat = `%${removeVietnameseTones(q)}%`;

    const products = ctx.db
      .prepare(
        `SELECT id, sku, barcode, manufacturer_code, name, retail_price
         FROM products
         WHERE is_active = 1 AND (sku LIKE ? OR barcode = ? OR manufacturer_code LIKE ? OR name_unsigned LIKE ?)
         LIMIT 8`
      )
      .all(pat, q, pat, unsignedPat);

    const orders = ctx.db
      .prepare(
        `SELECT o.id, o.code, o.doc_type, o.status, o.grand_total, o.created_at, c.name as customer_name
         FROM sales_orders o
         LEFT JOIN customers c ON c.id = o.customer_id
         WHERE o.code LIKE ? OR c.phone LIKE ? OR c.name_unsigned LIKE ?
         ORDER BY o.id DESC LIMIT 6`
      )
      .all(pat, pat, unsignedPat);

    const customers = ctx.db
      .prepare(
        `SELECT id, code, name, phone, debt_balance, deposit_balance
         FROM customers
         WHERE phone LIKE ? OR name_unsigned LIKE ? OR code LIKE ?
         LIMIT 6`
      )
      .all(pat, unsignedPat, pat);

    const projects = ctx.db
      .prepare(
        `SELECT p.id, p.code, p.name, p.status, c.name as customer_name
         FROM projects p JOIN customers c ON c.id = p.customer_id
         WHERE p.code LIKE ? OR p.name LIKE ? OR c.phone LIKE ?
         LIMIT 5`
      )
      .all(pat, pat, pat);

    const warranties = ctx.db
      .prepare(
        `SELECT id, code, customer_phone, product_name, serial_number, status
         FROM warranties
         WHERE code LIKE ? OR customer_phone LIKE ? OR serial_number LIKE ?
         LIMIT 5`
      )
      .all(pat, pat, pat);

    return { products, orders, customers, projects, warranties };
  });
}
