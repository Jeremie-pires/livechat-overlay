import { addMilliseconds, addSeconds } from 'date-fns';
import { env } from '../../services/env';
import { QueueType } from '../../services/prisma/loadPrisma';
import { presenceStore } from '../../services/presenceStore';

const MESSAGE_SYNC_LEAD_TIME_MS = 1200;
const REQUEUE_INTERVAL_MS = 250;
const MAX_MEDIA_DURATION_S = 3600;

export function resolveMediaDurationMs(mediaDuration: unknown): number {
  const rawDuration = Number(mediaDuration);
  const finiteDuration = Number.isFinite(rawDuration) ? rawDuration : 0;
  const seconds = Math.min(Math.max(finiteDuration, 0), MAX_MEDIA_DURATION_S);
  return seconds * 1000 || 5000;
}

type MediaType = 'image' | 'video' | 'audio' | 'link' | 'text';

const getMediaType = (type: string, content: { url?: string; mediaContentType?: string }): MediaType => {
  if (type === QueueType.VOCAL || content.mediaContentType?.startsWith('audio/')) return 'audio';
  if (content.mediaContentType?.startsWith('video/')) return 'video';
  if (content.mediaContentType?.startsWith('image/')) return 'image';
  if (content.url) return 'link';
  return 'text';
};

