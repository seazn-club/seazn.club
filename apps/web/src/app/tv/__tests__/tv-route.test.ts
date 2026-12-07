// Hall TV court screens, plan Task 7: the route `/tv/{code}` (docs/superpowers/plans/2026-12-06-hall-tv-court-screens.md Task 7; spec §5.3,
// §5.4, §6b). A TV types a code and gets a full-screen board, with no login, so the page is the door anyone can knock on. The rules
// under test come from the dispatch and the spec, never from the page:
//  (a) a court's code draws the court's board server-side (the first paint is real markup, not an empty shell), in a <main> whose
//      `lang` is the screen's locale (the org's, or `?lang=`), and carries the scoring QR ONLY while the court's switch is on and
//      the screen offers a match - the QR decodes to the page's own origin + the scoring path the poll's door hands out (pair);
//  (b) neither the code nor the scoring link is text or an attribute anywhere in the MARKUP the page draws (the code and the path are
//      props of the client shell, so the framework's own payload carries them; what the live DOM holds is the e2e spec's to read);
//  (c) a code that opens nothing (unknown, revoked, regenerated, archived) is a 404 and nothing else, and a lowercase code that would
//      be a code once uppercased is sent to its uppercase address WITHOUT looking anything up (no oracle);
//  (d) a visit over its budget still draws a screen (it recovers on its own), carrying none of the org's data;
//  (f) a competition's WALL draws too (Task 8): its courts, no QR, the sponsor strip, the locale's words, and the same 404 for a code that opens nothing;
//  (e) the page is never cached or indexed (`force-dynamic`, noindex, no referrer), its layout carries the TV face as `--font-tv` with
//      the width axis, and a code's scoring credential is a registered secret route the scrub suites sweep.
// Real Postgres required for the data scenarios (skipped without DATABASE_URL; CI runs them).
import { randomBytes } from "node:crypto";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import jsQR from "jsqr";
import sharp from "sharp";
import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import { createElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { sql } from "@/lib/db";
import { invalidateOrgEntitlements } from "@/lib/entitlements";
import { LOCALES, type Locale } from "@/lib/i18n-constants";
import { __setRateLimitCounterForTests } from "@/lib/rate-limit";
import { SEAZN_QR_LOGO_PATH, seaznQrModules } from "@/lib/seazn-qr";
import { secretRoutes, VERDICTS } from "@/lib/__tests__/_route-scan";
import { between, place, seedDay, setStatus, type Day } from "@/server/usecases/__tests__/_match-day-seed";
import { createTvLink, regenerateTvLink, revokeTvLink, setScoringQr, type TvLink } from "@/server/tv/links";
import { createSponsor } from "@/server/usecases/sponsors";
import { tvViewAnswer } from "@/server/tv/view-endpoint";
import { TV_PAGE_CODE_LIMIT } from "@/server/tv/tv-page";
import { HtmlLang } from "@/components/i18n/html-lang";
import { partOf, textOf } from "@/components/tv/designs/__tests__/_frame";
import { tvLabelsFrom, tvReplacedLabelsFrom } from "@/components/tv/core/tv-labels";

vi.stubEnv("DEVICE_LINK_KEK", randomBytes(32).toString("hex")); // a screen's scoring link is sealed; a throwaway key
vi.stubEnv("OAUTH_BASE_URL", ""); // the origin is the request's, not an override
vi.stubEnv("NEXT_PUBLIC_BASE_URL", "");

// Next's request-scoped functions: `headers()` is whatever the visitor sent, `notFound` and `redirect` throw (as Next's do).
const request = vi.hoisted(() => ({ headers: new Headers() }));
class NotFound extends Error {}
class Redirected extends Error {
  constructor(readonly to: string) {
    super(`redirect to ${to}`);
  }
}
vi.mock("next/headers", () => ({ headers: async () => request.headers, cookies: async () => ({ get: () => undefined }) }));
vi.mock("next/navigation", () => ({
  usePathname: () => "/tv/K7M2QX9P",
  notFound: () => {
    throw new NotFound("NEXT_NOT_FOUND");
  },
  redirect: (to: string) => {
    throw new Redirected(to);
  },
}));
// The TV face: the options the layout asks for are recorded; the class it hands back is a sentinel.
const fontCalls = vi.hoisted(() => ({ options: [] as Record<string, unknown>[] }));
vi.mock("next/font/google", () => ({
  Archivo: (options: Record<string, unknown>) => {
    fontCalls.options.push(options);
    return { variable: "font-tv-sentinel", className: "font-tv-class" };
  },
}));
vi.mock("@/server/logger", () => {
  const rec = () => () => {};
  const log: Record<string, unknown> = { info: rec(), warn: rec(), error: rec(), debug: rec(), trace: rec(), fatal: rec() };
  log.child = () => log;
  return { log };
});
vi.mock("@/lib/posthog-server", async (orig) => ({ ...(await orig<typeof import("@/lib/posthog-server")>()), captureServer: vi.fn() }));
const cache = vi.hoisted(() => ({ configured: false }));
vi.mock("@/lib/cache", async (orig) => ({ ...(await orig<typeof import("@/lib/cache")>()), cacheEnabled: () => cache.configured }));

import TvPage, { dynamic, metadata } from "../[code]/page";
import TvLayout from "../layout";
import TvNotFound from "../not-found";

const HAS_DB = !!process.env.DATABASE_URL;
const ORIGIN = "https://tv.example.test";
const DICT_DIR = resolve(__dirname, "../../../dictionaries");
const FILES = Object.fromEntries(LOCALES.map((l) => [l, JSON.parse(readFileSync(resolve(DICT_DIR, l, "public.json"), "utf8")) as Record<string, string>])) as Record<Locale, Record<string, string>>;
const LOGO = `data:image/png;base64,${readFileSync(resolve(__dirname, "../../../../public", `.${SEAZN_QR_LOGO_PATH}`)).toString("base64")}`;

const buckets = new Map<string, number>();
let ipSeq = 0;
/** A visitor of its own per test (its address and the origin it reached the site by), so no test spends another's bucket. */
function visitor(over: Record<string, string> = {}): string {
  const ip = `198.51.100.${++ipSeq}`;
  request.headers = new Headers({ "x-forwarded-for": ip, "x-forwarded-host": "tv.example.test", "x-forwarded-proto": "https", ...over });
  return ip;
}
beforeEach(() => {
  cache.configured = false;
  buckets.clear();
  __setRateLimitCounterForTests(async (key) => {
    const count = (buckets.get(key) ?? 0) + 1;
    buckets.set(key, count);
    return { count, ttlMs: 41_000 };
  });
  visitor();
});
afterAll(async () => {
  __setRateLimitCounterForTests(null);
  vi.unstubAllEnvs();
  if (!HAS_DB) return;
  const g = globalThis as { _sql?: { end(): Promise<void> } };
  const client = g._sql;
  g._sql = undefined;
  await client?.end();
});

/** What a TV is sent for `/tv/{code}`: the page rendered to HTML, or the signal Next turns into a 404 or a redirect. */
async function open(code: string, lang?: string): Promise<{ html: string } | { notFound: true } | { redirect: string }> {
  try {
    const element = await TvPage({ params: Promise.resolve({ code }), searchParams: Promise.resolve(lang === undefined ? {} : { lang }) });
    return { html: renderToStaticMarkup(element as ReactNode as never) };
  } catch (err) {
    if (err instanceof NotFound) return { notFound: true };
    if (err instanceof Redirected) return { redirect: err.to };
    throw err;
  }
}
const htmlOf = async (code: string, lang?: string): Promise<string> => {
  const r = await open(code, lang);
  if (!("html" in r)) throw new Error(`expected a page, got ${JSON.stringify(r)}`);
  return r.html;
};

async function decode(svg: string, url: string): Promise<string | null> {
  const px = seaznQrModules(url) * 8;
  const { data, info } = await sharp(Buffer.from(svg.replace(`href="${SEAZN_QR_LOGO_PATH}"`, `href="${LOGO}"`))).resize(px, px).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  return jsQR(new Uint8ClampedArray(data.buffer, data.byteOffset, data.length), info.width, info.height)?.data ?? null;
}
const qrOf = (html: string): string | null => {
  const slot = partOf(html, "tv-qr-symbol");
  return slot === null ? null : (/<svg[\s\S]*<\/svg>/.exec(slot)?.[0] ?? null);
};

interface Rig {
  day: Day;
  fixtureId: string;
  link: TvLink;
}
async function rig(opts: { scoringQr?: boolean } = {}): Promise<Rig> {
  const day = await seedDay();
  await sql`update divisions set status = 'scheduled' where competition_id = ${day.comp.id} and status = 'setup'`;
  const [p1, p2] = day.comp.pairs;
  const f1 = between(day.comp, p1!, p2!);
  await place(day, f1.id, 0, day.courts.c1);
  await setStatus(f1.id, "in_play");
  const link = await createTvLink(day.auth, { kind: "court", competitionId: day.comp.id, courtId: day.courts.c1, scoringQr: opts.scoringQr ?? false });
  return { day, fixtureId: f1.id, link };
}

describe.skipIf(!HAS_DB)("/tv/{code}: a court's board (a)", () => {
  it("draws the court's board in the HTML a TV is sent, in a <main> in the org's language, with no QR while the switch is off", async () => {
    const r = await rig({ scoringQr: false });
    const html = await htmlOf(r.link.code);
    expect(html).toMatch(/<main[^>]*\blang="en"/);
    expect(html).toContain('data-testid="tv-screen"');
    expect(partOf(html, "tv-board"), "the sport's board").toContain('data-state="live"');
    expect(textOf(html), "the court's name").toContain("Court 1");
    expect(qrOf(html), "the switch is off").toBeNull();
  });

  it("with the switch on, the QR decodes to the page's OWN origin + the scoring path the poll's door hands out; turned off again, it is gone (a second call, after a change)", async () => {
    const r = await rig({ scoringQr: true });
    const poll = await tvViewAnswer(new Request("http://localhost:3000/x", { headers: { "x-forwarded-for": "203.0.113.250" } }), r.link.code);
    expect(poll.scoring, "premise: the poll's door hands a path while the switch is on").not.toBeNull();
    const svg = qrOf(await htmlOf(r.link.code));
    expect(svg, "a QR is drawn").not.toBeNull();
    expect(await decode(svg!, `${ORIGIN}${poll.scoring!.path}`)).toBe(`${ORIGIN}${poll.scoring!.path}`);

    await setScoringQr(r.day.auth, r.link.id, false);
    expect(qrOf(await htmlOf(r.link.code)), "the organiser turned it off").toBeNull();
  });

  it("neither the code nor the scoring link is text or an attribute anywhere in the markup (b), while a QR IS drawn", async () => {
    const r = await rig({ scoringQr: true });
    const poll = await tvViewAnswer(new Request("http://localhost:3000/x", { headers: { "x-forwarded-for": "203.0.113.251" } }), r.link.code);
    const html = await htmlOf(r.link.code);
    expect(qrOf(html), "premise: a QR is there, so a leak would have somewhere to be").not.toBeNull();
    for (const secret of [r.link.code, poll.scoring!.path, "dl_", ORIGIN, r.fixtureId]) expect(html, secret).not.toContain(secret);
  });

  it("the org's language and `?lang=` set the screen's: <main lang> and the words come from that locale's own dictionary", async () => {
    const r = await rig();
    let checked = 0;
    for (const [orgLocale, lang, want] of [["es", undefined, "es"], ["fr", undefined, "fr"], ["nl", undefined, "nl"], ["en", "es", "es"], ["es", "nl", "nl"], ["es", "klingon", "es"]] as const) {
      await sql`update organizations set default_locale = ${orgLocale} where id = ${r.day.orgId}`;
      visitor();
      const html = await htmlOf(r.link.code, lang);
      expect(html, `org ${orgLocale}, ?lang=${String(lang)}`).toMatch(new RegExp(`<main[^>]*\\blang="${want}"`));
      expect(textOf(html), `${want}: that locale's own Live word`).toContain(FILES[want]["overlay.header.live"]);
      checked++;
    }
    expect(checked, "anti-vacuity: six cases").toBe(6);
  });
});

describe.skipIf(!HAS_DB)("/tv/{code}: what the shell is handed", () => {
  /** The two elements the page returned, before they are drawn: the document-language setter and the client shell. */
  async function pageParts(code: string, lang?: string): Promise<{ htmlLang: { type: unknown; props: Record<string, unknown> }; shell: Record<string, unknown> }> {
    const element = (await TvPage({ params: Promise.resolve({ code }), searchParams: Promise.resolve(lang === undefined ? {} : { lang }) })) as {
      props: { children: { type: unknown; props: Record<string, unknown> }[] };
    };
    return { htmlLang: element.props.children[0]!, shell: element.props.children[1]!.props };
  }
  /** The props the page hands the client shell. */
  const shellProps = async (code: string): Promise<Record<string, unknown>> => (await pageParts(code)).shell;

  it("the DOCUMENT's language (`<html lang>`, written by HtmlLang, which draws nothing) is the screen's locale in every case, never a pinned one", async () => {
    const r = await rig();
    let checked = 0;
    for (const [orgLocale, lang, want] of [["es", undefined, "es"], ["fr", undefined, "fr"], ["nl", undefined, "nl"], ["en", "es", "es"], ["es", "nl", "nl"], ["es", "klingon", "es"], ["en", undefined, "en"]] as const) {
      await sql`update organizations set default_locale = ${orgLocale} where id = ${r.day.orgId}`;
      visitor();
      const { htmlLang, shell } = await pageParts(r.link.code, lang);
      expect(htmlLang.type, "the setter is on the page").toBe(HtmlLang);
      expect(htmlLang.props["lang"], `org ${orgLocale}, ?lang=${String(lang)}`).toBe(want);
      expect(shell["locale"], "and it is the shell's own locale").toBe(want);
      checked++;
    }
    expect(checked, "anti-vacuity: seven cases, three of them not English and not the default").toBe(7);
  });

  it("a screen over its budget sets the document's language from what the visitor ASKED for, English when nothing was", async () => {
    const r = await rig();
    for (const lang of [undefined, "nl"] as const) {
      const ip = visitor();
      for (let i = 0; i < TV_PAGE_CODE_LIMIT.max; i++) await pageParts(r.link.code, lang);
      expect(buckets.get(`rl:tvpage:code:${ip}:${r.link.code}`), "premise: the budget is spent").toBe(TV_PAGE_CODE_LIMIT.max);
      const { htmlLang, shell } = await pageParts(r.link.code, lang);
      expect(htmlLang.props["lang"], `over budget, ?lang=${String(lang)}`).toBe(lang ?? "en");
      expect((shell["init"] as { view: { state: string } }).view.state, "premise: it IS the throttled screen").toBe("unavailable");
    }
  });

  it("the org's `realtime` reaches the shell as the org has it, on BOTH polarities, and a screen over its budget polls (never push)", async () => {
    const r = await rig();
    let checked = 0;
    for (const on of [true, false, true]) {
      await sql`
        insert into org_entitlement_overrides (org_id, feature_key, bool_value) values (${r.day.orgId}, 'realtime', ${on})
        on conflict (org_id, feature_key) do update set bool_value = ${on}, int_value = null`;
      await invalidateOrgEntitlements(r.day.orgId);
      visitor();
      expect((await shellProps(r.link.code))["realtime"], `override ${on}`).toBe(on);
      checked++;
    }
    expect(checked, "anti-vacuity: three reads, both polarities").toBe(3);
    // Over the budget: no org was read, so there is no push to ask for, whatever the org has.
    const ip = visitor();
    for (let i = 0; i < TV_PAGE_CODE_LIMIT.max; i++) await shellProps(r.link.code);
    expect(buckets.get(`rl:tvpage:code:${ip}:${r.link.code}`)).toBe(TV_PAGE_CODE_LIMIT.max);
    const over = await shellProps(r.link.code);
    expect(over["realtime"], "over the budget").toBe(false);
    expect((over["init"] as { view: { state: string } }).view.state).toBe("unavailable");
    // `null`, not "absent": the shell reads `scoring === null` as "no QR", and `undefined` would reach `scoring.path` (mutation R12).
    expect((over["init"] as { scoring: unknown }).scoring, "a throttled screen has no scoring link").toBeNull();
  });
});

describe.skipIf(!HAS_DB)("/tv/{code}: a code that opens nothing (c)", () => {
  it("unknown, malformed, revoked, replaced and archived are all the same 404 (the code is a credential, nothing tells them apart)", async () => {
    const r = await rig({ scoringQr: true });
    const replaced = await rig();
    const next = await regenerateTvLink(replaced.day.auth, replaced.link.id);
    const archived = await rig();
    await sql`update courts set archived_at = now() where id = ${archived.day.courts.c1}`;
    const cases: [string, string][] = [
      ["unknown but well-formed", "ZZZZZZZZ"],
      ["too short", "ABC"],
      ["not base32", "ABCDEFG1"],
      ["junk", "../../etc"],
      ["a replaced link's old code", replaced.link.code],
      ["an archived court's code", archived.link.code],
    ];
    for (const [label, code] of cases) expect(await open(code), label).toEqual({ notFound: true });
    expect((await open(r.link.code)).hasOwnProperty("html"), "positive pair: the live code opens").toBe(true);
    expect((await open(next.code)).hasOwnProperty("html"), "positive pair: the replacement opens").toBe(true);
  });

  it("a lowercase code that is a code once uppercased goes to its uppercase address, `?lang=` kept only when it names a shipped locale, and looks NOTHING up (no oracle)", async () => {
    const r = await rig();
    expect(await open(r.link.code.toLowerCase())).toEqual({ redirect: `/tv/${r.link.code}` });
    expect(await open(r.link.code.toLowerCase(), "nl")).toEqual({ redirect: `/tv/${r.link.code}?lang=nl` });
    expect(await open(r.link.code.toLowerCase(), "klingon"), "an unshipped lang is not carried").toEqual({ redirect: `/tv/${r.link.code}` });
    // A made-up code redirects exactly the same: the redirect says nothing about whether the code exists.
    expect(await open("zzzzzzzz")).toEqual({ redirect: "/tv/ZZZZZZZZ" });
    expect(buckets.size, "no bucket was spent: nothing was looked up").toBe(0);
    // Lowercase that is NOT code-shaped even uppercased has nothing to redirect to.
    expect(await open("abc")).toEqual({ notFound: true });
    expect(await open("abcdefg1")).toEqual({ notFound: true });
  });
});

describe.skipIf(!HAS_DB)("/tv/{code}: a competition's wall (Task 8)", () => {
  async function wallRig(opts: { scoringQr?: boolean } = {}) {
    const r = await rig(opts);
    const wall = await createTvLink(r.day.auth, { kind: "wall", competitionId: r.day.comp.id });
    return { ...r, wall };
  }

  it("a wall's code draws the WALL in the HTML a TV is sent (its courts and its competition, in a <main> in the org's language), never a court's board and never a QR even beside a court link whose switch is on", async () => {
    const r = await wallRig({ scoringQr: true });
    const html = await htmlOf(r.wall.code);
    expect(html).toMatch(/<main[^>]*\blang="en"/);
    expect(html).toContain('data-testid="tv-screen"');
    expect(partOf(html, "tv-wall-grid"), "the wall's grid").not.toBeNull();
    expect(textOf(partOf(html, "tv-wall-title")!), "the competition").toBe(r.day.comp.name);
    expect(textOf(partOf(html, "tv-cell-name")!), "the court's cell").toBe("Court 1");
    expect(html.includes('data-testid="tv-board"'), "a wall is not a board").toBe(false);
    expect(qrOf(html), "a wall draws no QR").toBeNull();
    expect(html.includes("tv-qr"), "and no QR slot").toBe(false);
    // the pair: the court link beside it, with its switch on, draws one (so the probe can see a QR on this page)
    expect(qrOf(await htmlOf(r.link.code)), "the court's own link does").not.toBeNull();
  });

  /** The two elements the wall's page returned, before they are drawn: the document-language setter and the client shell's props. */
  async function wallParts(code: string, lang?: string): Promise<{ htmlLang: { type: unknown; props: Record<string, unknown> }; shell: Record<string, unknown> }> {
    const element = (await TvPage({ params: Promise.resolve({ code }), searchParams: Promise.resolve(lang === undefined ? {} : { lang }) })) as {
      props: { children: { type: unknown; props: Record<string, unknown> }[] };
    };
    return { htmlLang: element.props.children[0]!, shell: element.props.children[1]!.props };
  }

  it("the DOCUMENT's language (`<html lang>`, written by HtmlLang, which draws nothing) is the wall's locale in every case, never a pinned one", async () => {
    const r = await wallRig();
    let checked = 0;
    for (const [orgLocale, lang, want] of [
      ["es", undefined, "es"],
      ["fr", undefined, "fr"],
      ["en", "nl", "nl"],
      ["es", "klingon", "es"],
      ["en", undefined, "en"],
    ] as const) {
      await sql`update organizations set default_locale = ${orgLocale} where id = ${r.day.orgId}`;
      visitor();
      const { htmlLang, shell } = await wallParts(r.wall.code, lang);
      expect(htmlLang.type, "the setter is on the wall's page").toBe(HtmlLang);
      expect(htmlLang.props["lang"], `org ${orgLocale}, ?lang=${String(lang)}`).toBe(want);
      expect(shell["locale"], "and it is the shell's own locale").toBe(want);
      checked++;
    }
    expect(checked, "anti-vacuity: five cases, three of them not English").toBe(5);
  });

  it("the org's `realtime` reaches the wall's shell as the org has it, on BOTH polarities", async () => {
    const r = await wallRig();
    let checked = 0;
    for (const on of [true, false, true]) {
      await sql`
        insert into org_entitlement_overrides (org_id, feature_key, bool_value) values (${r.day.orgId}, 'realtime', ${on})
        on conflict (org_id, feature_key) do update set bool_value = ${on}, int_value = null`;
      await invalidateOrgEntitlements(r.day.orgId);
      visitor();
      expect((await wallParts(r.wall.code)).shell["realtime"], `override ${on}`).toBe(on);
      checked++;
    }
    expect(checked, "anti-vacuity: three reads, both polarities").toBe(3);
  });

  it("neither the wall's code nor any scoring path is text or an attribute anywhere in the markup", async () => {
    const r = await wallRig({ scoringQr: true });
    const poll = await tvViewAnswer(new Request("http://localhost:3000/x", { headers: { "x-forwarded-for": "203.0.113.249" } }), r.link.code);
    const html = await htmlOf(r.wall.code);
    expect(html, "premise: a wall is drawn, so a leak would have somewhere to be").toContain('data-testid="tv-wall-grid"');
    for (const secret of [r.wall.code, r.link.code, poll.scoring!.path, "dl_", ORIGIN, r.fixtureId]) expect(html, secret).not.toContain(secret);
  });

  it("the org's language and `?lang=` set the wall's: <main lang> and the cells' own words come from that locale's dictionary", async () => {
    const r = await wallRig();
    let checked = 0;
    for (const [orgLocale, lang, want] of [
      ["es", undefined, "es"],
      ["fr", undefined, "fr"],
      ["en", "nl", "nl"],
      ["es", "klingon", "es"],
    ] as const) {
      await sql`update organizations set default_locale = ${orgLocale} where id = ${r.day.orgId}`;
      visitor();
      const html = await htmlOf(r.wall.code, lang);
      expect(html, `org ${orgLocale}, ?lang=${String(lang)}`).toMatch(new RegExp(`<main[^>]*\\blang="${want}"`));
      expect(textOf(html), `${want}: that locale's own Live word`).toContain(FILES[want]["overlay.header.live"]);
      checked++;
    }
    expect(checked, "anti-vacuity: four cases").toBe(4);
  });

  it("a wall with no court placed says so in the locale's own wall words (an empty wall is a screen, not a 404)", async () => {
    const r = await wallRig();
    await sql`update fixtures set court_id = null where division_id in (select id from divisions where competition_id = ${r.day.comp.id})`;
    await sql`update organizations set default_locale = 'nl' where id = ${r.day.orgId}`;
    const html = await htmlOf(r.wall.code);
    const message = partOf(html, "tv-wall-message")!;
    expect(message, "premise: the empty wall's message").toContain('data-kind="empty"');
    expect(textOf(message)).toBe(`${FILES.nl["tv.wallEmptyTitle"]} ${FILES.nl["tv.wallEmptyBody"]}`);
    expect(html.includes('data-testid="tv-wall-grid"')).toBe(false);
  });

  it("the sponsor reaches the page through the real producer: a title sponsor is on the wall's strip and on the court's, and a competition without one has neither (the pair)", async () => {
    const r = await wallRig();
    expect(html0(await htmlOf(r.wall.code)).strip, "no sponsor yet: no wall strip").toBeNull();
    expect(html0(await htmlOf(r.link.code)).strip, "no sponsor yet: no court strip").toBeNull();
    await createSponsor(r.day.auth, { name: "Northfield Sports", tier: "title", status: "active" });
    const wall = html0(await htmlOf(r.wall.code));
    const court = html0(await htmlOf(r.link.code));
    expect(wall.strip, "the wall's strip").toContain("Northfield Sports");
    expect(court.strip, "the court's strip").toContain("Northfield Sports");
    expect(wall.strip).toBe(court.strip);
  });

  it("a code that opens nothing is a 404 for a wall exactly as for a court: a revoked wall, a regenerated one's old code, an archived competition's wall (and the new code opens: positive pair)", async () => {
    const a = await wallRig();
    await revokeTvLink(a.day.auth, a.wall.id);
    expect(await open(a.wall.code), "revoked").toEqual({ notFound: true });
    const b = await wallRig();
    const next = await regenerateTvLink(b.day.auth, b.wall.id);
    expect(await open(b.wall.code), "the old code").toEqual({ notFound: true });
    expect((await open(next.code)).hasOwnProperty("html"), "positive pair: the new code opens").toBe(true);
    const c = await wallRig();
    await sql`update competitions set status = 'archived' where id = ${c.day.comp.id}`;
    expect(await open(c.wall.code), "an archived competition's wall").toEqual({ notFound: true });
    expect(await open(c.link.code), "and its court").toEqual({ notFound: true });
  });

  it("a lowercase wall code goes to its uppercase address and looks NOTHING up, as a court's does", async () => {
    const r = await wallRig();
    expect(await open(r.wall.code.toLowerCase())).toEqual({ redirect: `/tv/${r.wall.code}` });
    expect(buckets.size, "no bucket was spent: nothing was looked up").toBe(0);
  });

  it("a wall visit over its budget still draws a screen with none of the org's data (the neutral screen, whose shell reloads once it knows what it is), and the next minute draws the wall (the pair)", async () => {
    const r = await wallRig();
    visitor();
    for (let i = 0; i < TV_PAGE_CODE_LIMIT.max; i++) await htmlOf(r.wall.code);
    const over = await htmlOf(r.wall.code);
    expect(over, "a screen, not a 404").toContain('data-testid="tv-stage"');
    expect(partOf(over, "tv-board")).toContain('data-state="unavailable"');
    expect(textOf(over), "none of the competition's data").not.toContain(r.day.comp.name);
    buckets.clear();
    expect(await htmlOf(r.wall.code)).toContain('data-testid="tv-wall-grid"');
  });
});

/** The strip of a page's markup (its text), or null. */
function html0(html: string): { strip: string | null } {
  const strip = partOf(html, "tv-strip");
  return { strip: strip === null ? null : textOf(strip) };
}

describe.skipIf(!HAS_DB)("/tv/{code}: a visit over its budget (d)", () => {
  it("still draws a screen, carrying none of the org's data, and the same visitor's next minute is served", async () => {
    const r = await rig();
    const ip = visitor();
    for (let i = 0; i < TV_PAGE_CODE_LIMIT.max; i++) await htmlOf(r.link.code);
    const over = await htmlOf(r.link.code);
    expect(over).toMatch(/<main[^>]*\blang="en"/);
    expect(over, "a screen, not a 404").toContain('data-testid="tv-stage"');
    expect(partOf(over, "tv-board")).toContain('data-state="unavailable"');
    expect(textOf(over), "none of the court's data").not.toContain("Court 1");
    expect(textOf(over)).toContain(tvLabelsFrom(FILES.en).unavailableTitle);
    expect(buckets.get(`rl:tvpage:code:${ip}:${r.link.code}`)).toBe(TV_PAGE_CODE_LIMIT.max + 1);
    // The window passes (the counter resets): the board is back.
    buckets.clear();
    expect(partOf(await htmlOf(r.link.code), "tv-board")).toContain('data-state="live"');
  });
});

describe("/tv: how the page is served and found (e)", () => {
  it("is dynamic, never indexed, and sends no referrer", () => {
    expect(dynamic).toBe("force-dynamic");
    expect(metadata.robots).toMatchObject({ index: false, follow: false });
    expect(metadata.referrer).toBe("no-referrer");
  });

  it("its layout hands the TV face to everything under it as --font-tv, with the width axis, and renders its children", () => {
    const html = renderToStaticMarkup(createElement(TvLayout, null, createElement("p", { id: "kid" }, "x")));
    expect(fontCalls.options.length, "anti-vacuity: the layout asked for a face").toBeGreaterThan(0);
    expect(fontCalls.options.at(-1)).toMatchObject({ variable: "--font-tv", axes: ["wdth"] });
    expect(html).toContain("font-tv-sentinel");
    expect(html).toContain('id="kid"');
  });

  it("its 404 is a neutral screen in English: a <main>, the board's unavailable words, and no org data or chrome", async () => {
    const html = renderToStaticMarkup((await TvNotFound()) as never);
    expect(html).toMatch(/<main[^>]*\blang="en"/);
    expect(partOf(html, "tv-board")).toContain('data-state="unavailable"');
    expect(textOf(html)).toContain(tvLabelsFrom(FILES.en).unavailableTitle);
    expect(textOf(html), "the plain words, not the replaced ones").not.toContain(tvReplacedLabelsFrom(FILES.en).unavailableTitle);
    expect(html).not.toContain("tv-kiosk");
    expect(html, "no QR, no live feed").not.toContain("tv-qr");
  });

  it("the page's code is a registered secret route with the credential's verdict (the scrub suites sweep it)", () => {
    const keys = secretRoutes().map((r) => r.key);
    expect(keys, "anti-vacuity: the sweep sees the TV page").toContain("tv/[code]");
    expect(VERDICTS["tv/[code]"]).toBe(true);
  });
});
