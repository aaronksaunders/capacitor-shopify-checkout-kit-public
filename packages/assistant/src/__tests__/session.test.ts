// Session tokens and the authorized fetch (src/session.ts). The wire format is the demo server's
// `/api/session`: a POST without a body that answers `{ token, expiresInSeconds }`, refuses with a
// short plain-text reason (403 for an origin that is not allowed, 429, 503), and a chat endpoint
// that answers 401 for a token it does not accept. Offline: fetch and the clock are fakes.
//
//   npx vitest run src/__tests__/session.test.ts   (in packages/assistant)
import { toServerSentEventsResponse, type StreamChunk } from '@tanstack/ai';
import { fetchServerSentEvents } from '@tanstack/ai-client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import {
  SessionTokenError,
  createAuthorizedFetch,
  createSessionTokenSource,
  type GetSessionToken,
} from '../session.js';

/** The session endpoint used throughout. */
const SESSION_URL = 'https://chat.example/api/session';
/** The chat endpoint used throughout. */
const CHAT_URL = 'https://chat.example/api/chat';
/** The lifetime the demo server gives a token. */
const TTL = 900;

/** One request seen by a fake fetch. */
interface Sent {
  /** The URL, also when the input was a `Request`. */
  url: string;
  /** What a real fetch would send: the input and init merged. */
  request: Request;
  /** The init exactly as passed. */
  init: RequestInit | undefined;
}

/** A fake `fetch` that records each request and answers with `answer`. */
function recorder(answer: (index: number) => Response | Promise<Response>) {
  const sent: Sent[] = [];
  const fetch = vi.fn<typeof globalThis.fetch>(async (input, init) => {
    const request = new Request(input instanceof Request ? input : String(input), init);
    sent.push({ url: request.url, request, init });
    return answer(sent.length - 1);
  });
  return { fetch, sent };
}

/** A successful answer of the session endpoint. */
const session = (token: unknown, expiresInSeconds: unknown = TTL) => Response.json({ token, expiresInSeconds });

/** A plain-text refusal, as the server sends them. */
const refusal = (status: number, text = 'no') =>
  new Response(text, { status, headers: { 'content-type': 'text/plain; charset=utf-8' } });

/** A promise with its resolver, to hold a request open. */
function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => (resolve = done));
  return { promise, resolve };
}

/** A token source over a fake endpoint that hands out t1, t2, ... with a fake clock. */
function source(options: { expiresInSeconds?: number; refreshMarginSeconds?: number } = {}) {
  const clock = { t: 1_800_000_000_000 };
  const server = recorder((index) => session(`t${index + 1}`, options.expiresInSeconds ?? TTL));
  const getToken = createSessionTokenSource({
    url: SESSION_URL,
    fetch: server.fetch,
    now: () => clock.t,
    refreshMarginSeconds: options.refreshMarginSeconds,
  });
  return { clock, getToken, ...server };
}

/** The rejection of `promise`; fails the test if it resolves. */
async function rejection(promise: Promise<unknown>): Promise<unknown> {
  return promise.then(
    () => expect.fail('expected a rejection'),
    (error: unknown) => error,
  );
}

/** Everything written to the console during a test. */
let logged: string;

