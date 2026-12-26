import { one, none } from '../db/index.js';
import { config } from '../config.js';
import { logger } from '../logger.js';
import { currentBusinessId, runWithBusiness } from '../context.js';

// Durable job queue on Postgres: jobs survive restarts and get retried with
// backoff. Claiming uses UPDATE … WHERE id = (SELECT … FOR UPDATE SKIP LOCKED)
// so it's race-free even across concurrent workers/processes. The handler
// signature maps 1:1 to a BullMQ processor for a future swap.

export interface Job {
  id: number;
  business_id: number;
  type: string;
  payload: string;
  status: 'queued' | 'running' | 'done' | 'failed' | 'dead';
  attempts: number;
  max_attempts: number;
  run_at: number;
  last_error: string | null;
}

export type JobHandler = (payload: any, job: Job) => Promise<void>;
export type DeadJobHandler = (payload: any, job: Job) => void;

const POLL_INTERVAL_MS = 5000;

let handlers: Record<string, JobHandler> = {};
let onDead: DeadJobHandler | undefined;
let started = false;

export async function enqueueJob(type: string, payload: object, runAt?: number): Promise<number> {
  const row = await one<{ id: number }>(
    'INSERT INTO jobs (business_id, type, payload, run_at) VALUES ($1, $2, $3, $4) RETURNING id',
    [currentBusinessId(), type, JSON.stringify(payload), runAt ?? Math.floor(Date.now() / 1000)],
  );
  return row!.id;
}

export function pokePoller() {
  for (const lane of lanes) void pump(lane);
}

// Several shops' jobs run side by side, never two of one shop: its receipts are
// still checked in order. Style analysis (minutes of AI calls) has its own lane,
// so it never holds a place a receipt is waiting for.
interface Lane { types: string[]; max: number; busy: Map<number, number>; pumping: boolean; again: boolean }
const SLOW_TYPES = ['style.analyze'];
let lanes: Lane[] = [];
let stopping = false;

async function claimNextJob(lane: Lane): Promise<Job | undefined> {
  const now = Math.floor(Date.now() / 1000);
  // Only claim job types this process registered a handler for. Under the split
  // the store and whatsapp backends poll the same jobs table but each owns a
  // disjoint set of types, so a store job is never claimed by whatsapp (or vice
  // versa) and left to die with "no handler".
  return one<Job>(`
    UPDATE jobs SET status = 'running', updated_at = (extract(epoch from now())::bigint)
    WHERE id = (
      SELECT id FROM jobs WHERE status = 'queued' AND run_at <= $1 AND type = ANY($2) AND business_id <> ALL($3::bigint[])
      ORDER BY id FOR UPDATE SKIP LOCKED LIMIT 1
    )
    RETURNING *
  `, [now, lane.types, [...lane.busy.keys()]]);
}

/** Fills the lane's free places. Each finished job calls it again. */
async function pump(lane: Lane): Promise<void> {
  if (lane.pumping) { lane.again = true; return; }
  lane.pumping = true;
  try {
    do {
      lane.again = false;
      while (!stopping && lane.busy.size < lane.max) {
        const job = await claimNextJob(lane);
        if (!job) break;
        lane.busy.set(job.business_id, job.id);
        void runJob(job)
          .catch((err) => logger.error({ err, jobId: job.id }, 'could not record the job result'))
          .finally(() => { lane.busy.delete(job.business_id); void pump(lane); });
      }
    } while (lane.again);
  } catch (err) {
    logger.error({ err }, 'could not claim a job');
  } finally {
    lane.pumping = false;
  }
}

async function runJob(job: Job): Promise<void> {
  let payload: any;
  // The handler runs inside the job's business context so every downstream
  // query scopes to the right tenant.
  try {
    payload = JSON.parse(job.payload);
    await runWithBusiness(job.business_id, () => handlers[job.type](payload, job));
  } catch (err: any) {
    const attempts = job.attempts + 1;
    const message = String(err?.message ?? err).slice(0, 500);
    if (attempts >= job.max_attempts) {
      logger.error({ jobId: job.id, type: job.type, err }, 'job dead after max attempts');
      await none(`UPDATE jobs SET status = 'dead', attempts = $1, last_error = $2, updated_at = (extract(epoch from now())::bigint) WHERE id = $3`,
        [attempts, message, job.id]);
      try { runWithBusiness(job.business_id, () => onDead?.(payload, { ...job, attempts })); } catch { /* never break the loop */ }
    } else {
      const backoff = attempts * attempts * 30;
      logger.warn({ jobId: job.id, type: job.type, attempts, backoff, err }, 'job failed, retrying');
      await none(`UPDATE jobs SET status = 'queued', attempts = $1, last_error = $2, run_at = (extract(epoch from now())::bigint) + $3, updated_at = (extract(epoch from now())::bigint) WHERE id = $4`,
        [attempts, message, backoff, job.id]);
    }
    return;
  }
  await none(`UPDATE jobs SET status = 'done', updated_at = (extract(epoch from now())::bigint) WHERE id = $1`, [job.id]);
}

/** Shutdown: take no new jobs. Ones still running at exit go back to the queue on the next boot. */
export const stopJobs = () => { stopping = true; };
export const jobsIdle = () => lanes.every((l) => l.busy.size === 0 && !l.pumping);

export async function startJobPoller(jobHandlers: Record<string, JobHandler>, deadJobHandler?: DeadJobHandler) {
  if (started) throw new Error('job poller already started');
  started = true;
  handlers = jobHandlers;
  const handledTypes = Object.keys(jobHandlers);
  const lane = (types: string[], max: number): Lane => ({ types, max, busy: new Map(), pumping: false, again: false });
  lanes = [
    lane(handledTypes.filter((t) => !SLOW_TYPES.includes(t)), config.jobConcurrency),
    lane(handledTypes.filter((t) => SLOW_TYPES.includes(t)), 1),
  ].filter((l) => l.types.length);
  onDead = deadJobHandler;
  // Jobs left running by a crash/restart go back to the queue — but only the ones
  // this process handles, so restarting one backend doesn't requeue the other's
  // in-flight jobs.
  await none(`UPDATE jobs SET status = 'queued', updated_at = (extract(epoch from now())::bigint) WHERE status = 'running' AND type = ANY($1)`, [handledTypes]);
  setInterval(pokePoller, POLL_INTERVAL_MS).unref();
  pokePoller();
}
