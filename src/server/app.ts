import Fastify, { type FastifyInstance } from 'fastify';
import cors from '@fastify/cors';
import multipart from '@fastify/multipart';
import { ZodError } from 'zod';
import type { ProfileMode } from './db/paths';
import { AppContext } from './context';
import { registerAuthSystemRoutes } from './routes/auth-system.routes';
import { registerProductsPricingRoutes } from './routes/products-pricing.routes';
import { registerInventoryPurchasingRoutes } from './routes/inventory-purchasing.routes';
import { registerSalesFinanceRoutes } from './routes/sales-finance.routes';
import { registerCrmFulfillmentRoutes } from './routes/crm-fulfillment.routes';
import { registerDashboardReportsRoutes } from './routes/dashboard-reports.routes';
import { startDailyBackupScheduler, type DailyBackupScheduler } from './db/scheduler';

export interface CreateServerOptions {
  profileMode?: ProfileMode;
  sessionSecret: string;
  enableAutoBackupScheduler?: boolean;
}

export async function createServer(
  options: CreateServerOptions
): Promise<{ app: FastifyInstance; ctx: AppContext; backupScheduler: DailyBackupScheduler | null }> {
  const ctx = new AppContext(options.profileMode ?? 'production', options.sessionSecret);

  const app = Fastify({
    logger: false,
    bodyLimit: 25 * 1024 * 1024, // 25MB for Excel imports & photo uploads
  });

  // Strict local-only CORS: only allow file:// (Electron renderer) and localhost/127.0.0.1 dev server
  await app.register(cors, {
    origin: (origin, cb) => {
      if (!origin || origin === 'null' || origin.startsWith('http://127.0.0.1') || origin.startsWith('http://localhost') || origin.startsWith('file://')) {
        cb(null, true);
      } else {
        cb(new Error('Origin not allowed by SMART POS local security policy'), false);
      }
    },
    credentials: true,
    allowedHeaders: ['Content-Type', 'Authorization', 'X-SmartPOS-Session'],
  });

  await app.register(multipart, {
    limits: { fileSize: 20 * 1024 * 1024 },
  });

  // Per-launch session secret protection so external websites/tabs cannot call the local API!
  app.addHook('onRequest', async (req, reply) => {
    // Allow health check & media image display & direct download routes cleanly
    if (
      req.url.startsWith('/api/health') ||
      req.url.startsWith('/api/media/') ||
      req.url.startsWith('/api/products/template')
    ) {
      return;
    }
    const headerSecret = req.headers['x-smartpos-session'];
    if (headerSecret !== ctx.sessionSecret) {
      return reply.code(403).send({
        error: 'INVALID_LOCAL_SESSION',
        message: 'Truy cập API nội bộ bị từ chối: thiếu khóa xác thực phiên ứng dụng.',
      });
    }
  });

  // Unified Vietnamese error handler
  app.setErrorHandler((err, _req, reply) => {
    if (err instanceof ZodError) {
      return reply.code(400).send({
        error: 'VALIDATION_ERROR',
        message: err.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; '),
        issues: err.issues,
      });
    }
    const customErr = err as Error & { statusCode?: number; code?: string; details?: unknown };
    const status = customErr.statusCode && customErr.statusCode >= 400 ? customErr.statusCode : 400;
    return reply.code(status).send({
      error: customErr.code || 'APP_ERROR',
      message: customErr.message || 'Đã xảy ra lỗi xử lý trên máy chủ nội bộ.',
      details: customErr.details,
    });
  });

  registerAuthSystemRoutes(app, ctx);
  registerProductsPricingRoutes(app, ctx);
  registerInventoryPurchasingRoutes(app, ctx);
  registerSalesFinanceRoutes(app, ctx);
  registerCrmFulfillmentRoutes(app, ctx);
  registerDashboardReportsRoutes(app, ctx);

  const backupScheduler =
    options.enableAutoBackupScheduler !== false ? startDailyBackupScheduler(ctx) : null;

  app.addHook('onClose', async () => {
    backupScheduler?.stop();
  });

  return { app, ctx, backupScheduler };
}
