import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { existsSync, mkdirSync, symlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { UnsavedTextService } from '@app/UnsavedTextService';
import { VersionService } from '@app/VersionService';
import { makeConversation, makeDb, makeFileVersion, makeMessage, makeStreamEvent, makeStreamSession, makeUsage } from '../test/db';
import { makeTempDir, cleanupTempDirs } from '../test/tempDir';
import { FileSystemService } from './filesystem/FileSystemService';
import { KeptTextStore } from './filesystem/KeptTextStore';
import { SeriesService } from './series/SeriesService';
import { SettingsService } from './settings/SettingsService';
import { deleteProject } from './deleteProject';

async function setup() {
  const data = await makeTempDir();
  const books = join(data, 'books');
  const fs = new FileSystemService(books, data);
  const db = makeDb();
  const series = new SeriesService(data);
  const settings = new SettingsService(data);
  const kept = new KeptTextStore(data);
  const isBookBusy = vi.fn(() => false);
  const unsavedText = new UnsavedTextService(kept, fs, new VersionService(db, fs), isBookBusy);
  const revisionQueue = { clearCache: vi.fn(async () => {}) };
  const services = { fs, db, series, settings, unsavedText, revisionQueue, isBookBusy };
  for (const bookSlug of ['beta', 'alpha']) {
    await fs.createBook(bookSlug);
    const conversation = makeConversation(db, { bookSlug });
    makeMessage(db, conversation.id);
    makeUsage(db, conversation.id);
    makeFileVersion(db, { bookSlug });
    db.recordWordCountSnapshot(bookSlug, 300, 1);
    db.createBookTag(bookSlug, 'Draft');
    makeStreamSession(db, { id: bookSlug, conversationId: conversation.id, bookSlug });
    makeStreamEvent(db, bookSlug, 1, { conversationId: conversation.id });
    await kept.save({ id: 'same', bookSlug, path: 'draft.md', baseHash: '', keptAt: 'now' }, bookSlug);
  }
  const draft = join(books, 'alpha', 'chapters', 'draft.md');
  writeFileSync(draft, 'Chapter one');
  await settings.update({ bookModels: { alpha: 'a', beta: 'b' } });
  await series.createSeries('Saga');
  await series.addVolume('saga', 'alpha');
  await series.addVolume('saga', 'beta');
  return { services, books, draft };
}
let fixture: Awaited<ReturnType<typeof setup>>;
beforeEach(async () => { fixture = await setup(); });
afterEach(async () => { fixture.services.db.close(); await cleanupTempDirs(); });

it('clears only the confirmed project, leaving the name available for a fresh start', async () => {
  const { services, books, draft } = fixture;
  const { db, fs, settings, series, unsavedText } = services;
  const before = db.readProjectHistory('beta');
  const confirmed = vi.fn(async () => true);
  const change = vi.fn();
  expect(await deleteProject(books, 'alpha', services, confirmed, change)).toEqual({ warnings: [] });
  expect(confirmed).toHaveBeenCalledWith('alpha');
  expect(change).toHaveBeenCalledWith('');
  expect(await fs.getActiveBookSlug()).toBe('');
  expect(existsSync(draft)).toBe(false);
  expect(db.hasProjectHistory('alpha')).toBe(false);
  expect(Object.values(db.readProjectHistory('alpha')).flat()).toEqual([]);
  expect(db.getStreamEvents('alpha')).toEqual([]);
  expect(db.getActiveStreamSessions().map(s => s.bookSlug)).toEqual(['beta']);
  expect(db.getStreamEvents('beta')).toHaveLength(1);
  expect(db.readProjectHistory('beta')).toEqual(before);
  expect((await unsavedText.list()).map(d => d.bookSlug)).toEqual(['beta']);
  expect((await settings.load()).bookModels).toEqual({ beta: 'b' });
  expect((await series.getSeries('saga'))?.volumes).toMatchObject([{ bookSlug: 'beta', volumeNumber: 1 }]);
  await fs.createBook('alpha');
  expect(existsSync(draft)).toBe(false);
  expect(db.hasProjectHistory('alpha')).toBe(false);
});

it('keeps everything on cancel or if work starts while the dialog is open', async () => {
  const { services, books, draft } = fixture;
  expect(await deleteProject(books, 'alpha', services, async () => false)).toBeNull();
  await expect(deleteProject(books, 'alpha', services, async () => {
    services.isBookBusy.mockReturnValue(true);
    return true;
  })).rejects.toThrow('busy');
  expect(existsSync(draft)).toBe(true);
  expect(services.db.hasProjectHistory('alpha')).toBe(true);
});

it('restores the directory if removing database history fails', async () => {
  const { services, books, draft } = fixture;
  vi.spyOn(services.db, 'deleteProjectHistory').mockImplementation(() => { throw new Error('locked'); });
  await expect(deleteProject(books, 'alpha', services, async () => true)).rejects.toThrow('locked');
  expect(existsSync(draft)).toBe(true);
  expect(await services.fs.getActiveBookSlug()).toBe('alpha');
});

it('rejects unsafe paths, linked folders and ambiguous archive history before confirmation', async () => {
  const { services, books, draft } = fixture;
  const confirm = vi.fn(async () => true);
  mkdirSync(join(books, '_archived', 'alpha'), { recursive: true });
  symlinkSync(join(books, 'beta'), join(books, 'link'), 'junction');
  for (const slug of ['..', '_archived', 'beta/../alpha', '', 'link', 'alpha']) {
    await expect(deleteProject(books, slug, services, confirm)).rejects.toThrow();
  }
  expect(confirm).not.toHaveBeenCalled();
  expect(existsSync(draft)).toBe(true);
});

it('leaves another active book selected and reports incomplete secondary cleanup', async () => {
  const { services, books } = fixture;
  await services.fs.setActiveBook('beta');
  services.revisionQueue.clearCache.mockRejectedValueOnce(new Error('cache locked'));
  const result = await deleteProject(books, 'alpha', services, async () => true);
  expect(result?.warnings).toEqual([expect.stringContaining('cache locked')]);
  expect(await services.fs.getActiveBookSlug()).toBe('beta');
  expect(existsSync(join(books, 'alpha'))).toBe(false);
  expect(services.db.hasProjectHistory('alpha')).toBe(false);
});
