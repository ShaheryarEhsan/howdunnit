// Types for setup.mjs, which tests and electron.vite.config.ts import; keep in step with that file.
export interface SetupStep {
  label: string;
  command: string;
  args: string[];
  shell: boolean;
  /** Extra environment for this command. Merged over the parent environment when the step runs. */
  env?: Record<string, string>;
}
/** The parts of the electron-builder config in package.json that name the installer file. */
export interface BuilderConfig {
  directories?: { output?: string };
  artifactName?: string;
}
export const NODE_FLOOR: readonly [number, number, number];
export function hostProblem(platform: string, nodeVersion: string, arch: string): string | null;
export function installerPath(version: string, build: BuilderConfig, arch: string, platform?: string): string;
export function packedMacApp(build: BuilderConfig, productName: string, arch: string): string;
export function isDebianLike(releaseText?: string): boolean;
export function setupSteps(
  version: string,
  build: BuilderConfig,
  arch: string,
  platform?: string,
  debianLike?: boolean,
): SetupStep[];
export function startMenuShortcut(appData: string): string;
export interface InstallLocation {
  executable?: string;
  desktop?: string;
  app?: string;
}
export interface PlaceSource {
  artifact?: string;
  appBundle?: string;
}
export function installLocation(platform: string, home: string, productName: string): InstallLocation;
export function placeInstall(platform: string, home: string, productName: string, source: PlaceSource): void;
export interface SetupResult {
  code: number;
  changed?: boolean;
  opened?: boolean;
  problem?: string;
  missing?: boolean;
  installError?: string;
  sudoFailed?: boolean;
  sudoMissing?: boolean;
  installedAt?: string;
  installMode?: string;
}
export function setupResultText(
  result: SetupResult,
  info: { platform: string; version: string; home: string; productName: string },
): { error?: string; log?: string };
export function performSetup(ctx: {
  platform: string;
  arch: string;
  nodeVersion: string;
  version: string;
  build: BuilderConfig;
  productName: string;
  debianLike?: boolean;
  env: NodeJS.ProcessEnv;
  appData?: string;
  home?: string;
  cwd: string;
  exists?: (target: string) => boolean;
  spawnSync: (command: string, args: string[], options: unknown) => { status: number | null; error?: Error };
  spawn: (command: string, args: string[], options: unknown) => { unref: () => void };
  log?: (line: string) => void;
}): SetupResult;
