import { beforeEach, describe, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => ({
  llm: { provider: 'ollama', model: 'm', endpoints: { ollama: { baseURL: '' } } } as {
    provider: string;
    model: string;
    endpoints: Record<string, { baseURL: string }>;
  },
  caches: false,
  autoAnswer: false,
}));
vi.mock('electron', () => ({
  app: { isPackaged: false, getPath: () => '', getVersion: () => '0', getAppPath: () => '' },
  ipcMain: { on: () => undefined, handle: () => undefined },
  BrowserWindow: class {
    static getAllWindows(): unknown[] {
      return [];
    }
  },
  dialog: {},
  shell: {},
  clipboard: {},
  safeStorage: {},
}));
vi.mock('../../../../src/main/services/config/settings', () => ({
  settings: () => ({
    get: () => ({
      llm: h.llm,
      meeting: { microphone: false, autoAnswer: h.autoAnswer, hideFromScreenShare: false },
      stt: { provider: 'deepgram' },
    }),
  }),
}));
vi.mock('../../../../src/main/services/config/secrets', () => ({ getSecret: () => 'k' }));
vi.mock('../../../../src/main/services/llm/registry', () => ({
  getLlmProvider: (id: string) => {
    if (id === 'unknown') throw new Error('no such provider');
    return { displayName: id, capabilities: { promptCaching: h.caches } };
  },
}));
vi.mock('../../../../src/main/services/ask/ask', () => ({ askQuestion: vi.fn() }));
vi.mock('../../../../src/main/services/meeting/cache-warm', () => ({ warmAnswerCache: vi.fn() }));
vi.mock('../../../../src/main/services/meeting/cache-warm-default', () => ({ defaultWarmDeps: vi.fn() }));
vi.mock('../../../../src/main/services/meeting/conversation-search', () => ({
  callContextForProject: vi.fn(),
  topicSearchForProject: vi.fn(),
}));
vi.mock('../../../../src/main/services/project/projects', () => ({
  getProject: vi.fn(),
  indexPathFor: vi.fn(),
  readProject: vi.fn(),
  setActiveProject: vi.fn(),
}));
vi.mock('../../../../src/main/services/notes/semantic', () => ({ embedderWhenLoaded: vi.fn(), warmSemantic: vi.fn() }));
vi.mock('../../../../src/main/services/notes/semantic-sync', () => ({ holdIndex: vi.fn() }));
vi.mock('../../../../src/main/services/project/indexer', () => ({ isIndexing: vi.fn() }));
vi.mock('../../../../src/main/brain/index/store', () => ({ Store: class {} }));

const live = async () => {
  const { realAgreeDeps } = await import('../../../../src/main/services/meeting/meeting-wiring');
  return realAgreeDeps(() => ({ llmGap: () => null, usable: () => true })).live();
};

beforeEach(() => {
  vi.resetModules();
  vi.unstubAllEnvs();
  h.llm = { provider: 'ollama', model: 'm', endpoints: { ollama: { baseURL: '' } } };
  h.caches = false;
  h.autoAnswer = false;
});

/** Puts Linux on `process` for one assertion, then puts the real host back. */
async function onLinux<T>(run: () => Promise<T>): Promise<T> {
  const saved = Object.getOwnPropertyDescriptor(process, 'platform');
  Object.defineProperty(process, 'platform', { configurable: true, value: 'linux' });
  try {
    return await run();
  } finally {
    if (saved) Object.defineProperty(process, 'platform', saved);
  }
}

describe('what the before-you-start screen is written from', () => {
  it('names no host for the default Ollama address or localhost, and the host and port for another machine', async () => {
    expect((await live()).answersHost).toBeNull();
    h.llm.endpoints.ollama!.baseURL = 'http://localhost:11434';
    expect((await live()).answersHost).toBeNull();
    h.llm.endpoints.ollama!.baseURL = 'http://user:pw@gpu-box.example:8080/secret/path?x=1';
    expect((await live()).answersHost).toBe('gpu-box.example:8080');
  });

  it('says the answers run on this PC only for an address on this PC', async () => {
    expect((await live()).answersHere).toBe(true);
    h.llm.endpoints.ollama!.baseURL = 'http://localhost:11434';
    expect((await live()).answersHere).toBe(true);
    h.llm.endpoints.ollama!.baseURL = 'http://gpu-box.example:8080';
    expect((await live()).answersHere).toBe(false);
    h.llm.provider = 'anthropic';
    expect((await live()).answersHere).toBe(false);
  });

  it('names no host for a hosted provider', async () => {
    h.llm.provider = 'anthropic';
    expect((await live()).answersHost).toBeNull();
  });

  it('an unpackaged end-to-end run that supplies pc audio answers automatically on linux', async () => {
    await onLinux(async () => {
      h.autoAnswer = true;
      vi.stubEnv('HOWDUNNIT_E2E', '1');
      for (const audio of ['synthetic', 'silent'] as const) {
        vi.stubEnv('HOWDUNNIT_E2E_AUDIO', audio);
        const inputs = await live();
        expect(inputs.autoAnswer, audio).toBe(true);
        expect(inputs.hearsSystemAudio, audio).toBe(true);
      }
      vi.stubEnv('HOWDUNNIT_E2E_AUDIO', 'unavailable');
      const refused = await live();
      expect(refused.autoAnswer).toBe(false);
      expect(refused.hearsSystemAudio).toBe(false);
    });
  });

  it('leaves automatic answers off on linux when this is not an end-to-end run', async () => {
    await onLinux(async () => {
      h.autoAnswer = true;
      const inputs = await live();
      expect(inputs.autoAnswer).toBe(false);
      expect(inputs.hearsSystemAudio).toBe(false);
    });
  });

  it('says the cache request happens only when the provider caches prompts and a model is chosen', async () => {
    h.caches = true;
    expect((await live()).warmsCache).toBe(true);
    h.llm.model = '  ';
    expect((await live()).warmsCache).toBe(false);
    h.llm.model = 'm';
    h.caches = false;
    expect((await live()).warmsCache).toBe(false);
  });

  it('for an unknown provider id claims no cache request', async () => {
    h.llm.provider = 'unknown';
    expect((await live()).warmsCache).toBe(false);
  });
});
