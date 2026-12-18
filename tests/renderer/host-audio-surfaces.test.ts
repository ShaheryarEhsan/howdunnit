import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it } from 'vitest';
import { LlmSection } from '../../src/renderer/app/fields/LlmSection';
import { MeetingStartView } from '../../src/renderer/app/meeting/MeetingStart';
import type { MeetingStartState } from '../../src/renderer/app/meeting/meeting-start';
import { AppearanceSection } from '../../src/renderer/app/settings/sections/AppearanceSection';
import { MeetingBarSection } from '../../src/renderer/app/settings/sections/MeetingBarSection';
import { MeetingsSection } from '../../src/renderer/app/settings/sections/MeetingsSection';
import { ScreenShareSwitch } from '../../src/renderer/app/settings/screen-share-switch';
import { Bar } from '../../src/renderer/overlay/components/Bar';
import { BarMenu } from '../../src/renderer/overlay/components/BarMenu';
import { barView, type BarInput } from '../../src/renderer/overlay/bar-view';
import { DEFAULT_SETTINGS } from '../../src/shared/constants';
import type { MeetingDisclosure, Settings } from '../../src/shared/types';

type Host = 'win32' | 'darwin' | 'linux';
type Mode = 'loopback' | 'unavailable';

function asHost(platform: Host, mode: Mode): void {
  (globalThis as { window?: unknown }).window = {
    howdunnit: { hostPlatform: () => platform, pcAudioMode: () => mode },
  };
}

afterEach(() => {
  delete (globalThis as { window?: unknown }).window;
});

const render = (el: React.ReactElement): string => renderToStaticMarkup(el);
const tag = (html: string, id: string): string =>
  new RegExp(`<[a-z]+[^>]*data-testid="${id}"[^>]*>`).exec(html)?.[0] ?? '';
const settings = (autoAnswer = true): Settings => ({
  ...structuredClone(DEFAULT_SETTINGS),
  meeting: { ...DEFAULT_SETTINGS.meeting, autoAnswer, microphone: true, hideFromScreenShare: true },
  llm: { ...DEFAULT_SETTINGS.llm, provider: 'ollama' },
});
const noop = (): undefined => undefined;

const disclosure = (): MeetingDisclosure => ({
  projectName: 'payments-api',
  map: [{ label: 'Kept', text: 'Nothing.' }],
  note: 'A note.',
  fingerprint: '0123456789abcdef',
  microphone: true,
  autoAnswer: true,
  hideFromScreenShare: true,
  needsKey: false,
  blocked: null,
});

function startHtml(): string {
  const state: MeetingStartState = { step: 'ready', disclosure: disclosure(), error: null, busy: null };
  return render(
    React.createElement(MeetingStartView, {
      projectName: 'payments-api',
      state,
      settingsMicrophone: true,
      settingsAutoAnswer: true,
      settingsHideFromScreenShare: true,
      onNeedsKey: noop,
      onBack: noop,
      onMicrophone: noop,
      onAutoAnswer: noop,
      onHideFromScreenShare: noop,
      onOpenSettings: noop,
      onAgree: noop,
      onRetry: noop,
    }),
  );
}

function expectAutoAnswerOff(html: string, id: string): void {
  expect(tag(html, id)).toContain('aria-checked="false"');
  expect(tag(html, id)).toContain('aria-disabled="true"');
  expect(html).toContain('data-testid="auto-answer-unavailable"');
}

function expectAutoAnswerOn(html: string, id: string): void {
  expect(tag(html, id)).toContain('aria-checked="true"');
  expect(tag(html, id)).not.toContain('aria-disabled');
  expect(html).not.toContain('data-testid="auto-answer-unavailable"');
}

describe('automatic answers follow whether this host can hear the other side', () => {
  const hosts: Array<[Host, Mode]> = [
    ['win32', 'loopback'],
    ['darwin', 'loopback'],
    ['darwin', 'unavailable'],
    ['linux', 'unavailable'],
  ];

  it.each(hosts)('%s %s keeps the start screen, settings and the bar menu aligned', (platform, mode) => {
    asHost(platform, mode);
    const off = mode === 'unavailable';
    const start = startHtml();
    const meetings = render(
      React.createElement(MeetingsSection, { settings: settings(true), update: async () => undefined }),
    );
    const barSection = render(
      React.createElement(MeetingBarSection, {
        settings: settings(true),
        update: async () => undefined,
        inMeeting: true,
      }),
    );
    const menu = render(
      React.createElement(BarMenu, {
        autoOn: true,
        opacity: 0.78,
        fontSize: 13,
        onAuto: noop,
        onOpacity: noop,
        onFontSize: noop,
        onOpenMain: noop,
        onEnd: noop,
        onClose: noop,
      }),
    );
    if (off) {
      expectAutoAnswerOff(start, 'meeting-auto-answer');
      expectAutoAnswerOff(meetings, 'auto-answer');
      expectAutoAnswerOff(barSection, 'auto-answer');
      expectAutoAnswerOff(menu, 'menu-auto-answer');
    } else {
      expectAutoAnswerOn(start, 'meeting-auto-answer');
      expectAutoAnswerOn(meetings, 'auto-answer');
      expectAutoAnswerOn(barSection, 'auto-answer');
      expectAutoAnswerOn(menu, 'menu-auto-answer');
    }
  });
});

