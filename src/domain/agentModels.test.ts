import { describe, expect, it } from 'vitest';
import { settingsForBook, modelForAgent, withAgentModel } from './agentModels';

describe('modelForAgent', () => {
  const settings = { model: 'gemma-31b', agentModels: { Ghostlight: 'qwen-32b' } };

  it('keeps agent overrides and isolates book defaults across requests', () => {
    const saved = { ...settings, bookModels: { one: 'opus', two: 'sonnet' } };
    expect(modelForAgent(settingsForBook(saved, 'one'), 'Verity')).toBe('opus');
    expect(modelForAgent(settingsForBook(saved, 'two'), 'Wrangler')).toBe('sonnet');
    expect(modelForAgent(settingsForBook(saved, 'one'), 'Ghostlight')).toBe('qwen-32b');
    expect(settingsForBook(saved, 'other').model).toBe('gemma-31b');
  });

  it("uses the model chosen for the agent, and the primary model for the others", () => {
    expect(modelForAgent(settings, 'Ghostlight')).toBe('qwen-32b');
    expect(modelForAgent(settings, 'Verity')).toBe('gemma-31b');
  });

  it('keeps Wrangler and Helper on the primary model', () => {
    expect(modelForAgent({ model: 'gemma-31b', agentModels: { Ghostlight: 'qwen-32b' } }, 'Wrangler')).toBe('gemma-31b');
    expect(modelForAgent({ model: 'gemma-31b' }, 'Helper')).toBe('gemma-31b');
  });

  it('treats an empty choice as the primary model', () => {
    expect(modelForAgent({ model: 'gemma-31b', agentModels: { Ghostlight: '' } }, 'Ghostlight')).toBe('gemma-31b');
  });
});

describe('withAgentModel', () => {
  it('sets one agent and clears it back to the primary', () => {
    const set = withAgentModel(undefined, 'Ghostlight', 'qwen-32b');
    expect(set).toEqual({ Ghostlight: 'qwen-32b' });
    expect(withAgentModel(set, 'Ghostlight', '')).toEqual({});
  });
});
