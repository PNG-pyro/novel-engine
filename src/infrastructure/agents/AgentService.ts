import { randomUUID } from 'node:crypto';
import { readdir, readFile, rename, unlink, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { IAgentService } from '@domain/interfaces';
import type { Agent, AgentMeta, AgentName, AgentPrompt } from '@domain/types';
import { AGENT_REGISTRY, CREATIVE_AGENT_NAMES, PIPELINE_PHASES } from '@domain/constants';

export class AgentService implements IAgentService {
  private _cache: Agent[] | null = null;
  private generation = 0;
  private saving = new Set<string>();

  constructor(private readonly agentsDir: string, private readonly bundledDir?: string) {}

  private async promptNames(): Promise<string[]> {
    if (!this.bundledDir) throw new Error('Bundled prompts are unavailable.');
    const entries = await readdir(this.bundledDir, { withFileTypes: true });
    return entries.filter((entry) => entry.isFile() && /\.md$/i.test(entry.name) && entry.name !== 'VERITY-LEGACY.md')
      .map((entry) => entry.name).sort();
  }

  async listPrompts(): Promise<AgentPrompt[]> {
    const names = await this.promptNames();
    return Promise.all(names.map(async (filename) => ({
      filename,
      content: await this.loadRaw(filename),
      bundled: await readFile(join(this.bundledDir!, filename), 'utf8'),
    })));
  }

  async savePrompt(filename: string, content: string, expected: string): Promise<void> {
    // Only allow exact filenames from the application's bundled prompt directory.
    if (!(await this.promptNames()).includes(filename)) throw new Error('Unknown agent prompt.');
    if (typeof content !== 'string' || !content.trim()) throw new Error('A prompt cannot be empty.');
    if (this.saving.has(filename)) throw new Error('This prompt is already being saved.');
    this.saving.add(filename);
    const target = join(this.agentsDir, filename);
    const temp = target + '.' + randomUUID() + '.tmp';
    try {
      if (await this.loadRaw(filename) !== expected) {
        throw new Error('This prompt changed on disk. Copy your edits before reloading.');
      }
      await writeFile(temp, content, { flag: 'wx', mode: 0o600 });
      await rename(temp, target);
      this.invalidateCache();
    } finally {
      this.saving.delete(filename);
      await unlink(temp).catch(() => {});
    }
  }

  /** Force a re-read on the next load call (e.g. after the user edits an agent prompt). */
  invalidateCache(): void {
    this.generation++;
    this._cache = null;
  }

  async loadAll(): Promise<Agent[]> {
    const allAgents = await this.loadAllIncludingWrangler();

    // Filter to creative agents only (excludes Wrangler)
    const creativeAgents = allAgents.filter(
      (agent) => (CREATIVE_AGENT_NAMES as readonly string[]).includes(agent.name),
    );

    // Sort by pipeline order: derive order from PIPELINE_PHASES (first appearance)
    const pipelineOrder = new Map<string, number>();
    for (let i = 0; i < PIPELINE_PHASES.length; i++) {
      const phase = PIPELINE_PHASES[i];
      if (phase.agent && !pipelineOrder.has(phase.agent)) {
        pipelineOrder.set(phase.agent, i);
      }
    }

    creativeAgents.sort((a, b) => {
      const orderA = pipelineOrder.get(a.name) ?? Infinity;
      const orderB = pipelineOrder.get(b.name) ?? Infinity;
      return orderA - orderB;
    });

    return creativeAgents;
  }

  async load(name: AgentName): Promise<Agent> {
    const allAgents = await this.loadAllIncludingWrangler();
    const agent = allAgents.find((a) => a.name === name);

    if (!agent) {
      throw new Error(
        `Agent "${name}" not found. Ensure "${AGENT_REGISTRY[name]?.filename ?? name + '.md'}" exists in "${this.agentsDir}".`,
      );
    }

    return agent;
  }

  async loadComposite(baseFilename: string, supplements: string[]): Promise<string> {
    const basePath = join(this.agentsDir, baseFilename);
    let prompt: string;
    try {
      prompt = await readFile(basePath, 'utf-8');
    } catch (err) {
      throw new Error(
        `Failed to read base agent file "${basePath}": ${err instanceof Error ? err.message : String(err)}`,
      );
    }

    for (const supplement of supplements) {
      const supplementPath = join(this.agentsDir, supplement);
      try {
        const content = await readFile(supplementPath, 'utf-8');
        prompt += '\n\n---\n\n' + content;
      } catch {
        console.warn(`[AgentService] Supplement file not found: ${supplement}`);
      }
    }

    return prompt;
  }

  async loadRaw(filename: string): Promise<string> {
    const filePath = join(this.agentsDir, filename);
    try {
      return await readFile(filePath, 'utf-8');
    } catch (err) {
      throw new Error(
        `Failed to read agent file "${filePath}": ${err instanceof Error ? err.message : String(err)}`,
      );
    }
  }

  private async loadAllIncludingWrangler(): Promise<Agent[]> {
    if (this._cache !== null) return this._cache;

    const generation = this.generation;
    let files: string[];
    try {
      files = await readdir(this.agentsDir);
    } catch (err) {
      throw new Error(
        `Failed to read agents directory "${this.agentsDir}": ${err instanceof Error ? err.message : String(err)}`,
      );
    }

    const mdFiles = files.filter((f) => f.toLowerCase().endsWith('.md'));

    // Build a case-insensitive lookup: lowercase filename -> registry entry
    const registryByFilename = new Map<string, { name: AgentName; meta: Omit<AgentMeta, 'name'> }>();
    for (const [name, meta] of Object.entries(AGENT_REGISTRY)) {
      registryByFilename.set(meta.filename.toLowerCase(), { name: name as AgentName, meta });
    }

    const agents: Agent[] = [];

    for (const file of mdFiles) {
      const entry = registryByFilename.get(file.toLowerCase());
      if (!entry) {
        // File doesn't match any registry entry — skip (custom agent support later)
        continue;
      }

      const filePath = join(this.agentsDir, file);
      let systemPrompt: string;
      try {
        systemPrompt = await readFile(filePath, 'utf-8');
      } catch (err) {
        throw new Error(
          `Failed to read agent file "${filePath}": ${err instanceof Error ? err.message : String(err)}`,
        );
      }

      agents.push({
        name: entry.name,
        filename: entry.meta.filename,
        role: entry.meta.role,
        color: entry.meta.color,
        thinkingBudget: entry.meta.thinkingBudget,
        maxTurns: entry.meta.maxTurns,
        systemPrompt,
      });
    }

    if (generation === this.generation) this._cache = agents;
    return agents;
  }
}
