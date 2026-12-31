import { describe, expect, it, vi } from 'vitest';
import { type ErrorKind, VigueurError } from '../../src/shared/errors.js';
import { MAX_TOOL_TEXT } from '../../src/tools/format.js';
import { formatWait, toolError } from '../../src/tools/tool-error.js';
import { expectToolError } from '../helpers/answer.js';

const hints: Record<
  Exclude<
    ErrorKind,
    | 'quota_exceeded'
    | 'not_found'
    | 'invalid_input'
    | 'cancelled'
    | 'deadline'
    | 'credentials_invalid'
    | 'forbidden'
  >,
  string
> = {
  upstream_unavailable:
    'PISTE is unavailable or timed out. Wait a moment and try again; if it persists, call vigueur_status.',
  unexpected_response:
    'Légifrance returned a response Vigueur does not understand (possibly an API change). Try again later; if it persists, report it.',
};

const request = { tool: 'legifrance_get_article' };

describe('toolError hints', () => {
  for (const [kind, hint] of Object.entries(hints)) {
    it(`appends the hint for ${kind}`, () => {
      const e = expectToolError(
        toolError(new VigueurError(kind as ErrorKind, 'msg'), { source: 'legifrance', request }),
        kind,
      );
      expect(e.error.message).toBe(`msg ${hint}`);
    });
  }

  it('names the source of an unexpected_response', () => {
    const e = expectToolError(
      toolError(new VigueurError('unexpected_response', 'x', { source: 'judilibre' }), {
        source: 'legifrance',
        request,
      }),
      'unexpected_response',
    );
    expect(e.source).toBe('Judilibre');
    expect(e.error.message).toContain('Judilibre returned a response');
  });

  it('includes the retry delay for quota_exceeded when known, a generic hint otherwise', () => {
    const known = toolError(new VigueurError('quota_exceeded', 'msg', { retryAfterSeconds: 30 }), {
      source: 'legifrance',
      request,
    });
    expect(expectToolError(known, 'quota_exceeded').error.message).toContain('Retry in about 30 s');
    const unknown = toolError(new VigueurError('quota_exceeded', 'msg'), {
      source: 'legifrance',
      request,
    });
    expect(expectToolError(unknown, 'quota_exceeded').error.message).toContain('Wait a moment');
  });

  it('gives a long quota wait in hours and minutes, with the UTC time it ends', () => {
    const e = toolError(
      new VigueurError('quota_exceeded', 'Légifrance: rate limit reached (HTTP 429)', {
        source: 'legifrance',
        status: 429,
        retryAfterSeconds: 28107,
      }),
      { source: 'legifrance', request, now: () => new Date('2026-12-23T16:11:33Z') },
    );
    expect(expectToolError(e, 'quota_exceeded').error.message).toBe(
      'Légifrance: rate limit reached (HTTP 429) PISTE quota reached. Retry in about 7 h 49 min (at about 00:00 UTC).',
    );
  });
});

describe('formatWait', () => {
  const now = new Date('2026-12-23T16:11:33Z');

  it('keeps seconds under a minute', () => {
    expect(formatWait(0, now)).toBe('0 s');
    expect(formatWait(59, now)).toBe('59 s');
  });

  it('gives minutes, rounded up, under an hour', () => {
    expect(formatWait(60, now)).toBe('1 min');
    expect(formatWait(61, now)).toBe('2 min');
    expect(formatWait(3540, now)).toBe('59 min');
  });

  it('gives hours and minutes from an hour on, with the end time in UTC', () => {
    expect(formatWait(3600, now)).toBe('1 h (at about 17:12 UTC)');
    expect(formatWait(28107, now)).toBe('7 h 49 min (at about 00:00 UTC)');
    expect(formatWait(28107, new Date('2026-12-23T16:11:00Z'))).toBe(
      '7 h 49 min (at about 00:00 UTC)',
    );
  });

  it('adds no hint for credentials_invalid, forbidden, not_found, invalid_input, cancelled and deadline', () => {
    for (const kind of [
      'credentials_invalid',
      'forbidden',
      'not_found',
      'invalid_input',
      'cancelled',
      'deadline',
    ] as const) {
      const e = expectToolError(
        toolError(new VigueurError(kind, 'exact message'), { source: 'legifrance', request }),
        kind,
      );
      expect(e.error.message).toBe('exact message');
    }
  });
});

describe('toolError size', () => {
  it('logs one stderr line for an error over MAX_TOOL_TEXT, and answers unchanged', () => {
    const errors = vi.spyOn(console, 'error').mockImplementation(() => {});
    try {
      const message = 'm'.repeat(MAX_TOOL_TEXT);
      const r = toolError(new VigueurError('invalid_input', message), {
        source: 'legifrance',
        request,
      });
      const e = expectToolError(r, 'invalid_input');
      expect(e.error.message).toBe(message);
      const text = (r.content as Array<{ text: string }>)[0]?.text ?? '';
      expect(errors).toHaveBeenCalledTimes(1);
      expect(errors).toHaveBeenCalledWith(
        `legifrance_get_article answer (Légifrance, error) is ${text.length} characters, over the ${MAX_TOOL_TEXT}-character cap.`,
      );
      toolError(new VigueurError('invalid_input', 'short'), { source: 'legifrance', request });
      expect(errors).toHaveBeenCalledTimes(1);
    } finally {
      errors.mockRestore();
    }
  });
});
