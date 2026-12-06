import { describe, expect, it } from 'vitest';
import { extractText, isPaidOnlyModel, sortModels } from './gemini';

describe('sortModels', () => {
  it('lists free-tier models first in recommended order, then the rest alphabetically, without duplicates', () => {
    expect(
      sortModels(['gemini-4-neon', 'gemini-3.6-flash', 'gemini-x', 'gemini-4-hydrogen', 'gemini-3.6-flash']),
    ).toEqual(['gemini-4-hydrogen', 'gemini-3.6-flash', 'gemini-4-neon', 'gemini-x']);
    expect(isPaidOnlyModel('gemini-4-neon-preview')).toBe(true);
    expect(isPaidOnlyModel('gemini-4-hydrogen')).toBe(false);
  });
});

describe('extractText', () => {
  it('reads the last model_output step of an Interactions response', () => {
    const data = {
      status: 'completed',
      steps: [
        { type: 'user_input', content: [{ type: 'text', text: 'question' }] },
        { type: 'thought', content: [{ type: 'text', text: 'thinking' }] },
        { type: 'model_output', content: [{ type: 'text', text: 'Develops ' }, { type: 'text', text: 'the knight.' }] },
      ],
    };
    expect(extractText(data)).toBe('Develops \nthe knight.');
  });

  it('reads older Interactions outputs and generateContent candidates, skipping thoughts', () => {
    expect(extractText({ outputs: [{ type: 'thought' }, { type: 'text', text: 'A' }] })).toBe('A');
    expect(
      extractText({ candidates: [{ content: { parts: [{ text: 'hmm', thought: true }, { text: 'B' }] } }] }),
    ).toBe('B');
    expect(extractText({})).toBe('');
  });
});
