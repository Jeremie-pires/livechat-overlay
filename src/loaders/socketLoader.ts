import { Status } from 'discord.js';
import { env } from '../services/env';
import { hashToken } from '../services/session';
import { presenceStore } from '../services/presenceStore';
import { presenceSse } from '../services/presenceSse';

const ROOM_PREFIX = `${env.APP_ENV}:messages-`;
const DISCONNECT_DEBOUNCE_MS = 3000;

// Per-socket event rate limiter (keyed by socketId → event → last timestamp)
const socketEventTimestamps = new Map<string, Map<string, number>>();

function isRateLimited(socketId: string, event: string, cooldownMs: number): boolean {
  let events = socketEventTimestamps.get(socketId);
  if (!events) {
    events = new Map();
    socketEventTimestamps.set(socketId, events);
  }
  const lastCall = events.get(event) ?? 0;
  const now = Date.now();
  if (now - lastCall < cooldownMs) return true;
  events.set(event, now);
  return false;
}

function cleanupSocketRateLimit(socketId: string): void {
  socketEventTimestamps.delete(socketId);
}

// The WebSocketManager stays "ready" after a shard drops for good, so a disconnected shard is checked too.
function isBotOnline(): boolean {
  const client = global.discordClient;
  if (!client?.isReady()) return false;
  return !client.ws.shards.some((shard) => shard.status === Status.Disconnected);
}

async function buildServerStatus(): Promise<{ botOnline: boolean; maintenance: boolean }> {
  const stats = await prisma.stats.findUnique({ where: { id: 'singleton' } });
  return { botOnline: isBotOnline(), maintenance: stats?.silentMode ?? false };
}

// Sockets that connect before the Discord client is ready get botOnline: false; this corrects them.
export async function broadcastServerStatus(io: FastifyCustomInstance['io']): Promise<void> {
  try {
    io.emit('server:status', await buildServerStatus());
  } catch (error) {
    logger.error(error, '[Socket] Failed to broadcast server status');
  }
}

type JoinRejectReason = 'rate_limited' | 'bad_room' | 'token_required' | 'invalid_token' | 'server_error';

type JoinRoomPayload = string | { id: string; token?: string };

const disconnectTimers = new Map<string, { timer: ReturnType<typeof setTimeout>; socketId: string }>();

