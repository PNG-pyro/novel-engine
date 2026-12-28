import { useEffect, useState } from 'react';
import type { AgentPrompt } from '@domain/types';
import { AGENT_REGISTRY } from '@domain/constants';

const agents = Object.entries(AGENT_REGISTRY);
const button = 'rounded-md border border-ne-line px-3 py-1.5 text-sm text-ne-ink hover:bg-ne-bg2 disabled:opacity-40';

function label(filename: string) {
  const entry = agents.find(([, meta]) => meta.filename === filename);
  if (entry) return entry[0] + ' — ' + entry[1].role;
  if (filename === 'WRANGLER-PARSE.md') return 'Wrangler — Revision plan parser';
  return filename.replace(/\.md$/i, '').toLowerCase().replace(/-/g, ' ').replace(/\b\w/g, c => c.toUpperCase());
}

function group(filename: string) {
  if (agents.some(([, meta]) => meta.filename === filename)) return 'Agent instructions';
  if (filename.startsWith('VERITY-')) return 'Verity tasks';
  return 'Other tasks and templates';
}

export function AgentPromptsSection({ active }: { active: boolean }) {
  const [files, setFiles] = useState<AgentPrompt[] | null>(null);
  const [selected, setSelected] = useState('SPARK.md');
  const [drafts, setDrafts] = useState<Record<string, string>>({});
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [preview, setPreview] = useState<(AgentPrompt & { expected: string })[]>([]);
  const [notice, setNotice] = useState('');
  const [saved, setSaved] = useState(false);

  useEffect(() => {
    if (!active || files || error) return;
    let cancelled = false;
    window.novelEngine.agents.listPrompts().then((items) => {
      if (cancelled) return;
      if (!items.length) setError('No agent prompts were found.');
      else setFiles(items);
    }).catch((err) => {
      if (!cancelled) setError(String(err));
    });
    return () => { cancelled = true; };
  }, [active, files, error]);

  if (!active) return null;
  if (!files) return error ? (
    <div role="alert">{error} <button className={button} onClick={() => setError('')}>Retry</button></div>
  ) : <p>Loading agent prompts…</p>;

  const loaded = files;
  const file = files.find(f => f.filename === selected) ?? files[0];
  const { filename, bundled, content } = file;
  const draft = drafts[filename] ?? content;
  const dirty = draft !== content;
  const custom = files.some(f => f.content !== f.bundled);
  const locked = saving || preview.length > 0;
  const pending = Object.keys(drafts).length;

  async function transfer(action: 'export' | 'preview' | 'apply') {
    setSaving(true);
    setError('');
    setSaved(false);
    setNotice('');
    let applied = 0;
    try {
      const api = window.novelEngine.agents;
      if (action === 'export') {
        const count = await api.exportPrompts();
        if (count) setNotice(`Exported ${count} custom prompt${count === 1 ? '' : 's'}.`);
      } else if (action === 'preview') {
        const items = await api.previewImport();
        if (!items) return;
        const changes = items.flatMap(item => {
          const current = loaded.find(f => f.filename === item.filename);
          return current && current.content !== item.content ? [{ ...current, expected: current.content, content: item.content }] : [];
        });
        if (!changes.length) setNotice('All prompts in this ZIP already match your saved prompts.');
        setPreview(changes);
      } else {
        for (const item of preview) {
          await api.savePrompt(item.filename, item.content, item.expected);
          applied++;
          setFiles(current => current?.map(f => f.filename === item.filename ? { ...f, content: item.content } : f) ?? null);
          setPreview(current => current.slice(1));
        }
        setSelected(preview[0].filename);
        setNotice(`Imported ${applied} prompt${applied === 1 ? '' : 's'}.`);
      }
    } catch (err) {
      setError((applied ? `Imported ${applied} before stopping. ` : '') + String(err));
    } finally {
      setSaving(false);
    }
  }

  function edit(text: string) {
    setNotice('');
    const next = { ...drafts };
    if (text === content) delete next[filename];
    else next[filename] = text;
    setDrafts(next);
    setSaved(false);
    setError('');
  }

  async function save() {
    setSaving(true);
    setError('');
    try {
      await window.novelEngine.agents.savePrompt(filename, draft, content);
      setFiles(current => current?.map(f => f.filename === filename ? { ...f, content: draft } : f) ?? null);
      setDrafts(current => {
        const next = { ...current };
        delete next[filename];
        return next;
      });
      setSaved(true);
    } catch (err) {
      setError(String(err));
    } finally {
      setSaving(false);
    }
  }

  return (
    <section className="space-y-4 text-sm text-ne-ink">
      <div className="space-y-2">
        <h3 className="text-lg font-semibold">Agent prompts</h3>
        <p className="text-ne-ink-dim">
          These instructions guide how agents work across all books. Saved changes apply the next time
          the prompt is loaded. Verity combines her main instructions with task-specific prompts.
        </p>
        <details className="text-ne-ink-dim">
          <summary className="cursor-pointer text-ne-brass-hi">Tips for your first edit</summary>
          <p className="mt-2">Try one concrete instruction, like “When giving feedback, quote a sentence
            and explain why it works.” Keep file paths, placeholders and required output formats intact.
            Restore default loads the original for review. Save to apply it.</p>
        </details>
      </div>
      <div className="space-y-2 rounded-lg border border-ne-line p-3">
        <p className="text-ne-ink-dim">Export saves only custom prompts to a ZIP. Only import agents you trust.
          Their instructions can affect every book.</p>
        {preview.length ? (
          <>
            <p>Review the prompts below. Import replaces the listed prompts and leaves all others unchanged.</p>
            {preview.map(item => {
              return (
                <details key={item.filename}>
                  <summary className="cursor-pointer text-ne-brass-hi">
                    {label(item.filename)}{item.expected !== item.bundled && ' • Replaces custom prompt'}
                  </summary>
                  <pre className="max-h-52 overflow-auto whitespace-pre-wrap break-words bg-ne-bg1 p-2">{item.content}</pre>
                </details>
              );
            })}
            <div className="flex gap-2">
              <button className={button} disabled={saving} onClick={() => { setPreview([]); setError(''); }}>Cancel</button>
              <button className={button} disabled={saving} onClick={() => transfer('apply')}>Import {preview.length} {preview.length === 1 ? 'prompt' : 'prompts'}</button>
            </div>
          </>
        ) : (
          <div className="flex flex-wrap items-center gap-2">
            <button className={button} disabled={saving || !!pending || !custom} onClick={() => transfer('export')}>Export agents</button>
            <button className={button} disabled={saving || !!pending} onClick={() => transfer('preview')}>Import agents</button>
            {pending ? <span>Save or discard your edits first.</span> : !custom && <span>No custom prompts to export.</span>}
          </div>
        )}
        {notice && <p role="status">{notice}</p>}
        {error && <div role="alert" className="break-words text-ne-sable">{error}</div>}
      </div>
      <label className="block font-medium">
        Prompt
        <select
          className="mt-1 block w-full rounded-lg border border-ne-line bg-ne-bg1 p-2"
          value={filename}
          disabled={locked}
          onChange={e => { setSelected(e.target.value); setSaved(false); setError(''); }}
        >
          {['Agent instructions', 'Verity tasks', 'Other tasks and templates'].map(title => (
            <optgroup key={title} label={title}>
              {files.filter(f => group(f.filename) === title).map(f => (
                <option key={f.filename} value={f.filename}>
                  {label(f.filename)}{drafts[f.filename] !== undefined ? ' • Unsaved' : f.content !== f.bundled ? ' • Custom' : ''}
                </option>
              ))}
            </optgroup>
          ))}
        </select>
      </label>
      <div>
        <div className="mb-2 flex justify-between text-xs text-ne-ink-dim">
          <code>{filename}</code>
          <span role="status">{saving ? 'Saving…' : dirty ? 'Unsaved changes' : saved ? 'Saved' : content === bundled ? 'Default' : 'Custom'}</span>
        </div>
        <textarea
          key={filename}
          aria-label="Prompt text"
          className="h-[42vh] min-h-56 w-full resize-y rounded-lg border border-ne-line bg-ne-bg1 p-4 font-mono text-sm leading-relaxed focus:border-ne-brass"
          spellCheck={false}
          readOnly={locked}
          value={draft}
          onChange={e => edit(e.target.value)}
        />
      </div>
      {dirty && !draft.trim() && <p role="alert">Enter instructions before saving.</p>}
      <div className="flex flex-wrap items-center gap-2">
        <button className={button} disabled={locked || draft === bundled} onClick={() => edit(bundled)}>Restore default</button>
        <button className={button + ' ml-auto'} disabled={locked || !dirty} onClick={() => edit(content)}>Discard changes</button>
        <button className="rounded-md bg-ne-brass px-3 py-1.5 font-semibold text-ne-bg0 disabled:opacity-40"
          disabled={locked || !dirty || !draft.trim()} onClick={save}>Save prompt</button>
      </div>
      <div className="flex items-center justify-between gap-3 text-xs text-ne-ink-dim">
        <span>{pending ? 'Unsaved prompts (' + pending + ') are kept until you close the app.' : 'Edits are stored on this device.'}</span>
        <button className="shrink-0 underline disabled:opacity-40" disabled={locked || pending > 0}
          onClick={() => { setSaved(false); setError(''); setFiles(null); }}>Reload from disk</button>
      </div>
    </section>
  );
}
