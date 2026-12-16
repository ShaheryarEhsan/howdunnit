// Types for native-binding.mjs, which tests import; keep in step with that file.
export function runtimeOs(platform: string): string;
export function packedBindingPath(unpacked: string, platform: string, arch: string): string;
export function bindingProblem(
  unpacked: string | undefined,
  platform: string,
  arch: string,
): { ok: true; binding: string } | { ok: false; binding?: string; message: string };
