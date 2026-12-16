import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { fromRoot } from '../helpers/paths';

/** A value this workflow parser produces. Enough for GitHub Actions YAML, not a general parser. */
type Yaml = string | number | boolean | null | Yaml[] | YamlMap;
type YamlMap = { [key: string]: Yaml };

const workflowPath = fromRoot('.github/workflows/release.yml');

function stripComment(text: string): string {
  let quote: "'" | '"' | null = null;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (quote) {
      if (c === quote) quote = null;
      continue;
    }
    if (c === "'" || c === '"') {
      quote = c;
      continue;
    }
    if (c === '#') return text.slice(0, i).trimEnd();
  }
  return text.trimEnd();
}

function parseScalar(raw: string): Yaml {
  const text = raw.trim();
  if (text === '~' || text === 'null') return null;
  if (text === 'true') return true;
  if (text === 'false') return false;
  if (/^-?\d+$/.test(text)) return Number(text);
  if ((text.startsWith('"') && text.endsWith('"')) || (text.startsWith("'") && text.endsWith("'")))
    return text.slice(1, -1);
  if (text.startsWith('[') || text.startsWith('{')) return parseFlow(text);
  return text;
}

/** One-line `[...]` or `{...}` value, including nested quotes. */
function parseFlow(text: string): Yaml {
  let i = 0;
  const value = readValue();
  skipWs();
  if (i !== text.length) throw new Error(`Trailing flow content: ${text.slice(i)}`);
  return value;

  function skipWs(): void {
    while (text[i] === ' ' || text[i] === '\t') i++;
  }
  function readValue(): Yaml {
    skipWs();
    if (text[i] === '[') return readSeq();
    if (text[i] === '{') return readMap();
    if (text[i] === '"' || text[i] === "'") return readQuoted();
    const start = i;
    while (i < text.length && text[i] !== ',' && text[i] !== ']' && text[i] !== '}') i++;
    return parseScalar(text.slice(start, i));
  }
  function readQuoted(): string {
    const quote = text[i++];
    let out = '';
    while (i < text.length && text[i] !== quote) out += text[i++];
    if (text[i] !== quote) throw new Error('Unclosed quote in a flow value');
    i++;
    return out;
  }
  function readSeq(): Yaml[] {
    i++;
    const items: Yaml[] = [];
    skipWs();
    if (text[i] === ']') {
      i++;
      return items;
    }
    for (;;) {
      items.push(readValue());
      skipWs();
      if (text[i] === ',') {
        i++;
        continue;
      }
      if (text[i] === ']') {
        i++;
        return items;
      }
      throw new Error('Unclosed flow sequence');
    }
  }
  function readMap(): YamlMap {
    i++;
    const map: YamlMap = {};
    skipWs();
    if (text[i] === '}') {
      i++;
      return map;
    }
    for (;;) {
      skipWs();
      let key: string;
      if (text[i] === '"' || text[i] === "'") key = readQuoted();
      else {
        const start = i;
        while (i < text.length && text[i] !== ':' && text[i] !== '}') i++;
        key = text.slice(start, i).trim();
      }
      if (!key) throw new Error('Flow map is missing a key');
      skipWs();
      if (text[i] !== ':') throw new Error('Flow map key needs a colon');
      i++;
      map[key] = readValue();
      skipWs();
      if (text[i] === ',') {
        i++;
        continue;
      }
      if (text[i] === '}') {
        i++;
        return map;
      }
      throw new Error('Unclosed flow mapping');
    }
  }
}

