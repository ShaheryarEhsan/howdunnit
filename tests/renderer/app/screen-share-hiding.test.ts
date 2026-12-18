import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it } from 'vitest';
import { MeetingStartView } from '../../../src/renderer/app/meeting/MeetingStart';
import { SCREEN_SHARE_PARTIAL } from '../../../src/renderer/app/settings/meeting-switch-words';
import { MeetingsSection } from '../../../src/renderer/app/settings/sections/MeetingsSection';
import { DEFAULT_SETTINGS } from '../../../src/shared/constants';
import type { Settings } from '../../../src/shared/types';

const render = (el: React.ReactElement): string => renderToStaticMarkup(el);
const noop = (): Promise<void> => Promise.resolve();

function settings(hideFromScreenShare: boolean): Settings {
  const next = structuredClone(DEFAULT_SETTINGS);
  next.meeting.hideFromScreenShare = hideFromScreenShare;
  return next;
}

function stateOf(html: string): string | undefined {
  return /data-testid="screen-share-hiding"[^>]*data-state="([^"]+)"/.exec(html)?.[1];
}

function meetings(hideFromScreenShare: boolean): string {
  return render(React.createElement(MeetingsSection, { settings: settings(hideFromScreenShare), update: noop }));
}

function start(hideFromScreenShare: boolean): string {
  return render(
    React.createElement(MeetingStartView, {
      projectName: 'project-A',
      state: {
        step: 'ready',
        disclosure: {
          projectName: 'project-A',
          map: [{ label: 'Kept', text: 'Nothing.' }],
          note: 'A note.',
          fingerprint: '0123456789abcdef',
          microphone: false,
          autoAnswer: false,
          hideFromScreenShare,
          needsKey: false,
          blocked: null,
        },
        error: null,
        busy: null,
      },
      settingsMicrophone: false,
      settingsAutoAnswer: false,
      settingsHideFromScreenShare: hideFromScreenShare,
      onNeedsKey: () => undefined,
      onBack: () => undefined,
      onMicrophone: () => undefined,
      onAutoAnswer: () => undefined,
      onHideFromScreenShare: () => undefined,
      onOpenSettings: () => undefined,
      onAgree: () => undefined,
      onRetry: () => undefined,
    }),
  );
}

function setPlatform(platform: string): void {
  (globalThis as { window?: unknown }).window = { howdunnit: { hostPlatform: () => platform } };
}

afterEach(() => {
  delete (globalThis as { window?: unknown }).window;
});

describe('screen-share hiding in both places', () => {
  it('shows one supported state on Windows and keeps the switch', () => {
    setPlatform('win32');
    const settingsHtml = meetings(true);
    const startHtml = start(true);
    expect(stateOf(settingsHtml)).toBe('supported');
    expect(stateOf(startHtml)).toBe(stateOf(settingsHtml));
    expect(settingsHtml).toContain('data-testid="hide-from-share"');
    expect(startHtml).toContain('data-testid="meeting-hide-from-share"');
  });

  it('shows one partial state on macOS and still offers the switch', () => {
    setPlatform('darwin');
    const settingsHtml = meetings(true);
    const startHtml = start(true);
    expect(stateOf(settingsHtml)).toBe('partial');
    expect(stateOf(startHtml)).toBe('partial');
    expect(settingsHtml).toContain('data-testid="hide-from-share"');
    expect(startHtml).toContain('data-testid="meeting-hide-from-share"');
  });

  it('shows the partial warning as text under the switch on macOS', () => {
    setPlatform('darwin');
    const visible = (html: string): string => html.replace(/<span[^>]*role="tooltip"[^>]*>[\s\S]*?<\/span>/g, '');
    expect(visible(meetings(true))).toContain(SCREEN_SHARE_PARTIAL);
    expect(visible(start(true))).toContain(SCREEN_SHARE_PARTIAL);
    setPlatform('win32');
    expect(visible(meetings(true))).not.toContain(SCREEN_SHARE_PARTIAL);
  });

  it('shows one unavailable state on Linux and does not offer the switch, even when the stored value is on', () => {
    setPlatform('linux');
    const settingsHtml = meetings(true);
    const startHtml = start(true);
    expect(stateOf(settingsHtml)).toBe('unavailable');
    expect(stateOf(startHtml)).toBe('unavailable');
    expect(settingsHtml).not.toContain('data-testid="hide-from-share"');
    expect(startHtml).not.toContain('data-testid="meeting-hide-from-share"');
  });
});
