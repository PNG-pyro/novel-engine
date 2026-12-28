import { ZipArchive } from 'archiver';
import { openPromise } from 'yauzl';
import { randomUUID } from 'node:crypto';
import { createWriteStream } from 'node:fs';
import { rename, rm, stat } from 'node:fs/promises';
import { pipeline } from 'node:stream/promises';
import { crc32 } from 'node:zlib';
import type { AgentPrompt } from '@domain/types';

const limit = 8 * 1024 * 1024;

function validate(content: string) {
  if (!content.trim() || content.includes('\0')) throw new Error('Expected non-empty prompt text.');
}

export async function exportPromptZip(output: string, prompts: AgentPrompt[]) {
  const custom = prompts.filter(p => p.content !== p.bundled);
  if (!custom.length) throw new Error('No custom prompts to export.');
  let size = 0;
  for (const { content } of custom) {
    validate(content);
    size += Buffer.byteLength(content);
    if (size > limit) throw new Error('Custom prompts exceed 8 MiB.');
  }
  const temp = output + '.' + randomUUID() + '.tmp';
  const zip = new ZipArchive({ zlib: { level: 6 } });
  try {
    for (const { filename, content } of custom) zip.append(Buffer.from(content), { name: filename });
    await Promise.all([pipeline(zip, createWriteStream(temp, { flags: 'wx', mode: 0o600 })), zip.finalize()]);
    await rename(temp, output);
    return custom.length;
  } finally {
    await rm(temp, { force: true });
  }
}

// Read only known filenames into memory. Never extract archive paths to disk.
export async function previewPromptZip(file: string, prompts: AgentPrompt[]) {
  if ((await stat(file)).size > limit * 2) throw new Error('Agent ZIP exceeds 16 MiB.');
  const allowed = new Set(prompts.map(p => p.filename));
  const items: Pick<AgentPrompt, 'filename' | 'content'>[] = [];
  const zip = await openPromise(file, { strictFileNames: true, autoClose: false });
  try {
    let remaining = limit;
    for await (const entry of zip.eachEntry()) {
      const filename = entry.fileName;
      const kind = (entry.externalFileAttributes >>> 16) & 0xf000;
      if (!allowed.delete(filename) || entry.isEncrypted() || (kind && kind !== 0x8000)) {
        throw new Error('Expected unique, recognized agent Markdown files at the root of the ZIP.');
      }
      if (entry.uncompressedSize > remaining) throw new Error('Agent prompts exceed 8 MiB.');
      const stream = await zip.openReadStreamPromise(entry);
      const chunks: Buffer[] = [];
      for await (const chunk of stream) {
        remaining -= chunk.length;
        if (remaining < 0) throw new Error('Agent prompts exceed 8 MiB.');
        chunks.push(chunk);
      }
      const bytes = Buffer.concat(chunks);
      if (crc32(bytes) !== entry.crc32) throw new Error('Damaged prompt in ZIP.');
      const content = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes);
      validate(content);
      items.push({ filename, content });
    }
    if (!items.length) throw new Error('No prompts found in this ZIP.');
    return items;
  } finally {
    zip.close();
  }
}
