// @vitest-environment node
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { exportPromptZip, previewPromptZip } from './promptZip';

let dir: string;
let file: string;
const custom = { filename: 'SPARK.md', content: 'A new idea — 🌙\n', bundled: 'Original' };
const standard = { filename: 'VERITY.md', content: 'Default', bundled: 'Default' };

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'prompt-zip-'));
  file = join(dir, 'agents.zip');
});
afterEach(async () => { await rm(dir, { recursive: true, force: true }); });

it('round trips only saved custom instructions', async () => {
  expect(await exportPromptZip(file, [custom, standard])).toBe(1);
  expect(await previewPromptZip(file, [custom, standard])).toEqual([
    { filename: custom.filename, content: custom.content },
  ]);
});

it.each(['SPARK.md', 'extra.md', 'folder/SPARK.md'])('rejects duplicate or unexpected entries like %s', async filename => {
  await exportPromptZip(file, [custom, { ...custom, filename }]);
  await expect(previewPromptZip(file, [custom])).rejects.toThrow('recognized');
});
