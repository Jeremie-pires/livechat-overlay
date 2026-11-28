import { beforeEach, describe, expect, it, vi } from 'vitest';
import { clientCommand } from '../../../components/discord/clientCommand';
import { hashToken } from '../../../services/session';

const transaction = vi.fn().mockResolvedValue([]);
const create = vi.fn((args: unknown) => args);
const deleteMany = vi.fn((args: unknown) => args);

const makeInteraction = (guildId: string | null) => ({
  guildId,
  user: { id: 'u1', displayName: 'User', username: 'user' },
  reply: vi.fn().mockResolvedValue(undefined),
});

beforeEach(() => {
  vi.clearAllMocks();
  (global as Record<string, unknown>).rosetty = { t: vi.fn((key: string) => key.toLowerCase()) };
  (global as Record<string, unknown>).env = { API_URL: 'https://live.example.com' };
  (global as Record<string, unknown>).prisma = { $transaction: transaction, clientSession: { create, deleteMany } };
});

describe('/client', () => {
  it('refuses to create a session outside a guild', async () => {
    const interaction = makeInteraction(null);

    await clientCommand().handler(interaction as never);

    expect(transaction).not.toHaveBeenCalled();
    expect(interaction.reply).toHaveBeenCalledWith(expect.objectContaining({ content: 'clientcommandguildonly' }));
  });

  it('stores the hash of the token it hands out, for the guild of the command', async () => {
    const interaction = makeInteraction('123');

    await clientCommand().handler(interaction as never);

    const { data } = create.mock.calls[0][0] as { data: { tokenHash: string; guildId: string } };
    const embed = interaction.reply.mock.calls[0][0].embeds[0].toJSON();
    const tokenField = embed.fields.find((f: { name: string }) => f.name === 'clientcommandstokenlabel');
    const token = /`([^`]+)`/.exec(tokenField.value)![1];
    expect(data).toMatchObject({ guildId: '123', tokenHash: hashToken(token) });
  });
});