beforeEach(() => {
  logged = '';
  for (const method of ['log', 'info', 'warn', 'error', 'debug', 'trace'] as const) {
    vi.spyOn(console, method).mockImplementation((...args: unknown[]) => {
      logged += args.map((arg) => `${String(arg)} ${JSON.stringify(arg)}`).join(' ');
    });
  }
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('createSessionTokenSource', () => {
  it('POSTs the URL and returns the token', async () => {
    const s = source();
    await expect(s.getToken()).resolves.toBe('t1');
    expect(s.sent).toHaveLength(1);
    expect(s.sent[0].url).toBe(SESSION_URL);
    expect(s.sent[0].request.method).toBe('POST');
  });

  it('sends no body, no headers the server does not allow cross-origin, and no credentials', async () => {
    const s = source();
    await s.getToken();
    const { init, request } = s.sent[0];
    expect(init?.body ?? null).toBeNull();
    // The server's preflight allows only these, and never sends Access-Control-Allow-Credentials.
    // Origin is added by the WebView; the client must not try to set it.
    request.headers.forEach((_value, name) => expect(['authorization', 'content-type']).toContain(name));
    expect(init?.credentials).not.toBe('include');
  });

  it('uses the global fetch when none is given, without rebinding it', async () => {
    const receivers: unknown[] = [];
    vi.stubGlobal('fetch', async function (this: unknown) {
      receivers.push(this);
      return session('global-token');
    });
    await expect(createSessionTokenSource({ url: SESSION_URL })()).resolves.toBe('global-token');
    expect(receivers).toHaveLength(1);
    // A browser throws "Illegal invocation" when fetch is called as a method of another object.
    expect([undefined, globalThis]).toContain(receivers[0]);
  });

  it('answers from the cache while the token is valid', async () => {
    const s = source();
    await s.getToken();
    s.clock.t += 60_000;
    await expect(s.getToken()).resolves.toBe('t1');
    await expect(s.getToken({ refresh: false })).resolves.toBe('t1');
    await expect(s.getToken({})).resolves.toBe('t1');
    expect(s.sent).toHaveLength(1);
  });

  it('fetches again 60 s before the token expires', async () => {
    const s = source();
    await s.getToken();
    s.clock.t += (TTL - 60) * 1000 - 1;
    await expect(s.getToken()).resolves.toBe('t1');
    s.clock.t += 1;
    await expect(s.getToken()).resolves.toBe('t2');
    expect(s.sent).toHaveLength(2);
  });

  it('honours refreshMarginSeconds', async () => {
    const s = source({ refreshMarginSeconds: 300 });
    await s.getToken();
    s.clock.t += (TTL - 300) * 1000 - 1;
    await expect(s.getToken()).resolves.toBe('t1');
    s.clock.t += 1;
    await expect(s.getToken()).resolves.toBe('t2');
  });

  it('returns a token that lives shorter than the margin, but does not reuse it', async () => {
    const s = source({ expiresInSeconds: 30 });
    await expect(s.getToken()).resolves.toBe('t1');
    await expect(s.getToken()).resolves.toBe('t2');
  });

  it('always fetches with refresh: true, and caches the new token', async () => {
    const s = source();
    await s.getToken();
    await expect(s.getToken({ refresh: true })).resolves.toBe('t2');
    await expect(s.getToken({ refresh: true })).resolves.toBe('t3');
    await expect(s.getToken()).resolves.toBe('t3');
    expect(s.sent).toHaveLength(3);
  });

  it.each([
    ['two first calls', [undefined, undefined]],
    ['two refreshes', [{ refresh: true }, { refresh: true }]],
    ['a first call and a refresh', [undefined, { refresh: true }]],
  ])('shares one request between %s', async (_name, [first, second]) => {
    const answer = deferred<Response>();
    const server = recorder(() => answer.promise);
    const getToken = createSessionTokenSource({ url: SESSION_URL, fetch: server.fetch });
    const both = Promise.all([getToken(first), getToken(second)]);
    answer.resolve(session('shared'));
    await expect(both).resolves.toEqual(['shared', 'shared']);
    expect(server.sent).toHaveLength(1);
  });

  it('does not hand out the cached token while a refresh is replacing it', async () => {
    const answer = deferred<Response>();
    const server = recorder((index) => (index === 0 ? session('old') : answer.promise));
    const getToken = createSessionTokenSource({ url: SESSION_URL, fetch: server.fetch });
    await getToken();
    const refreshed = getToken({ refresh: true });
    const meanwhile = getToken();
    answer.resolve(session('new'));
    await expect(Promise.all([refreshed, meanwhile])).resolves.toEqual(['new', 'new']);
    expect(server.sent).toHaveLength(2);
  });

  it('forgets the old token when a refresh fails', async () => {
    const server = recorder((index) => (index === 1 ? refusal(503) : session(`t${index + 1}`)));
    const getToken = createSessionTokenSource({ url: SESSION_URL, fetch: server.fetch });
    await getToken();
    await expect(getToken({ refresh: true })).rejects.toBeInstanceOf(SessionTokenError);
    // t1 was rejected by the server, which is why a refresh was asked for.
    await expect(getToken()).resolves.toBe('t3');
  });

  describe('failures', () => {
    /** A source whose first request is answered by `first` and later ones succeed. */
    function failingOnce(first: () => Response | Promise<Response>) {
      const server = recorder((index) => (index === 0 ? first() : session('recovered')));
      return createSessionTokenSource({ url: SESSION_URL, fetch: server.fetch });
    }

    it('rejects with network when the request fails, and retries on the next call', async () => {
      const getToken = failingOnce(() => Promise.reject(new TypeError('Failed to fetch')));
      const error = await rejection(getToken());
      expect(error).toBeInstanceOf(SessionTokenError);
      expect(error).toBeInstanceOf(Error);
      expect(error).toMatchObject({ name: 'SessionTokenError', code: 'network' });
      expect((error as SessionTokenError).status).toBeUndefined();
      await expect(getToken()).resolves.toBe('recovered');
    });

    it.each([403, 429, 500, 503])('rejects with http and status %d, and retries on the next call', async (status) => {
      const getToken = failingOnce(() => refusal(status, 'This origin is not allowed to use the chat.'));
      const error = await rejection(getToken());
      expect(error).toBeInstanceOf(SessionTokenError);
      expect(error).toMatchObject({ code: 'http', status });
      await expect(getToken()).resolves.toBe('recovered');
    });

    it.each([
      ['a body that is not JSON', () => new Response('<html>secret-token</html>')],
      ['a body that is null', () => Response.json(null)],
      ['no token', () => Response.json({ expiresInSeconds: TTL })],
      ['an empty token', () => session('')],
      ['a token that is not a string', () => session(42)],
      ['no expiry', () => Response.json({ token: 'secret-token' })],
      ['an expiry of 0', () => session('secret-token', 0)],
      ['a negative expiry', () => session('secret-token', -1)],
      ['an expiry that is not a number', () => session('secret-token', '900')],
    ])('rejects with bad_response for %s, and retries on the next call', async (_name, answer) => {
      const getToken = failingOnce(answer);
      const error = await rejection(getToken());
      expect(error).toBeInstanceOf(SessionTokenError);
      expect(error).toMatchObject({ code: 'bad_response' });
      const { message } = error as SessionTokenError;
      expect(`${message} ${JSON.stringify(error)} ${logged}`).not.toContain('secret-token');
      await expect(getToken()).resolves.toBe('recovered');
    });

    it('rejects every caller that shared the failed request', async () => {
      const server = recorder(() => refusal(500));
      const getToken = createSessionTokenSource({ url: SESSION_URL, fetch: server.fetch });
      const results = await Promise.allSettled([getToken(), getToken()]);
      for (const result of results) {
        expect(result.status).toBe('rejected');
        expect((result as PromiseRejectedResult).reason).toMatchObject({ code: 'http', status: 500 });
      }
      expect(server.sent).toHaveLength(1);
    });
  });
});

describe('SessionTokenError', () => {
  it('carries the code, the message and the status', () => {
    const error = new SessionTokenError('http', 'refused', { status: 429 });
    expect(error).toMatchObject({ name: 'SessionTokenError', code: 'http', message: 'refused', status: 429 });
  });
});

describe('createAuthorizedFetch', () => {
  /** A token getter that answers t1, then t2 on the first refresh, and so on. */
  function tokens() {
    let issued = 1;
    return vi.fn<GetSessionToken>(async (options) => {
      if (options?.refresh) issued++;
      return `t${issued}`;
    });
  }

  /** An authorized fetch over a chat endpoint answering `statuses` in turn, then 200. */
  function chat(...statuses: number[]) {
    const server = recorder((index) => new Response(`reply ${index}`, { status: statuses[index] ?? 200 }));
    const getToken = tokens();
    return { ...server, getToken, send: createAuthorizedFetch(getToken, server.fetch) };
  }

  /** The request the chat client makes. */
  const post = (): RequestInit => ({
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: '{"n":1}',
  });

  it('sets the bearer token and keeps the rest of the request', async () => {
    const c = chat();
    const controller = new AbortController();
    const response = await c.send(CHAT_URL, { ...post(), signal: controller.signal, credentials: 'same-origin' });
    await expect(response.text()).resolves.toBe('reply 0');
    const { request, init, url } = c.sent[0];
    expect(url).toBe(CHAT_URL);
    expect(request.method).toBe('POST');
    expect(request.headers.get('authorization')).toBe('Bearer t1');
    expect(request.headers.get('content-type')).toBe('application/json');
    expect(init?.body).toBe('{"n":1}');
    expect(init?.signal).toBe(controller.signal);
    expect(init?.credentials).toBe('same-origin');
  });

  it('works without an init', async () => {
    const c = chat();
    await c.send(CHAT_URL);
    expect(c.sent[0].request.headers.get('authorization')).toBe('Bearer t1');
  });

  it.each<[string, () => HeadersInit]>([
    ['an object', () => ({ 'x-caller': 'yes', authorization: 'Bearer caller' })],
    ['a Headers instance', () => new Headers({ 'x-caller': 'yes', Authorization: 'Bearer caller' })],
    [
      'a list of pairs',
      () => [
        ['x-caller', 'yes'],
        ['AUTHORIZATION', 'Bearer caller'],
      ],
    ],
  ])('keeps caller headers given as %s and replaces their Authorization', async (_name, headers) => {
    const c = chat();
    await c.send(CHAT_URL, { headers: headers() });
    expect(c.sent[0].request.headers.get('x-caller')).toBe('yes');
    expect(c.sent[0].request.headers.get('authorization')).toBe('Bearer t1');
  });

  it("does not change the caller's init or headers", async () => {
    const c = chat(401);
    const headers = new Headers({ 'x-caller': 'yes' });
    const init: RequestInit = { method: 'POST', headers, body: 'b' };
    await c.send(CHAT_URL, init);
    expect(init.headers).toBe(headers);
    const kept: string[][] = [];
    headers.forEach((value, name) => kept.push([name, value]));
    expect(kept).toEqual([['x-caller', 'yes']]);
  });

  it('asks for a new token after a 401 and sends the same request once more', async () => {
    const c = chat(401, 200);
    const response = await c.send(CHAT_URL, post());
    expect(response.status).toBe(200);
    await expect(response.text()).resolves.toBe('reply 1');
    expect(c.getToken.mock.calls.at(-1)).toEqual([{ refresh: true }]);
    expect(c.getToken).toHaveBeenCalledTimes(2);
    expect(c.sent.map((s) => s.request.headers.get('authorization'))).toEqual(['Bearer t1', 'Bearer t2']);
    expect(c.sent.map((s) => s.url)).toEqual([CHAT_URL, CHAT_URL]);
    expect(c.sent.map((s) => s.request.method)).toEqual(['POST', 'POST']);
    expect(c.sent.map((s) => s.init?.body)).toEqual(['{"n":1}', '{"n":1}']);
    expect(c.sent[1].request.headers.get('content-type')).toBe('application/json');
  });

  it('returns a second 401 without retrying again', async () => {
    const c = chat(401, 401, 401);
    const response = await c.send(CHAT_URL, post());
    expect(response.status).toBe(401);
    await expect(response.text()).resolves.toBe('reply 1');
    expect(c.sent).toHaveLength(2);
    expect(c.getToken).toHaveBeenCalledTimes(2);
  });

  it.each([200, 400, 403, 429, 500, 503])('passes a %d through without retrying', async (status) => {
    const c = chat(status);
    const response = await c.send(CHAT_URL, post());
    expect(response.status).toBe(status);
    await expect(response.text()).resolves.toBe('reply 0');
    expect(c.sent).toHaveLength(1);
    expect(c.getToken).toHaveBeenCalledTimes(1);
  });

  it('resends the headers and body of a Request input', async () => {
    const bodies: string[] = [];
    const authorizations: Array<string | null> = [];
    /** A chat endpoint that checks each request it gets and rejects the first token. */
    const base: typeof fetch = async (input, init) => {
      const request = new Request(input, init);
      authorizations.push(request.headers.get('authorization'));
      expect(request.headers.get('x-caller')).toBe('yes');
      bodies.push(await request.text());
      return new Response(null, { status: bodies.length === 1 ? 401 : 200 });
    };
    const request = new Request(CHAT_URL, { method: 'POST', headers: { 'x-caller': 'yes' }, body: 'payload' });
    await expect(createAuthorizedFetch(tokens(), base)(request)).resolves.toMatchObject({ status: 200 });
    expect(bodies).toEqual(['payload', 'payload']);
    expect(authorizations).toEqual(['Bearer t1', 'Bearer t2']);
  });

  it('passes a network error through untouched, without retrying', async () => {
    const failure = new TypeError('Failed to fetch');
    const base = vi.fn<typeof fetch>().mockRejectedValue(failure);
    await expect(createAuthorizedFetch(tokens(), base)(CHAT_URL, post())).rejects.toBe(failure);
    expect(base).toHaveBeenCalledTimes(1);
  });

  it('sends nothing when no token can be had', async () => {
    const failure = new SessionTokenError('http', 'refused', { status: 403 });
    const base = vi.fn<typeof fetch>();
    await expect(createAuthorizedFetch(() => Promise.reject(failure), base)(CHAT_URL)).rejects.toBe(failure);
    expect(base).not.toHaveBeenCalled();
  });

  it('rejects with the token error when the refresh after a 401 fails', async () => {
    const failure = new SessionTokenError('network', 'offline');
    const server = recorder(() => new Response(null, { status: 401 }));
    /** Hands out a token once; the refresh fails. */
    const getToken: GetSessionToken = async (options) => {
      if (options?.refresh) throw failure;
      return 'secret-token';
    };
    await expect(createAuthorizedFetch(getToken, server.fetch)(CHAT_URL)).rejects.toBe(failure);
    expect(server.sent).toHaveLength(1);
    expect(logged).not.toContain('secret-token');
  });

  it('never logs the token', async () => {
    const server = recorder(() => new Response(null, { status: 401 }));
    await createAuthorizedFetch(async () => 'secret-token', server.fetch)(CHAT_URL);
    expect(server.sent).toHaveLength(2);
    expect(logged).not.toContain('secret-token');
  });

  it('uses the global fetch when none is given, without rebinding it', async () => {
    const receivers: unknown[] = [];
    vi.stubGlobal('fetch', async function (this: unknown) {
      receivers.push(this);
      return new Response('ok');
    });
    const response = await createAuthorizedFetch(tokens())(CHAT_URL);
    await expect(response.text()).resolves.toBe('ok');
    expect(receivers).toHaveLength(1);
    expect([undefined, globalThis]).toContain(receivers[0]);
  });

  it('works with a token source: a rejected token is replaced from the endpoint', async () => {
    let issued = 0;
    const authorizations: Array<string | null> = [];
    /** Both endpoints: the session one issues t1, t2, ..., the chat one rejects t1. */
    const server: typeof fetch = async (input, init) => {
      if (String(input) === SESSION_URL) return session(`t${++issued}`);
      const authorization = new Headers(init?.headers).get('authorization');
      authorizations.push(authorization);
      return new Response(null, { status: authorization === 'Bearer t1' ? 401 : 200 });
    };
    const send = createAuthorizedFetch(createSessionTokenSource({ url: SESSION_URL, fetch: server }), server);
    await expect(send(CHAT_URL, post())).resolves.toMatchObject({ status: 200 });
    await expect(send(CHAT_URL, post())).resolves.toMatchObject({ status: 200 });
    expect(authorizations).toEqual(['Bearer t1', 'Bearer t2', 'Bearer t2']);
    expect(issued).toBe(2);
  });
});

describe('with fetchServerSentEvents', () => {
  it('carries the token and a string body, so the retry after a 401 can resend it', async () => {
    /** The events of a run that does nothing. */
    async function* run(): AsyncGenerator<StreamChunk> {
      yield { type: 'RUN_STARTED', threadId: 'thread', runId: 'run', timestamp: 1 } as StreamChunk;
      yield { type: 'RUN_FINISHED', threadId: 'thread', runId: 'run', timestamp: 2 } as StreamChunk;
    }
    const server = recorder((index) =>
      index === 0
        ? new Response('Your session is missing or has expired.', { status: 401 })
        : toServerSentEventsResponse(run()),
    );
    const getToken = vi.fn<GetSessionToken>(async (options) => (options?.refresh ? 't2' : 't1'));
    const connection = fetchServerSentEvents(CHAT_URL, {
      fetchClient: createAuthorizedFetch(getToken, server.fetch),
    });

    const types: string[] = [];
    const messages = [{ role: 'user' as const, content: 'hello' }];
    for await (const chunk of connection.connect(messages, undefined, undefined, {
      threadId: 'thread',
      runId: 'run',
    })) {
      types.push(chunk.type);
    }

    expect(types).toEqual(['RUN_STARTED', 'RUN_FINISHED']);
    expect(server.sent.map((s) => s.request.headers.get('authorization'))).toEqual(['Bearer t1', 'Bearer t2']);
    const [first, second] = server.sent.map((s) => s.init?.body);
    expect(typeof first).toBe('string');
    expect(first).toContain('hello');
    expect(second).toBe(first);
    expect(server.sent[1].request.headers.get('content-type')).toBe('application/json');
  });
});
