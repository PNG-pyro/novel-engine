import { randomUUID } from 'node:crypto';
import { existsSync, lstatSync, readdirSync, readFileSync, renameSync } from 'node:fs';
import { rm } from 'node:fs/promises';
import { join } from 'node:path';
import type {
  IDatabaseService, IFileSystemService, IRevisionQueueService, ISeriesService, ISettingsService, IUnsavedTextService,
} from '@domain/interfaces';
import { resolveWithinBook } from './filesystem/pathSafety';

type Services = {
  db: Pick<IDatabaseService, 'deleteProjectHistory'>;
  fs: Pick<IFileSystemService, 'getActiveBookSlug' | 'setActiveBook'>;
  series: Pick<ISeriesService, 'getSeriesForBook' | 'removeVolume'>;
  settings: Pick<ISettingsService, 'load' | 'update'>;
  unsavedText: Pick<IUnsavedTextService, 'list' | 'discard'>;
  revisionQueue: Pick<IRevisionQueueService, 'clearCache'>;
  isBookBusy: (slug: string) => boolean;
};

export async function deleteProject(books: string, slug: string, services: Services,
  confirm: (title: string) => Promise<boolean>, onActiveChanged?: (slug: string) => void) {
  if (typeof slug !== 'string' || /^[._]/.test(slug) || /[\\/\x00-\x1f]/.test(slug)) throw new Error('Invalid book slug.');
  const folder = resolveWithinBook(books, slug, '');
  function check() {
    if (services.isBookBusy(slug)) throw new Error('This book is busy. Finish the current task before deleting it.');
    if (!readdirSync(books).includes(slug) || !lstatSync(folder).isDirectory()) throw new Error('Book folder missing or linked.');
    if (existsSync(join(books, '_archived', slug))) throw new Error('An archived book shares this name and history. Resolve the duplicate before deleting.');
    const about = join(folder, 'about.json');
    const stat = lstatSync(about);
    if (!stat.isFile()) throw new Error('Invalid book metadata.');
    const { title } = JSON.parse(readFileSync(about, 'utf8'));
    if (typeof title !== 'string') throw new Error('Invalid book title.');
    return { title, inode: stat.ino, modified: stat.mtimeMs };
  }

  const original = check();
  if (!await confirm(original.title)) return null;
  const { db, fs, series, settings, unsavedText, revisionQueue } = services;
  const [active, volume, drafts] = await Promise.all([
    fs.getActiveBookSlug(), series.getSeriesForBook(slug), unsavedText.list(),
  ]);
  if (volume && !/^[a-z0-9-]+$/.test(volume.slug)) throw new Error('Invalid series folder.');
  const current = check();
  if (original.inode !== current.inode || original.modified !== current.modified || original.title !== current.title) {
    throw new Error('The book changed during confirmation. Please try again.');
  }

  // Keep the directory recoverable until SQLite commits. No await between the final check and commit.
  const staged = join(books, '.deleting-' + randomUUID());
  renameSync(folder, staged);
  try {
    db.deleteProjectHistory(slug);
  } catch (error) {
    renameSync(staged, folder);
    if (active === slug) onActiveChanged?.(slug);
    throw error;
  }

  const warnings: string[] = [];
  async function clean(label: string, task: () => Promise<unknown>) {
    try { await task(); } catch (error) { warnings.push(label + ' — ' + String(error)); }
  }
  if (active === slug) {
    onActiveChanged?.('');
    await clean('Active book', () => fs.setActiveBook(''));
  }
  await clean('Revision cache', () => revisionQueue.clearCache(slug));
  if (volume) await clean('Series listing', () => series.removeVolume(volume.slug, slug));
  for (const draft of drafts) {
    if (draft.bookSlug === slug) await clean('Recovery text', () => unsavedText.discard(draft.id, slug));
  }
  await clean('Book model', async () => {
    const bookModels = { ...(await settings.load()).bookModels };
    if (Object.hasOwn(bookModels, slug)) {
      delete bookModels[slug];
      await settings.update({ bookModels });
    }
  });
  await clean('Files in ' + staged, () => rm(staged, { recursive: true, maxRetries: 3 }));
  return { warnings };
}
