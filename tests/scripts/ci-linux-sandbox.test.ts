import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { fromRoot } from '../helpers/paths';

describe('ubuntu installed sandbox check', () => {
  it('runs the installed-app script and does not pass --no-sandbox to that step', () => {
    const workflow = readFileSync(fromRoot('.github/workflows/ci.yml'), 'utf8');
    expect(workflow).toContain('scripts/ci-linux-installed-sandbox.sh');
    const step = workflow.slice(workflow.indexOf('scripts/ci-linux-installed-sandbox.sh'));
    expect(step.slice(0, 400)).not.toContain('--no-sandbox');
    const script = readFileSync(fromRoot('scripts/ci-linux-installed-sandbox.sh'), 'utf8');
    expect(script).toContain('/etc/apparmor.d/howdunnit');
    expect(script).toContain('sandbox-off (no-sandbox-flag)');
    expect(script).toContain('sandbox-off (disable-sandbox-env)');
    expect(script).toContain('HOWDUNNIT_SETUP_NO_OPEN=1');
    expect(script).toContain("os.path.realpath(f'/proc/{pid}/exe')");
    expect(script).toContain("args[0].split() if len(args) == 1 and ' ' in args[0] else args");
    expect(script).toContain("tokens[0] in (binary, '/usr/bin/howdunnit')");
    expect(script).toContain("'--type=renderer' in tokens");
    expect(script).toContain("any(t == '--no-sandbox' or t.startswith('--no-sandbox=') for t in tokens)");
    expect(script).toContain('dpkg -s howdunnit');
    expect(script).toContain('pkill -x howdunnit');
    expect(script).toContain('/tmp/howdunnit-sandbox.err');
    expect(script).toContain('/tmp/howdunnit-refuse.err');
    expect(script).toContain('exec "$@" >/tmp/howdunnit-refuse.out 2>/tmp/howdunnit-refuse.err');
    const positive = script
      .split('\n')
      .find((line) => line.includes('/usr/bin/howdunnit') && !line.includes('--no-sandbox'));
    expect(positive).toBeTruthy();
  });
});
