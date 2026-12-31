export type FetchLike = (input: string | URL | Request, init?: RequestInit) => Promise<Response>;

/** A failed fetch's system code (such as `ECONNRESET`), else its error name: safe to log. */
export function errorCode(err: unknown): string {
  if (err instanceof Error) {
    const code = (err.cause as { code?: unknown } | undefined)?.code;
    return typeof code === 'string' ? code : err.name;
  }
  return 'unknown';
}
