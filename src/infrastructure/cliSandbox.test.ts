// @vitest-environment node
import { expect, it, afterEach, vi } from 'vitest';
import { join } from 'node:path';
import { mkdtempSync, mkdirSync, rmSync, symlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { claudeCommands, defaultPermissions, permissionsFor } from '@domain/cliPermissions';
import { cliLaunch, workspaceMounts, testSandbox } from './cliSandbox';

const policy = permissionsFor({ mode: 'isolated', jq: true, others: 'read', series: 'hidden' });
const root = mkdtempSync(join(tmpdir(), 'ne-test-'));
const books = join(root, 'books');
const cwd = join(books, 'example');
afterEach(() => {
  vi.unstubAllEnvs();
  rmSync(root, { recursive: true, force: true });
});

it('limits other books and excludes all siblings in strict mode', () => {
  mkdirSync(cwd, { recursive: true });
  const second = join(books, 'second');
  mkdirSync(second);
  expect(workspaceMounts(books, cwd, policy)).toEqual([
    { source: cwd, access: 'write' }, { source: second, access: 'read' },
  ]);
  expect(workspaceMounts(books, cwd, { ...policy, mode: 'strict' })).toEqual([{ source: cwd, access: 'write' }]);
  expect(() => workspaceMounts(books, tmpdir(), policy)).toThrow();
});
it.runIf(process.platform === 'linux')('rejects linked book roots', () => {
  mkdirSync(books, { recursive: true });
  symlinkSync(tmpdir(), cwd);
  expect(() => workspaceMounts(books, cwd, policy)).toThrow(/linked/);
});
it('keeps standard launches unchanged and fails closed without Bubblewrap', () => {
  vi.stubEnv('PATH', '');
  const request = { cli: 'claude' as const, books, cwd, args: ['--print'], policy };
  expect(cliLaunch({ ...request, policy: defaultPermissions }).command).toBe('claude');
  expect(() => cliLaunch(request)).toThrow(/Bubblewrap/);
});
it('validates custom command names before building Claude rules', () => {
  expect(claudeCommands(policy)).toContain('Bash(jq:*)');
  expect(claudeCommands(defaultPermissions)).not.toContain('Bash(jq:*)');
  expect(() => permissionsFor({ mode: 'isolated', commands: ['jq),Bash(*'] })).toThrow();
});
it.runIf(process.env.NE_TEST_BWRAP === '1')('checks live read, write and hidden mounts with both CLIs', async () => {
  await testSandbox('claude', policy);
  await testSandbox('codex', { ...policy, mode: 'strict', current: 'read' });
}, 40000);

it.runIf(process.env.NE_TEST_BWRAP === '1')('starts the nested Codex Linux sandbox', async () => {
  const { execFile } = await import('node:child_process');
  const { promisify } = await import('node:util');
  mkdirSync(cwd, { recursive: true });
  vi.stubEnv('OPENAI_API_KEY', 'probe-must-not-inherit');
  const launch = cliLaunch({ cli: 'codex', books, cwd, probe: true, args: ['sandbox', '/bin/sh', '-c', 'echo nested'], policy });
  expect(launch.env.OPENAI_API_KEY).toBeUndefined();
  expect(launch.args.join(' ')).not.toContain('auth.json');
  const { stdout } = await promisify(execFile)(launch.command, launch.args, { cwd: launch.cwd, env: launch.env, timeout: 10000 });
  expect(stdout.trim()).toBe('nested');
}, 15000);
