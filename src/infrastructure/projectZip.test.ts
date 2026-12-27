import { afterEach, beforeEach, expect, it } from 'vitest';
import * as fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import Database from 'better-sqlite3';
import { DatabaseService } from './database/DatabaseService';
import { exportProject, importProject } from './projectZip';

let base: string, books: string, zip: string, db: DatabaseService;
beforeEach(async () => {
  base = await fs.mkdtemp(path.join(os.tmpdir(), 'ne-zip-'));
  books = path.join(base, 'books');
  zip = path.join(base, 'novel.zip');
  const root = path.join(books, 'dawn');
  await fs.mkdir(path.join(root, 'chapters', '01'), { recursive: true });
  await fs.mkdir(path.join(root, 'assets'));
  await fs.mkdir(path.join(root, 'source'));
  await fs.writeFile(path.join(root, 'source/revision-queue-state.json'), '{"sessions":{"1":{"conversationId":"a"}}}');
  await fs.writeFile(path.join(root, 'pipeline-state.json'), '{"confirmed":["pitch"]}');
  await fs.writeFile(path.join(root, 'about.json'), '{"title":"Dawn","status":"drafting"}');
  await fs.writeFile(path.join(root, 'chapters/01/draft.md'), '第一章');
  await fs.writeFile(path.join(root, 'cover.png'), Buffer.from([0, 255, 14]));
  const file = path.join(base, 'db.sqlite');
  db = new DatabaseService(file);
  const seed = new Database(file);
  seed.exec(`
    INSERT INTO conversations(id,book_slug,agent_name) VALUES ('a','dawn','Verity'),('b','other','Spark');
    INSERT INTO messages(id,conversation_id,role,content) VALUES ('m','a','user','continue'),('n','b','user','private');
    INSERT INTO conversation_summaries(id,conversation_id,covers_through_message_id,messages_covered,content) VALUES ('s','a','m',1,'summary');
    INSERT INTO message_transcripts VALUES ('m','[]');
    INSERT INTO book_tags(id,book_slug,name) VALUES ('t','dawn','Ideas');
    INSERT INTO conversation_tags VALUES ('a','t');
    INSERT INTO file_versions(book_slug,file_path,content,content_hash,byte_size,source) VALUES ('dawn','chapters/01/draft.md','old','hash',3,'user');
  `);
  seed.close();
});
afterEach(async () => {
  db.close();
  await fs.rm(base, { recursive: true, force: true });
});

it('opens on a second computer with scoped history, links, empty folders and binary assets', async () => {
  await exportProject(books, db, 'dawn', zip, () => false);
  const second = new DatabaseService(':memory:');
  const dest = path.join(base, 'second');
  await fs.mkdir(dest);
  try {
    expect(await importProject(dest, second, zip)).toBe('Dawn');
    const data = second.readProjectHistory('dawn');
    const queue = JSON.parse(await fs.readFile(path.join(dest, 'dawn/source/revision-queue-state.json'), 'utf8'));
    expect(queue.sessions[1].conversationId).toBe(data.conversations[0].id);
    expect(await fs.readFile(path.join(dest, 'dawn/pipeline-state.json'), 'utf8')).toBe('{"confirmed":["pitch"]}');
    expect(data.messages.map(m => m.content)).toEqual(['continue']);
    expect(data.messages[0].conversation_id).toBe(data.conversations[0].id);
    expect(data.conversation_summaries[0].covers_through_message_id).toBe(data.messages[0].id);
    expect(data.message_transcripts[0].message_id).toBe(data.messages[0].id);
    expect(data.conversation_tags[0].tag_id).toBe(data.book_tags[0].id);
    expect(data.file_versions[0].content).toBe('old');
    expect(await fs.readFile(path.join(dest, 'dawn/chapters/01/draft.md'), 'utf8')).toBe('第一章');
    expect(await fs.readFile(path.join(dest, 'dawn/cover.png'))).toEqual(Buffer.from([0, 255, 14]));
    expect(await fs.readdir(path.join(dest, 'dawn/assets'))).toEqual([]);
  } finally { second.close(); }
});

it('keeps both books and their separate chats on a name collision', async () => {
  await exportProject(books, db, 'dawn', zip, () => false);
  expect(await importProject(books, db, zip)).toBe('Dawn (Imported 2)');
  expect(db.listConversations('dawn-imported-2')[0].id).not.toBe('a');
  expect(db.listConversations('dawn')[0].id).toBe('a');
});

it('rolls back partially inserted history and removes staging files', async () => {
  const history = db.readProjectHistory('dawn');
  history.conversation_tags[0].tag_id = 'missing';
  db.readProjectHistory = () => history;
  await exportProject(books, db, 'dawn', zip, () => false);
  await expect(importProject(books, db, zip)).rejects.toThrow(/reference/);
  expect(db.hasProjectHistory('dawn-imported-2')).toBe(false);
  expect(await fs.readdir(books)).toEqual(['dawn']);
});

it('rejects busy books, links and truncated archives', async () => {
  await expect(exportProject(books, db, 'dawn', zip, () => true)).rejects.toThrow(/Wait/);
  await fs.symlink(zip, path.join(books, 'dawn/link'));
  await expect(exportProject(books, db, 'dawn', zip, () => false)).rejects.toThrow(/links/);
  await fs.writeFile(zip, 'bad zip');
  await expect(importProject(books, db, zip)).rejects.toThrow();
  expect(await fs.readdir(books)).toEqual(['dawn']);
});

it('rejects a ZIP with a parent path before publishing any files', async () => {
  await exportProject(books, db, 'dawn', zip, () => false);
  const bytes = await fs.readFile(zip);
  // Replace the ZIP filename in both headers, keeping the header lengths intact.
  const name = 'book/cover.png';
  for (let i = bytes.indexOf(name); i >= 0; i = bytes.indexOf(name, i + name.length)) {
    bytes.write('../x/cover.png', i);
  }
  await fs.writeFile(zip, bytes);
  await expect(importProject(books, db, zip)).rejects.toThrow();
  expect(await fs.readdir(books)).toEqual(['dawn']);
});

it('refuses to save the archive inside the book being exported', async () => {
  const target = path.join(books, 'dawn', 'about.json');
  await expect(exportProject(books, db, 'dawn', target, () => false)).rejects.toThrow(/outside/);
  expect(JSON.parse(await fs.readFile(target, 'utf8')).title).toBe('Dawn');
});

it('keeps the previous local history and draft if a replacement fails', async () => {
  const data = db.readProjectHistory('dawn');
  data.conversation_tags[0].tag_id = 'missing';
  db.readProjectHistory = () => data;
  await exportProject(books, db, 'dawn', zip, () => false);
  const draft = path.join(books, 'dawn/chapters/01/draft.md');
  await fs.writeFile(draft, 'unsynced');
  await expect(importProject(books, db, zip, 'dawn')).rejects.toThrow(/reference/);
  expect(db.listConversations('dawn')[0].id).toBe('a');
  expect(await fs.readFile(draft, 'utf8')).toBe('unsynced');
});
