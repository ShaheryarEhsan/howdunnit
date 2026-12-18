export type SandboxOffReason = 'no-sandbox-flag' | 'disable-sandbox-env';

export function sandboxOffReason(_input: {
  platform: string;
  packaged: boolean;
  argv: readonly string[];
  env: NodeJS.ProcessEnv;
}): SandboxOffReason | null {
  return null;
}

export function enforceSandbox(_input: {
  platform: string;
  packaged: boolean;
  argv: readonly string[];
  env: NodeJS.ProcessEnv;
  log: (line: string) => void;
  showError: (title: string, message: string) => void;
  exit: (code: number) => void;
}): void {}
