import { ZipArchive } from 'archiver';
import { openPromise } from 'yauzl';
import { crc32 } from 'node:zlib';
import { randomUUID } from 'node:crypto';
import { createWriteStream, existsSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import * as fs from 'node:fs/promises';
import * as path from 'node:path';
import { pipeline } from 'node:stream/promises';
import type { IDatabaseService } from '@domain/interfaces';
import { RESTRUCTURE_JOURNAL_PATH } from '@domain/bookPaths';
import { resolveWithinBook } from './filesystem/pathSafety';

const MAX_BYTES = 2 ** 30;
const MAX_ENTRIES = 20000;
const MANIFEST = 'novel-engine.json';

function checkPath(name: string) {
  if (name === RESTRUCTURE_JOURNAL_PATH || name.split('/').some(part =>
    !part || part === '.' || part === '..' || /[\\:\x00-\x1f]|[. ]$/.test(part)
  )) throw new Error(`Unsafe or incomplete project path: ${name}`);
}

async function metadata(root: string) {
  const about = JSON.parse(await fs.readFile(path.join(root, 'about.json'), 'utf8'));
  if (typeof about?.title !== 'string' || !about.title.trim()) throw new Error('Missing book title.');
  if (about.coverImage) checkPath(about.coverImage);
  return about;
}

export async function exportProject(books: string, db: IDatabaseService, slug: string, output: string, busy: () => boolean) {
  if (busy()) throw new Error('Wait for this book to finish working before exporting.');
  if (!slug || /^[._]/.test(slug)) throw new Error('Invalid book.');
  const root = resolveWithinBook(books, slug, '');
  if (!(await fs.lstat(root)).isDirectory()) throw new Error('Expected a book folder.');
  const parent = await fs.realpath(path.dirname(output));
  const relative = path.relative(await fs.realpath(books), parent);
  if (relative !== '..' && !relative.startsWith('..' + path.sep) && !path.isAbsolute(relative)) {
    throw new Error('Save the ZIP outside the books folder.');
  }

  const entries: string[] = [];
  let size = 0;
  async function collect(folder: string) {
    for (const item of await fs.readdir(path.join(root, folder), { withFileTypes: true })) {
      const name = folder + item.name;
      checkPath(name);
      if (entries.length >= MAX_ENTRIES - 1) throw new Error('Too many project files.');
      if (item.isDirectory()) {
        entries.push(name + '/');
        await collect(name + '/');
      } else if (item.isFile()) {
        size += (await fs.stat(path.join(root, name))).size;
        entries.push(name);
      } else throw new Error(`Cannot export links or special files: ${name}`);
    }
  }
  await collect('');
  await metadata(root);
  const manifest = Buffer.from(JSON.stringify({ version: 1, entries, history: db.readProjectHistory(slug) }));
  if (size + manifest.length > MAX_BYTES || manifest.length > MAX_BYTES / 4) throw new Error('Project exceeds ZIP transfer limits.');
  const temp = path.join(parent, '.' + randomUUID() + '.tmp');
  const zip = new ZipArchive({ zlib: { level: 6 } });
  zip.on('warning', error => zip.destroy(error));
  try {
    zip.append(manifest, { name: MANIFEST });
    for (const entry of entries) {
      const name = 'book/' + entry;
      if (entry.endsWith('/')) zip.append(Buffer.alloc(0), { name, type: 'directory' });
      else zip.file(path.join(root, entry), { name });
    }
    await Promise.all([pipeline(zip, createWriteStream(temp, { flags: 'wx', mode: 0o600 })), zip.finalize()]);
    if (busy()) throw new Error('The book became busy. Please export again when it finishes.');
    await fs.rename(temp, output);
  } finally {
    await fs.rm(temp, { force: true });
  }
}

async function extract(file: string, stage: string) {
  const zip = await openPromise(file, { strictFileNames: true, autoClose: false });
  const names = new Set<string>();
  let size = 0;
  try {
    if (zip.entryCount > MAX_ENTRIES) throw new Error('Too many project files.');
    for await (const entry of zip.eachEntry()) {
      const name = entry.fileName;
      const directory = name.endsWith('/');
      if (name !== MANIFEST && !name.startsWith('book/')) throw new Error('Choose a Novel Engine project ZIP.');
      const clean = directory ? name.slice(0, -1) : name;
      checkPath(clean);
      if (clean === 'book/' + RESTRUCTURE_JOURNAL_PATH || names.has(name) ||
          ((entry.externalFileAttributes >>> 16) & 0xf000) === 0xa000) throw new Error('Invalid project entry.');
      names.add(name);
      size += entry.uncompressedSize;
      if (size > MAX_BYTES || (name === MANIFEST && entry.uncompressedSize > MAX_BYTES / 4)) {
        throw new Error('Project exceeds ZIP transfer limits.');
      }
      const target = path.join(stage, clean);
      await fs.mkdir(directory ? target : path.dirname(target), { recursive: true });
      if (directory) continue;
      let checksum = 0;
      const input = await zip.openReadStreamPromise(entry);
      await pipeline(input, async function* (source) {
        for await (const chunk of source) {
          checksum = crc32(chunk, checksum);
          yield chunk;
        }
      }, createWriteStream(target, { flags: 'wx' }));
      if (checksum !== entry.crc32) throw new Error(`Damaged ZIP entry: ${name}`);
    }
  } finally {
    zip.close();
  }
  if (!names.delete(MANIFEST)) throw new Error('Missing Novel Engine project manifest.');
  const manifest = JSON.parse(await fs.readFile(path.join(stage, MANIFEST), 'utf8'));
  if (manifest.version !== 1) throw new Error('Unsupported project version.');
  if (!Array.isArray(manifest.entries) || !manifest.entries.every((n: string) => names.delete('book/' + n)) || names.size) {
    throw new Error('Project file list is incomplete.');
  }
  return manifest.history;
}

export async function importProject(books: string, db: IDatabaseService, file: string, syncSlug?: string) {
  const stage = await fs.mkdtemp(path.join(books, '.import-'));
  try {
    const history = await extract(file, stage);
    const root = path.join(stage, 'book');
    const about = await metadata(root);
    const original = about.title;
    for (let copy = 1; ; copy++) {
      const title = copy === 1 ? original : `${original} (Imported ${copy})`;
      const slug = title.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
      if (!slug) throw new Error('Cannot derive a book folder from this title.');
      const destination = resolveWithinBook(books, slug, '');
      const archived = existsSync(path.join(books, '_archived', slug));
      if (syncSlug && (syncSlug !== slug || archived)) throw new Error('Sync project title or archive state does not match.');
      if (!syncSlug && (existsSync(destination) || archived || db.hasProjectHistory(slug))) continue;
      const previous = path.join(stage, 'previous');
      let moved = false;
      if (copy > 1) await fs.writeFile(path.join(root, 'about.json'), JSON.stringify({ ...about, title }, null, 2));
      let published = false;
      try {
        db.restoreProjectHistory(slug, history, conversationId => {
          // RevisionQueueService persists chat links outside SQLite.
          for (const name of ['revision-queue-state.json', '.revision-queue-state.json']) {
            const queue = path.join(root, 'source', name);
            if (!existsSync(queue)) continue;
            const state = JSON.parse(readFileSync(queue, 'utf8'));
            for (const session of Object.values<{ conversationId?: string | null }>(state.sessions ?? {})) {
              if (session.conversationId) session.conversationId = conversationId(session.conversationId);
            }
            writeFileSync(queue, JSON.stringify(state, null, 2));
          }
          if (existsSync(destination)) {
            if (!syncSlug) throw new Error('Book already exists.');
            renameSync(destination, previous);
            moved = true;
          }
          renameSync(root, destination);
          published = true;
        }, !!syncSlug);
      } catch (error) {
        if (published) rmSync(destination, { recursive: true });
        if (moved) renameSync(previous, destination);
        throw error;
      }
      return title as string;
    }
  } finally {
    await fs.rm(stage, { recursive: true, force: true });
  }
}
