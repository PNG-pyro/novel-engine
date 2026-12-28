import type { AgentName, AppSettings, CreativeAgentName } from './types';

/** Resolve per request so concurrent books never change each other's settings. */
export function settingsForBook<T extends Pick<AppSettings, 'model' | 'bookModels'>>(settings: T, slug: string): T {
  const model = settings.bookModels?.[slug];
  return typeof model === 'string' && model ? { ...settings, model } : settings;
}

/**
 * The model an agent's calls go to: the one chosen for that agent in the
 * Writing settings, or the primary model. Only the creative agents
 * (CREATIVE_AGENT_NAMES) can have their own; Wrangler and Helper always use
 * the primary.
 */
export function modelForAgent(settings: Pick<AppSettings, 'model' | 'agentModels'>, agentName: AgentName): string {
  const own = (settings.agentModels as Partial<Record<AgentName, string>> | undefined)?.[agentName];
  return own || settings.model;
}

/** The agent models with one agent's choice set, or cleared (back to the primary model) when `model` is empty. */
export function withAgentModel(
  agentModels: AppSettings['agentModels'],
  agentName: CreativeAgentName,
  model: string,
): NonNullable<AppSettings['agentModels']> {
  const next = { ...(agentModels ?? {}) };
  if (model) next[agentName] = model;
  else delete next[agentName];
  return next;
}
