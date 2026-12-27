import * as fs from 'node:fs/promises';
import { createReadStream } from 'node:fs';
import path from 'node:path';
import { createHash, randomUUID } from 'node:crypto';
import type { IDatabaseService, ISettingsService } from '@domain/interfaces';
import { exportProject, importProject } from './projectZip';

const AUTHOR = '_author';
const DIRECTORY = 'Novel Engine Sync';
const slugPattern = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
type Baseline = { revision: number; file: string; digest: string };
type Choice = 'local' | 'shared' | 'skip';
type Snapshot = { revision: number; file: string; hash: string };

async function hashFile(file: string) {
  const hash = createHash('sha256');
  for await (const chunk of createReadStream(file)) hash.update(chunk);
  return hash.digest('hex');
}

async function atomicWrite(file: string, contents: string) {
  const temp = file + '.' + randomUUID() + '.tmp';
  await fs.writeFile(temp, contents, { flag: 'wx', mode: 0o600 });
  await fs.rename(temp, file);
}

async function optionalText(file: string) {
  try { return await fs.readFile(file, 'utf8'); }
  catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
    return '';
  }
}

async function bookDigest(root: string, history: unknown) {
  const hash = createHash('sha256').update(JSON.stringify(history));
  async function visit(dir: string) {
    for (const item of (await fs.readdir(dir, { withFileTypes: true })).sort((a,b) => a.name < b.name ? -1 : 1)) {
      const file = path.join(dir, item.name);
      hash.update(JSON.stringify(path.relative(root, file)));
      if (item.isDirectory()) await visit(file);
      else if (item.isFile()) hash.update(await hashFile(file));
      else throw new Error('Cannot synchronize symbolic links.');
    }
  }
  await visit(root);
  return hash.digest('hex');
}

export async function prepareSyncFolder(parent: string, userData: string) {
  const chosen = await fs.realpath(parent);
  const root = await fs.realpath(userData);
  if (chosen === root || chosen.startsWith(root + path.sep)) throw new Error('Choose a folder outside Novel Engine data.');
  const folder = path.basename(chosen) === DIRECTORY ? chosen : path.join(chosen, DIRECTORY);
  if (folder === root) throw new Error('Choose a folder outside Novel Engine data.');
  await fs.mkdir(folder).catch(error => { if (error.code !== 'EEXIST') throw error; });
  if (!(await fs.lstat(folder)).isDirectory()) throw new Error('Expected a shared directory.');
  return folder;
}

// Snapshots are immutable. The highest generation wins only when it is unique.
// No clocks, global settings files or running SQLite databases are shared.
export class FolderSync {
  constructor(
    private data: string,
    private db: IDatabaseService,
    private settings: ISettingsService,
    private decide: (label: string) => Promise<Choice>,
    private busy: (slug: string) => boolean,
  ) {}

