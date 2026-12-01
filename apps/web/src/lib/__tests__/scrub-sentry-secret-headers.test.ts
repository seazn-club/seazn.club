// Sponsor airtime T5 review G1 (security, pre-existing): with `sendDefaultPii` off, @sentry/core 10.62 still copies the request's
// COOKIE header and its parsed cookies onto every event (`requestdata.js`: `include.cookies = dataCollection.cookies !== false`,
// and with PII off that option is a deny-list OBJECT), and the request headers whole — so the session cookie (an account
// takeover for anyone who can read Sentry) and the cron secret left in clear. This drives the REAL SDK pipeline: a
// ServerRuntimeClient with the RequestData integration, the request attached as @sentry/nextjs attaches it (the scope's
// `normalizedRequest`), the root span's header attributes from the SDK's own `httpHeadersToSpanAttributes` with the client's
// own data-collection options, the production hooks, and a transport that keeps the serialised envelope. Then the envelope is
// searched for the secret.
//
// THE HEADERS are typed here from the code that reads or sends them, never read from the scrubber:
//   cookie         every signed-in request: `seazn_session` (lib/auth.ts), and the OAuth state and PKCE verifier (lib/oauth.ts)
//   set-cookie     the response header those cookies are set with (one of the SDK's request shapes may carry it)
//   x-cron-secret  api/cron/*, api/internal/revalidate, api/funnel/remind read it; lib/peer-revalidate.ts sends it
//   x-api-key      lib/revshare.ts sends it to the revshare API
// (authorization, the origin stamp and the five webhook signatures have their own suites.)
// THE CONTROL: the same pipeline with an identity hook finds every secret (the probe has teeth), and a harmless header
// (`accept-language`) and the cookies' NAMES survive the production hooks.
import { createRequire } from "node:module";
import type { Event } from "@sentry/nextjs";
import { describe, expect, it } from "vitest";
import { scrubSentryEvent } from "../scrub-score-url";
import { sentryBeforeSendTransaction } from "../sentry-transactions";
import { stripDbEcho } from "../strip-db-echo";

type Headers = Record<string, string>;
type Transport = { send(envelope: unknown): Promise<unknown>; flush(timeout?: number): Promise<boolean> };
interface Client {
  init(): void;
  flush(timeout?: number): Promise<boolean>;
  getDataCollectionOptions(): unknown;
  captureException(e: unknown, hint: object, scope: Scope): string;
  captureEvent(e: Event, hint: object, scope: Scope): string;
}
interface Scope {
  setClient(c: Client): void;
  setSDKProcessingMetadata(m: Record<string, unknown>): void;
}

const fromNextjs = createRequire(createRequire(import.meta.url).resolve("@sentry/nextjs"));
const core = fromNextjs("@sentry/core") as {
  ServerRuntimeClient: new (options: Record<string, unknown>) => Client;
  Scope: new () => Scope;
  requestDataIntegration(): unknown;
  createTransport(options: unknown, makeRequest: (req: { body: string | Uint8Array }) => Promise<{ statusCode: number }>): Transport;
  createStackParser(...parsers: unknown[]): unknown;
  nodeStackLineParser(): unknown;
  httpHeadersToSpanAttributes(headers: Headers, dataCollection: unknown): Record<string, string>;
};

const DSN = "https://0123456789abcdef0123456789abcdef@o0.ingest.sentry.io/0";

/** Each secret a distinct string no URL or token rule matches, so only a header rule can hide it. */
const SESSION = "c2Vzc2lvbi1zZWNyZXQtOWY0YWUyOTY4NTYx";
const VERIFIER = "dmVyaWZpZXItc2VjcmV0LTYyZWY3ZjcwMjg0";
const SET_SESSION = "c2V0LWNvb2tpZS1zZWNyZXQtZDI5MTMwNTEz";
const CRON = "cron-secret-5d59e423f6b4ffadfa895d39";
const API_KEY = "api-key-secret-7a1c03b5e2d84f6a9c10";