describe('the bar hides pc audio when this host cannot capture it', () => {
  const input = (): BarInput => ({
    meeting: {
      state: 'listening',
      meetingId: 1,
      projectId: 'p1',
      microphone: true,
      autoAnswer: true,
      pcOn: true,
      pcUnavailable: false,
      micOn: true,
      micUnavailable: false,
    },
    notices: [],
    failed: { pc: false, mic: false },
    turns: [],
    settings: settings(true),
    level: 0,
    autoPaused: false,
    expanded: false,
    answering: false,
    ownMeetingSeen: true,
  });

  function barHtml(): string {
    return render(
      React.createElement(Bar, {
        view: barView(input()),
        elapsed: '12:40',
        accelerator: 'Ctrl+Shift+Space',
        expanded: false,
        menuOpen: false,
        typing: false,
        question: '',
        answering: false,
        onToggleExpanded: noop,
        onMenu: noop,
        onCollapse: noop,
        collapseKey: 'Ctrl+Shift+\\',
        onAnswer: noop,
        onAskToggle: noop,
        onQuestion: noop,
        onSubmit: noop,
        onCloseInput: noop,
        onEnd: noop,
        devicePanel: null,
        onSource: noop,
        onDevicePanel: noop,
      }),
    );
  }

  it.each([
    ['win32', 'loopback', true],
    ['darwin', 'loopback', true],
    ['darwin', 'unavailable', false],
    ['linux', 'unavailable', false],
  ] as const)('%s %s shows the pc control: %s', (platform, mode, shown) => {
    asHost(platform, mode);
    const html = barHtml();
    expect(tag(html, 'pc-control') !== '').toBe(shown);
    expect(tag(html, 'mic-control') !== '').toBe(true);
  });
});

describe('wording that names the computer', () => {
  it.each([
    ['win32', 'Follow Windows', 'this PC'],
    ['darwin', 'Follow system', 'this Mac'],
    ['linux', 'Follow system', 'this PC'],
  ] as const)('%s names the theme and Ollama for that computer', (platform, theme, hint) => {
    asHost(platform, platform === 'linux' ? 'unavailable' : 'loopback');
    const appearance = render(
      React.createElement(AppearanceSection, {
        settings: settings(),
        update: async () => undefined,
      }),
    );
    expect(appearance).toContain(theme);
    const answers = render(
      React.createElement(LlmSection, { settings: settings(), update: async () => undefined }),
    );
    expect(answers).toContain(hint);
    if (platform === 'darwin') expect(answers).not.toContain('this PC');
  });

  it('hides the screen-share switch on linux and does not name Windows capture exclusion on a Mac', () => {
    asHost('linux', 'unavailable');
    const linux = render(
      React.createElement(ScreenShareSwitch, {
        checked: true,
        onChange: noop,
        testId: 'hide-from-share',
      }),
    );
    expect(tag(linux, 'screen-share-hiding')).toContain('data-state="unavailable"');
    expect(linux).not.toMatch(/Windows/);
    asHost('darwin', 'loopback');
    const mac = render(
      React.createElement(ScreenShareSwitch, {
        checked: true,
        onChange: noop,
        testId: 'hide-from-share',
      }),
    );
    expect(tag(mac, 'screen-share-hiding')).toContain('data-state="partial"');
    expect(mac).not.toMatch(/Windows capture exclusion/);
    asHost('win32', 'loopback');
    const windows = render(
      React.createElement(ScreenShareSwitch, {
        checked: true,
        onChange: noop,
        testId: 'hide-from-share',
      }),
    );
    expect(tag(windows, 'screen-share-hiding')).toContain('data-state="supported"');
    expect(windows).toMatch(/Windows/);
  });
});