  async run(phase: 'open' | 'quit') {
    const config = await this.settings.load();
    const folder = config.syncFolder;
    if (!folder) return;
    const books = path.join(this.data, 'books');
    const local = path.join(this.data, 'sync-backups');
    const statePath = path.join(this.data, 'sync-state.json');
    const previous = JSON.parse(await optionalText(statePath) || '{}');
    const state: Record<string, Baseline> = Object.assign(Object.create(null), previous.folder === folder ? previous.items : {});
    const remote = new Map<string, Snapshot[]>();
    const problems: string[] = [];
    let changed = 0;
    if (path.basename(folder) !== DIRECTORY || !(await fs.lstat(folder)).isDirectory()) throw new Error('Shared folder unavailable.');
    await fs.mkdir(local, { recursive: true });
    for (const entry of await fs.readdir(folder, { withFileTypes: true })) {
      const match = /^([a-z0-9-]+|_author)\.(\d{1,12})\.([a-f0-9]{64})\.(novel\.zip|json)$/.exec(entry.name);
      if (!match || !entry.isFile()) continue;
      const [, key, number, hash, ext] = match;
      if (key === AUTHOR ? !config.syncAuthor || ext !== 'json' : !slugPattern.test(key) || ext !== 'novel.zip') continue;
      const list = remote.get(key) ?? [];
      list.push({ revision: Number(number), file: entry.name, hash });
      remote.set(key, list);
    }
    const dirs = await fs.readdir(books, { withFileTypes: true });
    const archived = new Set(await fs.readdir(path.join(books, '_archived')).catch(error => {
      if (error.code !== 'ENOENT') throw error;
      return [] as string[];
    }));
    const active = new Set(dirs.filter(d => d.isDirectory() && slugPattern.test(d.name)).map(d => d.name));
    if (config.syncAuthor) active.add(AUTHOR);
    const authorPath = path.join(this.data, 'author-profile.md');
    for (const key of new Set([...active, ...remote.keys()])) {
      const author = key === AUTHOR;
      const name = author ? 'Author profile' : key;
      try {
        const entries = (remote.get(key) ?? []).sort((a,b) => b.revision - a.revision);
        const latest = entries[0];
        const last = state[key];
        if (!active.has(key) && (last || archived.has(key) || phase === 'quit')) continue; // never resurrect a local removal
        if (!author && this.busy(key)) throw new Error('Book is busy. Finish the current task and retry.');
        if (latest && entries[1]?.revision === latest.revision) throw new Error('Two shared versions exist. Keep the preferred ZIP in the folder and move the other aside.');
        if (last && (!latest || latest.revision < last.revision || (latest.revision === last.revision && latest.file !== last.file))) {
          throw new Error('Shared folder is incomplete or out of date.');
        }
        const incoming = latest && latest.file !== last?.file;
        if (phase === 'open' && !incoming) continue;
        const profile = async () => JSON.stringify({ name: (await this.settings.load()).authorName, profile: await optionalText(authorPath) });
        const digest = async () => author
          ? createHash('sha256').update(await profile()).digest('hex')
          : bookDigest(path.join(books, key), this.db.readProjectHistory(key));
        const current = active.has(key) ? await digest() : '';
        if (phase === 'quit' && last?.digest === current) continue;
        if (incoming && phase === 'quit') {
          if (last) throw new Error('Shared changes waiting. Reopen to compare copies.');
          continue; // first connection to a populated folder, resolve at next launch
        }
        const save = async (file: string) => {
          if (author) await atomicWrite(file, await profile());
          else await exportProject(books, this.db, key, file, () => this.busy(key));
        };
        const ext = author ? 'json' : 'novel.zip';
        if (incoming) {
          if (current && current !== last?.digest) {
            const choice = await this.decide(name);
            if (choice === 'skip') continue;
            if (choice === 'local') {
              state[key] = { file: latest.file, revision: latest.revision, digest: '' };
              await atomicWrite(statePath, JSON.stringify({ folder, items: state }));
              continue;
            }
          }
          const temp = path.join(local, randomUUID() + '.tmp');
          try {
            await fs.copyFile(path.join(folder, latest.file), temp);
            if (await hashFile(temp) !== latest.hash) throw new Error('Incomplete download. Try again after the folder finishes syncing.');
            if (current) {
              const stamp = new Date().toISOString().replace(/:/g, '-');
              await save(path.join(local, key + '.' + stamp + '.' + randomUUID() + '.' + ext));
              if (current !== await digest()) throw new Error('Local copy changed during backup.');
            }
            if (author) {
              const incomingProfile = JSON.parse(await fs.readFile(temp, 'utf8'));
              if (typeof incomingProfile.name !== 'string' || typeof incomingProfile.profile !== 'string') throw new Error('Invalid profile.');
              await atomicWrite(authorPath, incomingProfile.profile);
              await this.settings.update({ authorName: incomingProfile.name });
            } else {
              if (!current && this.db.hasProjectHistory(key)) throw new Error('Existing local history has no active book.');
              await importProject(books, this.db, temp, key);
            }
            state[key] = { file: latest.file, revision: latest.revision, digest: await digest() };
          } finally { await fs.rm(temp, { force: true }); }
        } else {
          const revision = (latest?.revision ?? 0) + 1;
          const temp = path.join(folder, randomUUID() + '.tmp');
          try {
            await save(temp);
            if (current !== await digest()) throw new Error('Local copy changed during export.');
            const file = key + '.' + revision + '.' + await hashFile(temp) + '.' + ext;
            await fs.rename(temp, path.join(folder, file));
            state[key] = { file, revision, digest: current };
          } finally { await fs.rm(temp, { force: true }); }
        }
        await atomicWrite(statePath, JSON.stringify({ folder, items: state }));
        changed++;
      } catch (error) {
        problems.push(name + ' — ' + (error instanceof Error ? error.message : String(error)));
      }
    }
    if (problems.length) throw new Error(problems.join('\n'));
    await this.settings.update({ syncStatus: new Date().toLocaleString() + ' · ' + changed + (phase === 'open' ? ' received' : ' saved') });
  }
}
