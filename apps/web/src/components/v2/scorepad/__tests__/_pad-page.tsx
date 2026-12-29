// Test-only (no `.test.` in the name, so vitest never collects it): the REAL pads as a page an analytics SDK reads, with players in them whose names
// are in no label of a pad. For the presses of pad-click-names.test.tsx (PostHog) and pad-click-crumbs.test.ts (Sentry). The file that imports it
// mocks posthog-js, which the pad imports.
import { createElement, type ComponentProps, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { expect } from "vitest";
import { builtinModules } from "@seazn/engine/sports";
import { makeEnvelope } from "@seazn/engine/testkit";
import type { ModuleEvent } from "@seazn/engine/sport";
import en from "@/dictionaries/en/ui.json";
import { DictProvider } from "@/components/i18n/dict-provider";
import type { MemberIn, SideInfo } from "@/components/v2/fixture-console";
import type { Dict } from "@/lib/i18n-constants";
import { ScorePad } from "../registry";
import { ballSeq } from "../v3/__tests__/_cricket-fold";
import { PhoneShell } from "../v3/phone/phone-shell";
import { GuidedSheet } from "../v3/guided-sheet";

export const ORIGIN = "https://seaznsports.com";
export const MATCH_PAGE = `${ORIGIN}/o/lakeside/c/spring-cup/d/open/f/12`;
/** A page of no pad's, for a pad that is one day drawn somewhere else. */
export const ELSEWHERE = `${ORIGIN}/o/lakeside/scoring`;
/** Words that are in no label of a pad. */
export const PEOPLE = { home: ["Zuleika Quint", "Oberon Vasht"], away: ["Ximena Jarrow", "Thaddeus Pell"] };
const NAMES = /zuleika|quint|oberon|vasht|ximena|jarrow|thaddeus|pell\b/i;

/** A page's element as the SDK reads one, out of React's own markup. */
export interface El {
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
export function pageOf(markup: string): El[] {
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

export const naming = (list: readonly string[]) => list.filter((e) => NAMES.test(e));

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
export const NAMELESS_AT_THE_START = ["carrom"];
export function wide(sportKey: string): string {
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
export const phone = () =>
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
export const SPORTS = builtinModules.map((m) => m.key);
