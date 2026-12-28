import * as fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { PITCH_ROOM_SLUG } from '@domain/constants';
import type { Access, Cli, CliPermissions } from '@domain/cliPermissions';

const toolsDir = path.join(path.dirname(process.execPath), 'novel-engine-tools');

function executable(name: string) {
  for (const dir of [toolsDir, ...(process.env.PATH ?? '').split(path.delimiter)]) {
    if (!path.isAbsolute(dir)) continue;
    const file = path.join(dir, name);
    try {
      fs.accessSync(file, fs.constants.X_OK);
      if (fs.statSync(file).isFile()) return fs.realpathSync(file);
    } catch { /* try next directory */ }
  }
  return undefined;
}

export function sandboxStatus() {
  return { linux: process.platform === 'linux', bwrap: !!executable('bwrap'), jq: !!executable('jq') };
}

type Mount = { source: string; access: Exclude<Access, 'hidden'> };
export function workspaceMounts(books: string, cwd: string, policy: CliPermissions) {
  const root = path.dirname(books);
  const mounts: Mount[] = [];
  function add(source: string, access: Access, optional = false, file = false) {
    if (access === 'hidden' || (optional && !fs.existsSync(source))) return;
    const stat = fs.lstatSync(source);
    if (fs.realpathSync(source) !== source || !(file ? stat.isFile() : stat.isDirectory())) {
      throw new Error('Sandbox requires a regular, non-linked workspace path: ' + source);
    }
    mounts.push({ source, access });
  }
  if (path.resolve(cwd) !== cwd || !path.isAbsolute(books) || fs.realpathSync(books) !== books) {
    throw new Error('Invalid or linked sandbox workspace.');
  }
  const parts = path.relative(books, cwd).split(path.sep);
  const pitch = parts.length === 3 && parts[0] === PITCH_ROOM_SLUG && parts[1] === 'drafts';
  if (cwd !== root && cwd !== books) {
    if (!pitch && (parts.length !== 1 || parts[0].startsWith('.'))) throw new Error('Unexpected agent workspace.');
    add(cwd, policy.current);
  }
  if (policy.mode === 'isolated') {
    if (policy.others !== 'hidden') {
      for (const entry of fs.readdirSync(books, { withFileTypes: true })) {
        if (!entry.isDirectory() || /^[._]/.test(entry.name) || entry.name === parts[0]) continue;
        add(path.join(books, entry.name), policy.others);
      }
    }
    add(path.join(root, 'series'), policy.series, true);
    add(path.join(root, 'author-profile.md'), policy.profile, true, true);
    add(path.join(root, 'custom-agents'), policy.prompts, true);
  }
  return mounts;
}

type Launch = {
  cli: Cli; books: string; cwd?: string; args: string[]; policy: CliPermissions;
  promptFile?: string; outputDir?: string; probe?: boolean;
};