/** Per header: the request headers that carry it (beside the control), and the secrets it carries. */
const CASES: { header: string; headers: Headers; secrets: string[] }[] = [
  { header: "cookie", headers: { cookie: `seazn_session=${SESSION}; seazn_lichess_oauth_verifier=${VERIFIER}; seazn_locale=en` }, secrets: [SESSION, VERIFIER] },
  { header: "set-cookie", headers: { "set-cookie": `seazn_session=${SET_SESSION}; Path=/; HttpOnly; Secure` }, secrets: [SET_SESSION] },
  { header: "x-cron-secret", headers: { "x-cron-secret": CRON }, secrets: [CRON] },
  { header: "x-api-key", headers: { "x-api-key": API_KEY }, secrets: [API_KEY] },
];
const CONTROL = { "accept-language": "en-GB" };
/** The header as a client may name it: lower case (Node, the WinterCG dict) and Title-Case. */
const titleCase = (h: string) => h.replace(/(^|-)([a-z])/g, (_m, d: string, c: string) => d + c.toUpperCase());

type Hook = (e: Event) => Event | null;
/** The production hooks, as sentry.server.config.ts composes them; `identity` is the control. */
const HOOKS: { label: string; beforeSend: Hook; beforeSendTransaction: Hook }[] = [
  { label: "production", beforeSend: (e) => stripDbEcho(scrubSentryEvent(e)), beforeSendTransaction: (e) => sentryBeforeSendTransaction(e) },
  { label: "identity (control)", beforeSend: (e) => e, beforeSendTransaction: (e) => e },
];

/** One error and one transaction for a request carrying `headers`, through a real client: the serialised envelopes. */
async function envelopesFor(headers: Headers, hooks: (typeof HOOKS)[number], sendDefaultPii = false): Promise<{ error: string; transaction: string }> {
  const sent: string[] = [];
  const transport = (options: unknown) =>
    core.createTransport(options, async (req) => {
      sent.push(typeof req.body === "string" ? req.body : new TextDecoder().decode(req.body));
      return { statusCode: 200 };
    });
  const client = new core.ServerRuntimeClient({
    dsn: DSN,
    integrations: [core.requestDataIntegration()],
    transport,
    stackParser: core.createStackParser(core.nodeStackLineParser()),
    beforeSend: hooks.beforeSend,
    beforeSendTransaction: hooks.beforeSendTransaction,
    sendDefaultPii,
  });
  client.init();
  const scope = new core.Scope();
  scope.setClient(client);
  scope.setSDKProcessingMetadata({ normalizedRequest: { url: "https://seazn.club/api/cron/stream-tick", method: "POST", headers } });
  client.captureException(new Error("the witness"), {}, scope);
  // The root span's header attributes, as @sentry/nextjs's addHeadersAsAttributes writes them with the client's own options.
  const attrs = core.httpHeadersToSpanAttributes(headers, client.getDataCollectionOptions());
  const now = Date.now() / 1000;
  client.captureEvent(
    {
      type: "transaction",
      transaction: "POST /api/cron/stream-tick",
      start_timestamp: now - 1,
      timestamp: now,
      contexts: { trace: { trace_id: "0123456789abcdef0123456789abcdef", span_id: "0123456789abcdef", data: { ...attrs } } },
      spans: [{ span_id: "1123456789abcdef", trace_id: "0123456789abcdef0123456789abcdef", start_timestamp: now - 1, timestamp: now, data: { ...attrs } }],
      breadcrumbs: [{ category: "http", type: "http", level: "info", data: { ...attrs } }],
    } as Event,
    {},
    scope,
  );
  await client.flush(2_000);
  const error = sent.find((s) => s.includes('"type":"event"'));
  const transaction = sent.find((s) => s.includes('"type":"transaction"'));
  expect(error, `${hooks.label}: the error was sent`).toBeDefined();
  expect(transaction, `${hooks.label}: the transaction was sent`).toBeDefined();
  return { error: error!, transaction: transaction! };
}
const payloadOf = (envelope: string): Event => JSON.parse(envelope.split("\n")[2]!) as Event;
const occurrences = (s: string, needle: string) => s.split(needle).length - 1;