function splitKey(body: string): { key: string; value: string } | null {
  const quoted = body.match(/^(['"])(.*?)\1\s*:(.*)$/);
  if (quoted) return { key: quoted[2], value: quoted[3].trim() };
  const plain = body.match(/^([^:'"\s][^:]*?)\s*:(.*)$/);
  if (!plain) return null;
  return { key: plain[1].trim(), value: plain[2].trim() };
}

/**
 * Parses the workflow YAML this repository writes: block maps, block lists, one-line
 * flow values and literal blocks. Throws on tabs, a bad flow value or a line that is not a key.
 */
export function parseWorkflowYaml(source: string): YamlMap {
  if (source.includes('\t')) throw new Error('Workflow YAML cannot use tabs');
  const lines = source.replace(/\r\n/g, '\n').split('\n');
  const root: YamlMap = {};
  type Frame = { indent: number; map?: YamlMap; seq?: Yaml[] };
  const stack: Frame[] = [{ indent: -1, map: root }];

  function top(): Frame {
    return stack[stack.length - 1];
  }
  function popTo(lineIndent: number): void {
    while (stack.length > 1 && lineIndent <= top().indent) stack.pop();
  }

  let index = 0;
  while (index < lines.length) {
    const raw = lines[index];
    if (raw.trim() === '' || raw.trimStart().startsWith('#')) {
      index++;
      continue;
    }
    const indent = raw.search(/\S/);
    const body = stripComment(raw.slice(indent)).trim();
    popTo(indent);
    if (body === '-' || body.startsWith('- ')) {
      const frame = top();
      if (!frame.seq) throw new Error(`A list item is not inside a list: ${body}`);
      const rest = body === '-' ? '' : body.slice(2).trim();
      if (rest !== '' && !splitKey(rest)) {
        frame.seq.push(parseScalar(rest));
        index++;
        continue;
      }
      const item: YamlMap = {};
      frame.seq.push(item);
      stack.push({ indent, map: item });
      index = rest ? assign(item, rest, indent) : index + 1;
      continue;
    }
    const frame = top();
    if (!frame.map) throw new Error(`A key is not inside a map: ${body}`);
    index = assign(frame.map, body, indent);
  }
  return root;

  function assign(map: YamlMap, body: string, indent: number): number {
    const split = splitKey(body);
    if (!split) throw new Error(`Expected a key: ${body}`);
    const { key, value } = split;
    if (value === '|' || value === '|-' || value === '>') {
      const block: string[] = [];
      let blockIndent: number | null = null;
      index++;
      while (index < lines.length) {
        const next = lines[index];
        if (next.trim() === '') {
          let look = index + 1;
          while (look < lines.length && lines[look].trim() === '') look++;
          if (look >= lines.length) break;
          const lookIndent = lines[look].search(/\S/);
          if (lookIndent <= indent) break;
          block.push('');
          index++;
          continue;
        }
        const nextIndent = next.search(/\S/);
        if (nextIndent <= indent) break;
        blockIndent ??= nextIndent;
        block.push(next.slice(blockIndent));
        index++;
      }
      map[key] = block.join('\n').replace(/\n$/, '');
      return index;
    }
    if (value !== '') {
      map[key] = parseScalar(value);
      return index + 1;
    }
    let look = index + 1;
    while (look < lines.length && (lines[look].trim() === '' || lines[look].trimStart().startsWith('#'))) look++;
    if (look >= lines.length) {
      map[key] = null;
      return index + 1;
    }
    const nextIndent = lines[look].search(/\S/);
    const nextBody = stripComment(lines[look].slice(nextIndent)).trim();
    if (nextIndent <= indent) {
      map[key] = null;
      return index + 1;
    }
    if (nextBody.startsWith('-')) {
      const seq: Yaml[] = [];
      map[key] = seq;
      stack.push({ indent, seq });
    } else {
      const nested: YamlMap = {};
      map[key] = nested;
      stack.push({ indent, map: nested });
    }
    return index + 1;
  }
}

function isMap(value: Yaml | undefined): value is YamlMap {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function asMap(value: Yaml | undefined, label: string): YamlMap {
  if (!isMap(value)) throw new Error(`${label} is not a mapping`);
  return value;
}

function workflow(): { source: string; doc: YamlMap } {
  const source = readFileSync(workflowPath, 'utf8');
  return { source, doc: parseWorkflowYaml(source) };
}

function jobs(): YamlMap {
  return asMap(workflow().doc.jobs, 'jobs');
}

function job(name: string): YamlMap {
  return asMap(jobs()[name], name);
}

function needsOf(name: string): string[] {
  const needs = job(name).needs;
  if (typeof needs === 'string') return [needs];
  if (Array.isArray(needs)) return needs.map((item) => String(item));
  return [];
}

function stepsOf(name: string): YamlMap[] {
  const steps = job(name).steps;
  if (!Array.isArray(steps)) return [];
  return steps.filter(isMap);
}

function runsOf(name: string): string[] {
  return stepsOf(name)
    .map((step) => step.run)
    .filter((run): run is string => typeof run === 'string');
}

function contentsOf(node: YamlMap): string | undefined {
  const permissions = node.permissions;
  if (!isMap(permissions)) return undefined;
  const contents = permissions.contents;
  return typeof contents === 'string' ? contents : undefined;
}

const PACK_JOBS = ['windows', 'linux', 'macos'] as const;

describe('parseWorkflowYaml', () => {
  it('reads a block map, a list, a flow value and a literal block', () => {
    const doc = parseWorkflowYaml(`
name: sample
on:
  push:
    tags: ['v*']
jobs:
  one:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@0123456789abcdef0123456789abcdef01234567 # v1.2.3
        with: { fetch-depth: 0 }
      - run: |
          echo hello
          echo again
`);
    expect(asMap(doc.on, 'on').push).toEqual({ tags: ['v*'] });
    const steps = asMap(asMap(doc.jobs, 'jobs').one, 'one').steps as YamlMap[];
    expect(steps[0].uses).toBe('actions/checkout@0123456789abcdef0123456789abcdef01234567');
    expect(steps[0].with).toEqual({ 'fetch-depth': 0 });
    expect(steps[1].run).toBe('echo hello\necho again');
    expect(parseWorkflowYaml('choices:\n  - none\n  - linux\n').choices).toEqual(['none', 'linux']);
  });

  it('rejects a tab, an unclosed flow value and a line that is not a key', () => {
    expect(() => parseWorkflowYaml('name:\ttabs\n')).toThrow(/tabs/);
    expect(() => parseWorkflowYaml('on: { push: [v }\n')).toThrow(/Unclosed|flow/i);
    expect(() => parseWorkflowYaml('not a key\n')).toThrow(/key/);
  });
});

describe('release workflow', () => {
  it('keeps the windows pack of an x64 nsis and an arm64 nsis', () => {
    expect(job('windows')['runs-on']).toBe('windows-latest');
    const runs = runsOf('windows').join('\n');
    expect(runs).toContain('electron-builder --win nsis --x64');
    expect(runs).toContain('electron-builder --win nsis --arm64');
    expect(runs).toContain('scripts/check-package.mjs');
    expect(runs).toContain('--arch=arm64');
  });

  it('has guard, windows, linux, macos and draft, and draft needs every pack job and guard', () => {
    expect(Object.keys(jobs()).sort()).toEqual(['draft', 'guard', 'linux', 'macos', 'windows']);
    for (const name of PACK_JOBS) expect(needsOf(name)).toContain('guard');
    expect(needsOf('draft')).toEqual(expect.arrayContaining(['guard', 'windows', 'linux', 'macos']));
    expect(String(job('draft').if ?? '')).not.toMatch(/always|failure/);
  });

  it('gives contents write to draft only, and read to the workflow and the other jobs', () => {
    const { doc } = workflow();
    expect(contentsOf(doc)).toBe('read');
    expect(contentsOf(job('draft'))).toBe('write');
    for (const name of ['guard', ...PACK_JOBS]) expect(contentsOf(job(name))).toBe('read');
  });

  it('pins every action to a 40-character commit and a version comment', () => {
    const lines = workflow()
      .source.split('\n')
      .filter((line) => /^\s*(-\s*)?uses:/.test(line));
    expect(lines.length).toBeGreaterThan(0);
    for (const line of lines) {
      const match = /uses:\s*(\S+)\s+#\s*(\S+)/.exec(line);
      expect(match, line).not.toBeNull();
      expect(match?.[1]).toMatch(/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+@[0-9a-f]{40}$/);
      expect(match?.[2]).toMatch(/^v\d+\.\d+\.\d+$/);
    }
  });

  it('runs linux and macOS package checks on those jobs, and macOS is arm64 on macos-15', () => {
    const { source } = workflow();
    expect(source).not.toMatch(/macos-\d+-intel/);
    expect(job('linux')['runs-on']).toBe('ubuntu-24.04');
    expect(runsOf('linux').join('\n')).toContain('scripts/check-package.mjs --platform=linux');
    expect(runsOf('linux').join('\n')).toContain('scripts/ci-linux-smoke.sh');
    expect(job('macos')['runs-on']).toBe('macos-15');
    const mac = runsOf('macos').join('\n');
    expect(mac).toContain('scripts/check-package.mjs --platform=darwin');
    expect(mac).toContain('scripts/mac-package.mjs');
    expect(mac).toContain('--arm64');
    expect(mac).toMatch(/dmg/);
    expect(mac).toMatch(/zip/);
    const pack = runsOf('macos').find((run) => run.includes('electron-builder') && run.includes('--arm64'));
    expect(pack).toBeDefined();
    expect(pack).not.toMatch(/--x64|--universal/);
    const macRuns = runsOf('macos');
    expect(macRuns.join('\n')).toContain('release/mac*/howdunnit.app/Contents');
    expect(macRuns.join('\n')).not.toContain('*.app/Contents');
    expect(macRuns.filter((run) => run.trim() === 'node scripts/mac-package.mjs release')).toHaveLength(1);
    expect(macRuns.some((run) => run.includes('test "$code" -ne 0'))).toBe(true);
  });

  it('keeps the tag push, and a dry run cannot create a release', () => {
    const on = asMap(workflow().doc.on, 'on');
    const tags = asMap(on.push, 'push').tags;
    expect(tags).toEqual(['v*']);
    const inputs = asMap(asMap(on.workflow_dispatch, 'workflow_dispatch').inputs, 'inputs');
    expect(inputs.dry_run).toBeTruthy();
    expect(inputs.fail_pack).toBeTruthy();
    const creates = stepsOf('draft').filter(
      (step) => typeof step.run === 'string' && step.run.includes('gh release create'),
    );
    expect(creates).toHaveLength(1);
    expect(String(creates[0].if)).toBe("github.event_name == 'push' && startsWith(github.ref, 'refs/tags/v')");
    for (const name of ['guard', ...PACK_JOBS]) {
      expect(runsOf(name).join('\n')).not.toContain('gh release create');
    }
  });

  it('does not ignore a failed check', () => {
    const { source } = workflow();
    expect(source).not.toMatch(/continue-on-error:\s*true/);
    expect(source).not.toMatch(/\|\|\s*true\b/);
    for (const name of Object.keys(jobs())) {
      for (const step of stepsOf(name)) {
        expect(step['continue-on-error']).not.toBe(true);
        if (typeof step.run === 'string') expect(step.run).not.toMatch(/\|\|\s*true\b/);
      }
    }
  });

  it('fails a pack job only from a dry-run input, and that switch cannot see a tag push', () => {
    for (const name of PACK_JOBS) {
      const switches = stepsOf(name).filter((step) => String(step.if ?? '').includes('fail_pack'));
      expect(switches.length).toBeGreaterThan(0);
      for (const step of switches) {
        const condition = String(step.if);
        expect(condition).toContain('workflow_dispatch');
        expect(condition).toContain('fail_pack');
        expect(condition).not.toContain('refs/tags');
      }
    }
  });

  it('runs the guard script before any pack', () => {
    expect(runsOf('guard').join('\n')).toContain('scripts/release-guard.mjs');
    expect(needsOf('guard')).toEqual([]);
  });
});
