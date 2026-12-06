// Types for smoke-native-modules.mjs, which tests import; keep in step with that file.

/** `--unpacked=` and optional `--require-arch=` from the command line. */
export function readSmokeOptions(argv: readonly string[]): { unpacked: string; requireArch: string | undefined };

/** Absolute path of the packed win32/arm64 ONNX binding inside an unpacked app tree. */
export function resolveBindingPath(unpacked: string): string;

/** The three `smoke-native:` lines. The loaded path must be absolute and name the arm64 binding. */
export function formatSmokeLines(input: { arch: string; loadedPath: string; encryptionAvailable: boolean }): string[];

/**
 * Runs the arch, binding-load and safeStorage checks.
 * `load` and `encryptionAvailable` are the real Electron calls in the CLI and fakes in tests.
 */
export function smokeNativeModules(input: {
  arch: string;
  unpacked: string;
  requireArch?: string;
  load: (bindingPath: string) => unknown;
  encryptionAvailable: () => boolean | Promise<boolean>;
}): Promise<{ exitCode: number; lines: string[]; error?: string }>;
