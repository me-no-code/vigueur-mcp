import { describe, expect, it, vi } from 'vitest';
import { createTokenProvider } from '../../../src/clients/piste/auth.js';
import { VigueurError } from '../../../src/shared/errors.js';
import { fakeFetch } from '../../helpers/fake-fetch.js';

const TOKEN_URL = 'https://oauth.example/token';
const tokenResponse = () =>
  Response.json({ access_token: 'tok-1', token_type: 'Bearer', expires_in: 3600 });

function provider(
  handler: (req: Request) => Response | Promise<Response>,
  now: () => number = () => 0,
) {
  const ff = fakeFetch(handler);
  const sleeps: number[] = [];
  const tp = createTokenProvider({
    tokenUrl: TOKEN_URL,
    clientId: 'id-123',
    clientSecret: 'secret-456',
    fetch: ff.fetch,
    now,
    sleep: async (ms) => {
      sleeps.push(ms);
    },
  });
  return { tp, calls: ff.calls, sleeps };
}

const networkError = () => {
  throw new TypeError('fetch failed', { cause: { code: 'ECONNRESET' } });
};

describe('createTokenProvider', () => {
  it('posts client credentials as form data', async () => {
    const { tp, calls } = provider(tokenResponse);
    await expect(tp.getToken()).resolves.toBe('tok-1');
    expect(calls).toHaveLength(1);
    const req = calls[0] as Request;
    expect(req.method).toBe('POST');
    expect(req.url).toBe(TOKEN_URL);
    // A redirect would resend the form body, client secret included, to another address.
    expect(req.redirect).toBe('manual');
    expect(req.headers.get('content-type')).toBe('application/x-www-form-urlencoded');
    expect(Object.fromEntries(new URLSearchParams(await req.text()))).toEqual({
      grant_type: 'client_credentials',
      client_id: 'id-123',
      client_secret: 'secret-456',
      scope: 'openid',
    });
  });

  it('caches until 60 s before expiry', async () => {
    let t = 0;
    const { tp, calls } = provider(tokenResponse, () => t);
    await tp.getToken();
    await tp.getToken();
    expect(calls).toHaveLength(1);
    t = (3600 - 61) * 1000;
    await tp.getToken();
    expect(calls).toHaveLength(1);
    t = (3600 - 60) * 1000;
    await tp.getToken();
    expect(calls).toHaveLength(2);
  });

  it('shares one in-flight request', async () => {
    const { tp, calls } = provider(tokenResponse);
    await Promise.all([tp.getToken(), tp.getToken(), tp.getToken()]);
    expect(calls).toHaveLength(1);
  });

  it('invalidate() during a token request: that token is not kept', async () => {
    let n = 0;
    let release: () => void = () => {};
    const { tp, calls } = provider(async () => {
      n += 1;
      if (n === 1) await new Promise<void>((r) => (release = r));
      return Response.json({ access_token: `tok-${n}`, token_type: 'Bearer', expires_in: 3600 });
    });
    const first = tp.getToken();
    await Promise.resolve();
    tp.invalidate();
    release();
    await first;
    expect(await tp.getToken()).toBe('tok-2');
    expect(calls).toHaveLength(2);
  });

  it('invalidate() forces a new token', async () => {
    const { tp, calls } = provider(tokenResponse);
    await tp.getToken();
    tp.invalidate();
    await tp.getToken();
    expect(calls).toHaveLength(2);
  });

  it.each([400, 401])(
    'maps %i to credentials_invalid without leaking the secret',
    async (status) => {
      const { tp } = provider(
        () => new Response('{"error":"invalid_client","client_secret":"secret-456"}', { status }),
      );
      const err = await tp.getToken().catch((e: unknown) => e);
      expect(err).toBeInstanceOf(VigueurError);
      expect((err as VigueurError).kind).toBe('credentials_invalid');
      expect((err as VigueurError).message).not.toContain('secret-456');
      expect((err as VigueurError).message).not.toContain('id-123');
    },
  );

  it('maps network failure to upstream_unavailable, after one retry', async () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    const { tp, calls, sleeps } = provider(networkError);
    const err = await tp.getToken().catch((e: unknown) => e);
    expect(err).toBeInstanceOf(VigueurError);
    expect((err as VigueurError).kind).toBe('upstream_unavailable');
    expect((err as VigueurError).message).toBe('PISTE authentication failed: network error.');
    expect((err as VigueurError).message).not.toContain('fetch failed');
    expect(calls).toHaveLength(2);
    expect(sleeps).toEqual([500]);
    // The system code is logged, never the request: it carries the client secret.
    expect(log.mock.calls).toEqual([
      ['vigueur: PISTE authentication network error (ECONNRESET)'],
      ['vigueur: PISTE authentication network error (ECONNRESET)'],
    ]);
  });

  it('maps 503 to upstream_unavailable, after one retry', async () => {
    const { tp, calls } = provider(() => new Response('down', { status: 503 }));
    await expect(tp.getToken()).rejects.toMatchObject({
      kind: 'upstream_unavailable',
      message: 'PISTE authentication is unavailable (HTTP 503).',
    });
    expect(calls).toHaveLength(2);
  });

  it('maps a timeout to upstream_unavailable, after one retry', async () => {
    const { tp, calls } = provider(() => {
      throw new DOMException('aborted', 'TimeoutError');
    });
    await expect(tp.getToken()).rejects.toMatchObject({
      kind: 'upstream_unavailable',
      message: 'PISTE authentication timed out.',
    });
    expect(calls).toHaveLength(2);
  });

  it.each([
    ['a network error', networkError],
    [
      'a timeout',
      () => {
        throw new DOMException('aborted', 'TimeoutError');
      },
    ],
    ['HTTP 500', () => new Response('down', { status: 500 })],
    ['HTTP 503', () => new Response('down', { status: 503 })],
  ])('signs in on the second try after %s', async (_, first) => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    let n = 0;
    const { tp, calls, sleeps } = provider(() => (n++ === 0 ? first() : tokenResponse()));
    await expect(tp.getToken()).resolves.toBe('tok-1');
    expect(calls).toHaveLength(2);
    expect(sleeps).toEqual([500]);
  });

  it.each([
    ['HTTP 400', () => new Response('', { status: 400 }), 'credentials_invalid'],
    ['HTTP 401', () => new Response('', { status: 401 }), 'credentials_invalid'],
    ['HTTP 403', () => new Response('', { status: 403 }), 'upstream_unavailable'],
    ['HTTP 429', () => new Response('', { status: 429 }), 'upstream_unavailable'],
    ['a redirect', () => new Response('', { status: 302 }), 'upstream_unavailable'],
    ['a malformed answer', () => Response.json({ access_token: 'x' }), 'upstream_unavailable'],
  ])('does not retry %s', async (_, answer, kind) => {
    const { tp, calls, sleeps } = provider(answer);
    await expect(tp.getToken()).rejects.toMatchObject({ kind });
    expect(calls).toHaveLength(1);
    expect(sleeps).toEqual([]);
  });

  it('maps a malformed token response to upstream_unavailable', async () => {
    const { tp } = provider(() => Response.json({ access_token: 'x' }));
    await expect(tp.getToken()).rejects.toMatchObject({ kind: 'upstream_unavailable' });
    const { tp: tp2 } = provider(() => new Response('<html>maintenance</html>'));
    await expect(tp2.getToken()).rejects.toMatchObject({ kind: 'upstream_unavailable' });
  });

  it('asks again after a failed in-flight request', async () => {
    let n = 0;
    const { tp, calls } = provider(() =>
      n++ < 2 ? new Response('down', { status: 503 }) : tokenResponse(),
    );
    await expect(tp.getToken()).rejects.toBeInstanceOf(VigueurError);
    await expect(tp.getToken()).resolves.toBe('tok-1');
    expect(calls).toHaveLength(3);
  });

  it('an aborted waiter rejects as cancelled without aborting the shared request', async () => {
    let release: () => void = () => {};
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const { tp, calls } = provider(async () => {
      await gate;
      return tokenResponse();
    });
    const controller = new AbortController();
    const first = tp.getToken(controller.signal).catch((e: unknown) => e);
    const second = tp.getToken();
    controller.abort();
    expect(await first).toMatchObject({ kind: 'cancelled' });
    release();
    await expect(second).resolves.toBe('tok-1');
    expect(calls).toHaveLength(1);
  });

  it('an already-aborted signal rejects as cancelled', async () => {
    const { tp } = provider(tokenResponse);
    await expect(tp.getToken(AbortSignal.abort())).rejects.toMatchObject({ kind: 'cancelled' });
  });
});
