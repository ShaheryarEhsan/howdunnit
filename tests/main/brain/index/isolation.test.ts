import { tempDir } from '../../../helpers/temp';
import { describe, it, expect } from 'vitest';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { classifySession, previousLocationCandidates } from '../../../../src/main/brain/index/classify';
import { encodeProjectPath } from '../../../../src/main/brain/index/paths';
import { ClaudeCodeSource } from '../../../../src/main/brain/index/sources/claude-code';
import { OUTSIDE_MARK } from '../../../../src/main/brain/index/sources/exchanges';

const P = 'C:\\work\\example';

describe('classifySession: which history belongs to the project', () => {
  it('includes a session whose every folder is the project or below it, in any casing', () => {
    expect(classifySession(['c:\\Work\\EXAMPLE', 'C:\\work\\example\\scripts\\research'], [P])).toEqual({
      included: true,
      outsidePaths: [],
    });
  });

  it('excludes a session recorded in a separate git repository inside the project', () => {
    const isRepo = (d: string) => d.toLowerCase() === 'c:\\work\\example\\vendor\\lib';
    expect(classifySession(['C:\\work\\example\\vendor\\lib\\src'], [P], isRepo)).toEqual({
      included: false,
      reason: 'nested-repo',
      outsidePaths: ['C:\\work\\example\\vendor\\lib'],
    });
    expect(classifySession(['C:\\work\\example\\src'], [P], isRepo).included).toBe(true);
  });

  it('does not mistake a worktree inside the project for a nested repository', () => {
    const wt = 'C:\\work\\example\\.claude\\worktrees\\x';
    const isRepo = (d: string) => d.toLowerCase() === wt;
    expect(classifySession([`${wt}\\src`], [P, wt], isRepo).included).toBe(true);
  });

  it('excludes a sibling folder that only shares a name prefix', () => {
    expect(classifySession(['C:\\work\\example2'], [P])).toEqual({
      included: false,
      reason: 'outside-folder',
      outsidePaths: ['C:\\work\\example2'],
    });
    expect(classifySession(['C:\\work\\example-old'], [P]).included).toBe(false);
  });

  it('excludes a different folder whose name maps to the same history folder', () => {
    // Claude Code files both "example_app" and "example-app" under C--work-example-app.
    expect(classifySession(['C:\\work\\example_app'], ['C:\\work\\example-app']).included).toBe(false);
  });

  it('excludes a session started in a parent folder', () => {
    expect(classifySession(['C:\\work'], [P]).included).toBe(false);
  });

  it('excludes a session that wandered into another project even once', () => {
    expect(classifySession([P, 'C:\\work\\billing'], [P])).toEqual({
      included: false,
      reason: 'outside-folder',
      outsidePaths: ['C:\\work\\billing'],
    });
  });

  it('excludes a session that recorded no folder at all', () => {
    expect(classifySession([], [P])).toEqual({ included: false, reason: 'no-cwd', outsidePaths: [] });
  });

  it('includes registered worktrees and confirmed previous locations, and nothing else', () => {
    expect(classifySession(['D:\\wt\\example-feature'], [P, 'D:\\wt\\example-feature']).included).toBe(true);
    expect(classifySession(['C:\\Users\\old\\example'], [P]).included).toBe(false);
    expect(classifySession(['C:\\Users\\old\\example\\scripts'], [P, 'C:\\Users\\old\\example']).included).toBe(true);
  });
});

describe('previousLocationCandidates', () => {
  it('suggests an outside folder with the project name, never a look-alike', () => {
    expect(previousLocationCandidates(['C:\\Users\\old\\example\\scripts', 'C:\\Users\\old\\example'], P)).toEqual([
      'C:\\Users\\old\\example',
    ]);
    expect(previousLocationCandidates(['C:\\work\\example-old', 'C:\\work'], P)).toEqual([]);
  });
});

describe('ClaudeCodeSource.discover / memoryDirs', () => {
  const claude = tempDir('cc-discover-');
  const make = (folder: string, files: string[]) => {
    const d = join(claude, 'projects', folder);
    mkdirSync(d, { recursive: true });
    for (const f of files) writeFileSync(join(d, f), '{}');
    return d;
  };
  const own = make(encodeProjectPath(P), ['a.jsonl']);
  make(encodeProjectPath('C:\\work\\example\\scripts').toLowerCase(), ['b.jsonl']); // lower-case drive letter, as Claude Code sometimes writes
  make(encodeProjectPath('C:\\work\\example2'), ['c.jsonl']);
  make(encodeProjectPath('C:\\work'), ['d.jsonl']);
  mkdirSync(join(own, 'a', 'subagents'), { recursive: true });
  writeFileSync(join(own, 'a', 'subagents', 'agent-1.jsonl'), '{}');
  mkdirSync(join(own, 'memory'));
  mkdirSync(join(claude, 'projects', encodeProjectPath('C:\\work\\example\\scripts').toLowerCase(), 'memory'));

  it('looks only in history folders named after the project or one of its subfolders', async () => {
    const { files } = await new ClaudeCodeSource(claude).discover([P]);
    expect(files.map((f) => `${f.sessionId}|${f.subagentOf ?? ''}|${f.inProjectDir}`).sort()).toEqual(
      ['a||true', 'agent-1|a|true', 'b||false'].sort(),
    );
  });

  it('takes memory only from the folder named exactly after the project', async () => {
    expect(await new ClaudeCodeSource(claude).memoryDirs([P])).toEqual([join(own, 'memory')]);
  });
});

describe('a POSIX session that reads a sibling project', () => {
  it('keeps only the tool name and description', async () => {
    const root = '/work/example';
    const dir = tempDir('iso-posix-');
    const path = join(dir, 's1.jsonl');
    const rec = (uuid: string, body: Record<string, unknown>): string =>
      JSON.stringify({ cwd: root, timestamp: '2026-10-01T10:00:00Z', uuid, ...body });
    writeFileSync(
      path,
      [
        rec('a1', {
          type: 'assistant',
          message: {
            content: [
              {
                type: 'tool_use',
                id: 't1',
                name: 'Bash',
                input: { command: 'cat /work/other/notes.txt', description: 'Read the other notes' },
              },
            ],
          },
        }),
        rec('u1', {
          type: 'user',
          message: {
            content: [{ type: 'tool_result', tool_use_id: 't1', content: 'SIBLING-WORD from project-B' }],
          },
        }),
      ].join('\n'),
    );
    const { docs } = await new ClaudeCodeSource(dir).parse(
      { path, sessionId: 's1', size: 0, mtimeMs: 0, inProjectDir: true },
      [root],
    );
    const actions = docs.filter((d) => d.kind === 'action').map((d) => d.text);
    expect(actions).toEqual([`Bash: Read the other notes\n${OUTSIDE_MARK}`]);
    expect(actions.join('\n')).not.toContain('SIBLING-WORD');
  });
});
