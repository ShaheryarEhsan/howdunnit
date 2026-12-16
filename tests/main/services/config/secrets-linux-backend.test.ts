import { tempDir } from '../../../helpers/temp';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { existsSync, readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';

const h = vi.hoisted(() => ({ dir: '' }));

vi.mock('electron', () => ({
  app: { getPath: () => h.dir },
  safeStorage: {
    isAsyncEncryptionAvailable: vi.fn(async () => true),
    encryptStringAsync: vi.fn(async (s: string) => Buffer.from('enc:' + s)),
    decryptStringAsync: vi.fn(async (b: Buffer) => ({
      result: b.toString().slice(4),
      shouldReEncrypt: false,
    })),
    getSelectedStorageBackend: vi.fn(() => 'gnome_libsecret' as const),
    encryptString: vi.fn(() => {
      throw new Error('sync safeStorage must not be used');
    }),
    decryptString: vi.fn(() => {
      throw new Error('sync safeStorage must not be used');
    }),
  },
}));

import { safeStorage } from 'electron';
import { getSecret, initSecrets, setSecret } from '../../../../src/main/services/config/secrets';

// Built from pieces so no source line holds a key-shaped literal.
const STORED = ['synthetic', 'vault', 'value'].join('-');
const hostPlatform = process.platform;

function usePlatform(platform: NodeJS.Platform): void {
  Object.defineProperty(process, 'platform', { value: platform });
}

function shown(part: unknown): string {
  if (typeof part === 'string') return part;
  if (part instanceof Error) return `${part.name}: ${part.message}`;
  try {
    return JSON.stringify(part) ?? String(part);
  } catch {
    return String(part);
  }
}

/** Text passed to console while `run` works, so a log line can be checked for a key. */
async function logsDuring(run: () => Promise<void>): Promise<string> {
  const lines: string[] = [];
  const spies = (['error', 'warn', 'log'] as const).map((method) =>
    vi.spyOn(console, method).mockImplementation((...args: unknown[]) => {
      lines.push(args.map(shown).join(' '));
    }),
  );
  try {
    await run();
    return lines.join('\n');
  } finally {
    for (const spy of spies) spy.mockRestore();
  }
}

beforeEach(async () => {
  if (h.dir) rmSync(h.dir, { recursive: true, force: true });
  h.dir = tempDir('howdunnit-secrets-linux-');
  vi.mocked(safeStorage.isAsyncEncryptionAvailable).mockResolvedValue(true);
  vi.mocked(safeStorage.encryptStringAsync).mockClear();
  vi.mocked(safeStorage.getSelectedStorageBackend).mockReset();
  vi.mocked(safeStorage.getSelectedStorageBackend).mockReturnValue('gnome_libsecret');
  await initSecrets();
});

afterEach(() => {
  usePlatform(hostPlatform);
});

describe('linux safeStorage backend', () => {
  it.each(['gnome_libsecret', 'kwallet', 'kwallet5', 'kwallet6'] as const)(
    'stores a key and reads it back when the Linux backend is %s',
    async (backend) => {
      usePlatform('linux');
      vi.mocked(safeStorage.getSelectedStorageBackend).mockReturnValue(backend);
      await setSecret('anthropic', STORED);
      expect(safeStorage.getSelectedStorageBackend).toHaveBeenCalled();
      expect(getSecret('anthropic')).toBe(STORED);
      const onDisk = readFileSync(join(h.dir, 'secrets.json'), 'utf8');
      expect(onDisk).not.toContain(STORED);
      await initSecrets();
      expect(getSecret('anthropic')).toBe(STORED);
    },
  );

  it.each(['basic_text', 'unknown'] as const)(
    'refuses to store a key when the Linux backend is %s',
    async (backend) => {
      usePlatform('linux');
      vi.mocked(safeStorage.getSelectedStorageBackend).mockReturnValue(backend);
      const logged = await logsDuring(async () => {
        await expect(setSecret('anthropic', STORED)).rejects.toThrow(/Secure key storage is unavailable/);
      });
      expect(logged).not.toContain(STORED);
      expect(safeStorage.encryptStringAsync).not.toHaveBeenCalled();
      expect(getSecret('anthropic')).toBeNull();
      expect(existsSync(join(h.dir, 'secrets.json'))).toBe(false);
    },
  );

  it('stores a key on Linux when getSelectedStorageBackend is missing', async () => {
    usePlatform('linux');
    const storage = safeStorage as { getSelectedStorageBackend?: unknown };
    const readBackend = storage.getSelectedStorageBackend;
    storage.getSelectedStorageBackend = undefined;
    try {
      await setSecret('anthropic', STORED);
      expect(getSecret('anthropic')).toBe(STORED);
      const onDisk = readFileSync(join(h.dir, 'secrets.json'), 'utf8');
      expect(onDisk).not.toContain(STORED);
      expect(safeStorage.encryptStringAsync).toHaveBeenCalled();
      await initSecrets();
      expect(getSecret('anthropic')).toBe(STORED);
    } finally {
      storage.getSelectedStorageBackend = readBackend;
    }
  });

  it.each([
    ['a number', 3],
    ['an object', {}],
  ] as const)('refuses to store a key when the Linux backend is %s', async (_label, backend) => {
    usePlatform('linux');
    vi.mocked(safeStorage.getSelectedStorageBackend).mockImplementation(() => backend as 'gnome_libsecret');
    await expect(setSecret('anthropic', STORED)).rejects.toThrow(/Secure key storage is unavailable/);
    expect(safeStorage.encryptStringAsync).not.toHaveBeenCalled();
    expect(getSecret('anthropic')).toBeNull();
    expect(existsSync(join(h.dir, 'secrets.json'))).toBe(false);
    expect(existsSync(join(h.dir, 'secrets.json.tmp'))).toBe(false);
  });

  it('refuses to store a key when the Linux backend cannot be read, and logs do not contain it', async () => {
    usePlatform('linux');
    const secret = ['synthetic', 'logged', 'value'].join('-');
    vi.mocked(safeStorage.getSelectedStorageBackend).mockImplementation(() => {
      throw new Error(`backend failed for ${secret}`);
    });
    const logged = await logsDuring(async () => {
      await expect(setSecret('anthropic', secret)).rejects.toThrow(/Secure key storage is unavailable/);
    });
    expect(logged).not.toContain(secret);
    expect(getSecret('anthropic')).toBeNull();
    expect(existsSync(join(h.dir, 'secrets.json'))).toBe(false);
  });

  it.each(['win32', 'darwin'] as const)(
    'stores a key on %s without reading the Linux storage backend',
    async (platform) => {
      usePlatform(platform);
      vi.mocked(safeStorage.getSelectedStorageBackend).mockReturnValue('basic_text');
      await setSecret('anthropic', STORED);
      expect(safeStorage.getSelectedStorageBackend).not.toHaveBeenCalled();
      expect(getSecret('anthropic')).toBe(STORED);
      await initSecrets();
      expect(getSecret('anthropic')).toBe(STORED);
    },
  );
});
