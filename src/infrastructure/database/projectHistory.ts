import type Database from 'better-sqlite3';
import { nanoid } from 'nanoid';

const chat = 'conversation_id IN (SELECT id FROM conversations WHERE book_slug = ?)';
const book = 'book_slug = ?';
// Parent rows must precede their children. Live stream state belongs to the source machine.
const filters = {
  conversations: book,
  messages: chat,
  message_transcripts: `message_id IN (SELECT id FROM messages WHERE ${chat})`,
  conversation_summaries: chat,
  token_usage: chat,
  book_tags: book,
  conversation_tags: chat,
  conversation_files: chat,
  chat_tasks: chat,
  file_versions: book,
  word_count_snapshots: book,
};

type Row = Record<string, string | number | null>;
type History = Record<string, Row[]>;

export function readHistory(db: Database.Database, slug: string): History {
  return db.transaction(() => Object.fromEntries(Object.entries(filters).map(([table, where]) =>
    [table, db.prepare(`SELECT * FROM ${table} WHERE ${where} ORDER BY rowid`).all(slug) as Row[]]
  )))();
}

export function hasHistory(db: Database.Database, slug: string): boolean {
  return Object.entries(filters).some(([table, where]) =>
    where === book && !!db.prepare(`SELECT 1 FROM ${table} WHERE book_slug = ? LIMIT 1`).get(slug));
}

const references: Record<string, string> = {
  conversation_id: 'conversations', tag_id: 'book_tags',
  message_id: 'messages', covers_through_message_id: 'messages',
};

export function restoreHistory(db: Database.Database, slug: string, data: unknown, publish: (conversationId: (original: string) => string | null) => void, replace?: boolean): void {
  const history = data as History;
  const ids = new Map<string, string>();
  db.transaction(() => {
    if (replace) {
      // Cascades clear messages and dependent chat rows. Any import failure rolls this back.
      deleteBookRows(db, slug);
    } else if (hasHistory(db, slug)) throw new Error('Book history already exists.');
    for (const table of Object.keys(filters)) {
      const rows = history?.[table];
      if (!Array.isArray(rows)) throw new Error(`Missing project history for ${table}.`);
      // Only local schema identifiers may enter SQL. SQLite assigns fresh integer keys.
      const schema = db.pragma(`table_info(${table})`) as { name: string; type: string }[];
      const columns = schema.filter(c => c.name !== 'id' || c.type !== 'INTEGER').map(c => c.name);
      const insert = db.prepare(`INSERT INTO ${table} (${columns.join(',')}) VALUES (${columns.map(() => '?')})`);
      for (const row of rows) {
        insert.run(...columns.map(column => {
          const value = row[column];
          if (column === 'book_slug') return slug;
          if (column === 'id') {
            const key = table + ':' + value;
            if (typeof value !== 'string' || ids.has(key)) throw new Error('Invalid project record ID.');
            const id = nanoid();
            ids.set(key, id);
            return id;
          }
          if (references[column]) {
            const id = ids.get(references[column] + ':' + value);
            if (!id) throw new Error('Broken project history reference.');
            return id;
          }
          return value;
        }));
      }
    }
    publish(original => ids.get('conversations:' + original) ?? null);
  }).immediate();
}

/** Remove local stream data before deleting the conversations it refers to. */
export function deleteHistory(db: Database.Database, slug: string): void {
  db.transaction(() => {
    db.prepare(`DELETE FROM stream_events WHERE ${chat} OR session_id IN
      (SELECT id FROM stream_sessions WHERE book_slug = ? OR ${chat})`).run(slug, slug, slug);
    db.prepare(`DELETE FROM stream_sessions WHERE book_slug = ? OR ${chat}`).run(slug, slug);
    deleteBookRows(db, slug);
  })();
}

// Foreign keys cascade from conversations, messages and tags to dependent tables.
function deleteBookRows(db: Database.Database, slug: string) {
  for (const [table, where] of Object.entries(filters)) {
    if (where === book) db.prepare(`DELETE FROM ${table} WHERE book_slug = ?`).run(slug);
  }
}