export function cliLaunch({ cli, books, cwd, args, policy, promptFile, outputDir, probe = false }: Launch) {
  const env = { ...process.env };
  if (fs.existsSync(toolsDir)) env.PATH = toolsDir + path.delimiter + env.PATH;
  if (policy.mode === 'standard') return { command: cli, args, env, cwd };
  if (process.platform !== 'linux') throw new Error('Bubblewrap isolation requires Linux.');
  const command = executable('bwrap');
  if (!command) throw new Error('Bubblewrap is unavailable. Install bwrap and test Settings → Permissions.');
  const binary = executable(cli);
  if (!binary) throw new Error(cli + ' CLI not found.');
  const work = cwd ?? books;
  const mounts = workspaceMounts(books, work, policy);
  // Start with a private root. No host home, IPC sockets, session bus or inherited shell configuration.
  const flags = ['--die-with-parent', '--new-session', '--unshare-all', '--share-net', '--cap-drop', 'ALL',
    '--proc', '/proc', '--dev', '/dev', '--tmpfs', '/tmp', '--dir', '/home/agent', '--dir', books];
  function read(source: string, dest = source) {
    if (fs.existsSync(source)) flags.push('--ro-bind', fs.realpathSync(source), dest);
  }
  for (const dir of ['/nix/store', '/usr/bin', '/usr/lib', '/usr/lib64', '/usr/share', '/bin', '/lib', '/lib64',
    '/run/current-system/sw/bin', '/etc/hosts', '/etc/resolv.conf', '/etc/nsswitch.conf', '/etc/localtime',
    '/etc/ssl/certs', '/etc/ca-certificates', '/etc/pki/tls/certs', '/etc/static/ssl/certs']) read(dir);
  const home = '/home/agent';
  const config = cli === 'codex' ? '.codex' : '.claude';
  const auth = cli === 'codex' ? 'auth.json' : '.credentials.json';
  const configDir = (cli === 'codex' ? env.CODEX_HOME : env.CLAUDE_CONFIG_DIR) || path.join(os.homedir(), config);
  flags.push('--dir', path.join(home, config));
  const authPath = path.join(configDir, auth);
  if (!probe && fs.existsSync(authPath)) {
    if (!fs.lstatSync(authPath).isFile()) throw new Error('Sandbox sign-in requires a regular credential file.');
    read(authPath, path.join(home, config, auth));
  }
  // Keep the provider's real executable name and adjacent Nix runtime files.
  const program = binary.startsWith('/nix/store/') || binary.startsWith('/usr/bin/') ? binary : '/tools/' + cli;
  if (program !== binary) read(binary, program);
  read(command, '/tools/bwrap');
  const jq = executable('jq');
  if (jq) read(jq, '/tools/jq');
  for (const { source, access } of mounts) flags.push(access === 'write' ? '--bind' : '--ro-bind', source, source);
  if (promptFile) flags.push('--ro-bind', promptFile, promptFile);
  if (outputDir) flags.push('--bind', outputDir, outputDir);
  const safeEnv: NodeJS.ProcessEnv = {
    HOME: home, USER: 'agent', LANG: 'C.UTF-8', SHELL: '/bin/sh', TMPDIR: '/tmp',
    PATH: '/tools:/run/current-system/sw/bin:/usr/bin:/bin',
  };
  for (const key of cli === 'codex' ? ['OPENAI_API_KEY', 'CODEX_API_KEY'] : ['ANTHROPIC_API_KEY', 'CLAUDE_CODE_OAUTH_TOKEN']) {
    if (!probe && env[key]) safeEnv[key] = env[key];
  }
  flags.push('--chdir', work, '--', program);
  return { command, args: [...flags, ...args], env: safeEnv, cwd: '/' };
}

// Use disposable files, including a sibling outside the books tree. Never write to a real manuscript.
export async function testSandbox(cli: Cli, policy: CliPermissions) {
  if (policy.mode === 'standard') throw new Error('Select Isolated or Strict first.');
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'novel-sandbox-'));
  try {
    const books = path.join(root, 'books');
    const cwd = path.join(books, 'current');
    const other = path.join(books, 'other');
    const series = path.join(root, 'series');
    const prompts = path.join(root, 'custom-agents');
    const profile = path.join(root, 'author-profile.md');
    const hidden = path.join(root, 'settings.json');
    const strict = policy.mode === 'strict';
    const checks: [string, Access][] = [[hidden, 'hidden'], [profile, strict ? 'hidden' : policy.profile]];
    for (const [dir, access] of [[cwd, policy.current], [other, policy.others], [series, policy.series], [prompts, policy.prompts]] as const) {
      fs.mkdirSync(dir, { recursive: true });
      checks.push([path.join(dir, 'sample'), strict && dir !== cwd ? 'hidden' : access]);
    }
    for (const [file] of checks) fs.writeFileSync(file, '{}');
    const launch = cliLaunch({ cli, policy, books, cwd, args: [], probe: true });
    const prefix = launch.args.slice(0, -1);
    const run = promisify(execFile);
    const options = { env: launch.env, cwd: launch.cwd, timeout: 15000 };
    const script = `
      while [ "$#" -gt 0 ]; do
        case "$2" in
          hidden) [ ! -e "$1" ] ;;
          read) [ -r "$1" ] && [ ! -w "$1" ] ;;
          write) [ -r "$1" ] && printf 'test' >> "$1" ;;
        esac || { echo "Unexpected access to $1" >&2; exit 1; }
        shift 2
      done`;
    if (policy.jq && cli === 'claude') {
      if (!executable('jq')) throw new Error('jq is enabled but was not found.');
      await run(launch.command, [...prefix, '/tools/jq', '-e', '.', path.join(cwd, 'sample')], options);
    }
    await run(launch.command, [...prefix, '/bin/sh', '-c', script, 'probe', ...checks.flat()], options);
    await run(launch.command, [...launch.args, '--version'], options);
  } catch (err) {
    const detail = (err as { stderr?: string }).stderr?.trim();
    throw new Error(detail || (err instanceof Error ? err.message : String(err)));
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
}