describe("Sentry scrub: the cookie, set-cookie, x-cron-secret and x-api-key headers, through the real SDK (T5 review G1)", () => {
  it("EMPTY CASE FIRST: a request with only a harmless header is sent with it, under both hooks", async () => {
    let checked = 0;
    for (const hooks of HOOKS) {
      const { error, transaction } = await envelopesFor({ ...CONTROL }, hooks);
      for (const envelope of [error, transaction]) {
        expect(payloadOf(envelope).request?.headers, hooks.label).toEqual(CONTROL);
        checked++;
      }
    }
    expect(checked).toBe(4);
  });

  it("the control has teeth: with no scrub, the SDK sends every secret (counts reported)", async () => {
    let checked = 0;
    const found: Record<string, number> = {};
    for (const c of CASES) {
      const { error, transaction } = await envelopesFor({ ...c.headers, ...CONTROL }, HOOKS[1]!);
      for (const secret of c.secrets) {
        found[c.header] = (found[c.header] ?? 0) + occurrences(error, secret) + occurrences(transaction, secret);
        expect(occurrences(error, secret), `${c.header}: the unscrubbed error carries it`).toBeGreaterThan(0);
        expect(occurrences(transaction, secret), `${c.header}: the unscrubbed transaction carries it`).toBeGreaterThan(0);
        checked++;
      }
    }
    console.info(`G1 control: secrets in the unscrubbed envelopes ${JSON.stringify(found)}`);
    expect(checked).toBe(5);
  });

  it("each header, either case, through the production hooks: the secret is nowhere in the error or the transaction, the header stays as [redacted], the parsed cookies keep their names only, and the harmless header survives (counted)", async () => {
    let checked = 0;
    for (const c of CASES) {
      for (const name of [c.header, titleCase(c.header)]) {
        const headers = { ...Object.fromEntries(Object.entries(c.headers).map(([, v]) => [name, v])), ...CONTROL };
        const { error, transaction } = await envelopesFor(headers, HOOKS[0]!);
        for (const [kind, envelope] of [["error", error], ["transaction", transaction]] as const) {
          const where = `${name} on the ${kind}`;
          for (const secret of c.secrets) expect(occurrences(envelope, secret), `${where}: the secret is nowhere in the envelope`).toBe(0);
          const request = payloadOf(envelope).request;
          expect(request?.headers?.[name], `${where}: the header stays, its value redacted`).toBe("[redacted]");
          expect(request?.headers?.["accept-language"], `${where}: a harmless header is kept`).toBe("en-GB");
          if (c.header === "cookie") {
            // The SDK parses `headers.cookie` (lower case) into `request.cookies`; a Title-Case header it parses to nothing.
            if (name === "cookie") {
              expect(request?.cookies, `${where}: the parsed cookies keep their names, never a value`).toEqual({
                seazn_session: "[redacted]", seazn_lichess_oauth_verifier: "[redacted]", seazn_locale: "[redacted]",
              });
            }
            for (const v of Object.values(request?.cookies ?? {})) expect(v, `${where}: no cookie value survives`).toBe("[redacted]");
          }
          checked++;
        }
      }
    }
    expect(checked).toBe(CASES.length * 2 * 2);
    expect(checked).toBe(16);
  });

  it("each header's span attribute is OURS to redact, not the SDK's deny list's: the SDK writes it (as [Filtered]), and it reads [redacted] in the trace data, every span and every breadcrumb, with sendDefaultPii off and on (counted)", async () => {
    let checked = 0;
    for (const c of CASES) {
      for (const pii of [false, true]) {
        const headers = { ...c.headers, ...CONTROL };
        const sdk = payloadOf((await envelopesFor(headers, HOOKS[1]!, pii)).transaction);
        const sdkAttrs = (sdk.contexts?.trace?.data ?? {}) as Record<string, unknown>;
        const keys = Object.keys(sdkAttrs).filter((k) => k.startsWith(`http.request.header.${c.header.replace(/-/g, "_")}`));
        expect(keys.length, `PREMISE ${c.header} (pii ${pii}): the SDK writes the header's attribute`).toBeGreaterThan(0);
        const out = payloadOf((await envelopesFor(headers, HOOKS[0]!, pii)).transaction);
        const places = { trace: out.contexts?.trace?.data, span: out.spans?.[0]?.data, breadcrumb: out.breadcrumbs?.[0]?.data } as Record<string, Record<string, unknown> | undefined>;
        for (const [place, data] of Object.entries(places)) {
          for (const k of keys) expect(data?.[k], `${c.header} (pii ${pii}) ${place}: ${k}`).toBe("[redacted]");
          expect(data?.["http.request.header.accept_language"], `${c.header} (pii ${pii}) ${place}: the harmless attribute as the SDK wrote it`).toBe("en-GB");
        }
        checked++;
      }
    }
    expect(checked).toBe(CASES.length * 2);
    expect(checked).toBe(8);
  });
});
