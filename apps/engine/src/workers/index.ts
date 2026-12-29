import { startJobPoller, type JobHandler } from '../jobs/queue.js';
import { broadcastSendJob, resumeBroadcasts } from '../modules/broadcasts.js';
import { processReceiptJob, onReceiptJobDead } from './receipt-verifier.js';
import { processCuadraForwardJob, onCuadraForwardDead } from './cuadra-forward.js';
import { startEmailPolling } from './payment-email-poller.js';
import { runStyleAnalysis } from './style-worker.js';
import { startCollectionsScheduler } from './collections.js';
import { startAiResumeScheduler } from './ai-resume.js';
import { startDigestScheduler } from './digest.js';
import { startBackupScheduler } from './backup.js';
import { startPushDispatcher } from '../modules/push.js';
import { every } from '../jobs/schedule.js';
import { logger } from '../logger.js';
import { sweepFlowOrders } from '../modules/billing/flow.js';
import { sweepAutoRenewals } from '../modules/billing/flow-renewals.js';
import { sweepManualPlans } from '../modules/manual-plans.js';
import { sweepOrders } from '../modules/carta-orders.js';
import { sweepSunat } from '../modules/sunat.js';
import { runsStore, runsWhatsapp } from '../roles.js';

// Workers are in-process modules that consume durable jobs. Each role registers
// only the handlers + schedulers it owns; the shared job queue (role-scoped
// claims, see jobs/queue.ts) keeps the two backends from stealing each other's
// jobs. In ROLE=all every worker runs in the one process, exactly as before.
export async function registerWorkers() {
  const handlers: Record<string, JobHandler> = {};

  // WhatsApp-side jobs: receipt vision-verification, voice-DNA style analysis,
  // and bulk broadcast sends — all need the WhatsApp socket and/or its media.
  if (runsWhatsapp) {
    handlers['receipt.process'] = processReceiptJob;
    handlers['style.analyze'] = runStyleAnalysis;
    handlers['broadcast.send'] = broadcastSendJob;
    // Cuadra intake reads the stored WhatsApp media, so it lives with the socket.
    handlers['cuadra.forward'] = processCuadraForwardJob;
  }
  // Payment-email ingestion is no longer a durable job: it is a global sweep
  // (startEmailPolling below) so it can serve every tenant, not just the one
  // whose context happened to be active at boot.

  await startJobPoller(handlers, (payload, job) => {
    if (job.type === 'receipt.process') void onReceiptJobDead(payload);
    if (job.type === 'cuadra.forward') void onCuadraForwardDead(payload, job).catch(() => {});
  });

  if (runsWhatsapp) {
    // Runs after startJobPoller has requeued crashed 'running' jobs, so it only
    // enqueues for broadcasts that truly have no live send chain.
    await resumeBroadcasts();
  }
  if (runsStore) {
    startEmailPolling();
    startCollectionsScheduler();
    startAiResumeScheduler();
    startDigestScheduler();
    startBackupScheduler();
    startPushDispatcher();
    void sweepManualPlans().catch((err) => logger.warn({ err }, 'manual plan sweep failed'));
    every(5 * 60_000, 'flow order sweep', () => sweepFlowOrders());
    every(60 * 60_000, 'manual plan sweep', () => sweepManualPlans());
    every(10 * 60_000, 'auto renew sweep', () => sweepAutoRenewals());
    every(60 * 60_000, 'order sweep', () => sweepOrders());
    every(15 * 60_000, 'sunat sweep', () => sweepSunat());
  }
}
