function ozoneRequested(argv: readonly string[]): boolean {
  return argv.some((arg) => arg === '--ozone-platform' || arg.startsWith('--ozone-platform='));
}

function onWayland(env: NodeJS.ProcessEnv): boolean {
  return (env.WAYLAND_DISPLAY ?? '') !== '' || env.XDG_SESSION_TYPE === 'wayland';
}

/**
 * A packaged Linux launch on a Wayland session, with an X display available, starts again under XWayland.
 * Electron reads `--ozone-platform` before the main script, so the switch has to be on the command line.
 * An unpackaged launch (`npm run dev`), an end-to-end run, a launch that already asked for a platform,
 * a session with no DISPLAY, and the relaunch itself are left alone. An AppImage relaunches its own
 * `APPIMAGE` path, not the mount that disappears when this process exits.
 */
export function x11RelaunchPlan(input: {
  platform: string;
  packaged: boolean;
  e2e: boolean;
  argv: readonly string[];
  env: NodeJS.ProcessEnv;
}): { relaunch: boolean; args?: string[]; execPath?: string } {
  if (input.platform !== 'linux' || !input.packaged || input.e2e) return { relaunch: false };
  if (!onWayland(input.env) || (input.env.DISPLAY ?? '') === '') return { relaunch: false };
  if (ozoneRequested(input.argv) || (input.env.HOWDUNNIT_X11_RELAUNCHED ?? '') !== '') return { relaunch: false };
  const plan = { relaunch: true as const, args: [...input.argv.slice(1), '--ozone-platform=x11'] };
  const image = input.env.APPIMAGE;
  if (typeof image === 'string' && image !== '') return { ...plan, execPath: image };
  return plan;
}
