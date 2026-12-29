// Quick match streaming, Task 3 (spec docs/superpowers/specs/2026-12-27-quick-match-streaming-design.md; approved layout option B): the camera
// card on the quick match page. No DOM here (vitest `environment: "node"`), so the card is driven through the no-DOM `renderIsland` harness
// (its own state, effects and timers) and read as the markup it draws; the browser is Task 5's walkthrough.
//
// Expected words are the brief's copy table, typed here. Which step a state leads to is quick-match-stream-view.test.ts; how the doors are
// asked is quick-match-stream-client.test.ts; the player's own behaviour is the video island's.
//
// THE HOME TOKEN IS A SCORING CREDENTIAL, and the card is handed an address that holds it: it goes to `fetch` and to the player, and
// never into what the card draws.
//
// Sport: not applicable (the card is handed names and ids).
import type { ReactElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { propsOf, renderIsland } from "@/components/__tests__/_hook-harness";
import { DictProvider } from "@/components/i18n/dict-provider";
import enPublic from "@/dictionaries/en/public.json";
import { LOCALES, type Dict } from "@/lib/i18n-constants";
import { renderSeaznQr } from "@/lib/seazn-qr";
import { SEAZN_RECORDING_SHOWN_BY_MS } from "@/components/public-site/match-centre/seazn-video-hold";
import { seaznVideoLabels } from "@/components/public-site/match-centre/seazn-video-labels";
import { CARD_OPENED } from "@/lib/quick-match-stream-view";
import type { GuestStream } from "@/server/usecases/quick-match-stream";

// The player loads only when there is something to play. Its stand-in records what it was handed.
const player = vi.hoisted(() => ({ props: [] as Record<string, unknown>[] }));
vi.mock("next/dynamic", () => ({
  default: () => function Player(props: Record<string, unknown>) {
    player.props.push(props);
    return <div data-testid="the-player" data-fixture={String(props.fixtureId)} />;
  },
}));
import { QuickMatchStreamCard, type QuickMatchStreamCardProps } from "../stream-card";
import { QuickMatchStreamShare } from "../stream-share";

const TOKEN = `qm_${"T".repeat(43)}`;
const BASE = `/q/${TOKEN}/stream` as const;
const WATCH = "Ab3-_xYz0123456789QrSt";
const ORIGIN = "https://seazn.example";
const M1 = "00000000-0000-4000-8000-000000000001";
const M2 = "00000000-0000-4000-8000-000000000002";
const SESSION = "00000000-0000-4000-9000-000000000001";
const QM = "00000000-0000-4000-a000-000000000001";
const QR_TEXT = "https://seazn.example/c/ABCDEFGH#tok_secret";
const ENDS = "2026-12-27T11:00:00.000Z";
const ANDROID = "Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126 Mobile Safari/537.36";
const IPHONE = "Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 Mobile/15E148 Safari/604.1";
const DESKTOP = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 Chrome/126 Safari/537.36";
const SEC = 1000;

const stream = (over: Partial<GuestStream> = {}): GuestStream => ({
  available: true, left: 3, active: null, phone: { standing: "none", model: null, battery: null }, videoFixtureId: null, replays: [],
  replayComingFixtureId: null, ...over,
});
const READY: GuestStream["phone"] = { standing: "ready", model: "Pixel 8", battery: 84 };
const SILENT: GuestStream["phone"] = { standing: "silent", model: "Pixel 8", battery: null };
const onAir = (fixtureId = M1, state: "warming" | "live" | "ending" = "live"): GuestStream["active"] => ({
  fixtureId, sessionId: SESSION, state, endsAt: state === "warming" ? null : ENDS,
});
const LONG = "Bartholomew-Featherstonehaugh & Wilhelmina-Constantinopoulos";
const props = (over: Partial<QuickMatchStreamCardProps> = {}): QuickMatchStreamCardProps => ({
  base: BASE,
  quickMatchId: QM,
  initial: stream(),
  upNext: M1,
  matches: {
    [M1]: { label: "Match 2", home: "Ravi", away: LONG, sides: `Ravi v ${LONG}` },
    [M2]: { label: "Match 3", home: "Mia", away: "Noor", sides: "Mia v Noor" },
  },
  duration: "1 hour",
  credits: 5,
  createHref: "/en/start?sport=badminton",
  watchPath: `/watch/${WATCH}`,
  reportHref: `mailto:help@seazn.example?subject=Video%20report%3A%20https%3A%2F%2Fseazn.example%2Fwatch%2F${WATCH}`,
  videoLabels: seaznVideoLabels(enPublic),
  ...over,
});

// ── the browser, as far as the card touches it ───────────────────────────────────────────────────────────────────────

/** What the doors answer next. `state` is the server's state; a refusal is `[status, code, headers]`. */
type Refusal = [status: number, code?: string, headers?: Record<string, string>];
let server: { state: GuestStream | Refusal; code: string | Refusal; start: "ok" | Refusal; stop: "ok" | Refusal; after?: () => void };
let sent: { method: string; door: string; body: unknown }[];
/** Ms the next answers of a door take, by its first words; the rest answer at once. `Infinity`: never, until the browser drops the request. */
let slow: (door: string) => number;
let page: EventTarget & { hidden: boolean; activeElement: object | null };
/** What this tab keeps (`sessionStorage`). */
let kept: Map<string, string>;
/** What this device keeps (`localStorage`). */
let device: Map<string, string>;
const FOLD_KEY = `seazn.quick-match.stream.folded.${QM}`;
let win: EventTarget & { location: { origin: string } };

const envelope = (data: unknown, status = 200) => new Response(JSON.stringify({ ok: true, data }), { status });
const refuse = ([status, code, headers]: Refusal) => new Response(JSON.stringify({ ok: false, error: "x", ...(code ? { code } : {}) }), { status, headers });

function browser(userAgent: string) {
  vi.stubGlobal("navigator", { userAgent });
  page = Object.assign(new EventTarget(), { hidden: false, activeElement: null });
  win = Object.assign(new EventTarget(), { location: { origin: ORIGIN } });
  vi.stubGlobal("document", page);
  vi.stubGlobal("window", win);
}
const storage = (of = kept) => ({ getItem: (k: string) => of.get(k) ?? null, setItem: (k: string, v: string) => void of.set(k, v), removeItem: (k: string) => void of.delete(k) });
beforeEach(() => {
  vi.useFakeTimers({ now: Date.parse("2026-12-27T10:00:00.000Z") });
  vi.stubEnv("NEXT_PUBLIC_OPEN_IN_APP", "1");
  browser(DESKTOP);
  player.props.length = 0;
  kept = new Map();
  vi.stubGlobal("sessionStorage", storage());
  // This person has opened the card, except where a test clears it: a card with nothing to play starts closed.
  device = new Map([[FOLD_KEY, CARD_OPENED]]);
  vi.stubGlobal("localStorage", storage(device));
  sent = [];
  server = { state: stream(), code: QR_TEXT, start: "ok", stop: "ok" };
  slow = () => 0;
  vi.stubGlobal("fetch", async (url: string, init: RequestInit = {}) => {
    if (!url.startsWith(BASE)) return new Response(null, { status: 404 });   // the QR's own logo
    const door = url.slice(BASE.length);
    sent.push({ method: init.method ?? "GET", door, body: init.body === undefined ? null : JSON.parse(String(init.body)) });
    // What the server knew when it was asked, handed over later.
    const known = structuredClone(server.state);
    const wait = slow(door);
    if (wait > 0) {
      await new Promise<void>((done, reject) => {
        init.signal?.addEventListener("abort", () => reject(new DOMException("aborted", "AbortError")));
        if (wait !== Infinity) setTimeout(done, wait);
      });
    }
    if (door.endsWith("/code")) return Array.isArray(server.code) ? refuse(server.code) : envelope({ text: server.code });
    if (door.endsWith("/start")) {
      if (Array.isArray(server.start)) return refuse(server.start);
      server.after?.();
      return envelope({ sessionId: SESSION }, 201);
    }
    if (door.endsWith("/stop")) {
      if (Array.isArray(server.stop)) return refuse(server.stop);
      server.after?.();
      return new Response(null, { status: 204 });
    }
    return Array.isArray(known) ? refuse(known) : envelope(known);
  });
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

// ── reading the card ─────────────────────────────────────────────────────────────────────────────────────────────────

type Card = ReturnType<typeof renderIsland<QuickMatchStreamCardProps>>;
const mount = (over: Partial<QuickMatchStreamCardProps> = {}): Card => renderIsland(QuickMatchStreamCard, props(over), undefined, { clientMount: true });
const pass = async (ms: number) => {
  await vi.advanceTimersByTimeAsync(ms);
  await vi.dynamicImportSettled();
  await vi.advanceTimersByTimeAsync(0);
};
const settle = () => pass(0);
const html = (c: Card): string => renderToStaticMarkup(c.tree()[0] ?? null);
const said = (c: Card): string =>
  html(c).replace(/<[^>]+>/g, " ").replace(/&#x27;/g, "'").replace(/&amp;/g, "&").replace(/\s+/g, " ").trim();
const find = (c: Card, id: string): ReactElement | undefined => c.tree().find((el) => propsOf(el)["data-testid"] === id);
const has = (c: Card, id: string): boolean => html(c).includes(`data-testid="${id}"`);
const root = (c: Card) => propsOf(find(c, "qm-stream")!);
const step = (c: Card) => root(c)["data-step"];
/** What a screen reader is told by itself. */
const announced = (c: Card) => /<p role="status"[^>]*>([^<]*)<\/p>/.exec(html(c))![1];
const first = (c: Card) => root(c)["data-first"];
const tap = async (c: Card, id: string) => {
  const el = find(c, id);
  expect(el, `${id} is on the card`).toBeDefined();
  (propsOf(el!).onClick as () => void)();
  await settle();
};
const states = () => sent.filter((r) => r.method === "GET");
const doorsTapped = () => sent.filter((r) => r.method === "POST").map((r) => r.door);
/** Set-up open, the code on screen. */
const open = async (over: Partial<QuickMatchStreamCardProps> = {}) => {
  const c = mount(over);
  await tap(c, "qm-stream-open");
  expect(step(c), "PREMISE: set-up is open").toMatch(/^(setup|ready)$/);
  return c;
};

describe("before streaming", () => {
  it("offers the next match: the preview with its two names, the free streams, the time, Live Stream and Beta", () => {
    const c = mount();
    expect(step(c)).toBe("idle");
    const words = said(c);
    for (const line of [
      "See your match like this", "Film with an Android phone. The live score is added for you.", "Stream it live", "3 free streams left",
      "Up to 1 hour each. Anyone with this link can watch.", "Live Stream", "Beta", "Ravi", LONG,
    ]) expect(words, line).toContain(line);
    expect(has(c, "qm-stream-qr"), "no code yet").toBe(false);
    expect(player.props, "no player").toHaveLength(0);
  });

  it("one stream left is one stream", () => {
    expect(said(mount({ initial: stream({ left: 1 }) }))).toContain("1 free stream left");
  });

  it("asks nothing of the server until someone acts, however long the page stays open", async () => {
    const c = mount();
    await pass(10 * 60 * SEC);
    expect(sent).toEqual([]);
    c.unmount();
  });

  it("the empty case: nothing to film and nothing to watch draws nothing at all", () => {
    expect(mount({ upNext: null }).tree()).toEqual([]);
    expect(mount({ initial: stream({ available: false }) }).tree()).toEqual([]);
  });
});

describe("setting up", () => {
  it("one tap shows the code to scan, what to do with it, and who can watch; the QR is the door's own text", async () => {
    const c = await open();
    expect(doorsTapped()).toEqual([`/${M1}/code`]);
    expect(step(c)).toBe("setup");
    const words = said(c);
    for (const line of [
      "Waiting for your phone", "This changes when it connects", "Set up the camera", "Step 1 of 2", "Scan with the Seazn Sports Mobile app",
      "Use the Android phone that will film. In the app, tap Live Stream.",
      "Anyone with this quick match link or the video link can watch. Make sure the people you film are happy with that.",
    ]) expect(words, line).toContain(line);
    const img = /<img data-testid="qm-stream-qr"[^>]*>/.exec(html(c))?.[0] ?? "";
    expect(img).toContain(`src="${(await renderSeaznQr(QR_TEXT)).src.replaceAll("&", "&amp;")}"`);
    expect(img, "a live credential: never in a recording").toContain("ph-no-capture");
    expect(html(c), "the code is never written out").not.toContain("tok_secret");
  });

  it("on an Android phone with the app link on, and only there: a small link that opens the app with the same code", async () => {
    const rows: [string, string, string, boolean][] = [
      ["an Android phone", ANDROID, "1", true],
      ["an iPhone", IPHONE, "1", false],
      ["a computer", DESKTOP, "1", false],
      ["Android, the link turned off", ANDROID, "", false],
    ];
    for (const [who, agent, flag, offered] of rows) {
      browser(agent);
      vi.stubEnv("NEXT_PUBLIC_OPEN_IN_APP", flag);
      const c = await open();
      const link = find(c, "qm-stream-open-app");
      expect(link !== undefined, who).toBe(offered);
      expect(has(c, "qm-stream-qr"), `${who}: the QR code is the main way everywhere`).toBe(true);
      if (link) {
        // base64url of the QR's text, after `#`: never sent to a server.
        expect(propsOf(link).href).toBe(`${ORIGIN}/app/stream#${Buffer.from(QR_TEXT).toString("base64url")}`);
        expect(propsOf(link).className).toContain("ph-no-capture");
        expect(said(c)).toContain("Filming with this phone? Open the app");
      }
      c.unmount();
    }
    expect(rows).toHaveLength(4);
  });

  it("asks about THIS match's phone at the organiser panel's rate, and turns to Go live when the phone answers", async () => {
    const c = await open();
    expect(states().map((r) => r.door)).toEqual([`?fixture=${M1}`]);
    await pass(15 * SEC);
    // The organiser's panel asks every five seconds.
    expect(states()).toHaveLength(4);
    server.state = stream({ phone: READY });
    await pass(5 * SEC);
    expect(step(c)).toBe("ready");
    const words = said(c);
    for (const line of ["Phone ready", "Pixel 8, battery 84%", "Go live when you are ready", "Step 2 of 2", "Uses 1 of your 3 free streams. Stops a minute after the result, or after 1 hour.", "Go live"]) {
      expect(words, line).toContain(line);
    }
    expect(words).toContain("Anyone with this quick match link or the video link can watch.");
    c.unmount();
  });

  it("a phone that has already been connected goes straight to Go live; one with no battery or model to tell says less, never null", async () => {
    server.state = stream({ phone: READY });
    expect(step(await open())).toBe("ready");
    server.state = stream({ phone: { standing: "ready", model: "Pixel 8", battery: null } });
    const some = said(await open());
    expect(some).toContain("Pixel 8");
    expect(some).not.toContain("battery");
    server.state = stream({ phone: { standing: "ready", model: null, battery: 84 } });
    const none = said(await open());
    expect(none).toContain("Phone ready");
    expect(none).not.toMatch(/null|undefined|\{/);
  });

  it("a phone already known to answer needs no code, so none is asked for: Code and Go live share one limit", async () => {
    server.state = stream({ phone: READY });
    const c = await open({ initial: server.state });
    expect(step(c)).toBe("ready");
    expect(doorsTapped()).toEqual([]);
    server.state = stream({ phone: SILENT });
    await pass(5 * SEC);
    expect(has(c, "qm-stream-qr"), "asked for when it is drawn").toBe(true);
    for (const phone of [READY, SILENT, READY, SILENT]) {
      server.state = stream({ phone });
      await pass(5 * SEC);
    }
    expect(has(c, "qm-stream-qr")).toBe(true);
    expect(doorsTapped(), "and once, however often the phone comes and goes").toEqual([`/${M1}/code`]);
    c.unmount();
  });

  it("a phone that goes silent says so and brings the code back", async () => {
    const c = await open();
    server.state = stream({ phone: SILENT });
    await pass(5 * SEC);
    expect(step(c)).toBe("setup");
    expect(said(c)).toContain("Your phone stopped answering. Open the app on it again.");
    expect(has(c, "qm-stream-qr")).toBe(true);
    c.unmount();
  });

  it("a code that does not load says so and is asked for again on a tap", async () => {
    server.code = [503, "stream_unavailable"];
    const c = await open();
    expect(has(c, "qm-stream-qr")).toBe(false);
    expect(said(c)).toContain("The QR code did not load.");
    server.code = QR_TEXT;
    await tap(c, "qm-stream-code-retry");
    expect(has(c, "qm-stream-qr")).toBe(true);
    expect(said(c)).not.toContain("The QR code did not load.");
    expect(doorsTapped()).toEqual([`/${M1}/code`, `/${M1}/code`]);
  });

  it("the match up next changes while the code is on screen: the old match's code goes at once, and coming late it does not stay in the way", async () => {
    slow = (door) => (door.startsWith(`/${M1}/`) ? 5_500 : door.startsWith(`/${M2}/`) ? 1_000 : 0);
    const late = mount();
    await tap(late, "qm-stream-open");
    late.rerender(props({ upNext: M2 }));
    await pass(1_000);
    expect(has(late, "qm-stream-qr"), "the new match's code").toBe(true);
    await pass(6_000);
    expect(has(late, "qm-stream-qr"), "the first match's code came after it").toBe(true);
    late.unmount();

    slow = () => 0;
    const c = await open();
    expect(has(c, "qm-stream-qr"), "PREMISE").toBe(true);
    slow = (door) => (door.endsWith("/code") ? 1_000 : 0);
    c.rerender(props({ upNext: M2 }));
    expect(has(c, "qm-stream-qr"), "a phone must not be sent to the match before").toBe(false);
    await pass(1_000);
    expect(has(c, "qm-stream-qr")).toBe(true);
    expect(doorsTapped().at(-1)).toBe(`/${M2}/code`);
    c.unmount();
  });

  it("Cancel puts the offer back and stops asking", async () => {
    const c = await open();
    await tap(c, "qm-stream-cancel");
    expect(step(c)).toBe("idle");
    const asked = sent.length;
    await pass(60 * SEC);
    expect(sent).toHaveLength(asked);
  });

  it("a hidden tab asks nothing, and a 429 leaves the code on screen until its Retry-After is over", async () => {
    const c = await open();
    page.hidden = true;
    page.dispatchEvent(new Event("visibilitychange"));
    const asked = states().length;
    await pass(120 * SEC);
    expect(states()).toHaveLength(asked);
    server.state = [429, undefined, { "retry-after": "60" }];
    page.hidden = false;
    page.dispatchEvent(new Event("visibilitychange"));
    await settle();
    expect(states()).toHaveLength(asked + 1);
    expect(has(c, "qm-stream-qr"), "still there").toBe(true);
    await pass(59 * SEC);
    expect(states()).toHaveLength(asked + 1);
    await pass(1 * SEC);
    expect(states()).toHaveLength(asked + 2);
    c.unmount();
  });
});

describe("going live, watching, stopping", () => {
  const goLive = async () => {
    server.state = stream({ phone: READY });
    const c = await open();
    server.after = () => void (server.state = stream({ left: 2, active: onAir(M1, "warming"), phone: READY }));
    await tap(c, "qm-stream-go");
    return c;
  };

  it("Go live moves the card above the match at once, says it is starting, then plays", async () => {
    const c = await goLive();
    expect(doorsTapped()).toEqual([`/${M1}/code`, `/${M1}/start`]);
    expect([step(c), first(c)]).toEqual(["live", true]);
    expect(said(c)).toContain("Starting the stream");
    expect(said(c)).toContain("The live video will start here shortly");
    expect(player.props, "nothing to play yet").toHaveLength(0);
    server.state = stream({ left: 2, active: onAir(), phone: READY, videoFixtureId: M1 });
    await pass(5 * SEC);
    expect(said(c)).toContain("Live now");
    expect(said(c)).toContain("2 free streams left");
    expect(has(c, "the-player")).toBe(true);
    expect(player.props.at(-1), "of several streams of the match, the newest").toMatchObject({ fixtureId: M1, endpoint: BASE, startOnNewest: true });
    c.unmount();
  });

  it("an answer that was on its way before Go live never puts the old step back", async () => {
    server.state = stream({ phone: READY });
    const c = await open();
    // The loop's read leaves just before the tap and is answered after it.
    slow = (door) => (door.startsWith("?") ? 3_000 : 0);
    await pass(5 * SEC);
    slow = () => 0;
    server.after = () => void (server.state = stream({ left: 2, active: onAir(M1, "warming"), phone: READY }));
    await tap(c, "qm-stream-go");
    expect(step(c)).toBe("live");
    const asked = states().length;
    await pass(3_500);
    expect(states(), "PREMISE: nothing newer was read").toHaveLength(asked);
    expect(step(c)).toBe("live");
    c.unmount();
  });

  // Fix round 1, I1: on a weak network one request can hang. It never holds back a button that is not its own.
  /** The next state read never answers; the ones after it do. */
  const hangNextRead = () => {
    let hung = 0;
    slow = (door) => (door.endsWith("/code") || door.endsWith("/start") || door.endsWith("/stop") || hung++ > 0 ? 0 : Infinity);
  };

  it("the read after Live Stream hangs: Go live still starts the stream", async () => {
    server.state = stream({ phone: READY });
    hangNextRead();
    const c = mount();
    await tap(c, "qm-stream-open");
    expect(step(c), "PREMISE: the phone is not known yet").toBe("setup");
    await pass(5 * SEC);
    expect(step(c), "PREMISE: the loop's read found it").toBe("ready");
    server.after = () => void (server.state = stream({ left: 2, active: onAir(M1, "warming"), phone: READY }));
    await tap(c, "qm-stream-go");
    expect(doorsTapped().at(-1)).toBe(`/${M1}/start`);
    expect(step(c)).toBe("live");
    c.unmount();
  });

  it("the read after Go live hangs: the card is live at once, and Stop still stops", async () => {
    server.state = stream({ phone: READY });
    const c = await open();
    server.after = () => void (server.state = stream({ left: 2, active: onAir(M1, "warming"), phone: READY }));
    hangNextRead();
    await tap(c, "qm-stream-go");
    expect([step(c), first(c)], "the start was answered: nothing to wait for").toEqual(["live", true]);
    expect(said(c)).toContain("Starting the stream");
    expect(said(c)).toContain("2 free streams left");
    await tap(c, "qm-stream-stop");
    server.after = () => void (server.state = stream());
    await tap(c, "qm-stream-stop-yes");
    expect(sent.filter((r) => r.door.endsWith("/stop"))).toEqual([{ method: "POST", door: `/${M1}/stop`, body: { sessionId: SESSION } }]);
    expect(has(c, "qm-stream-alert")).toBe(false);
    expect(step(c)).toBe("idle");
    c.unmount();
  });

  it("a read asked before the start and answered after it does not take the stream off the card", async () => {
    server.state = stream({ phone: READY });
    let reads = 0;
    slow = (door) => (door.endsWith("/code") || door.endsWith("/start") ? 0 : [3 * SEC, Infinity][reads++] ?? 0);
    const c = await open({ initial: server.state });
    server.after = () => void (server.state = stream({ left: 2, active: onAir(M1, "warming"), phone: READY }));
    await tap(c, "qm-stream-go");
    expect([step(c), reads], "PREMISE: the read of the first tap is still out, and the one after the start hangs").toEqual(["live", 2]);
    await pass(3 * SEC);
    expect(step(c)).toBe("live");
    c.unmount();
  });

  it("the start itself hangs while the loop already shows the stream: Stop is not held back by it", async () => {
    server.state = stream({ phone: READY });
    const c = await open();
    slow = (door) => (door.endsWith("/start") ? Infinity : 0);
    await tap(c, "qm-stream-go");
    server.state = stream({ left: 2, active: onAir(), phone: READY, videoFixtureId: M1 });
    await pass(5 * SEC);
    expect(step(c), "PREMISE").toBe("live");
    await tap(c, "qm-stream-stop");
    server.after = () => void (server.state = stream({ left: 2, replayComingFixtureId: M1 }));
    await tap(c, "qm-stream-stop-yes");
    expect(doorsTapped().at(-1)).toBe(`/${M1}/stop`);
    expect(step(c)).toBe("preparing");
    await pass(20 * SEC);
    expect(has(c, "qm-stream-alert"), "the start that is given up now is old news").toBe(false);
    c.unmount();
  });

  it("a Stop that is never answered says so after fifteen seconds, and can be tapped again", async () => {
    server.state = stream({ left: 2, active: onAir(), videoFixtureId: M1 });
    const c = mount({ initial: server.state });
    slow = (door) => (door.endsWith("/stop") || door === "" ? Infinity : 0);   // the read after it hangs too
    await tap(c, "qm-stream-stop");
    await tap(c, "qm-stream-stop-yes");
    await pass(14 * SEC);
    expect(has(c, "qm-stream-alert")).toBe(false);
    await pass(1 * SEC);
    expect(said(c)).toContain("The stream did not stop. Try again.");
    expect(step(c)).toBe("live");
    slow = () => 0;
    server.after = () => void (server.state = stream({ left: 2, replayComingFixtureId: M1 }));
    await tap(c, "qm-stream-stop");
    await tap(c, "qm-stream-stop-yes");
    expect(doorsTapped()).toEqual([`/${M1}/stop`, `/${M1}/stop`]);
    expect(step(c)).toBe("preparing");
    c.unmount();
  });

  // Fix round 2, N1. The server may still start a stream whose Go live got no answer here, so the page asks until it knows.
  describe("a Go live with no answer", () => {
    const NO = "The stream did not start. Try again.";
    const LINE = "Your phone stopped answering. Open the app on it again.";
    const warming = stream({ left: 2, active: onAir(M1, "warming"), phone: READY });
    /** Go live, and fifteen seconds of nothing. */
    async function unanswered() {
      server.state = stream({ phone: READY });
      const c = await open({ initial: server.state });
      slow = (door) => (door.endsWith("/start") ? Infinity : 0);
      await tap(c, "qm-stream-go");
      await pass(15 * SEC);
      return c;
    }

    it("is not told as a no: the card says it is starting, and turns live when the stream shows up", async () => {
      const c = await unanswered();
      expect(step(c)).toBe("ready");
      expect(said(c)).toContain("Starting the stream");
      expect(announced(c)).toBe("Starting the stream");
      expect(has(c, "qm-stream-alert")).toBe(false);
      await pass(30 * SEC);
      expect(has(c, "qm-stream-alert"), "still not known").toBe(false);
      server.state = warming;
      await pass(5 * SEC);
      expect(step(c)).toBe("live");
      expect(has(c, "qm-stream-stop")).toBe(true);
      expect(has(c, "qm-stream-alert")).toBe(false);
      expect([...kept.values()], "theirs after Score too").toEqual([SESSION]);
      c.unmount();
    });

    it("then Cancel, then the stream shows up: the card is live with Stop, and this person runs it", async () => {
      const c = await unanswered();
      await tap(c, "qm-stream-cancel");
      expect(step(c)).toBe("idle");
      sent = [];
      await pass(20 * SEC);
      expect(states(), "still asking, at the organiser's pace").toHaveLength(4);
      expect(step(c)).toBe("idle");
      server.state = { ...warming, phone: SILENT };
      await pass(5 * SEC);
      expect(step(c)).toBe("live");
      expect(said(c), "in control").toContain(LINE);
      expect([...kept.values()]).toEqual([SESSION]);
      server.after = () => void (server.state = stream());
      await tap(c, "qm-stream-stop");
      await tap(c, "qm-stream-stop-yes");
      expect(sent.at(-2)).toEqual({ method: "POST", door: `/${M1}/stop`, body: { sessionId: SESSION } });
      expect(step(c)).toBe("idle");
      c.unmount();
    });

    it("then nothing, ever: only after a minute is it said that it did not start, and Go live is there; cancelled, the page stops asking", async () => {
      const c = await unanswered();
      await pass(55 * SEC);
      expect(has(c, "qm-stream-alert")).toBe(false);
      await pass(5 * SEC);
      expect(said(c)).toContain(NO);
      expect(said(c)).toContain("Go live when you are ready");
      expect(said(c)).not.toContain("Starting the stream");
      await tap(c, "qm-stream-cancel");
      expect(has(c, "qm-stream-alert")).toBe(false);
      sent = [];
      await pass(60 * SEC);
      expect(sent).toEqual([]);
      c.unmount();

      const gone = await unanswered();
      await tap(gone, "qm-stream-cancel");
      await pass(60 * SEC);
      sent = [];
      await pass(60 * SEC);
      expect(sent, "cancelled first: it asked for its minute and no more").toEqual([]);
      expect([step(gone), has(gone, "qm-stream-alert")]).toEqual(["idle", false]);
      gone.unmount();

      const none = await unanswered();
      await pass(60 * SEC);
      expect(said(none)).toContain(NO);
      server.state = stream({ left: 0, phone: READY });
      await pass(5 * SEC);
      expect([step(none), has(none, "qm-stream-alert")], "no stream left: nothing to try again").toEqual(["used", false]);
      none.unmount();
    });

    it("while the network is out altogether nothing is known, so nothing is said, however long", async () => {
      server.state = stream({ phone: READY });
      const c = await open({ initial: server.state });
      slow = () => Infinity;
      await tap(c, "qm-stream-go");
      await pass(180 * SEC);
      expect(said(c)).toContain("Starting the stream");
      expect(has(c, "qm-stream-alert")).toBe(false);
      slow = () => 0;
      server.state = warming;
      await pass(20 * SEC);
      expect(step(c)).toBe("live");
      expect([...kept.values()]).toEqual([SESSION]);
      c.unmount();
    });

    it("a second Go live tap: answered yes, or told the first one is already on; a refusal is said, and the first is still waited for", async () => {
      const yes = await unanswered();
      slow = () => 0;
      server.after = () => void (server.state = warming);
      await tap(yes, "qm-stream-go");
      expect([step(yes), has(yes, "qm-stream-alert")]).toEqual(["live", false]);
      yes.unmount();

      kept.clear();
      const already = await unanswered();
      slow = () => 0;
      server.start = [409, "active_session"];
      server.state = warming;
      await tap(already, "qm-stream-go");
      expect([step(already), has(already, "qm-stream-alert")]).toEqual(["live", false]);
      expect([...kept.values()], "the first one's stream").toEqual([SESSION]);
      already.unmount();

      kept.clear();
      const full = await unanswered();
      slow = () => 0;
      server.start = [409, "courts_at_once"];
      await tap(full, "qm-stream-go");
      expect(said(full)).toContain("All free trial streams are in use. Try again in a few minutes.");
      expect(said(full), "not both").not.toContain("Starting the stream");
      server.state = warming;
      await pass(5 * SEC);
      expect(step(full)).toBe("live");
      expect([...kept.values()]).toEqual([SESSION]);
      expect(sent.filter((r) => r.door.endsWith("/start")), "two taps each").toHaveLength(6);
      full.unmount();
    });

    it("then Score, before the stream shows up: back on the page they still run it", async () => {
      (await unanswered()).unmount();
      expect(JSON.stringify([...kept])).not.toMatch(/qm_|tok_/);
      const c = mount({ initial: { ...warming, phone: SILENT } });
      expect(said(c)).toContain(LINE);
      c.unmount();
      const other = mount({ initial: { ...warming, active: { ...onAir(M2)!, sessionId: "00000000-0000-4000-9000-000000000002" }, phone: SILENT } });
      expect(said(other), "another match's stream is not theirs").not.toContain(LINE);
      other.unmount();
    });

    // N8.
    it("back from Score, the stream they started stays theirs for all of it; once the minute is over with no stream, the next one on that match is somebody else's", async () => {
      (await unanswered()).unmount();
      const back = mount({ initial: { ...warming, phone: SILENT } });
      expect(said(back), "PREMISE").toContain(LINE);
      server.state = { ...warming, phone: SILENT };
      await pass(120 * SEC);
      expect(said(back), "its match was kept for a minute, the stream is theirs for longer").toContain(LINE);
      back.unmount();

      kept.clear();
      server.state = stream({ phone: READY });
      const none = await unanswered();
      await pass(60 * SEC);
      expect(said(none), "PREMISE: it did not start").toContain(NO);
      none.unmount();
      sent = [];
      const next = { ...warming, active: { ...warming.active!, sessionId: "00000000-0000-4000-9000-000000000002" }, phone: SILENT };
      server.state = next;
      const other = mount({ initial: next });
      expect(said(other)).not.toContain(LINE);
      await pass(15 * SEC);
      expect(states(), "a watcher's pace").toHaveLength(1);
      other.unmount();
    });

    it("back from Score long after the minute: the stream that started in time is still theirs, and is kept by its id from then on", async () => {
      const tapped = Date.now();
      (await unanswered()).unmount();
      await pass(10 * 60 * SEC);
      // On air forty seconds after the tap, and it may run for an hour.
      const theirs = { ...warming, active: { ...onAir()!, endsAt: new Date(tapped + 40 * SEC + 60 * 60 * SEC).toISOString() }, phone: SILENT };
      server.state = theirs;
      const c = mount({ initial: theirs });
      expect(said(c), "in control").toContain(LINE);
      expect([...kept.values()]).toEqual([SESSION]);
      sent = [];
      await pass(15 * SEC);
      expect(states(), "the organiser's pace").toHaveLength(3);
      c.unmount();
    });

    // N5.
    it("that it did not start is said where Go live is, and no longer than until it is tapped again", async () => {
      const c = await unanswered();
      await pass(60 * SEC);
      expect(said(c), "PREMISE").toContain(NO);
      server.state = stream({ phone: SILENT });
      await pass(5 * SEC);
      expect(step(c)).toBe("setup");
      expect(said(c), "the phone's own line is the one to act on").toContain(LINE);
      expect(said(c)).not.toContain(NO);
      server.state = stream({ phone: READY });
      await pass(5 * SEC);
      expect([step(c), said(c).includes(NO)]).toEqual(["ready", true]);
      await tap(c, "qm-stream-go");
      expect(has(c, "qm-stream-alert"), "a new try, on its way").toBe(false);
      expect(step(c)).toBe("ready");
      c.unmount();
    });

    // N6.
    it("the stream that the loop saw and the person stopped, before the start was given up: nothing is waited for, and the next set-up starts clean", async () => {
      server.state = stream({ phone: READY });
      const c = await open({ initial: server.state });
      slow = (door) => (door.endsWith("/start") ? Infinity : 0);
      await tap(c, "qm-stream-go");
      server.state = stream({ left: 2, active: onAir(), phone: READY, videoFixtureId: M1 });
      await pass(5 * SEC);
      server.after = () => void (server.state = stream({ left: 2, replayComingFixtureId: M1, phone: READY }));
      await tap(c, "qm-stream-stop");
      await tap(c, "qm-stream-stop-yes");
      await pass(15 * SEC);
      expect(step(c), "PREMISE: the start was given up by now").toBe("preparing");
      expect([...kept.values()], "the stream's id, not its match").toEqual([SESSION]);
      await tap(c, "qm-stream-open");
      expect(step(c)).toBe("ready");
      expect(said(c)).toContain("Go live when you are ready");
      await pass(120 * SEC);
      expect(has(c, "qm-stream-alert"), "nobody tapped Go live").toBe(false);
      expect(said(c)).not.toContain("Starting the stream");
      c.unmount();
    });

    it("a match this page has seen streamed before: that stream is not taken for the new try, which is waited for", async () => {
      server.state = stream({ left: 2, active: onAir(), phone: READY, videoFixtureId: M1 });
      const c = mount({ initial: server.state });
      await pass(15 * SEC);
      server.state = stream({ left: 2, phone: READY });
      await pass(15 * SEC);
      await tap(c, "qm-stream-open");
      slow = (door) => (door.endsWith("/start") ? Infinity : 0);
      await tap(c, "qm-stream-go");
      await pass(15 * SEC);
      expect(step(c)).toBe("ready");
      expect(said(c)).toContain("Starting the stream");
      expect([...kept.values()], "the match, not the stream that is over").toEqual([expect.stringMatching(`^${M1}\\|\\d+$`)]);
      c.unmount();
    });

    it("the page was hidden while the stream ran and ended: it says that the replay is on its way, not that nothing started", async () => {
      const c = await unanswered();
      page.hidden = true;
      page.dispatchEvent(new Event("visibilitychange"));
      await pass(120 * SEC);
      server.state = stream({ left: 2, replayComingFixtureId: M1, phone: READY });
      page.hidden = false;
      page.dispatchEvent(new Event("visibilitychange"));
      await settle();
      expect(step(c)).toBe("preparing");
      expect(has(c, "qm-stream-alert")).toBe(false);
      c.unmount();
    });

    // N7.
    it("the quick match is gone: the wait is over at once, and after Cancel the page stops asking", async () => {
      const c = await unanswered();
      server.state = [404, "not_found"];
      await pass(5 * SEC);
      expect(said(c)).toContain(NO);
      expect(said(c)).not.toContain("Starting the stream");
      await tap(c, "qm-stream-cancel");
      sent = [];
      await pass(120 * SEC);
      expect(sent).toEqual([]);
      c.unmount();

      // A server that is down has said nothing about the stream.
      server.state = stream({ phone: READY });
      const down = await unanswered();
      server.state = [503, "stream_unavailable"];
      await pass(30 * SEC);
      expect(said(down)).toContain("Starting the stream");
      down.unmount();
    });

    it("another match's stream is on instead: said at once", async () => {
      server.state = stream({ phone: READY });
      const c = await open({ initial: server.state });
      slow = (door) => (door.endsWith("/start") ? Infinity : 0);
      await tap(c, "qm-stream-go");
      await pass(14 * SEC);
      server.state = stream({ left: 2, active: onAir(M2), videoFixtureId: M2 });
      slow = () => 0;
      await pass(1 * SEC);
      expect(step(c)).toBe("live");
      expect(said(c)).toContain("Another match in this quick match is streaming. Stop it first.");
      c.unmount();
    });
  });

  // Fix round 2, N2: the loop can be faster than the answer to Go live.
  it("a late yes takes nothing back: the stream is already on air, or already stopped", async () => {
    server.state = stream({ phone: READY });
    slow = (door) => (door.endsWith("/start") ? 12 * SEC : 0);
    const live = await open({ initial: server.state });
    await tap(live, "qm-stream-go");
    server.state = stream({ left: 2, active: onAir(), phone: READY, videoFixtureId: M1 });
    await pass(5 * SEC);
    expect([step(live), has(live, "the-player")], "PREMISE: the loop found it").toEqual(["live", true]);
    slow = () => Infinity;   // the read after the answer hangs
    await pass(7 * SEC);
    expect(said(live)).toContain("Live now");
    expect(said(live)).toContain("2 free streams left");
    expect(has(live, "the-player")).toBe(true);
    live.unmount();

    server.state = stream({ phone: READY });
    slow = (door) => (door.endsWith("/start") ? 12 * SEC : 0);
    const over = await open({ initial: server.state });
    await tap(over, "qm-stream-go");
    server.state = stream({ left: 2, active: onAir(), phone: READY, videoFixtureId: M1 });
    await pass(5 * SEC);
    await tap(over, "qm-stream-stop");
    server.after = () => void (server.state = stream({ left: 2, replayComingFixtureId: M1 }));
    await tap(over, "qm-stream-stop-yes");
    expect(step(over), "PREMISE").toBe("preparing");
    slow = () => Infinity;
    await pass(7 * SEC);
    expect([step(over), first(over)]).toEqual(["preparing", false]);
    over.unmount();
  });

  // N4.
  it("a Stop that failed is said beside the Stop button, never beside a replay on its way", async () => {
    server.state = stream({ left: 2, active: onAir(), videoFixtureId: M1 });
    server.stop = [503, "stream_unavailable"];
    const c = mount({ initial: server.state });
    server.state = stream({ left: 2, active: onAir(M1, "ending") });
    await tap(c, "qm-stream-stop");
    await tap(c, "qm-stream-stop-yes");
    expect(step(c)).toBe("preparing");
    expect(has(c, "qm-stream-alert")).toBe(false);
    c.unmount();
  });

  it("Cancel and Keep streaming do nothing while what they would take back is being sent, and look it", async () => {
    server.state = stream({ phone: READY });
    const c = await open();
    const off = (id: string) => {
      const { className, "aria-disabled": busy = false } = propsOf(find(c, id)!);
      expect(className, `${id} has a look for it`).toContain("aria-disabled:opacity-70");
      return busy;
    };
    expect(off("qm-stream-cancel")).toBe(false);
    slow = (door) => (door.endsWith("/start") || door.endsWith("/stop") ? 3 * SEC : 0);
    server.after = () => void (server.state = stream({ left: 2, active: onAir(), phone: READY, videoFixtureId: M1 }));
    await tap(c, "qm-stream-go");
    expect(off("qm-stream-cancel")).toBe(true);
    await tap(c, "qm-stream-cancel");
    expect(step(c), "still being asked for").toBe("ready");
    await pass(3 * SEC);
    expect(step(c)).toBe("live");
    await tap(c, "qm-stream-stop");
    expect(off("qm-stream-stop-keep")).toBe(false);
    server.after = () => void (server.state = stream({ left: 2, replayComingFixtureId: M1 }));
    await tap(c, "qm-stream-stop-yes");
    expect([off("qm-stream-stop-yes"), off("qm-stream-stop-keep")]).toEqual([true, true]);
    await tap(c, "qm-stream-stop-keep");
    expect(has(c, "qm-stream-stop-confirm"), "the stop is on its way").toBe(true);
    await pass(3 * SEC);
    expect(step(c)).toBe("preparing");
    c.unmount();
  });

  it("Cancel works again once Go live was refused", async () => {
    server.state = stream({ phone: READY });
    server.start = [409, "courts_at_once"];
    const c = await open();
    await tap(c, "qm-stream-go");
    await tap(c, "qm-stream-cancel");
    expect(step(c)).toBe("idle");
    c.unmount();
  });

  // Fix round 1, M1.
  it("told to wait a minute, the card waits a minute, also when the person takes control or a tap's own read was the one told", async () => {
    const live = stream({ left: 2, active: onAir(), videoFixtureId: M1 });
    const slowDown: Refusal = [429, undefined, { "retry-after": "60" }];
    server.state = slowDown;
    const watcher = mount({ initial: live });
    await pass(15 * SEC);
    expect(states(), "PREMISE: told at the first look").toHaveLength(1);
    await tap(watcher, "qm-stream-stop");
    await pass(59 * SEC);
    expect(states()).toHaveLength(1);
    server.state = live;
    await pass(1 * SEC);
    expect(states()).toHaveLength(2);
    watcher.unmount();

    sent = [];
    server.state = slowDown;
    const c = mount();
    await tap(c, "qm-stream-open");
    expect(states(), "the tap's own read").toHaveLength(1);
    await pass(59 * SEC);
    expect(states()).toHaveLength(1);
    await pass(1 * SEC);
    expect(states()).toHaveLength(2);
    c.unmount();
  });

  it("a phone that stops answering on air is told to the person running the stream, not to everyone watching", async () => {
    server.state = stream({ left: 2, active: onAir(), phone: SILENT, videoFixtureId: M1 });
    const c = mount({ initial: server.state });
    const line = "Your phone stopped answering. Open the app on it again.";
    expect(said(c)).not.toContain(line);
    await tap(c, "qm-stream-stop");
    await tap(c, "qm-stream-stop-keep");
    expect(said(c)).toContain(line);
    c.unmount();
  });

  // Fix round 1, I3: Score is a form post in the same tab, so the person filming comes back to a fresh page.
  describe("the person who went live, back on the page after scoring", () => {
    const line = "Your phone stopped answering. Open the app on it again.";
    const silent = stream({ left: 2, active: onAir(), phone: SILENT, videoFixtureId: M1 });
    const back = (initial: GuestStream) => {
      server.state = initial;
      sent = [];
      return mount({ initial });
    };

    it("still runs their stream: told that the phone is silent, at the organiser's pace; only this stream, and nothing kept but its id", async () => {
      (await goLive()).unmount();
      expect([...kept.values()], "the stream's id and nothing else").toEqual([SESSION]);
      expect(JSON.stringify([...kept])).not.toMatch(/qm_|tok_/);
      const c = back(silent);
      expect(said(c)).toContain(line);
      await pass(15 * SEC);
      expect(sent, "every five seconds").toHaveLength(3);
      c.unmount();
      // The next stream of this quick match, started on another phone.
      const other = back({ ...silent, active: { ...silent.active!, sessionId: "00000000-0000-4000-9000-000000000002" } });
      expect(said(other)).not.toContain(line);
      await pass(15 * SEC);
      expect(sent).toHaveLength(1);
      other.unmount();
      // And once it is over there is nothing to run.
      const over = back(stream({ left: 2, replayComingFixtureId: M1 }));
      await pass(15 * SEC);
      expect(sent).toHaveLength(1);
      over.unmount();
    });

    it("the first paint is the server's own: what this tab keeps is read after it", () => {
      kept.set("any", "x");
      vi.stubGlobal("sessionStorage", { ...storage(), getItem: () => SESSION });
      const first = renderToStaticMarkup(<QuickMatchStreamCard {...props({ initial: silent })} />);
      expect(first).toContain("Live now");
      expect(first).not.toContain(line);
      expect(said(mount({ initial: silent })), "PREMISE: it would say so").toContain(line);
    });

    it("a browser that keeps nothing, or throws when asked: the card works, and only forgets (counted)", async () => {
      const no = () => { throw new DOMException("denied", "SecurityError"); };
      const refusals: [string, () => void][] = [
        ["reading and writing throw", () => vi.stubGlobal("sessionStorage", { getItem: no, setItem: no, removeItem: no })],
        ["touching it throws", () => Object.defineProperty(globalThis, "sessionStorage", { configurable: true, get: no })],
        ["there is none", () => vi.stubGlobal("sessionStorage", undefined)],
      ];
      for (const [why, refuseStorage] of refusals) {
        refuseStorage();
        server = { state: stream(), code: QR_TEXT, start: "ok", stop: "ok" };
        const c = await goLive();
        expect(step(c), why).toBe("live");
        c.unmount();
        const again = back(silent);
        expect(step(again), why).toBe("live");
        expect(said(again), why).not.toContain(line);
        again.unmount();
      }
      expect(refusals).toHaveLength(3);
      vi.stubGlobal("sessionStorage", storage());
    });

    it("a start that was made but never answered is theirs too; one that someone else had made is not", async () => {
      server.state = stream({ phone: READY });
      const c = await open();
      slow = (door) => (door.endsWith("/start") ? Infinity : 0);
      await tap(c, "qm-stream-go");
      server.state = stream({ left: 2, active: onAir(M1, "warming"), phone: READY });
      await pass(15 * SEC);
      expect([...kept.values()]).toEqual([SESSION]);
      c.unmount();

      kept.clear();
      slow = () => 0;
      server.state = stream({ phone: READY });
      server.start = [409, "active_session"];
      const late = await open();
      server.state = stream({ left: 2, active: onAir(), phone: READY, videoFixtureId: M1 });
      await tap(late, "qm-stream-go");
      expect(step(late)).toBe("live");
      expect(kept.size).toBe(0);
      late.unmount();

      // No answer, and what is on air now is another match's.
      server = { state: stream({ phone: READY }), code: QR_TEXT, start: "ok", stop: "ok" };
      const lost = await open();
      slow = (door) => (door.endsWith("/start") ? Infinity : 0);
      await tap(lost, "qm-stream-go");
      server.state = stream({ left: 2, active: onAir(M2), videoFixtureId: M2 });
      await pass(15 * SEC);
      expect(step(lost)).toBe("live");
      expect([...kept.values()], "the match they asked for, not the stream of the other").toEqual([expect.stringMatching(`^${M1}\\|\\d+$`)]);
      lost.unmount();
    });
  });

  it("Stop asks first: one tap stops nothing, Keep streaming closes the question, the second yes stops THAT stream", async () => {
    const c = await goLive();
    server.state = stream({ left: 2, active: onAir(), videoFixtureId: M1 });
    await pass(5 * SEC);
    const before = doorsTapped().length;
    await tap(c, "qm-stream-stop");
    expect(said(c)).toContain("Stop the stream?");
    expect(said(c)).toContain("The broadcast ends for everyone watching.");
    await tap(c, "qm-stream-stop-keep");
    expect(has(c, "qm-stream-stop-confirm")).toBe(false);
    expect(doorsTapped()).toHaveLength(before);
    await tap(c, "qm-stream-stop");
    server.after = () => void (server.state = stream({ left: 2, replayComingFixtureId: M1 }));
    await tap(c, "qm-stream-stop-yes");
    expect(sent.filter((r) => r.door.endsWith("/stop"))).toEqual([{ method: "POST", door: `/${M1}/stop`, body: { sessionId: SESSION } }]);
    expect(step(c)).toBe("preparing");
    expect(said(c)).toContain("Your replay is on its way");
    expect(said(c)).toContain("It appears here when it is ready.");
    c.unmount();
  });

  it("a Stop that fails says so and leaves the stream on", async () => {
    const c = mount({ initial: stream({ left: 2, active: onAir(), videoFixtureId: M1 }) });
    server.state = stream({ left: 2, active: onAir(), videoFixtureId: M1 });
    server.stop = [503, "stream_unavailable"];
    await tap(c, "qm-stream-stop");
    await tap(c, "qm-stream-stop-yes");
    expect(step(c)).toBe("live");
    expect(said(c)).toContain("The stream did not stop. Try again.");
    c.unmount();
  });

  it("the hour runs out while people watch: the card turns to the replay by itself, in the same player", async () => {
    const c = mount({ initial: stream({ left: 2, active: onAir(), videoFixtureId: M1 }), upNext: M2 });
    const parents = () => c.tree().filter((el) => el.key !== null).map((el) => el.key);
    const keys = parents();
    expect(keys, "PREMISE: the player's box is one of them").toContain(M1);
    expect(has(c, "the-player")).toBe(true);
    server.state = stream({ left: 2, replayComingFixtureId: M1 });
    await pass(15 * SEC);
    expect(step(c)).toBe("preparing");
    expect(has(c, "the-player"), "the player holds its place").toBe(true);
    server.state = stream({ left: 2, videoFixtureId: M1 });
    await pass(15 * SEC);
    expect(step(c)).toBe("replay");
    expect(said(c)).toContain("Match 2 replay");
    expect(said(c)).toContain("Kept for as long as this quick match is.");
    expect(has(c, "the-player")).toBe(true);
    expect(parents(), "no part of the player was rebuilt").toEqual(keys);
    expect(has(c, "qm-stream-open"), "and the next match can be streamed").toBe(true);
    const asked = sent.length;
    await pass(5 * 60 * SEC);
    expect(sent, "nothing left to wait for").toHaveLength(asked);
  });

  it("the wait for the replay is counted from when it begins, however long the page was open", async () => {
    const live = stream({ left: 2, active: onAir(), videoFixtureId: M1 });
    server.state = live;
    const c = mount({ initial: live, upNext: M2 });
    await pass(50 * 60 * SEC);
    expect(step(c), "PREMISE: on air all that time").toBe("live");
    server.state = stream({ left: 2, replayComingFixtureId: M1 });
    await pass(15 * SEC);
    expect(said(c)).toContain("Your replay is on its way");
    const until = String(player.props.at(-1)!.holdUntil);
    expect(Date.parse(until) - Date.now()).toBe(SEAZN_RECORDING_SHOWN_BY_MS);
    await pass(30 * SEC);
    expect(said(c)).toContain("Your replay is on its way");
    expect(player.props.at(-1)!.holdUntil, "a look does not start it again").toBe(until);
  });

  it("a page opened after the stream ended waits for the replay too, at a watcher's pace; it plays as soon as the card knows, in the same player", async () => {
    const coming = stream({ left: 2, replayComingFixtureId: M1 });
    server.state = coming;
    const c = mount({ initial: coming, upNext: null });
    expect(step(c)).toBe("preparing");
    expect(said(c)).toContain("Your replay is on its way");
    // Nothing has played on this page, so the player is told to keep its box: a recording can take minutes.
    const waiting = player.props.at(-1)!;
    expect(Date.parse(String(waiting.holdUntil)) - Date.now(), "at least the whole wait").toBeGreaterThanOrEqual(SEAZN_RECORDING_SHOWN_BY_MS);
    expect(waiting).toMatchObject({ fixtureId: M1, reserve: true, liveExpected: false });
    await pass(60 * SEC);
    expect(sent, "one every fifteen seconds").toHaveLength(4);
    const keys = c.tree().filter((el) => el.key !== null).map((el) => el.key);
    server.state = stream({ left: 2, videoFixtureId: M1 });
    await pass(15 * SEC);
    expect(step(c)).toBe("replay");
    expect(c.tree().filter((el) => el.key !== null).map((el) => el.key), "the same player").toEqual(keys);
    expect(said(c)).toContain("Match 2 replay");
    expect(player.props.at(-1)!.activeUntil, "its read loop starts again, so it looks at once").not.toBe(waiting.activeUntil);
    const asked = sent.length;
    await pass(5 * 60 * SEC);
    expect(sent, "nothing left to wait for").toHaveLength(asked);
    c.unmount();
  });

  // N3.
  it("a second stream of the same match: the card says that the new replay is on its way, and that the video above it is the earlier one", async () => {
    const EARLIER = "This video is from the earlier stream. The new one appears here when it is ready.";
    const c = mount({ initial: stream({ left: 1, active: onAir(), videoFixtureId: M1 }), upNext: M2 });
    server.state = stream({ left: 1, videoFixtureId: M1, replayComingFixtureId: M1 });
    await pass(15 * SEC);
    expect(step(c)).toBe("preparing");
    expect(said(c)).toContain("Your replay is on its way");
    expect(said(c)).toContain(EARLIER);
    expect(has(c, "the-player")).toBe(true);
    server.state = stream({ left: 1, videoFixtureId: M1 });
    await pass(15 * SEC);
    expect(step(c)).toBe("replay");
    expect(said(c)).not.toContain(EARLIER);
    c.unmount();
    // Another match's replay plays elsewhere: this one's place is still empty.
    const other = mount({ initial: stream({ left: 1, videoFixtureId: M2, replayComingFixtureId: M1 }) });
    expect(said(other)).toContain("It appears here when it is ready.");
    expect(said(other)).not.toContain(EARLIER);
    other.unmount();
  });

  it("a replay that never comes: the server stops naming it, the card stops saying it, and the page stops asking", async () => {
    const coming = stream({ left: 2, replayComingFixtureId: M1 });
    server.state = coming;
    const c = mount({ initial: coming, upNext: M2 });
    await pass(15 * SEC);
    expect(step(c)).toBe("preparing");
    server.state = stream({ left: 2 });
    await pass(15 * SEC);
    expect(step(c)).toBe("idle");
    expect(said(c)).not.toContain("replay");
    const asked = sent.length;
    await pass(5 * 60 * SEC);
    expect(sent).toHaveLength(asked);
    c.unmount();
  });

  it("the match ends and the next one comes up while it still streams: the card stays on the streamed match and names it", () => {
    const c = mount({ initial: stream({ left: 2, active: onAir(M1), videoFixtureId: M1 }), upNext: M1 });
    expect(said(c), "the match above is the one on air").not.toContain(`Ravi v ${LONG}`);
    c.rerender(props({ initial: stream({ left: 2, active: onAir(M1), videoFixtureId: M1 }), upNext: M2 }));
    expect(step(c)).toBe("live");
    player.props.length = 0;
    expect(html(c)).toContain(`data-fixture="${M1}"`);
    expect(player.props.map((p) => p.fixtureId), "the one player, on the match that streams").toEqual([M1]);
    expect(said(c)).toContain(`Ravi v ${LONG}`);
    c.unmount();
  });

  it("Report this video is on the page while there is a video, live or replay, and carries the video link, never the token", () => {
    for (const [why, initial] of [
      ["live", stream({ left: 2, active: onAir(), videoFixtureId: M1 })],
      ["replay", stream({ left: 2, videoFixtureId: M1 })],
      ["used, with a replay", stream({ left: 0, videoFixtureId: M1 })],
    ] as const) {
      const c = mount({ initial });
      const link = find(c, "qm-stream-report");
      expect(link, why).toBeDefined();
      expect(propsOf(link!).href).toBe(props().reportHref);
      expect(String(propsOf(link!).className).split(" "), "it carries a link that plays the video").toContain("ph-no-capture");
      expect(said(c), why).toContain("Report this video");
      c.unmount();
    }
    for (const [why, initial] of [
      ["before any stream", stream()],
      ["starting: no picture yet", stream({ left: 2, active: onAir(M1, "warming") })],
    ] as const) {
      const none = mount({ initial });
      expect(step(none), `PREMISE: ${why} is drawn`).toEqual(expect.any(String));
      expect(has(none, "qm-stream-report"), why).toBe(false);
      none.unmount();
    }
  });
});

describe("Share video: the link that only plays the video", () => {
  it("from the moment the phone is ready, through the stream and the wait, to every replay; not before, and not where nothing was filmed (counted)", async () => {
    const shareOf = (c: Card) => c.tree().find((el) => el.type === QuickMatchStreamShare);
    const rows: [why: string, step: string, c: Card, offered: boolean][] = [
      ["nothing set up", "idle", mount(), false],
      ["waiting for a phone", "setup", await open(), false],
      ["starting", "live", mount({ initial: stream({ left: 2, active: onAir(M1, "warming") }) }), true],
      ["on air", "live", mount({ initial: stream({ left: 2, active: onAir(), videoFixtureId: M1 }) }), true],
      ["over, its replay on the way", "preparing", mount({ initial: stream({ left: 2, replayComingFixtureId: M1 }) }), true],
      ["a replay", "replay", mount({ initial: stream({ left: 2, videoFixtureId: M1 }) }), true],
      ["all used, with a replay", "used", mount({ initial: stream({ left: 0, videoFixtureId: M1 }) }), true],
      ["all used, nothing to watch", "used", mount({ initial: stream({ left: 0 }) }), false],
    ];
    server.state = stream({ phone: READY });
    rows.push(["the phone is ready", "ready", await open(), true]);
    for (const [why, at, c, offered] of rows) {
      expect(step(c), `PREMISE: ${why}`).toBe(at);
      expect(shareOf(c) && propsOf(shareOf(c)!), why).toEqual(offered ? { path: `/watch/${WATCH}` } : undefined);
      expect(has(c, "qm-stream-share"), why).toBe(offered);
      expect(html(c).replaceAll(props().reportHref, ""), `${why}: the link is painted nowhere but in the report mail`).not.toContain(WATCH);
      c.unmount();
    }
    expect(rows).toHaveLength(9);
  });

  it("steps aside while Stop is being asked about", async () => {
    server.state = stream({ left: 2, active: onAir(), videoFixtureId: M1 });
    const c = mount({ initial: server.state as GuestStream });
    await tap(c, "qm-stream-stop");
    expect([has(c, "qm-stream-stop-confirm"), has(c, "qm-stream-share")]).toEqual([true, false]);
    await tap(c, "qm-stream-stop-keep");
    expect(has(c, "qm-stream-share")).toBe(true);
    c.unmount();
  });
});

describe("what is said by itself when the step changes", () => {
  // The focus moves to the new heading only from inside the card or from nowhere (the browser walk proves that half: no DOM here). Where it
  // stays put, the status line is the only thing a screen reader hears, for the person in control as for a watcher.
  it("in control, with the focus on Score: the phone turns ready, and the status line says it", async () => {
    const c = await open();
    page.activeElement = { id: "score" };
    server.state = stream({ phone: READY });
    await pass(5 * SEC);
    expect(step(c)).toBe("ready");
    expect(announced(c)).toBe("Go live when you are ready");
    c.unmount();
  });

  it("nothing is said for the step the page opened on; a watcher hears each new one, and the first again when it comes back", async () => {
    const c = mount({ initial: stream({ left: 2, active: onAir(), videoFixtureId: M1 }) });
    expect(announced(c)).toBe("");
    server.state = stream({ left: 2, replayComingFixtureId: M1 });
    await pass(15 * SEC);
    expect(announced(c)).toBe("Your replay is on its way");
    server.state = stream({ left: 1, active: onAir(M2), videoFixtureId: M2 });
    await pass(15 * SEC);
    expect(announced(c)).toBe("Live now");
    c.unmount();
  });
});

describe("a page that only watches", () => {
  const LIVE = stream({ left: 2, active: onAir(), videoFixtureId: M1 });

  it("asks no faster than every fifteen seconds; the person who takes control asks faster", async () => {
    server.state = LIVE;
    const c = mount({ initial: LIVE });
    await pass(14 * SEC);
    expect(sent).toHaveLength(0);
    await pass(46 * SEC);
    expect(sent.length).toBe(4);
    await tap(c, "qm-stream-stop");
    await pass(15 * SEC);
    expect(sent.length).toBe(7);
    c.unmount();
  });

  it("a live stream found on opening the page is above the match from the first paint", () => {
    expect(first(mount({ initial: LIVE }))).toBe(true);
    expect(first(mount())).toBe(false);
  });

  it("the card does not move under a finger: it waits until the page is left alone", async () => {
    server.state = stream({ left: 2, replayComingFixtureId: M1 });
    const c = mount({ initial: LIVE });
    await pass(15 * SEC);
    expect(step(c)).toBe("preparing");
    for (let i = 0; i < 10; i++) {
      win.dispatchEvent(new Event("pointerdown"));
      await pass(1 * SEC);
      expect(first(c), "someone is tapping").toBe(true);
    }
    await pass(3 * SEC);
    expect(first(c), "left alone").toBe(false);
    c.unmount();
  });
});

describe("all free streams used", () => {
  it("says so, shows what a free club gives in the number it was handed, and links to the start of a club", () => {
    const c = mount({ initial: stream({ left: 0 }), credits: 7 });
    expect(step(c)).toBe("used");
    expect(said(c)).toContain("You have used your 3 free streams");
    expect(said(c)).toContain("Create your club to keep streaming. Community is free and includes 7 Seazn credits every month.");
    expect(html(c)).toMatch(/<a[^>]*href="\/en\/start\?sport=badminton"[^>]*>Create your club<\/a>/);
    expect(has(c, "qm-stream-open"), "nothing left to start").toBe(false);
    expect(has(c, "the-player")).toBe(false);
  });

  it("one credit is one credit, and a number that could not be read is not made up", () => {
    expect(said(mount({ initial: stream({ left: 0 }), credits: 1 }))).toContain("includes 1 Seazn credit every month.");
    const none = said(mount({ initial: stream({ left: 0 }), credits: null }));
    expect(none).toContain("Create your club to keep streaming. Community is free.");
    expect(none).not.toMatch(/null|credit/);
  });

  it("the last replay stays above it", () => {
    const c = mount({ initial: stream({ left: 0, videoFixtureId: M2 }) });
    expect(said(c)).toContain("Match 3 replay");
    expect(said(c)).toContain("You have used your 3 free streams");
    expect(html(c).indexOf("the-player")).toBeLessThan(html(c).indexOf("qm-stream-used"));
  });
});

describe("refusals: the reason that applies to the person who tapped", () => {
  const FULL = "All free trial streams are in use. Try again in a few minutes.";
  const OTHER = "Another match in this quick match is streaming. Stop it first.";
  const SAID_SILENT = "Your phone stopped answering. Open the app on it again.";
  const GENERIC = "The stream did not start. Try again.";
  const ALL = [FULL, OTHER, SAID_SILENT, GENERIC];

  it("each refusal of Go live, in its own words and no other's (counted)", async () => {
    const rows: [why: string, refusal: Refusal, after: Partial<GuestStream>, line: string | null, step: string][] = [
      ["the site is full", [409, "courts_at_once"], { phone: READY }, FULL, "ready"],
      ["no room for recordings", [409, "storage_exhausted"], { phone: READY }, FULL, "ready"],
      ["full, but this quick match has none left", [409, "courts_at_once"], { phone: READY, left: 0 }, null, "used"],
      ["full, but another match of it is live", [409, "courts_at_once"], { left: 1, active: onAir(M2), videoFixtureId: M2 }, OTHER, "live"],
      ["another match is live", [409, "trial_busy"], { left: 1, active: onAir(M2), videoFixtureId: M2 }, OTHER, "live"],
      ["it is already on", [409, "active_session"], { left: 2, active: onAir(M1), videoFixtureId: M1 }, null, "live"],
      ["the phone does not answer", [409, "phone_not_responding"], { phone: SILENT }, SAID_SILENT, "setup"],
      ["the phone does not answer, says only the start", [409, "phone_not_responding"], { phone: READY }, SAID_SILENT, "ready"],
      ["not available", [503, "stream_unavailable"], { phone: READY }, GENERIC, "ready"],
      ["too many taps", [429, undefined, { "retry-after": "60" }], { phone: READY }, GENERIC, "ready"],
      ["no code at all", [403], { phone: READY }, GENERIC, "ready"],
    ];
    for (const [why, refusal, after, line, want] of rows) {
      server.state = stream({ phone: READY });
      server.start = refusal;
      const c = await open();
      server.state = stream(after);
      await tap(c, "qm-stream-go");
      expect(step(c), why).toBe(want);
      const words = said(c);
      expect(ALL.filter((l) => words.includes(l)), why).toEqual(line === null ? [] : [line]);
      expect(words.split(line ?? "\u0000").length - 1, `${why}: said once`).toBe(line === null ? 0 : 1);
      c.unmount();
    }
    expect(rows).toHaveLength(11);
  });

  it("Live Stream on a page drawn before another match went live: the card turns to that stream and says why", async () => {
    server.state = stream({ left: 2, active: onAir(M2), videoFixtureId: M2 });
    const c = mount();
    await tap(c, "qm-stream-open");
    expect(step(c)).toBe("live");
    expect(said(c)).toContain("Mia v Noor");
    expect(said(c)).toContain(OTHER);
    c.unmount();
    // Its own match, started from another phone: that is what they asked for.
    server.state = stream({ left: 2, active: onAir(M1), videoFixtureId: M1 });
    const own = mount();
    await tap(own, "qm-stream-open");
    expect(step(own)).toBe("live");
    expect(ALL.filter((l) => said(own).includes(l))).toEqual([]);
    own.unmount();
  });

  it("the words go when what they were about is over", async () => {
    server.state = stream({ phone: READY });
    server.start = [409, "trial_busy"];
    const c = await open();
    server.state = stream({ left: 1, active: onAir(M2), videoFixtureId: M2 });
    await tap(c, "qm-stream-go");
    expect(said(c)).toContain(OTHER);
    server.state = stream({ left: 1, videoFixtureId: M2 });
    await pass(5 * SEC);
    expect(step(c)).toBe("replay");
    expect(said(c)).not.toContain(OTHER);
    c.unmount();
  });

  it("two quick taps on Go live start one stream", async () => {
    server.state = stream({ phone: READY });
    const c = await open();
    const go = propsOf(find(c, "qm-stream-go")!).onClick as () => void;
    go();
    go();
    await settle();
    expect(doorsTapped().filter((d) => d.endsWith("/start"))).toHaveLength(1);
    c.unmount();
  });
});

// The owner's ask of 2026-12-28. Where the focus goes, and that the row fits a phone, need a browser: the walk without a server has them.
describe("folding the card away", () => {
  const CLOSE = "Close this card";
  const row = (c: Card) => /<button[^>]*data-testid="qm-stream-expand"[\s\S]*?<\/button>/.exec(html(c))?.[0] ?? null;
  const inRow = (c: Card) => row(c)!.replace(/<svg[\s\S]*?<\/svg>/g, "").split(/<[^>]+>/).map((t) => t.trim()).filter((t) => t !== "");
  /** Everything the card draws, but the row. */
  const FOLDABLE: [string, Partial<QuickMatchStreamCardProps>, string[], boolean][] = [
    ["the offer", {}, ["Stream it live", "Beta", "3 free streams left"], false],
    ["a replay", { initial: stream({ left: 2, videoFixtureId: M2 }) }, ["Match 3 replay", "2 free streams left"], true],
    ["a replay after the last match", { initial: stream({ left: 2, videoFixtureId: M2 }), upNext: null }, ["Match 3 replay"], true],
    ["used, with a replay", { initial: stream({ left: 0, videoFixtureId: M2 }) }, ["Match 3 replay"], true],
    ["used, with nothing to play", { initial: stream({ left: 0 }) }, ["You have used your 3 free streams"], false],
  ];

  it("the close button leaves one row, with the step's title and what it says at its right; the row opens the card again (counted)", async () => {
    for (const [why, over, words, plays] of FOLDABLE) {
      device.set(FOLD_KEY, CARD_OPENED);
      const c = mount(over);
      expect([row(c), has(c, "the-player")], why).toEqual([null, plays]);
      const close = propsOf(find(c, "qm-stream-collapse")!);
      expect([close["aria-label"], close["aria-expanded"], close.type], why).toEqual([CLOSE, true, "button"]);
      const before = said(c);
      await tap(c, "qm-stream-collapse");
      expect(inRow(c), why).toEqual(words);
      expect(said(c), `${why}: and nothing else, the player included`).toBe(words.join(" "));
      expect([has(c, "the-player"), has(c, "qm-stream-collapse")], why).toEqual([false, false]);
      const opener = propsOf(find(c, "qm-stream-expand")!);
      expect(opener["aria-expanded"], why).toBe(false);
      // Both buttons name the same part of the card, and it is there in both.
      expect(opener["aria-controls"], why).toBe(close["aria-controls"]);
      expect(html(c), why).toContain(`id="${String(close["aria-controls"])}" hidden=""`);
      await tap(c, "qm-stream-expand");
      expect([said(c), row(c), has(c, "the-player")], why).toEqual([before, null, plays]);
      expect(html(c), why).toMatch(new RegExp(`id="${String(close["aria-controls"])}"(?! hidden)`));
      c.unmount();
    }
    expect(FOLDABLE).toHaveLength(5);
  });

  it("set-up and a stream have no close button, and are open whatever was folded (counted)", async () => {
    const fold = mount();
    await tap(fold, "qm-stream-collapse");
    fold.unmount();
    expect(device.size, "PREMISE: folded on this device").toBe(1);
    const never: [string, Card][] = [
      ["starting", mount({ initial: stream({ left: 2, active: onAir(M1, "warming") }) })],
      ["live", mount({ initial: stream({ left: 2, active: onAir(), videoFixtureId: M1 }) })],
    ];
    const setup = mount();
    await tap(setup, "qm-stream-expand");
    await tap(setup, "qm-stream-open");
    never.push(["setup", setup]);
    for (const [why, c] of never) expect([has(c, "qm-stream-collapse"), row(c)], why).toEqual([false, null]);
    server.state = stream({ phone: READY });
    await pass(5 * SEC);
    expect([step(setup), has(setup, "qm-stream-collapse"), row(setup)]).toEqual(["ready", false, null]);
    expect(never).toHaveLength(3);
    for (const [, c] of never) c.unmount();
  });

  it("the wait for a replay: open after an earlier fold, closed by its own X, and opened again by the replay", async () => {
    const offer = mount();
    await tap(offer, "qm-stream-collapse");
    offer.unmount();
    server.state = stream({ left: 2, replayComingFixtureId: M1 });
    const c = mount({ initial: server.state });
    expect([step(c), row(c), has(c, "the-player")]).toEqual(["preparing", null, true]);
    await tap(c, "qm-stream-collapse");
    expect([row(c) !== null, has(c, "the-player")], "closed").toEqual([true, false]);
    server.state = stream({ left: 2, videoFixtureId: M1 });
    await pass(60 * SEC);
    expect([step(c), row(c), has(c, "the-player")], "the replay is there").toEqual(["replay", null, true]);
    c.unmount();
  });

  it("replays of two matches: the newest plays, and a button plays the other", async () => {
    const c = mount({ initial: stream({ left: 1, videoFixtureId: M2, replays: [M2, M1] }) });
    const pills = () => [...html(c).matchAll(/aria-pressed="(true|false)"[^>]*>([^<]+)</g)].map((m) => [m[2], m[1]]);
    expect(pills()).toEqual([["Match 3", "true"], ["Match 2", "false"]]);
    expect(said(c)).toContain("Match 3 replay");
    const older = c.tree().find((el) => propsOf(el)["aria-pressed"] === false)!;
    (propsOf(older).onClick as () => void)();
    await settle();
    expect(pills()).toEqual([["Match 3", "false"], ["Match 2", "true"]]);
    expect(said(c)).toContain("Match 2 replay");
    expect(player.props.at(-1)).toMatchObject({ fixtureId: M1 });
    c.unmount();
    const one = mount({ initial: stream({ left: 2, videoFixtureId: M1, replays: [M1] }) });
    expect(has(one, "qm-stream-replays"), "one match: no buttons").toBe(false);
    one.unmount();
  });

  it("a chosen replay holds until the next stream, and then the newest one plays", async () => {
    const c = mount({ initial: stream({ left: 1, videoFixtureId: M2, replays: [M2, M1] }) });
    const choose = async () => {
      (propsOf(c.tree().filter((el) => propsOf(el)["aria-pressed"] !== undefined).at(-1)!).onClick as () => void)();
      await settle();
    };
    await choose();
    html(c);
    expect(player.props.at(-1), "PREMISE: the older one plays").toMatchObject({ fixtureId: M1 });
    server.state = stream({ left: 1, active: onAir(M2), phone: READY, videoFixtureId: M2, replays: [M2, M1] });
    await tap(c, "qm-stream-open");
    expect(step(c)).toBe("live");
    server.state = stream({ left: 0, videoFixtureId: M2, replays: [M2, M1] });
    await pass(20 * SEC);
    expect(step(c)).toBe("used");
    html(c);
    expect(player.props.at(-1), "the same match again: still the newest").toMatchObject({ fixtureId: M2 });
    c.unmount();
  });

  it("the title and the close button stand above the video", () => {
    const c = mount({ initial: stream({ left: 2, videoFixtureId: M1 }) });
    const page = html(c);
    const [close, player] = [page.indexOf('data-testid="qm-stream-collapse"'), page.indexOf("the-player")];
    expect(close).toBeGreaterThan(-1);
    expect(player).toBeGreaterThan(close);
    c.unmount();
  });

  it("is remembered on this device, for this quick match, and so is opening it again; the token is not kept", async () => {
    const c = mount();
    await tap(c, "qm-stream-collapse");
    c.unmount();
    expect(row(mount()), "the next visit").not.toBeNull();
    const REPLAY = { initial: stream({ left: 2, videoFixtureId: M2 }) };
    const replay = mount(REPLAY);
    await tap(replay, "qm-stream-collapse");
    replay.unmount();
    expect(row(mount(REPLAY)), "a replay closed too").not.toBeNull();
    expect(row(mount({ ...REPLAY, quickMatchId: "00000000-0000-4000-a000-000000000002" })), "another quick match's").toBeNull();
    expect(JSON.stringify([...device])).toContain(QM);
    expect(JSON.stringify([...device])).not.toMatch(/qm_|TTTT/);
    const again = mount();
    await tap(again, "qm-stream-expand");
    again.unmount();
    expect(row(mount()), "opened, and open on the next visit").toBeNull();
  });

  it("starts closed when there is nothing to play, with Beta on the row, and open with a replay", () => {
    device.clear();
    expect(inRow(mount())).toEqual(["Stream it live", "Beta", "3 free streams left"]);
    expect(row(mount({ initial: stream({ left: 2, videoFixtureId: M2 }) }))).toBeNull();
  });

  it("the first paint is the server's own: what this device keeps is read after it, and once", async () => {
    const over = { initial: stream({ left: 2, videoFixtureId: M2 }) };
    const c = mount(over);
    await tap(c, "qm-stream-collapse");
    c.unmount();
    const first = renderToStaticMarkup(<QuickMatchStreamCard {...props(over)} />);
    expect(first).toContain("qm-stream-collapse");
    expect(first).not.toContain("qm-stream-expand");
    const other = mount(over);
    expect(row(other), "PREMISE: it is folded after that").not.toBeNull();
    // Opened in another tab meanwhile: this page does not change under the person looking at it.
    device.clear();
    other.rerender(props(over));
    expect(row(other)).not.toBeNull();
    other.unmount();
  });

  it("a stream and the wait for its replay open it; a new replay stays open, once, also a second one of the same match", async () => {
    const LIVE = stream({ left: 2, active: onAir(), videoFixtureId: M1 });
    const FIRST = stream({ left: 2, videoFixtureId: M1 });
    const fold = mount({ upNext: M2 });
    await tap(fold, "qm-stream-collapse");
    fold.unmount();
    // A page opened on the live stream, and left open to the replay.
    server.state = LIVE;
    const c = mount({ initial: LIVE, upNext: M2 });
    expect([step(c), row(c)]).toEqual(["live", null]);
    server.state = stream({ left: 2, replayComingFixtureId: M1 });
    await pass(15 * SEC);
    expect([step(c), row(c)]).toEqual(["preparing", null]);
    server.state = FIRST;
    await pass(15 * SEC);
    expect([step(c), row(c), has(c, "the-player")], "the new replay").toEqual(["replay", null, true]);
    await tap(c, "qm-stream-collapse");
    expect(row(c)).not.toBeNull();
    c.unmount();
    expect(row(mount({ initial: FIRST, upNext: M2 })), "folded with it there: it stays folded").not.toBeNull();
    expect(row(mount({ initial: stream({ left: 1, videoFixtureId: M1 }), upNext: M2 })), "streamed again since").toBeNull();
    expect(row(mount({ initial: stream({ left: 1, videoFixtureId: M2 }), upNext: M2 })), "another match's").toBeNull();
  });

  it("a stream that comes to nothing opens it only while it lasts", async () => {
    const fold = mount();
    await tap(fold, "qm-stream-collapse");
    fold.unmount();
    server.state = stream();
    const c = mount({ initial: stream({ left: 2, active: onAir(M1, "warming") }) });
    expect(row(c)).toBeNull();
    await pass(15 * SEC);
    expect(step(c)).toBe("idle");
    expect(row(c), "their choice still stands").not.toBeNull();
    c.unmount();
  });

  it("a Go live with no answer, Cancel, then folded: the stream that shows up opens the card", async () => {
    server.state = stream({ phone: READY });
    const c = await open({ initial: server.state });
    slow = (door) => (door.endsWith("/start") ? Infinity : 0);
    await tap(c, "qm-stream-go");
    await pass(15 * SEC);
    await tap(c, "qm-stream-cancel");
    await tap(c, "qm-stream-collapse");
    expect(row(c)).not.toBeNull();
    server.state = stream({ left: 2, active: onAir(), phone: READY, videoFixtureId: M1 });
    await pass(5 * SEC);
    expect([step(c), row(c), has(c, "qm-stream-stop")]).toEqual(["live", null, true]);
    c.unmount();
  });

  it("the card that folds again by itself puts the focus on its row when the focus was in the card, and leaves it on Score", async () => {
    let checked = 0;
    for (const onScore of [false, true]) {
      device.set(FOLD_KEY, CARD_OPENED);
      kept.clear();
      page.activeElement = null;
      server.state = stream({ phone: READY });
      const c = await open({ initial: server.state });
      slow = (door) => (door.endsWith("/start") ? Infinity : 0);
      await tap(c, "qm-stream-go");
      await pass(15 * SEC);
      await tap(c, "qm-stream-cancel");
      await tap(c, "qm-stream-collapse");
      const rowRef = propsOf(find(c, "qm-stream-expand")!).ref as { current: unknown };
      server.state = stream({ left: 2, active: onAir(M1, "warming"), phone: READY });
      await pass(5 * SEC);
      expect([step(c), row(c)], "PREMISE: their stream turned up, so the card is open").toEqual(["live", null]);
      server.after = () => void (server.state = stream());
      await tap(c, "qm-stream-stop");
      // The harness has no DOM: the row's node is there again when the card folds. The button they tapped is gone from the page by then, or
      // they went on to Score meanwhile.
      const focused: unknown[] = [];
      rowRef.current = { focus: (o: unknown) => void focused.push(o) };
      if (onScore) page.activeElement = { id: "score" };
      await tap(c, "qm-stream-stop-yes");
      expect([step(c), row(c) !== null], "PREMISE: stopped before the picture, folded again").toEqual(["idle", true]);
      expect(focused, onScore ? "on Score" : "in the card").toHaveLength(onScore ? 0 : 1);
      expect(announced(c)).toBe(onScore ? "Stream it live" : "");
      checked++;
      c.unmount();
    }
    expect(checked).toBe(2);
  });

  it("a browser that keeps nothing, or throws when asked: folding works on the page, and is only forgotten (counted)", async () => {
    const REPLAY = { initial: stream({ left: 2, videoFixtureId: M2 }) };
    const no = () => { throw new DOMException("denied", "SecurityError"); };
    const refusals: [string, () => void][] = [
      ["reading and writing throw", () => vi.stubGlobal("localStorage", { getItem: no, setItem: no, removeItem: no })],
      ["there is none", () => vi.stubGlobal("localStorage", undefined)],
    ];
    for (const [why, refuseStorage] of refusals) {
      refuseStorage();
      const c = mount(REPLAY);
      await tap(c, "qm-stream-collapse");
      expect(row(c), why).not.toBeNull();
      await tap(c, "qm-stream-expand");
      expect(row(c), why).toBeNull();
      await tap(c, "qm-stream-collapse");
      c.unmount();
      expect(row(mount(REPLAY)), why).toBeNull();
    }
    expect(refusals).toHaveLength(2);
  });
});

describe("what is drawn", () => {
  const SHOWN: [string, Partial<QuickMatchStreamCardProps>][] = [
    ["idle", {}],
    ["starting", { initial: stream({ left: 2, active: onAir(M1, "warming") }) }],
    ["live", { initial: stream({ left: 2, active: onAir(), videoFixtureId: M1 }) }],
    ["stopping", { initial: stream({ left: 2, active: onAir(M1, "ending") }) }],
    ["replay", { initial: stream({ left: 2, videoFixtureId: M1 }), upNext: M2 }],
    ["used", { initial: stream({ left: 0, videoFixtureId: M1 }) }],
  ];

  it("no step writes the home token, a balance or a destination into the page, and every step has its named region (counted)", async () => {
    let checked = 0;
    const cards = [...SHOWN.map(([why, over]) => [why, mount(over)] as const), ["set-up", await open()] as const];
    for (const [why, c] of cards) {
      const out = html(c);
      expect(out, why).not.toContain("qm_");
      expect(out, why).not.toMatch(/balance|destination|YouTube/i);
      expect(out, why).toMatch(/aria-labelledby="[^"]+"/);
      expect(out, why).not.toContain("quickMatch.stream.");
      checked++;
      c.unmount();
    }
    expect(checked).toBe(7);
  });

  it("server-rendered in every language it says its own words, never a key or English left over (counted)", async () => {
    let checked = 0;
    const seen = new Map<string, Set<string>>();
    for (const locale of LOCALES) {
      const dict = (await import(`@/dictionaries/${locale}/ui.json`)).default as Dict;
      for (const [why, over] of SHOWN) {
        const out = renderToStaticMarkup(<DictProvider dict={dict} locale={locale}><QuickMatchStreamCard {...props(over)} /></DictProvider>);
        expect(out, `${locale} ${why}`).not.toMatch(/quickMatch\.|\{\w+\}/);
        const title = /data-testid="qm-stream-title"[^>]*>([^<]+)</.exec(out)?.[1] ?? /data-testid="qm-stream-expand"[\s\S]*?<span id=[^>]*>([^<]+)</.exec(out)?.[1];
        expect(title, `${locale} ${why} has a title`).toEqual(expect.stringMatching(/\S/));
        if (!seen.has(why)) seen.set(why, new Set());
        seen.get(why)!.add(title!);
        checked++;
      }
    }
    expect(checked).toBe(LOCALES.length * SHOWN.length);
    for (const [why, titles] of seen) expect(titles.size, `${why}: a title per language`).toBeGreaterThanOrEqual(3);
  });

  it("every button and link is at least 44px tall and shows its focus (counted)", async () => {
    server.state = stream({ phone: READY });
    let checked = 0;
    const cards = [...SHOWN.map(([why, over]) => [why, mount(over)] as const), ["ready", await open()] as const];
    server.state = stream();
    browser(ANDROID);
    cards.push(["set-up", await open()] as const);
    for (const [why, c] of cards) {
      for (const el of c.tree().filter((e) => e.type === "button" || (typeof propsOf(e).href === "string"))) {
        const cls = String(propsOf(el).className);
        expect(cls, `${why} ${String(propsOf(el)["data-testid"])}`).toMatch(/\bmin-h-1[1-4]\b/);
        expect(cls, `${why} ${String(propsOf(el)["data-testid"])}`).toContain("focus-visible:outline");
        checked++;
      }
      c.unmount();
    }
    expect(checked).toBeGreaterThanOrEqual(12);
  });
});