export const loadSocket = (fastify: FastifyCustomInstance) => {
  logger.info(`[Socket] Socket loaded`);
  fastify.io.on('connection', (socket) => {
    logger.debug(`New connection to socketIO :  ${socket.id}`);

    socket.emit('server:env', env.APP_ENV);

    buildServerStatus()
      .then((status) => socket.emit('server:status', status))
      .catch(() => undefined);

    socket.on('disconnecting', () => {
      logger.debug(`New disconnection to socketIO :  ${socket.id}`);
      cleanupSocketRateLimit(socket.id);
      const entries = presenceStore.getSocketEntries(socket.id);
      for (const { guildId, discordUserId } of entries) {
        const key = `${guildId}:${discordUserId}`;
        const existing = disconnectTimers.get(key);
        if (existing) {
          // Another socket of this user is already leaving: drop it now so it is not left behind.
          clearTimeout(existing.timer);
          presenceStore.removeSocket(existing.socketId);
        }

        const capturedSocketId = socket.id;
        const timer = setTimeout(() => {
          disconnectTimers.delete(key);
          presenceStore.removeSocket(capturedSocketId);
          // The user may still be connected through another socket (overlay + OBS local server).
          if (!presenceStore.hasUser(guildId, discordUserId)) {
            fastify.io.to(`${ROOM_PREFIX}${guildId}`).emit('userLeft', { id: discordUserId });
          }
          presenceSse.push(presenceStore.getAll());
        }, DISCONNECT_DEBOUNCE_MS);

        disconnectTimers.set(key, { timer, socketId: socket.id });
      }
    });

    // Every rejected join is answered: a silent drop leaves the client "connected" but out of its room.
    const rejectJoin = (reason: JoinRejectReason, message: string) => socket.emit('auth:error', { reason, message });

    socket.on('join-room', async (payload: JoinRoomPayload) => {
      if (isRateLimited(socket.id, 'join-room', 5000)) {
        logger.warn(`[Socket] join-room rate limited for socket ${socket.id}`);
        rejectJoin('rate_limited', 'Too many join attempts, retry in a few seconds');
        return;
      }

      const rawId = typeof payload === 'string' ? payload : (payload as Record<string, unknown>)?.id;
      if (typeof rawId !== 'string' || rawId.length === 0 || rawId.length > 200) {
        logger.warn(`[Socket] Invalid join-room payload from ${socket.id}`);
        rejectJoin('bad_room', 'Invalid room');
        return;
      }
      const roomId = rawId;
      const token = typeof payload === 'string' ? null : payload.token ?? null;

      if (!roomId.startsWith(ROOM_PREFIX)) {
        logger.warn(`[Socket] Rejected join to unauthorized room: ${roomId} (socket: ${socket.id})`);
        rejectJoin('bad_room', 'This client does not match the server environment');
        return;
      }

      const guildId = roomId.slice(ROOM_PREFIX.length);
      if (!guildId || !/^\d+$/.test(guildId)) {
        logger.warn(`[Socket] Rejected join with invalid guildId: "${guildId}"`);
        rejectJoin('bad_room', 'Invalid server id');
        return;
      }

      if (!token) {
        logger.warn(`[Socket] join-room rejected — token required (socket: ${socket.id}, guild: ${guildId})`);
        rejectJoin('token_required', 'Token required');
        return;
      }

      try {
        const session = await prisma.clientSession.findUnique({ where: { tokenHash: hashToken(token) } });
        if (!session || session.guildId !== guildId) {
          logger.warn(`[Socket] join-room rejected — invalid token for guild "${guildId}" (socket: ${socket.id})`);
          rejectJoin('invalid_token', 'Invalid token');
          return;
        }

        if (socket.disconnected) return;
        logger.debug(`Join room :  ${socket.id} -> ${roomId}`);
        socket.join(roomId);

        let avatarUrl: string | null = null;
        try {
          const user =
            discordClient.users.cache.get(session.discordUserId) ??
            (await discordClient.users.fetch(session.discordUserId));
          avatarUrl = user.avatarURL({ size: 64 }) ?? null;
        } catch {
          // avatar unavailable — fall back to null
        }

        // The socket left during the awaits above: 'disconnecting' found no entry to remove, so adding
        // one now would leave a ghost user online until the next restart.
        if (socket.disconnected) return;

        const key = `${guildId}:${session.discordUserId}`;
        const pending = disconnectTimers.get(key);
        if (pending) {
          // Reconnect within the debounce window: cancel the departure, no delta event.
          clearTimeout(pending.timer);
          disconnectTimers.delete(key);
          presenceStore.removeSocket(pending.socketId);
        }
        const wasPresent = pending !== undefined || presenceStore.hasUser(guildId, session.discordUserId);

        presenceStore.add(guildId, socket.id, session.discordUserId, session.displayName, avatarUrl);
        const users = presenceStore.get(guildId);
        // Send full snapshot to joining socket only
        socket.emit('presence:update', users);
        if (!wasPresent) {
          // Broadcast delta to all other room members
          socket.to(roomId).emit('userJoined', {
            id: session.discordUserId,
            displayName: session.displayName,
            avatarUrl,
            connectedAt: users.find((u) => u.id === session.discordUserId)?.connectedAt ?? Date.now(),
          });
        }
        presenceSse.push(presenceStore.getAll());
      } catch (err) {
        logger.error(err, '[Socket] Failed to validate client session for join-room');
        rejectJoin('server_error', 'Server error, reconnect in a moment');
      }
    });

    socket.on('ping', () => {
      if (isRateLimited(socket.id, 'ping', 1000)) return;
      fastify.io.to(socket.id).emit('ping', 'pong');
    });

    socket.on('sync-time', (clientSentAt, callback) => {
      if (isRateLimited(socket.id, 'sync-time', 100)) return;
      if (typeof clientSentAt !== 'number' || !Number.isFinite(clientSentAt)) return;
      if (typeof callback !== 'function') return;

      callback({
        clientSentAt,
        serverNow: Date.now(),
      });
    });
  });
};
