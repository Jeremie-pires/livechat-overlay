import { beforeEach, describe, expect, it, vi } from 'vitest';
import { withNoClientWarning } from '../../../components/messages/commandHelpers';
import { presenceStore } from '../../../services/presenceStore';

vi.mock('../../../services/telemetry', () => ({}));
vi.mock('../../../services/content-utils', () => ({}));
vi.mock('../../../services/gtts', () => ({}));
vi.mock('../../../services/prisma/loadPrisma', () => ({ QueueType: { MESSAGE: 'message', VOCAL: 'vocal' } }));

beforeEach(() => {
  (global as Record<string, unknown>).rosetty = { t: vi.fn((key: string) => key) };
  presenceStore.removeSocket('s1');
});

describe('withNoClientWarning', () => {
  it('adds the warning when no client is connected for the guild', () => {
    expect(withNoClientWarning('sent', '111')).toBe('sent\n\nnoClientConnectedWarning');
  });

  it('keeps the description when a client is connected', () => {
    presenceStore.add('111', 's1', 'u1', 'User', null);
    expect(withNoClientWarning('sent', '111')).toBe('sent');
  });

  it('only counts clients of the same guild', () => {
    presenceStore.add('222', 's1', 'u1', 'User', null);
    expect(withNoClientWarning('sent', '111')).toBe('sent\n\nnoClientConnectedWarning');
  });
});
