import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import * as fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { DatabaseService } from './database/DatabaseService';
import { SettingsService } from './settings/SettingsService';
import { FolderSync, prepareSyncFolder } from './folderSync';

let root: string, folder: string;
async function machine(name: string) {
  const data = path.join(root, name);
  const books = path.join(data, 'books');
  await fs.mkdir(books, { recursive: true });
  const db = new DatabaseService(':memory:');
  const settings = new SettingsService(data);
  await settings.update({ syncFolder: folder });
  const decide = vi.fn<() => Promise<'shared' | 'local' | 'skip'>>(async () => 'shared');
  const busy = vi.fn(() => false);
  const sync = new FolderSync(data, db, settings, decide, busy);
  const draft = path.join(books, 'dawn', 'draft.md');
  return { db, settings, decide, busy, books, data, draft,
    read: () => fs.readFile(draft, 'utf8'),
    edit: (s: string) => fs.writeFile(draft, s),
    open: () => sync.run('open'), quit: () => sync.run('quit') };
}
let a: Awaited<ReturnType<typeof machine>>, b: typeof a;
beforeEach(async () => {
  root = await fs.mkdtemp(path.join(os.tmpdir(), 'novel-sync-'));
  const share = path.join(root, 'shared');
  await fs.mkdir(share);
  await fs.mkdir(path.join(root, 'desktop'));
  folder = await prepareSyncFolder(share, path.join(root, 'desktop'));
  a = await machine('desktop');
  b = await machine('laptop');
  await fs.mkdir(path.dirname(a.draft));
  await fs.writeFile(path.join(a.books, 'dawn/about.json'), '{"title":"Dawn"}');
  await a.edit('chapter one');
  a.db.recordWordCountSnapshot('dawn', 2, 1);
});
afterEach(async () => {
  a.db.close();
  b.db.close();
  await fs.rm(root, { recursive: true, force: true });
});

it('round trips files and history, backs up the old book and skips unchanged snapshots', async () => {
  await a.quit();
  await b.open();
  expect(await b.read()).toBe('chapter one');
  await b.quit();
  expect(await fs.readdir(folder)).toHaveLength(1);
  await b.edit('chapter two');
  b.db.recordWordCountSnapshot('dawn', 4, 2);
  await b.quit();
  await a.open();
  expect(await a.read()).toBe('chapter two');
  expect(a.db.readProjectHistory('dawn').word_count_snapshots).toHaveLength(2);
  expect(a.decide).not.toHaveBeenCalled();
  expect(await fs.readdir(path.join(a.data, 'sync-backups'))).toHaveLength(1);
  expect(await fs.readdir(a.books)).toEqual(['dawn']);
  await a.quit();
  expect(await fs.readdir(folder)).toHaveLength(2);
});

it('requires a choice when both sides have edits and keeps old revisions', async () => {
  await a.quit();
  await b.open();
  await b.edit('other');
  await b.quit();
  await a.edit('offline');
  await expect(a.quit()).rejects.toThrow(/waiting/);
  a.decide.mockResolvedValueOnce('skip').mockResolvedValueOnce('local');
  await a.open();
  expect(await a.read()).toBe('offline');
  await a.open();
  await a.quit();
  await b.open();
  expect(await b.read()).toBe('offline');
  expect(await fs.readdir(folder)).toHaveLength(3);
});

it('protects local work from incomplete downloads and unavailable folders', async () => {
  await a.quit();
  await b.open();
  await a.edit('new');
  await a.quit();
  const latest = (await fs.readdir(folder)).find(f => f.startsWith('dawn.2.'))!;
  await fs.writeFile(path.join(folder, latest), 'partial');
  await expect(b.open()).rejects.toThrow(/Incomplete/);
  expect(await b.read()).toBe('chapter one');
  await fs.rename(folder, folder + '.offline');
  await expect(b.quit()).rejects.toThrow();
  await expect(fs.stat(folder)).rejects.toThrow();
});

it('sends only the optional author fields and leaves other preferences local', async () => {
  await a.settings.update({ authorName: 'Ada', model: 'private' });
  await fs.writeFile(path.join(a.data, 'author-profile.md'), 'My voice');
  await a.quit();
  expect(await fs.readdir(folder)).toHaveLength(1);
  await a.settings.update({ syncAuthor: true });
  await a.quit();
  await b.open();
  expect((await b.settings.load()).authorName).not.toBe('Ada');
  await b.settings.update({ syncAuthor: true });
  await b.open();
  expect((await b.settings.load()).authorName).toBe('Ada');
  expect((await b.settings.load()).model).not.toBe('private');
  expect(await fs.readFile(path.join(b.data, 'author-profile.md'), 'utf8')).toBe('My voice');
});

it('never exports active work or writes inside local data', async () => {
  a.busy.mockReturnValue(true);
  await expect(a.quit()).rejects.toThrow(/busy/);
  expect(await fs.readdir(folder)).toEqual([]);
  await expect(prepareSyncFolder(a.books, a.data)).rejects.toThrow(/outside/);
});

it('allows an existing manual transfer to join and handles a later history-only change', async () => {
  await a.quit();
  await fs.cp(a.books, b.books, { recursive: true });
  await b.edit('local copy');
  await b.quit();
  expect(await fs.readdir(folder)).toHaveLength(1);
  await b.open();
  expect(b.decide).toHaveBeenCalledWith('dawn');
  expect(await b.read()).toBe('chapter one');
  a.db.recordWordCountSnapshot('dawn', 3, 2);
  await a.quit();
  await b.open();
  expect(b.db.readProjectHistory('dawn').word_count_snapshots).toHaveLength(2);
  expect(b.decide).toHaveBeenCalledTimes(1);
});

it('does not revive archived books or propagate removals', async () => {
  await a.quit();
  await b.open();
  await fs.mkdir(path.join(b.books, '_archived'));
  await fs.rename(path.join(b.books, 'dawn'), path.join(b.books, '_archived/dawn'));
  await b.quit();
  await a.edit('new');
  await a.quit();
  await b.open();
  await expect(b.read()).rejects.toThrow();
  expect(await a.read()).toBe('new');
});
