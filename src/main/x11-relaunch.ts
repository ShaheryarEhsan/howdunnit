export function x11RelaunchPlan(_input: {
  platform: string;
  e2e: boolean;
  argv: readonly string[];
  env: NodeJS.ProcessEnv;
}): { relaunch: boolean; args?: string[] } {
  return { relaunch: false };
}
