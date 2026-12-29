// A press on a scoring pad leaves no person's name in the list of last steps that goes to Sentry with an error (its "breadcrumbs"). The REAL
// @sentry/nextjs client, loaded by the REAL lib/sentry-browser.ts, hears a click on each button of the REAL pads, and what is read is the error's
// own envelope on its way out. The pads are those of pad-click-names.test.tsx, where the same is asked of PostHog.
//
// The SDK keeps one client per process and takes hold of `document` when it starts, so it is loaded once.
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { TEST_DSN, stubConsent } from "@/lib/__tests__/_browser-sentry";
import { ELSEWHERE, MATCH_PAGE, NAMELESS_AT_THE_START, naming, ORIGIN, pageOf, phone, SPORTS, wide } from "./_pad-page";

vi.mock("@sentry/nextjs", async () => {
  const { createRequire: requireFrom } = await import("node:module");
  const { dirname, join } = await import("node:path");
  const fromNextjs = requireFrom(requireFrom(import.meta.url).resolve("@sentry/nextjs"));
  return fromNextjs(join(dirname(fromNextjs.resolve("@sentry/nextjs")), "index.client.js"));
});
vi.mock("posthog-js", () => ({ default: {} }));

type Crumb = { category?: string; message?: string };
type Client = { getOptions(): { beforeBreadcrumb: (crumb: Crumb, hint?: unknown) => Crumb | null }; flush(timeout?: number): PromiseLike<boolean> };
const bodies: string[] = [];
const raw: Crumb[] = [];
let errors = 0;
const heard = new Map<string, ((e: unknown) => void)[]>();
let facade: typeof import("@/lib/sentry-browser");
let client: Client;

beforeAll(async () => {
  vi.stubEnv("NEXT_PUBLIC_SENTRY_DSN", TEST_DSN);
  stubConsent("accepted");
  vi.stubGlobal("fetch", async (_url: unknown, init?: { body?: unknown }) => {
    bodies.push(typeof init?.body === "string" ? init.body : new TextDecoder().decode(init?.body as Uint8Array));
    return new Response("{}", { status: 200 });
  });
  vi.stubGlobal("location", new URL(ORIGIN));
  vi.stubGlobal("document", { addEventListener: (type: string, f: (e: unknown) => void) => heard.set(type, [...(heard.get(type) ?? []), f]) });
  facade = await import("@/lib/sentry-browser");
  expect(await facade.loadBrowserSentry(), "the real SDK loaded and initialised").toBe(true);
  client = facade.sentryClient() as unknown as Client;
  const options = client.getOptions();
  const before = options.beforeBreadcrumb;
  options.beforeBreadcrumb = (crumb, hint) => (raw.push({ ...crumb }), before(crumb, hint));
});
beforeEach(() => {
  facade.clearBreadcrumbs();
  raw.length = bodies.length = 0;
});

/** Each of these elements is pressed (or typed in) on that page, and then something goes wrong. `raw`: what the SDK wrote of each; `sent`: what left. */
async function pressAll(markup: string, page: string, { tag = "BUTTON", type = "click" } = {}) {
  vi.stubGlobal("location", new URL(page));
  const targets = pageOf(markup).filter((el) => el.tagName === tag);
  expect(heard.get(type)?.length, "premise: the SDK listens").toBeGreaterThan(0);
  for (const target of targets) for (const listener of heard.get(type)!) listener({ type, target });
  // Numbered: the SDK sends the same error only once.
  facade.captureException(new Error(`something went wrong, ${++errors}`));
  await client.flush(2000);
  const events = bodies.flatMap((b) => b.split("\n")).filter((line) => line.includes('"breadcrumbs"'));
  expect(events, "one error leaves").toHaveLength(1);
  const sent = (JSON.parse(events[0]!) as { breadcrumbs: Crumb[] }).breadcrumbs.filter((c) => c.category?.startsWith("ui."));
  expect(sent.length, "each press is still a step").toBe(targets.length);
  return { raw: raw.filter((c) => c.category?.startsWith("ui.")).map((c) => String(c.message)), sent, whole: events[0]! };
}

