export type Cli = 'claude' | 'codex';
export type Access = 'hidden' | 'read' | 'write';
export type CliPermissions = {
  mode: 'standard' | 'isolated' | 'strict';
  current: 'read' | 'write';
  others: Access;
  series: Access;
  profile: Access;
  prompts: 'hidden' | 'read';
  jq: boolean;
  fileOps: boolean;
  text: boolean;
  deleteFiles: boolean;
  webSearch: boolean;
  commands: string[];
};

export const defaultPermissions: CliPermissions = {
  mode: 'standard', current: 'write', others: 'hidden', series: 'write', profile: 'read', prompts: 'hidden',
  jq: false, fileOps: true, text: true, deleteFiles: true, webSearch: true, commands: [],
};

export function validCommand(name: string) {
  return /^[a-zA-Z0-9][a-zA-Z0-9_.+-]{0,63}$/.test(name);
}

export function permissionsFor(saved?: Partial<CliPermissions>): CliPermissions {
  if (saved === undefined) return defaultPermissions;
  if (!saved || !['standard', 'isolated', 'strict'].includes(saved.mode ?? '')) {
    throw new Error('Invalid CLI isolation mode. Check Settings → Permissions.');
  }
  const p = { ...defaultPermissions, ...saved };
  if (!['read', 'write'].includes(p.current) || !['hidden', 'read'].includes(p.prompts)
    || [p.others, p.series, p.profile].some(a => !['hidden', 'read', 'write'].includes(a))
    || !Array.isArray(p.commands) || p.commands.some(c => typeof c !== 'string' || !validCommand(c))
    || [p.jq, p.fileOps, p.text, p.deleteFiles, p.webSearch].some(v => typeof v !== 'boolean')) {
    throw new Error('Invalid CLI permissions. Check Settings → Permissions.');
  }
  return p;
}

export function claudeCommands(p: CliPermissions) {
  const names = [
    ...(p.fileOps ? ['mkdir', 'mv', 'cp', 'ls'] : []),
    ...(p.text ? ['cat', 'find', 'grep', 'wc', 'head', 'tail'] : []),
    ...(p.deleteFiles ? ['rm', 'rmdir'] : []),
    ...(p.jq ? ['jq'] : []), ...p.commands,
  ];
  return [...new Set(names)].map(name => `Bash(${name}:*)`);
}
