import type { ProfileMode } from './db/paths';
import { createServer } from './app';

async function main() {
  const port = Number(process.env.SMARTPOS_PORT || 38471);
  const host = '127.0.0.1'; // Strictly localhost ONLY! Never bind 0.0.0.0!
  const sessionSecret = process.env.SMARTPOS_SESSION_SECRET || 'smartpos-dev-local-secret';
  const profileMode: ProfileMode = process.env.SMARTPOS_PROFILE === 'demo' ? 'demo' : 'production';

  const { app, ctx } = await createServer({ profileMode, sessionSecret });

  const address = await app.listen({ port, host });

  // Notify Electron parent (if spawned via utilityProcess or fork)
  if (typeof process.send === 'function') {
    process.send({ type: 'ready', address, port: (app.server.address() as { port: number }).port });
  } else if (process.parentPort) {
    process.parentPort.postMessage({
      type: 'ready',
      address,
      port: (app.server.address() as { port: number }).port,
    });
  } else {
    console.log(`[SMART POS Server] Listening strictly on ${address} (profile=${profileMode})`);
  }

  const shutdown = async () => {
    try {
      await app.close();
      if (ctx.db.open) ctx.db.close();
    } finally {
      process.exit(0);
    }
  };

  process.on('SIGTERM', shutdown);
  process.on('SIGINT', shutdown);
  if (process.parentPort) {
    process.parentPort.on('message', (e) => {
      if (e.data?.type === 'shutdown') void shutdown();
    });
  }
}

main().catch((err) => {
  console.error('[SMART POS Server] Fatal startup error:', err);
  process.exit(1);
});
