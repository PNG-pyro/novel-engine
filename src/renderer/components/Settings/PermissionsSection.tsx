import { useEffect, useState } from 'react';
import { defaultPermissions, permissionsFor, validCommand, type Cli, type CliPermissions } from '@domain/cliPermissions';
import { useSettingsStore } from '../../stores/settingsStore';

const button = 'rounded-md border border-ne-line bg-ne-bg2 px-3 py-1.5 hover:text-ne-brass-hi disabled:opacity-50';
const folders = [
  ['current', 'Current book or pitch draft'], ['others', 'Other books'], ['series', 'Series'],
  ['profile', 'Author profile'], ['prompts', 'Custom agent prompts'],
] as const;
const groups = [
  ['jq', 'JSON processing (jq)'],
  ['text', 'Text tools (cat, find, grep, wc, head, tail)'],
  ['fileOps', 'File operations (mkdir, mv, cp, ls)'],
  ['deleteFiles', 'Deletion (rm, rmdir)'],
] as const;

export function PermissionsSection() {
  const [cli, setCli] = useState<Cli>('claude');
  const [status, setStatus] = useState<Awaited<ReturnType<typeof window.novelEngine.settings.sandboxStatus>>>();
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  const [command, setCommand] = useState('');
  const { settings, update } = useSettingsStore();
  const saved = settings?.cliPermissions?.[cli];
  const policy = permissionsFor(saved);
  const standard = policy.mode === 'standard';
  const strict = policy.mode === 'strict';

  useEffect(() => {
    window.novelEngine.settings.sandboxStatus().then(setStatus).catch(err => setError(String(err)));
  }, []);

  async function run(task: () => Promise<void>) {
    setBusy(true);
    setError('');
    setMessage('');
    try {
      await task();
    } catch (err) {
      setError(String(err));
    } finally {
      setBusy(false);
    }
  }

  function save(patch: Partial<CliPermissions>) {
    void run(async () => {
      const next = { ...policy, ...patch };
      await update({ cliPermissions: { ...settings?.cliPermissions, [cli]: next } });
      const actual = useSettingsStore.getState().settings?.cliPermissions?.[cli];
      if (JSON.stringify(next) !== JSON.stringify(actual)) throw new Error('Could not save permissions.');
      setCommand('');
    });
  }

  function test() {
    void run(async () => {
      await window.novelEngine.settings.testSandbox(cli);
      setMessage('Passed. The CLI started and sample files matched the selected access levels. Sign-in was not tested.');
    });
  }

  return (
    <fieldset className="space-y-4 text-sm text-ne-ink" disabled={busy || !settings}>
      <h3 className="text-lg font-semibold">Agent permissions</h3>
      <p className="text-ne-ink-dim">Changes apply to new CLI runs across all books. Running agents keep their existing permissions.</p>
      <div className="flex gap-2">
        {(['claude', 'codex'] as const).map(id => (
          <button key={id} aria-pressed={cli === id} className={button + ' aria-pressed:border-ne-brass aria-pressed:text-ne-brass-hi'}
            onClick={() => { setCli(id); setMessage(''); setError(''); setCommand(''); }}>
            {id === 'claude' ? 'Claude' : 'Codex'}
          </button>
        ))}
      </div>
      <label className="flex items-center justify-between">
        Filesystem isolation
        <select className={button} value={policy.mode} onChange={e => save({ mode: e.target.value as CliPermissions['mode'] })}>
          <option value="standard">Standard (default)</option>
          <option value="isolated" disabled={!status?.linux}>Isolated</option>
          <option value="strict" disabled={!status?.linux}>Strict</option>
        </select>
      </label>
      {standard ? (
        <p className="text-ne-ink-dim">Standard uses the provider’s own controls. Novel Engine adds no filesystem restrictions.</p>
      ) : (
        <>
          <p className="text-ne-ink-dim">Bubblewrap hides your home directory. The CLI can access its sign-in credentials, system tools,
            network and the instructions sent with each request. Only existing folders and files are mounted. Provider rules may further limit writes.</p>
          <div className="divide-y divide-ne-line rounded-xl border border-ne-line px-4">
            {folders.map(([key, title]) => (
              <label key={key} className="flex items-center justify-between py-2">
                {title}
                <select className={button} disabled={strict && key !== 'current'}
                  value={strict && key !== 'current' ? 'hidden' : policy[key]}
                  onChange={e => save({ [key]: e.target.value })}>
                  {key !== 'current' && <option value="hidden">Hidden</option>}
                  <option value="read">Read only</option>
                  {key !== 'prompts' && <option value="write">Read and write</option>}
                </select>
              </label>
            ))}
          </div>
          <p className="text-ne-ink-dim">Read-only access can prevent edits. Hiding shared files may interrupt series or profile updates.
            If isolation fails, the agent stops.</p>
        </>
      )}
      {status && <p className="text-ne-ink-dim">{!status.linux ? 'Bubblewrap requires Linux.' :
        `Bubblewrap ${status.bwrap ? 'found' : 'missing — install bwrap to use isolation'} · jq ${status.jq ? 'found' : 'missing'}`}</p>}
      {!standard && <button className={button} onClick={test}>Test sandbox</button>}
      {message && <p role="status">{message}</p>}
      {error && <p role="alert" className="break-words text-ne-sable">{error}</p>}
      <h4 className="font-semibold">{cli === 'claude' ? 'Claude tool preapprovals' : 'Codex tools'}</h4>
      <label className="flex gap-2"><input type="checkbox" checked={policy.webSearch}
        onChange={e => save({ webSearch: e.target.checked })} />Web search</label>
      {cli === 'claude' ? (
        <>
          <p className="text-ne-ink-dim">Checked commands can run with arbitrary arguments. Unchecking removes app preapproval.
            Claude’s own rules can still grant access. Commands can delete files or send data over the network.</p>
          {groups.map(([key, title]) => (
            <label key={key} className="flex gap-2"><input type="checkbox" checked={policy[key]}
              onChange={e => save({ [key]: e.target.checked })} />{title}</label>
          ))}
          {policy.commands.map(name => (
            <div key={name} className="flex items-center justify-between"><code>{name}</code>
              <button className={button} onClick={() => save({ commands: policy.commands.filter(c => c !== name) })}>Remove {name}</button>
            </div>
          ))}
          <div className="flex gap-2">
            <input className="min-w-0 flex-1 rounded-md border border-ne-line bg-ne-bg1 px-3" aria-label="Custom command"
              placeholder="Command name only, e.g. sort" value={command} onChange={e => setCommand(e.target.value)} />
            <button className={button} disabled={!validCommand(command) || policy.commands.includes(command)}
              onClick={() => save({ commands: [...policy.commands, command] })}>Add command</button>
          </div>
        </>
      ) : <p className="text-ne-ink-dim">Codex keeps its workspace-write sandbox and manages shell commands itself. Web search is separate from network access.</p>}
      <button className={button} onClick={() => save(defaultPermissions)}>Restore defaults for {cli === 'claude' ? 'Claude' : 'Codex'}</button>
    </fieldset>
  );
}
