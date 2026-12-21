import fs from 'node:fs';
import { one, getSetting } from '../db/index.js';
import { currentBusinessId } from '../context.js';
import { logger } from '../logger.js';
import type { Job } from '../jobs/queue.js';
import type { MediaRow } from '../modules/charges.js';
import {
  forwardToCuadra,
  getIntakeSettings,
  isIntakeConfigured,
  PermanentIntakeError,
} from '../modules/cuadra-intake.js';
import { mediaAbsolutePath, type CuadraForwardPayload } from '../wa/media.js';
import { sendOwnerText } from '../wa/outbound.js';

// The media table has no business_id: scope through the message's conversation
// so a job can only ever read its own tenant's file.
async function getOwnMedia(mediaId: number): Promise<MediaRow | undefined> {
  return one<MediaRow>(
    `SELECT m.* FROM media m
       JOIN messages msg ON msg.id = m.message_id
       JOIN conversations c ON c.id = msg.conversation_id
      WHERE m.id = $1 AND c.business_id = $2`,
    [mediaId, currentBusinessId()],
  );
}

export async function processCuadraForwardJob(payload: CuadraForwardPayload, job: Job): Promise<void> {
  const settings = await getIntakeSettings();
  if (!isIntakeConfigured(settings)) {
    // Turned off (or half-configured) after the file arrived: keep the job so
    // it can be replayed, but fail it rather than silently dropping it.
    throw new Error('cuadra intake is not configured');
  }
  const media = await getOwnMedia(payload.mediaId);
  if (!media) {
    logger.error({ jobId: job.id, mediaId: payload.mediaId }, 'cuadra forward: media not found');
    return; // nothing to retry
  }
  const data = fs.readFileSync(mediaAbsolutePath(media));
  try {
    const result = await forwardToCuadra(settings, {
      externalId: payload.externalId,
      sender: payload.sender,
      receivedAt: payload.receivedAt,
      file: { name: payload.fileName, mime: payload.mime, data },
    });
    logger.info({ jobId: job.id, mediaId: media.id, ...result }, 'forwarded to Cuadra');
  } catch (err) {
    if (err instanceof PermanentIntakeError) {
      // Cuadra refused the file itself (bad type, bad signature, ...): retrying
      // cannot help, so tell the owner now instead of after every backoff.
      await notifyOwner(payload, err.message);
      logger.error({ jobId: job.id, err }, 'cuadra forward rejected');
      return;
    }
    throw err;
  }
}

export async function onCuadraForwardDead(payload: CuadraForwardPayload, job: Job): Promise<void> {
  await notifyOwner(payload, job.last_error ?? 'error desconocido');
}

async function notifyOwner(payload: CuadraForwardPayload, reason: string): Promise<void> {
  const phone = await getSetting('digest_owner_phone', '');
  if (!phone) return;
  await sendOwnerText(
    currentBusinessId(),
    phone,
    `⚠️ No se pudo enviar a Cuadra el archivo "${payload.fileName}" de ${payload.sender}. Motivo: ${reason.slice(0, 160)}`,
  );
}
