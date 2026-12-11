// Authentication of chat requests: a short-lived session token sent as a bearer token.
// `createSessionTokenSource` obtains and caches the token, `createAuthorizedFetch` puts it on
// requests. Neither logs anything, and no error built here contains a token or a response body.

/**
 * Returns a session token for the chat endpoint. `refresh: true` asks for a new one, bypassing any
 * cache; it is passed after the server answered 401.
 */
export type GetSessionToken = (options?: { refresh?: boolean }) => Promise<string>;

/** Options of `createSessionTokenSource`. */
export interface SessionTokenSourceOptions {
  /** The session endpoint. It is POSTed without a body and answers `{ token, expiresInSeconds }`. */
  url: string;
  /** Used for the requests; defaults to `globalThis.fetch`. */
  fetch?: typeof fetch;
  /** Clock in milliseconds; defaults to `Date.now`. */
  now?: () => number;
  /** A cached token is replaced this long before it expires. Default 60. */
  refreshMarginSeconds?: number;
}

/** Why no token was obtained: no connection, non-2xx status, or an unexpected body. */
export type SessionTokenErrorCode = 'network' | 'http' | 'bad_response';

/** A failed session token request. */
export class SessionTokenError extends Error {
  /** What kind of failure this is. */
  readonly code: SessionTokenErrorCode;
  /** HTTP status, when the code is `http`. */
  readonly status?: number;

  /** Builds the error; `options` fills `status`. */
  constructor(code: SessionTokenErrorCode, message: string, options?: { status?: number }) {
    super(message);
    this.name = 'SessionTokenError';
    this.code = code;
    this.status = options?.status;
  }
}

/** What the session endpoint answers with, once validated. */
interface SessionResponse {
  /** Non-empty bearer token. */
  token: string;
  /** Lifetime of the token from when it was issued; finite and positive. */
  expiresInSeconds: number;
}

/**
 * Makes one request to the session endpoint. No headers, body or credentials mode are set: the
 * server's CORS preflight allows few headers and no credentials, and the WebView adds `Origin`.
 * Rejects with `SessionTokenError`.
 */
async function requestSession(url: string, customFetch: typeof fetch | undefined): Promise<SessionResponse> {
  // Not called as a property of an object: browsers throw "Illegal invocation" for a foreign `this`.
  const send = customFetch ?? globalThis.fetch;
  let response: Response;
  try {
    response = await send(url, { method: 'POST' });
  } catch {
    throw new SessionTokenError('network', 'The session endpoint could not be reached.');
  }
  if (!response.ok) {
    throw new SessionTokenError('http', `The session endpoint answered ${response.status}.`, {
      status: response.status,
    });
  }
  let body: Partial<Record<keyof SessionResponse, unknown>> | null;
  try {
    body = await response.json();
  } catch {
    // The parser's error is dropped on purpose: its message quotes the body, which may hold a token.
    throw new SessionTokenError('bad_response', 'The session endpoint did not answer with JSON.');
  }
  const token = body?.token;
  const expiresInSeconds = body?.expiresInSeconds;
  if (typeof token !== 'string' || token === '') {
    throw new SessionTokenError('bad_response', 'The session endpoint answered without a token.');
  }
  if (typeof expiresInSeconds !== 'number' || !Number.isFinite(expiresInSeconds) || expiresInSeconds <= 0) {
    throw new SessionTokenError('bad_response', 'The session endpoint answered without a valid expiry.');
  }
  return { token, expiresInSeconds };
}

/**
 * A `GetSessionToken` backed by a session endpoint. The token is cached in memory until
 * `refreshMarginSeconds` before it expires, counted from when it was requested; a token that lives
 * no longer than the margin is returned but not reused.
 *
 * Only one request is in flight at a time: every call made meanwhile, with or without `refresh`,
 * gets its result. `refresh: true` drops the cached token at once, so it is not handed out again
 * even if the new request fails. A failed request is not cached. Rejects with `SessionTokenError`.
 */
export function createSessionTokenSource(options: SessionTokenSourceOptions): GetSessionToken {
  const { url, now = Date.now, refreshMarginSeconds = 60 } = options;
  /** The last token obtained, with the clock time from which it is no longer handed out. */
  let cached: { token: string; staleAt: number } | undefined;
  /** The request in flight, shared by all callers until it settles. */
  let pending: Promise<string> | undefined;

  /** Requests a new token and caches it. */
  async function fetchToken(): Promise<string> {
    // Read before the request, so that its duration cannot extend the token's assumed lifetime.
    const requestedAt = now();
    const { token, expiresInSeconds } = await requestSession(url, options.fetch);
    cached = { token, staleAt: requestedAt + (expiresInSeconds - refreshMarginSeconds) * 1000 };
    return token;
  }

  return async (callOptions) => {
    if (callOptions?.refresh) cached = undefined;
    if (!pending) {
      if (cached && now() < cached.staleAt) return cached.token;
      pending = fetchToken().finally(() => {
        pending = undefined;
      });
    }
    return pending;
  };
}

/**
 * A `fetch` that sets `Authorization: Bearer <token>`, replacing any the caller set. On HTTP 401 it
 * calls `getToken({ refresh: true })` and retries once with the same input and init; whatever the
 * retry answers is returned, including another 401. The caller's init, headers and `Request` are
 * not modified or consumed. The token is never logged.
 *
 * Rejects with the error of `getToken` when there is no token (before sending, or after a 401), and
 * passes errors of `baseFetch` through. A `ReadableStream` in `init.body` can only be sent once, so
 * the retry of such a request fails; strings and `Request` bodies are resent.
 *
 * `baseFetch` defaults to `globalThis.fetch`, looked up on each request.
 */
export function createAuthorizedFetch(getToken: GetSessionToken, baseFetch?: typeof fetch): typeof fetch {
  return async (input, init) => {
    /** Sends the caller's request once with `token`. */
    const attempt = (token: string): Promise<Response> => {
      // As in `fetch`, headers in the init replace those of a `Request` input as a whole.
      const headers = new Headers(init?.headers ?? (input instanceof Request ? input.headers : undefined));
      headers.set('Authorization', `Bearer ${token}`);
      // Not called as a property of an object, see `requestSession`.
      const send = baseFetch ?? globalThis.fetch;
      // Sending a `Request` consumes its body, so each attempt sends a copy.
      return send(input instanceof Request ? input.clone() : input, { ...init, headers });
    };

    const response = await attempt(await getToken());
    if (response.status !== 401) return response;
    return attempt(await getToken({ refresh: true }));
  };
}
