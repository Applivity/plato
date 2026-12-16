import { describe, expect, it } from 'vitest';
import { compactModelTip } from '../src/providers/compactTip.js';
import { listPrice } from '../src/runtime/cost.js';

describe('listPrice', () => {
  it('returns the table price for a known id and null for an unknown one', () => {
    expect(listPrice('claude-sonnet-4-5')).toEqual({ input: 3, output: 15 });
    expect(listPrice('anthropic:claude-3-5-haiku-latest')).toEqual({
      input: 0.8,
      output: 4,
    });
    expect(listPrice('claude-haiku-4-5-20251001')).toBeNull();
  });
});

describe('compactModelTip (D49hb)', () => {
  it('shows the locked wording for Claude Sonnet with Claude Haiku offered', () => {
    const tip = compactModelTip('anthropic:claude-sonnet-4-5', [
      'claude-sonnet-4-5',
      'claude-3-5-haiku-latest',
    ]);
    expect(tip).toEqual({
      model: 'anthropic:claude-3-5-haiku-latest',
      percent: 75,
      text:
        '\u{1F4A1} Tip: Choose Claude Haiku from your model list to cut ' +
        'review tokens by ~75% while keeping Sonnet focused on the code.',
    });
  });

  it('names Opus and quotes its larger saving', () => {
    const tip = compactModelTip('anthropic:claude-opus-4-1', [
      'claude-opus-4-1',
      'claude-3-5-haiku-latest',
    ]);
    expect(tip?.percent).toBe(95);
    expect(tip?.text).toContain('keeping Opus focused on the code.');
  });

  it('pairs a GPT worker with the mini/nano of its own base', () => {
    const tip = compactModelTip('openai:gpt-4o', ['gpt-4o', 'gpt-4o-mini']);
    expect(tip).toEqual({
      model: 'openai:gpt-4o-mini',
      percent: 95,
      text:
        '\u{1F4A1} Tip: Choose GPT-4o mini from your model list to cut ' +
        'review tokens by ~95% while keeping GPT-4o focused on the code.',
    });
  });

  it('uses the family ratio for a newer or dated Claude id the table lacks', () => {
    const newer = compactModelTip('litellm:claude-sonnet-5', [
      'claude-sonnet-5',
      'claude-haiku-5-5',
    ]);
    expect(newer?.model).toBe('litellm:claude-haiku-5-5');
    expect(newer?.percent).toBe(75);
    expect(newer?.text).toContain('Choose Claude Haiku');

    const dated = compactModelTip('anthropic:claude-sonnet-4-5-20250929', [
      'claude-sonnet-4-5-20250929',
      'claude-haiku-4-5-20251001',
    ]);
    expect(dated?.model).toBe('anthropic:claude-haiku-4-5-20251001');
    expect(dated?.percent).toBe(75);
  });

  it('handles OpenRouter-style vendor-prefixed ids', () => {
    const tip = compactModelTip('openrouter:openai/gpt-4o', [
      'openai/gpt-4o',
      'openai/gpt-4o-mini',
    ]);
    expect(tip?.model).toBe('openrouter:openai/gpt-4o-mini');
    expect(tip?.text).toContain('Choose GPT-4o mini');
    expect(tip?.text).toContain('keeping GPT-4o focused');
  });

  it('shows nothing when the connection offers no compact sibling', () => {
    expect(
      compactModelTip('anthropic:claude-sonnet-4-5', ['claude-sonnet-4-5']),
    ).toBeNull();
  });

  it('shows nothing when the worker is already the compact tier', () => {
    expect(
      compactModelTip('anthropic:claude-3-5-haiku-latest', [
        'claude-3-5-haiku-latest',
        'claude-sonnet-4-5',
      ]),
    ).toBeNull();
    expect(
      compactModelTip('openai:gpt-4o-mini', ['gpt-4o', 'gpt-4o-mini']),
    ).toBeNull();
    expect(
      compactModelTip('openai:o4-mini', ['o4-mini', 'gpt-4o-mini']),
    ).toBeNull();
  });

  it('never crosses vendor families', () => {
    expect(
      compactModelTip('openai:gpt-4o', ['gpt-4o', 'claude-3-5-haiku-latest']),
    ).toBeNull();
    expect(
      compactModelTip('anthropic:claude-sonnet-4-5', ['claude-sonnet-4-5', 'gpt-4o-mini']),
    ).toBeNull();
  });

  it('does not pair GPT generations that are not the same base', () => {
    expect(
      compactModelTip('openai:gpt-4o', ['gpt-4o', 'gpt-5-mini']),
    ).toBeNull();
  });

  it('shows nothing for an unknown worker family or an unreadable ref', () => {
    expect(
      compactModelTip('openai:deepseek-chat', ['deepseek-chat', 'deepseek-chat-mini']),
    ).toBeNull();
    expect(compactModelTip('claude-sonnet-4-5', ['claude-3-5-haiku-latest'])).toBeNull();
  });
});
