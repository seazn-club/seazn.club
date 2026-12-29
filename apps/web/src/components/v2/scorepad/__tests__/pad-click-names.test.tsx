// A press on a scoring pad sends no person's name to PostHog. The REAL posthog-js under the REAL client file (_real-posthog.ts) hears a click on each
// button of the REAL pads, and what is read is each event as it leaves.
//
// Every engine sport at desktop width, each with two players for sides and players in its line-ups; on a phone, football's sheet of scorers, which
// stands for all: the phone pads share one frame.
import { createElement, type ComponentProps, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { builtinModules } from "@seazn/engine/sports";
import { makeEnvelope } from "@seazn/engine/testkit";
import type { ModuleEvent } from "@seazn/engine/sport";
import en from "@/dictionaries/en/ui.json";
import { DictProvider } from "@/components/i18n/dict-provider";
import type { MemberIn, SideInfo } from "@/components/v2/fixture-console";
import type { Dict } from "@/lib/i18n-constants";
import { boot, choose, documentStub, events, installRealPosthog, visit } from "@/lib/__tests__/_real-posthog";
import { ScorePad } from "../registry";
import { ballSeq } from "../v3/__tests__/_cricket-fold";
import { PhoneShell } from "../v3/phone/phone-shell";
import { GuidedSheet } from "../v3/guided-sheet";

// The SDK looks at the browser once, when it is imported, and the pad imports it: `boot` brings the real one in, once there is a browser.
vi.mock("posthog-js", () => ({ default: {} }));
installRealPosthog();

const ORIGIN = "https://seaznsports.com";
const MATCH_PAGE = `${ORIGIN}/o/lakeside/c/spring-cup/d/open/f/12`;
/** A page of no pad's, for a pad that is one day drawn somewhere else. */
const ELSEWHERE = `${ORIGIN}/o/lakeside/scoring`;
/** Words that are in no label of a pad. */
const PEOPLE = { home: ["Zuleika Quint", "Oberon Vasht"], away: ["Ximena Jarrow", "Thaddeus Pell"] };
const NAMES = /zuleika|quint|oberon|vasht|ximena|jarrow|thaddeus|pell\b/i;

/** A page's element as the SDK reads one, out of React's own markup. */
interface El {
  nodeType: number;
  tagName: string;
  attributes: { name: string; value: string }[];
  childNodes: unknown[];
  parentNode: El | null;
  previousElementSibling: El | null;
  className: string;
  id: string;
  getAttribute: (name: string) => string | null;
}
const VOID = new Set(["input", "br", "img", "hr"]);
const said = (raw: string) => raw.replace(/&quot;/g, '"').replace(/&#x27;/g, "'").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&amp;/g, "&");
function pageOf(markup: string): El[] {
  const make = (tagName: string, tag: string, parent: El | null): El => {
    const attributes = [...tag.matchAll(/([\w:-]+)="([^"]*)"/g)].map(([, name, value]) => ({ name: name!, value: said(value!) }));
    const get = (name: string) => attributes.find((a) => a.name === name)?.value ?? null;
    const before = (parent?.childNodes.filter((c) => (c as El).nodeType === 1).at(-1) as El | undefined) ?? null;
    const el: El = { nodeType: 1, tagName: tagName.toUpperCase(), attributes, childNodes: [], parentNode: parent, previousElementSibling: before, className: get("class") ?? "", id: get("id") ?? "", getAttribute: get };
    parent?.childNodes.push(el);
    return el;
  };
  const body = make("body", "", null);
  const found: El[] = [];
  let at = body;
  for (const [, close, tag, rest, text] of markup.replace(/<!--.*?-->/g, "").matchAll(/<(\/?)([a-zA-Z][\w-]*)((?:\s+[\w:-]+(?:="[^"]*")?)*)\s*\/?>|([^<]+)/g)) {
    if (text !== undefined) at.childNodes.push({ nodeType: 3, textContent: said(text), parentNode: at });
    else if (close === "/") at = at.parentNode!;
    else {
      const el = make(tag!, rest!, at);
      found.push(el);
      if (!VOID.has(tag!.toLowerCase())) at = el;
    }
  }
  expect(at, "rig: every element is closed").toBe(body);
  return found;
}

/** Every button of this markup is pressed on that page. `raw`: what the SDK made of each press; `sent`: what left. */
async function pressAll(markup: string, page: string) {
  visit(page);
  choose("accepted");
  vi.stubGlobal("MouseEvent", class {});
  Object.assign(window, { getComputedStyle: () => ({ getPropertyValue: () => "" }) });
  const listeners: ((e: unknown) => void)[] = [];
  vi.spyOn(documentStub, "addEventListener").mockImplementation(((type: string, listener: (e: unknown) => void) => type === "click" && listeners.push(listener)) as never);
  const client = await boot();
  const raw: string[] = [];
  const before = client.config.before_send as (e: unknown) => unknown;
  client.config.before_send = ((e: unknown) => (raw.push(JSON.stringify(e)), before(e))) as never;
  // The project's own setting, which the shared rig holds back: PostHog records clicks.
  client.autocapture!.onRemoteConfig({ autocapture_opt_out: false } as never);
  expect(client.autocapture!.isEnabled && listeners.length, "premise: the SDK listens for clicks").toBe(1);
  raw.length = events.length = 0;
  const buttons = pageOf(markup).filter((el) => el.tagName === "BUTTON");
  for (const target of buttons) for (const listener of listeners) listener({ type: "click", target });
  const clicks = events.filter((e) => e.event === "$autocapture");
  expect(clicks.length, "each press is still an event").toBe(buttons.length);
  return { raw: raw.filter((e) => e.includes("$autocapture")), sent: clicks };
}
const naming = (list: readonly string[]) => list.filter((e) => NAMES.test(e));

const member = (id: string, name: string): MemberIn => ({ person_id: id, full_name: name, squad_number: null, default_position_key: null, is_captain: false, roles: [] });
/** A player for a name, and enough of them for a cricket team: there the names are of who bats and who bowls. */
const side = (s: "home" | "away"): SideInfo => {
  const members = Array.from({ length: 11 }, (_, i) => member(`${s === "home" ? "H" : "A"}-${i + 1}`, `${PEOPLE[s][i % 2]} ${i}`));
  return { id: `ent-${s}`, name: PEOPLE[s][0]!, members, lineup: members.map((m, i) => ({ person_id: m.person_id, full_name: m.full_name, slot: "starting", position_key: null, order_no: i + 1, roles: [] })) };
};
const inEnglish = (node: ReactNode) => renderToStaticMarkup(<DictProvider {...({ dict: en as unknown as Dict, locale: "en" } as ComponentProps<typeof DictProvider>)}>{node}</DictProvider>);
/** Cricket names nobody before somebody bats. */
const [ballType, ballPayload] = ballSeq()("cricket.ball", { striker: "H-1", nonStriker: "H-2", bowler: "A-11" });
const FIRST_BALL = { type: ballType, payload: ballPayload };
/** Carrom's first question is about the break, and its pad says the sides over the score alone. */
const NAMELESS_AT_THE_START = ["carrom"];
function wide(sportKey: string): string {
  const mod = builtinModules.find((m) => m.key === sportKey)!;
  const defaults = mod.configSchema.safeParse({});
  const cfg = defaults.success ? defaults.data : mod.configSchema.parse(Object.values(mod.variants ?? {})[0]);
  return inEnglish(
    createElement(ScorePad, {
      fixtureId: `fx-${sportKey}`, sportKey, moduleVersion: mod.version, resolvedConfig: cfg, home: side("home"), away: side("away"),
      initialEvents: [{ type: "core.start", payload: {} }, ...(sportKey === "cricket" ? [FIRST_BALL] : [])].map((e, i) => makeEnvelope(i + 1, e as ModuleEvent)),
      auth: { kind: "device_link", token: "dl_test" }, identity: { recordedBy: null, deviceLinkId: "dl-1" }, entitlements: {}, stageKind: "league", rulesVersion: 1, canOrganise: false,
    }),
  );
}
/** A sheet that asks for a player, in the phone pad's own frame. */
const phone = () =>
  inEnglish(
    <PhoneShell onBack={null} status={null}>
      <GuidedSheet
        spec={{ title: "Goal", steps: [{ id: "scorer", kind: "person", title: "Who?", side: "home", candidates: ["H-1", "H-2"] }], build: () => ({ type: "x", payload: {} }) } as never}
        views={{ home: { squad: [] }, away: { squad: [] } } as never}
        personNames={{ "H-1": PEOPLE.home[0]!, "H-2": PEOPLE.home[1]! }}
        t={(key: string) => key}
        onComplete={() => {}}
      />
    </PhoneShell>,
  );
const SPORTS = builtinModules.map((m) => m.key);

describe("a press on a pad", () => {
  it.each(SPORTS)("%s, desktop: every button is still counted, by its own name, and nobody's name is in it", async (sport) => {
    const { raw, sent } = await pressAll(wide(sport), MATCH_PAGE);
    expect(raw.length, "anti-vacuity: buttons pressed").toBeGreaterThan(3);
    expect(naming(raw).length > 0, "anti-vacuity: the SDK itself takes a name along").toBe(!NAMELESS_AT_THE_START.includes(sport));
    expect(naming(sent.map((e) => JSON.stringify(e)))).toEqual([]);
    expect(sent.filter((e) => /attr__data-(testid|role|tile-id|key)="[^"]+"/.test(String(e.properties.$elements_chain))).length, "which button it was").toBe(sent.length);
  });

  it("on a phone, the sheet that asks who scored", async () => {
    const { raw, sent } = await pressAll(phone(), `${ORIGIN}/score/dl_secret`);
    expect(naming(raw).length, "anti-vacuity: both players' buttons").toBeGreaterThanOrEqual(2);
    expect(naming(sent.map((e) => JSON.stringify(e)))).toEqual([]);
  });

  it.each([["desktop", () => wide("badminton")], ["phone", phone]] as const)("a pad on a page we do not know yet (%s) keeps the names too", async (_width, markup) => {
    const { raw, sent } = await pressAll(markup(), ELSEWHERE);
    expect(naming(raw).length).toBeGreaterThan(0);
    expect(naming(sent.map((e) => JSON.stringify(e)))).toEqual([]);
  });

  const LINEUP = '<section data-testid="lineup"><button data-testid="lineup-remove" title="Remove Ximena Jarrow" aria-label="Remove Ximena Jarrow">x <span>Ximena Jarrow</span></button></section>';
  it.each([
    ["the match page", MATCH_PAGE],
    ["a scorer's own link", `${ORIGIN}/score/dl_secret`],
  ])("nor in what is beside the pad on %s", async (_name, page) => {
    const { raw, sent } = await pressAll(LINEUP, page);
    expect(naming(raw)).toHaveLength(1);
    expect(naming(sent.map((e) => JSON.stringify(e)))).toEqual([]);
  });

  it("what stays: the elements, their places, and an own name of the pad's that has the shape of one", async () => {
    const { sent } = await pressAll('<main id="m"><div data-role="v3-tiles"><i>a</i><button data-tile-id="goal-home" data-key="Zuleika Quint" data-player="p-1" aria-label="Goal, Zuleika &quot;Zu;div.x&quot; Quint" class="px-3 hover:x">Zuleika Quint</button></div></main>', MATCH_PAGE);
    const { $elements_chain, $elements, $event_type, $pathname, ...rest } = sent[0]!.properties;
    expect({ $elements_chain, $event_type, $pathname }).toEqual({
      $elements_chain:
        'button:attr__data-tile-id="goal-home"nth-child="2"nth-of-type="1";div:attr__data-role="v3-tiles"nth-child="1"nth-of-type="1";main:nth-child="1"nth-of-type="1";body:nth-child="1"nth-of-type="1"',
      $event_type: "click",
      $pathname: "/o/lakeside/c/spring-cup/d/open/f/12",
    });
    expect($elements).toEqual([
      { tag_name: "button", "attr__data-tile-id": "goal-home", nth_child: 2, nth_of_type: 1 },
      { tag_name: "div", "attr__data-role": "v3-tiles", nth_child: 1, nth_of_type: 1 },
      { tag_name: "main", nth_child: 1, nth_of_type: 1 },
      { tag_name: "body", nth_child: 1, nth_of_type: 1 },
    ]);
    expect(rest).not.toHaveProperty("$el_text");
  });

  it("a press anywhere else keeps its words", async () => {
    const { sent } = await pressAll('<div><a href="/pricing"></a><button aria-label="See prices">Start free</button></div>', `${ORIGIN}/en/pricing`);
    expect(sent[0]!.properties).toMatchObject({ $el_text: "Start free" });
    expect(sent[0]!.properties.$elements_chain).toContain('attr__aria-label="See prices"');
  });
});
