type CorePresenceFields = { displayName: string; connectedAt: number; avatarUrl: string | null };
export type PublicPresenceEntry = CorePresenceFields & { id: string };
type InternalPresenceEntry = CorePresenceFields & { discordUserId: string };

// guildId → socketId → entry. One user can hold several sockets in a guild (the desktop overlay and its
// local OBS server share a token): each socket is tracked, and the user is listed once.
const store = new Map<string, Map<string, InternalPresenceEntry>>();

// One entry per user, keeping the earliest connection.
function toPublicList(sockets: Map<string, InternalPresenceEntry>): PublicPresenceEntry[] {
  const byUser = new Map<string, PublicPresenceEntry>();
  for (const { discordUserId, displayName, connectedAt, avatarUrl } of sockets.values()) {
    const existing = byUser.get(discordUserId);
    if (!existing || connectedAt < existing.connectedAt) {
      byUser.set(discordUserId, { id: discordUserId, displayName, connectedAt, avatarUrl });
    }
  }
  return Array.from(byUser.values());
}

export const presenceStore = {
  add(guildId: string, socketId: string, discordUserId: string, displayName: string, avatarUrl: string | null): void {
    if (!store.has(guildId)) store.set(guildId, new Map());
    store.get(guildId)!.set(socketId, { displayName, connectedAt: Date.now(), avatarUrl, discordUserId });
  },

  removeSocket(socketId: string): string[] {
    const affected: string[] = [];
    for (const [guildId, sockets] of store) {
      if (sockets.delete(socketId)) {
        affected.push(guildId);
        if (sockets.size === 0) store.delete(guildId);
      }
    }
    return affected;
  },

  hasUser(guildId: string, discordUserId: string): boolean {
    const sockets = store.get(guildId);
    if (!sockets) return false;
    for (const entry of sockets.values()) {
      if (entry.discordUserId === discordUserId) return true;
    }
    return false;
  },

  hasClients(guildId: string): boolean {
    return (store.get(guildId)?.size ?? 0) > 0;
  },

  get(guildId: string): PublicPresenceEntry[] {
    const sockets = store.get(guildId);
    return sockets ? toPublicList(sockets) : [];
  },

  getAll(): Record<string, PublicPresenceEntry[]> {
    const result: Record<string, PublicPresenceEntry[]> = {};
    for (const [guildId, sockets] of store) {
      result[guildId] = toPublicList(sockets);
    }
    return result;
  },

  getSocketEntries(socketId: string): Array<{ guildId: string; discordUserId: string }> {
    const result: Array<{ guildId: string; discordUserId: string }> = [];
    for (const [guildId, sockets] of store) {
      const entry = sockets.get(socketId);
      if (entry) result.push({ guildId, discordUserId: entry.discordUserId });
    }
    return result;
  },
};