export const executeMessagesWorker = async (fastify: FastifyCustomInstance) => {
  const now = new Date();
  // Busy guilds are skipped rather than requeued: their messages keep their executionDate,
  // so each guild plays its messages in submission order (FIFO).
  const busyGuilds = await prisma.guild.findMany({
    where: { busyUntil: { gte: now } },
    select: { id: true },
  });

  const candidate = await prisma.queue.findFirst({
    where: {
      executionDate: { lte: now },
      discordGuildId: { notIn: busyGuilds.map(({ id }) => id) },
    },
    orderBy: [{ executionDate: 'asc' }, { submissionDate: 'asc' }],
  });

  if (candidate === null) {
    logger.debug(`[SOCKET] No new message`);
    return;
  }

  // Atomic claim: the busy check and the dequeue are inside one transaction — eliminates
  // the TOCTOU gap between the check and the deleteMany.
  const lastMessage = await prisma.$transaction(async (tx) => {
    const guildRow = await tx.guild.findFirst({
      where: { id: candidate.discordGuildId },
      select: { busyUntil: true, maxMediaTime: true },
    });

    const claimedAt = new Date();
    // The guild became busy since the selection above: leave the message for a later tick.
    if (guildRow?.busyUntil && guildRow.busyUntil >= claimedAt) return null;

    const { count } = await tx.queue.deleteMany({ where: { id: candidate.id } });
    if (count === 0) return null;

    // Time the message spent due but blocked by the previous message of its guild.
    const previousBusyUntil = guildRow?.busyUntil?.getTime() ?? 0;
    const backpressureMs = Math.max(0, previousBusyUntil - candidate.executionDate.getTime());

    const maxTime = guildRow?.maxMediaTime;
    const clampedDuration = maxTime && maxTime > 0 ? Math.min(candidate.duration, maxTime) : candidate.duration;

    let busyUntil = addSeconds(new Date(), clampedDuration);
    busyUntil = addMilliseconds(busyUntil, REQUEUE_INTERVAL_MS + MESSAGE_SYNC_LEAD_TIME_MS);

    await tx.guild.upsert({
      where: { id: candidate.discordGuildId },
      create: { id: candidate.discordGuildId, busyUntil },
      update: { busyUntil },
    });

    return { ...candidate, duration: clampedDuration, backpressureMs };
  });

  if (lastMessage === null) return;

  let content: Record<string, unknown>;
  try {
    content = JSON.parse(lastMessage.content);
  } catch {
    logger.error(`[WORKER] Malformed JSON for message ${lastMessage.id} — discarding`);
    return;
  }

  const dequeuedAt = Date.now();

  // Strip the Discord CDN proxy URL (media) from the Socket.IO payload (H-AUD-06).
  // Promote media → url only when url is strictly absent (null/undefined) so an
  // explicit empty url is preserved. The DB record is never mutated.
  const { media, ...sanitizedContent } = content as Record<string, unknown>;
  if (sanitizedContent.url == null && media != null) {
    sanitizedContent.url = media;
  }

  const emittedContent = JSON.stringify(sanitizedContent);

  fastify.io.to(`${env.APP_ENV}:messages-${lastMessage.discordGuildId}`).emit('new-message', {
    author: lastMessage.author,
    authorImage: lastMessage.authorImage,
    content: emittedContent,
    duration: lastMessage.duration,
    displayAt: dequeuedAt + MESSAGE_SYNC_LEAD_TIME_MS,
  });
  logger.debug(`[SOCKET] New message ${lastMessage.id} (guild: ${lastMessage.discordGuildId})`);
  if (!presenceStore.hasClients(lastMessage.discordGuildId)) {
    logger.info(
      `[SOCKET] Message ${lastMessage.id} sent to guild ${lastMessage.discordGuildId} with no client connected`,
    );
  }

  const emittedAt = Date.now();

  const enqueuedAt = lastMessage.submissionDate.getTime();
  const { backpressureMs } = lastMessage;

  const ingestionMs = lastMessage.discordReceivedAt
    ? Math.max(0, enqueuedAt - lastMessage.discordReceivedAt.getTime() - (lastMessage.processingMs ?? 0))
    : 0;
  const processingMs = lastMessage.processingMs ?? 0;
  const queueWaitMs = Math.max(0, dequeuedAt - enqueuedAt - backpressureMs);
  const emitMs = Math.max(0, emittedAt - dequeuedAt);
  const totalMs = ingestionMs + processingMs + queueWaitMs + emitMs;

  if (ingestionMs === 0 && lastMessage.discordReceivedAt === null) {
    logger.debug(`[WORKER] message ${lastMessage.id} missing discordReceivedAt — ingestionMs reported as 0`);
  }

  const payloadBytes = Buffer.byteLength(emittedContent, 'utf8');
  const mediaType = getMediaType(lastMessage.type, sanitizedContent);
  const countField = `${mediaType}Count` as const;

  await Promise.all([
    prisma.stats.upsert({
      where: { id: 'singleton' },
      create: {
        id: 'singleton',
        totalSent: 1,
        [countField]: 1,
        totalLatencyMs: totalMs,
        latencyCount: 1,
        totalPayloadBytes: payloadBytes,
        totalIngestionMs: ingestionMs,
        ingestionCount: 1,
        totalQueueWaitMs: queueWaitMs,
        queueWaitCount: 1,
        totalProcessingMs: processingMs,
        processingCount: 1,
        totalEmitMs: emitMs,
        emitCount: 1,
        totalBackpressureMs: backpressureMs,
      },
      update: {
        totalSent: { increment: 1 },
        [countField]: { increment: 1 },
        totalLatencyMs: { increment: totalMs },
        latencyCount: { increment: 1 },
        totalPayloadBytes: { increment: payloadBytes },
        totalIngestionMs: { increment: ingestionMs },
        ingestionCount: { increment: 1 },
        totalQueueWaitMs: { increment: queueWaitMs },
        queueWaitCount: { increment: 1 },
        totalProcessingMs: { increment: processingMs },
        processingCount: { increment: 1 },
        totalEmitMs: { increment: emitMs },
        emitCount: { increment: 1 },
        totalBackpressureMs: { increment: backpressureMs },
      },
    }),
    prisma.latencySample.create({
      data: {
        latencyMs: totalMs,
        ingestionMs,
        queueWaitMs,
        processingMs,
        emitMs,
        backpressureMs,
        totalMs,
      },
    }),
  ]);

  return resolveMediaDurationMs(sanitizedContent.mediaDuration);
};

export const loadMessagesWorker = async (fastify: FastifyCustomInstance) => {
  try {
    await executeMessagesWorker(fastify);
  } catch (error) {
    logger.error(error, '[WORKER] executeMessagesWorker failed — skipping tick');
  }

  setTimeout(() => {
    loadMessagesWorker(fastify);
  }, 100);
};
