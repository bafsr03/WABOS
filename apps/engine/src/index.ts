import { logger } from './logger.js';
import { initDb } from './db/index.js';
import { startApi } from './api/server.js';
import { closeAllConnections, resumeConnections } from './wa/connection.js';
import { repliesIdle } from './wa/inbound.js';
import { sendsIdle } from './wa/outbound.js';
import { jobsIdle, stopJobs } from './jobs/queue.js';
import { waitUntil } from './jobs/schedule.js';
import { registerWorkers } from './workers/index.js';
import { startEventBridge } from './events.js';
import { role, runsWhatsapp } from './roles.js';
import { assertProductionSecrets } from './security/boot-check.js';

// A stray promise rejection must not take the whole store down. Baileys in
// particular rejects from inside its own retry loops (e.g. sendRetryRequest →
// 'bad-request' after a failed decrypt) where no caller can catch it; with
// Node's default (throw) that crash-looped production on 2026-12-22.
process.on('unhandledRejection', (err) => {
  logger.error({ err }, 'unhandled promise rejection (kept running)');
});

async function main() {
  assertProductionSecrets(process.env, role); // never boot production on dev secrets
  await initDb();            // run migrations + idempotent seeds before anything queries
  await startEventBridge();  // LISTEN for the other backend's events (no-op in ROLE=all)
  await registerWorkers();   // registers only this role's job handlers + schedulers
  const app = await startApi(); // store role serves the full API+WS; whatsapp role serves media + /internal/*
  if (runsWhatsapp) {
    await resumeConnections(); // reconnect every business that already has stored creds
  }
  logger.info({ role }, 'WABOS engine is running');

  // A deploy sends SIGTERM and waits 30 s (stop_grace_period). Finish what a
  // customer is waiting for, then leave.
  let leaving = false;
  const shutdown = async (signal: string) => {
    if (leaving) return;
    leaving = true;
    logger.info({ signal }, 'shutting down');
    setTimeout(() => process.exit(1), 28_000).unref();
    stopJobs();
    await Promise.race([app.close(), new Promise((r) => setTimeout(r, 5000))]);
    const done = await waitUntil(() => jobsIdle() && repliesIdle() && sendsIdle(), 18_000);
    closeAllConnections();
    await new Promise((r) => setTimeout(r, 300)); // last session writes
    logger.info({ finishedEverything: done }, 'stopped');
    process.exit(0);
  };
  process.on('SIGTERM', () => void shutdown('SIGTERM'));
  process.on('SIGINT', () => void shutdown('SIGINT'));
}

main().catch((err) => {
  logger.error({ err }, 'engine failed to start');
  process.exit(1);
});
