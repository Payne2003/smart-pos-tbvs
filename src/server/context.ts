import type Database from 'better-sqlite3';
import type { FastifyReply, FastifyRequest } from 'fastify';
import type { AuthUser } from '@shared/types';
import type { PermissionCode } from '@shared/constants/permissions';
import { openDatabase, type DatabaseContext } from './db/connection';
import type { ProfileMode } from './db/paths';
import { verifyPassword } from './db/crypto';
import { seedDemoProfileIfEmpty } from './db/seed-demo';

declare module 'fastify' {
  interface FastifyRequest {
    authUser?: AuthUser;
  }
}

export class AppContext {
  public dbCtx: DatabaseContext;
  public readonly sessionSecret: string;
  public readonly startedAt: number = Date.now();
  public readonly serverVersion = '1.0.0';

  constructor(profileMode: ProfileMode, sessionSecret: string) {
    this.sessionSecret = sessionSecret;
    this.dbCtx = openDatabase(profileMode);
    if (profileMode === 'demo') {
      seedDemoProfileIfEmpty(this.dbCtx.db);
    }
  }

  get db(): Database.Database {
    return this.dbCtx.db;
  }

  get paths() {
    return this.dbCtx.paths;
  }

  reloadDatabase(profileMode?: ProfileMode): void {
    const mode = profileMode ?? this.dbCtx.paths.profileMode;
    try {
      if (this.dbCtx.db.open) {
        this.dbCtx.db.close();
      }
    } catch {
      // ignore if already closed during restore
    }
    this.dbCtx = openDatabase(mode);
    if (mode === 'demo') {
      seedDemoProfileIfEmpty(this.dbCtx.db);
    }
  }

  getUserWithPermissions(userId: number): AuthUser | null {
    const row = this.db
      .prepare(
        `SELECT u.id, u.username, u.full_name, u.phone, u.role_id, u.is_active,
                r.code as role_code, r.name as role_name
         FROM users u
         JOIN roles r ON r.id = u.role_id
         WHERE u.id = ?`
      )
      .get(userId) as
      | {
          id: number;
          username: string;
          full_name: string;
          phone: string | null;
          role_id: number;
          is_active: number;
          role_code: string;
          role_name: string;
        }
      | undefined;

    if (!row || !row.is_active) return null;

    const perms = (
      this.db
        .prepare('SELECT permission_code FROM role_permissions WHERE role_id = ?')
        .all(row.role_id) as Array<{ permission_code: PermissionCode }>
    ).map((p) => p.permission_code);

    return {
      ...row,
      permissions: perms,
    };
  }

  getUserBySessionToken(token: string): AuthUser | null {
    if (!token) return null;
    const session = this.db
      .prepare(
        `SELECT user_id FROM user_sessions
         WHERE token = ? AND datetime(expires_at) > datetime('now', 'localtime')`
      )
      .get(token) as { user_id: number } | undefined;
    if (!session) return null;
    return this.getUserWithPermissions(session.user_id);
  }

  verifyManagerApproval(
    approverUsername: string,
    approverSecret: string,
    requiredPermission: PermissionCode
  ): { ok: boolean; approver?: AuthUser; error?: string } {
    if (!approverUsername || !approverSecret) {
      return { ok: false, error: 'Thiếu tài khoản hoặc mật khẩu/PIN quản lý phê duyệt.' };
    }
    const row = this.db
      .prepare('SELECT id, password_hash, approval_pin_hash, is_active FROM users WHERE username = ?')
      .get(approverUsername.trim()) as
      | { id: number; password_hash: string; approval_pin_hash: string | null; is_active: number }
      | undefined;

    if (!row || !row.is_active) {
      return { ok: false, error: 'Tài khoản quản lý không tồn tại hoặc đã bị khóa.' };
    }
    const secretValid =
      verifyPassword(approverSecret, row.password_hash) ||
      (row.approval_pin_hash ? verifyPassword(approverSecret, row.approval_pin_hash) : false);
    if (!secretValid) {
      return { ok: false, error: 'Mật khẩu hoặc mã PIN quản lý không chính xác.' };
    }
    const user = this.getUserWithPermissions(row.id);
    if (!user || !user.permissions.includes(requiredPermission)) {
      return { ok: false, error: 'Tài khoản này không có quyền phê duyệt thao tác yêu cầu.' };
    }
    return { ok: true, approver: user };
  }

  writeAuditLog(entry: {
    userId?: number | null;
    userName?: string | null;
    action: string;
    entityType: string;
    entityId?: string | number | null;
    before?: unknown;
    after?: unknown;
    reason?: string | null;
    approvedBy?: number | null;
  }): void {
    this.db
      .prepare(
        `INSERT INTO audit_logs (user_id, user_name, action, entity_type, entity_id, before_json, after_json, reason, approved_by)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        entry.userId ?? null,
        entry.userName ?? null,
        entry.action,
        entry.entityType,
        entry.entityId !== undefined && entry.entityId !== null ? String(entry.entityId) : null,
        entry.before !== undefined ? JSON.stringify(entry.before) : null,
        entry.after !== undefined ? JSON.stringify(entry.after) : null,
        entry.reason ?? null,
        entry.approvedBy ?? null
      );
  }

  requireAuth = async (req: FastifyRequest, reply: FastifyReply) => {
    const authHeader = req.headers.authorization;
    const token = authHeader?.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';
    const user = this.getUserBySessionToken(token);
    if (!user) {
      return reply.code(401).send({ error: 'UNAUTHORIZED', message: 'Phiên đăng nhập đã hết hạn hoặc không hợp lệ.' });
    }
    req.authUser = user;
  };

  requirePermission = (permission: PermissionCode) => {
    return async (req: FastifyRequest, reply: FastifyReply) => {
      await this.requireAuth(req, reply);
      if (reply.sent) return;
      if (!req.authUser!.permissions.includes(permission)) {
        this.writeAuditLog({
          userId: req.authUser!.id,
          userName: req.authUser!.full_name,
          action: 'PERMISSION_DENIED',
          entityType: 'security',
          entityId: permission,
          reason: `Từ chối truy cập ${req.method} ${req.url}`,
        });
        return reply.code(403).send({
          error: 'FORBIDDEN',
          message: `Bạn không có quyền thực hiện chức năng này (${permission}).`,
        });
      }
    };
  };
}
