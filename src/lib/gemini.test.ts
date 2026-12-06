import { describe, expect, it } from 'vitest';
import { extractText } from './gemini';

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
