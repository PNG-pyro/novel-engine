import { randomUUID } from 'node:crypto';
import { readFile, rename, rm, writeFile } from 'node:fs/promises';
import { execFile as execFileCb } from 'node:child_process';
import { promisify } from 'node:util';
import { join } from 'node:path';

import type { AppSettings } from '@domain/types';
import type { ISettingsService } from '@domain/interfaces';
import { DEFAULT_SETTINGS } from '@domain/constants';
import { migrateClaudeModelSettings } from '@domain/claudeModels';

const execFile = promisify(execFileCb);

export class SettingsService implements ISettingsService {
  private readonly settingsPath: string;
  /** In-memory settings cache — invalidated on every write so reads are always fresh post-update. */
  private writes = Promise.resolve();
  private _cache: AppSettings | null = null;

  constructor(userDataPath: string) {
    this.settingsPath = join(userDataPath, 'settings.json');
  }

  async load(): Promise<AppSettings> {
    if (this._cache !== null) return this._cache;
    try {
      const raw = await readFile(this.settingsPath, 'utf-8');
      const stored: Partial<AppSettings> = JSON.parse(raw);
      // Saved settings can hold Claude model IDs that have since been retired.
      this._cache = migrateClaudeModelSettings({ ...DEFAULT_SETTINGS, ...stored });
      return this._cache;
    } catch {
      // ENOENT or malformed JSON — use defaults for first launch
      this._cache = { ...DEFAULT_SETTINGS };
      return this._cache;
    }
  }

  update(partial: Partial<AppSettings>): Promise<void> {
    // Background provider checks must not overwrite an overlapping permission change.
    const write = this.writes.then(async () => {
      const current = await this.load();
      const merged = { ...current, ...partial };
      const temp = this.settingsPath + '.' + randomUUID() + '.tmp';
      try {
        await writeFile(temp, JSON.stringify(merged, null, 2), { flag: 'wx', mode: 0o600 });
        await rename(temp, this.settingsPath);
        this._cache = merged;
      } finally {
        await rm(temp, { force: true });
      }
    });
    this.writes = write.catch(() => {});
    return write;
  }

  async detectClaudeCli(): Promise<boolean> {
    try {
      // Only use --version — `claude doctor` is interactive (prompts "Press Enter")
      // and will hang indefinitely when called from a child process with no stdin.
      const { stdout } = await execFile('claude', ['--version'], { timeout: 10_000 });
      const found = stdout.trim().length > 0;
      await this.update({ hasClaudeCli: found });
      return found;
    } catch {
      // CLI not found or timed out
      await this.update({ hasClaudeCli: false });
      return false;
    }
  }

  async detectCodexCli(): Promise<boolean> {
    try {
      const { stdout, stderr } = await execFile('codex', ['--version'], { timeout: 10_000 });
      const found = `${stdout}${stderr}`.trim().length > 0;
      await this.update({ hasCodexCli: found });
      return found;
    } catch {
      await this.update({ hasCodexCli: false });
      return false;
    }
  }

  async detectOllamaCli(): Promise<boolean> {
    try {
      const { stdout } = await execFile('ollama', ['--version'], { timeout: 10_000 });
      const found = stdout.trim().length > 0;
      await this.update({ hasOllamaCli: found });
      return found;
    } catch {
      // CLI not found or timed out
      await this.update({ hasOllamaCli: false });
      return false;
    }
  }
}