describe("a press on a pad, in Sentry's list of last steps", () => {
  it("no sport's pad at desktop width leaves a name, and each step still says which button it was", async () => {
    const named: string[] = [];
    let presses = 0;
    for (const sport of SPORTS) {
      facade.clearBreadcrumbs();
      raw.length = bodies.length = 0;
      const { raw: wrote, sent, whole } = await pressAll(wide(sport), MATCH_PAGE);
      if (naming(wrote).length > 0) named.push(sport);
      presses += sent.length;
      expect(naming([whole]), sport).toEqual([]);
      expect(sent.filter((c) => /\[data-(testid|role|tile-id|key)="[^"]+"\]/.test(String(c.message))).length, sport).toBe(sent.length);
    }
    expect(presses, "anti-vacuity: buttons pressed").toBeGreaterThan(SPORTS.length * 3);
    // The SDK takes no text of an element, only four of its attributes: a pad that says its names as text alone never told it one.
    expect(named.length, `anti-vacuity: the SDK itself takes a name along (${named.join(", ")})`).toBeGreaterThan(3);
    expect(named.filter((sport) => NAMELESS_AT_THE_START.includes(sport))).toEqual([]);
  });

  const PLAYER = '<section data-testid="lineup"><button data-testid="lineup-remove" title="Remove Ximena Jarrow" aria-label="Remove Ximena Jarrow">x</button></section>';
  it.each([
    ["the match page", MATCH_PAGE, PLAYER],
    ["a scorer's own link", `${ORIGIN}/score/dl_secret`, PLAYER],
    ["a page we do not know yet, inside a wide pad's frame", ELSEWHERE, `<div data-role="pad-v3">${PLAYER}</div>`],
    ["a page we do not know yet, inside a phone pad's frame", ELSEWHERE, `<div data-role="phone-pad"><div><div><div><div>${PLAYER}</div></div></div></div></div>`],
  ])("a player's button on %s", async (_name, page, markup) => {
    const { raw: wrote, sent, whole } = await pressAll(markup, page);
    expect(naming(wrote), "anti-vacuity: the SDK itself takes the name along").toHaveLength(1);
    expect(naming([whole])).toEqual([]);
    expect(sent[0]!.message).toMatch(/section\[data-testid="lineup"\] > button\[data-testid="lineup-remove"\]$/);
  });

  it("nor does typing in a field that is named after a player", async () => {
    const field = '<label><input data-testid="squad-number" aria-label="Number of Ximena Jarrow" name="Ximena Jarrow"></label>';
    const { raw: wrote, sent, whole } = await pressAll(field, MATCH_PAGE, { tag: "INPUT", type: "keypress" });
    expect(naming(wrote)).toHaveLength(1);
    expect(naming([whole])).toEqual([]);
    expect(sent[0]).toMatchObject({ category: "ui.input", message: 'body > label > input[data-testid="squad-number"]' });
  });

  it("an own name of the pad's counts only if it has the shape of one", async () => {
    const { sent } = await pressAll('<div data-role="v3-tiles"><button id="p" class="px-3" data-tile-id="goal-home" data-key="Zuleika Quint" title="Goal, Zuleika Quint">g</button></div>', MATCH_PAGE);
    expect(sent[0]!.message).toBe('body > div[data-role="v3-tiles"] > button[data-tile-id="goal-home"]');
  });

  it("with no element to read, a pad page's step says nothing", () => {
    vi.stubGlobal("location", new URL(MATCH_PAGE));
    const step = { category: "ui.click", message: 'button[aria-label="Goal, Zuleika Quint"]' };
    expect(client.getOptions().beforeBreadcrumb(step, undefined)).toEqual({ category: "ui.click", message: "" });
    // Not a press: another step of the same page is left as it is.
    expect(client.getOptions().beforeBreadcrumb({ category: "console", message: "one" }, undefined)).toEqual({ category: "console", message: "one" });
  });

  it("a press anywhere else keeps its words", async () => {
    const { sent } = await pressAll('<div><button class="btn" aria-label="See prices">Start free</button></div>', `${ORIGIN}/en/pricing`);
    expect(sent[0]!.message).toBe('body > div > button.btn[aria-label="See prices"]');
  });

  it("on a phone, the sheet that asks who scored", async () => {
    const { sent, whole } = await pressAll(phone(), `${ORIGIN}/score/dl_secret`);
    expect(sent.length, "both players' buttons are among them").toBeGreaterThanOrEqual(2);
    expect(naming([whole])).toEqual([]);
  });
});
