import { describe, expect, it, vi } from 'vitest';
import type { CaptureSource } from '../../../../src/shared/types';
import { pcAudioMode } from '../../../../src/shared/pc-audio';
import { askProject } from '../../../../src/main/ipc/ask';
import { OVERLAY, frame, note, setup } from '../../../helpers/meeting-service';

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

describe('linux PC audio is unavailable and the meeting goes on', () => {
  it('starts, shows pc-unavailable once, keeps the microphone, and still answers a typed question', async () => {
    expect(pcAudioMode('linux', '6.8.0', 'x64')).toBe('unavailable');
    const source = 'unavailable' as CaptureSource;
    const sessions: Array<{ sendAudio: ReturnType<typeof vi.fn>; close: ReturnType<typeof vi.fn> }> = [];
    const s = setup(
      {
        captureSource: () => source as CaptureSource,
        takeAgreement: () => note({ microphone: true }),
      },
      async () => {
        const session = { sendAudio: vi.fn(() => true), close: vi.fn() };
        sessions.push(session);
        return session;
      },
    );
    const started = await s.svc.start(OVERLAY);
    expect(started).toMatchObject({ ok: true, source: 'unavailable', microphone: true });
    expect(s.svc.status()).toMatchObject({ state: 'listening', pcUnavailable: false, microphone: true });
    s.svc.captureFailed(OVERLAY);
    const notices = s.transcripts.filter((t) => t.noticeCodes?.includes('pc-unavailable'));
    expect(notices).toHaveLength(1);
    expect(notices[0]?.noticeCodes).toEqual(['pc-unavailable']);
    s.svc.captureFailed(OVERLAY);
    expect(s.transcripts.filter((t) => (t.noticeCodes ?? []).filter((c) => c === 'pc-unavailable').length > 1)).toEqual(
      [],
    );
    expect(s.svc.status()).toMatchObject({ state: 'listening', pcUnavailable: true });
    expect(s.svc.acceptAudio(OVERLAY, frame(), 'you')).toBe(true);
    expect(sessions[1]?.sendAudio).toHaveBeenCalledTimes(1);
    expect(sessions[0]?.sendAudio).not.toHaveBeenCalled();
    expect(s.svc.acceptAudio(OVERLAY, frame(), 'others')).toBe(true);
    expect(sessions[0]?.sendAudio).not.toHaveBeenCalled();
    expect(
      askProject(OVERLAY, 'sent-id', {
        overlayId: OVERLAY,
        state: s.svc.status().state,
        projectId: s.svc.projectId(),
      }),
    ).toBe('p1');
    s.svc.stop();
  });
});
