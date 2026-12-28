// "This voids entry 5: ..." on the device page. An entry that the ledger's own short words have no sentence for was written out as it is stored ("class:
// yellow, reason: time_wasting"), right over the pad's list, which says it properly. So it says what that list says. One such entry of every sport, on the
// real page with the real pad in it: the two are read off the same screen.
import { describe, expect, it } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { foldMatch, type EventEnvelope, type LineupPair } from "@seazn/engine/core";
import { builtinModules } from "@seazn/engine/sports";
import { defaultLineupPair } from "@seazn/engine/testkit";
import { DeviceScorePad, type PadEventIn } from "@/components/v2/device-score-pad";
import type { SideInfo } from "@/components/v2/fixture-console";

type Payload = Record<string, unknown>;
type Entry = readonly [type: string, payload?: Payload];
const LINK = "link-mine";
const at = (period: string, elapsed: number) => ({ period, elapsed });

/** The match before it, and the entry this link recorded last. Not badminton: the words have a sentence for everything it can record. */
const ENTRIES: Record<string, { before?: readonly Entry[]; last: Entry }> = {
  football: { last: ["football.shot", { by: "H", taker: "H-p10", outcome: "saved", at: at("H1", 60) }] },
  cricket: {
    before: [["cricket.ball", { over: 0, ballInOver: 1, striker: "H-p1", nonStriker: "H-p2", bowler: "A-p11", runs: { bat: 0 } }]],
    last: ["cricket.retire", { person: "H-p1", reason: "hurt", incoming: "H-p3" }],
  },
  boardgame: { last: ["boardgame.pairing", { white: "H" }] },
  carrom: { last: ["carrom.board.summary", { winner: "H", opponentCoinsLeft: 4, queenTo: "H", breaker: "H-p1" }] },
  generic: { last: ["generic.score", { by: "H", points: 1 }] },
  volleyball: { last: ["volleyball.timeout", { by: "H" }] },
  tabletennis: { last: ["tabletennis.timeout", { by: "H" }] },
  tennis: { last: ["tennis.point", { by: "H" }] },
  icehockey: { last: ["icehockey.suspension.start", { by: "A", class: "minor", person: "A-p3", reason: "hooking", at: at("P1", 60) }] },
  hockey: { last: ["hockey.suspension.start", { by: "A", class: "yellow", person: "A-p3", reason: "time_wasting", at: at("Q1", 60) }] },
};

const cfgOf = (engine: (typeof builtinModules)[number]) => {
  for (const cfg of [{}, ...Object.values(engine.variants ?? {})]) {
    try {
      return engine.configSchema.parse(cfg);
    } catch {
      // The next one: this sport takes no match without a choice.
    }
  }
  throw new Error(`${engine.key} has no rules to play by`);
};
const sideOf = (team: LineupPair["home"], name: string): SideInfo => ({
  id: team.entrantId,
  name,
  members: team.slots.map(({ personId }, i) => ({ person_id: personId, full_name: `${name} ${i + 1}`, squad_number: i + 1 })),
  lineup: team.slots.map(({ personId, slot, orderNo }, i) => ({ person_id: personId, slot, order_no: orderNo ?? i + 1, position_key: null, roles: [], squad_number: i + 1 })),
}) as unknown as SideInfo;

const plain = (html: string) => html.replace(/<[^>]+>/g, "").replaceAll("&amp;", "&").replaceAll("&#x27;", "'").replaceAll("&quot;", '"').trim();

/** What analytics is sent of a press on this button: its own attributes and words, and the attributes of everything around it (posthog-js, autocapture). */
function pressed(html: string, testId: string): string {
  const around: string[] = [];
  for (const [, closing, name, attributes, last] of html.matchAll(/<(\/?)([a-z0-9]+)((?:\s[^\s=>/]+(?:="[^"]*")?)*)\s*(\/?)>/gi)) {
    if (closing !== "") around.pop();
    else if (attributes!.includes(`data-testid="${testId}"`)) return plain([...around, attributes!, new RegExp(`${testId}"[^>]*>([\\s\\S]*?)</button>`).exec(html)![1]!].join(" "));
    else if (last === "" && !/^(input|img|br|hr|meta|link|path|circle|rect|line|source)$/i.test(name!)) around.push(attributes!);
  }
  throw new Error(`no ${testId}`);
}

function page(sport: string, { before = [], last } = ENTRIES[sport]!, known = true) {
  const engine = builtinModules.find(({ key }) => key === sport)!;
  const cfg = cfgOf(engine);
  const teams = defaultLineupPair(engine.positions);
  const rows: PadEventIn[] = [["core.start"] as Entry, ...before, last].map(([type, payload = {}], i) => ({
    id: `ev-${i + 1}`, seq: i + 1, type, payload, recorded_at: `2026-12-28T10:0${i}:00.000Z`, recorded_by: null, voids_event_id: null, device_link_id: LINK,
  }));
  const events: EventEnvelope[] = rows.map(({ id, seq, type, payload, recorded_at }) => ({ id, fixtureId: "f1", seq, type, payload, recordedAt: recorded_at, recordedBy: null }));
  const taken = known ? events : events.slice(0, -1);
  const state = foldMatch(engine, cfg, teams, taken, { strictFromSeq: taken.length }); // the entry is one the engine takes
  // In play the list is on the page; once the match is over, the line that says which entry the button takes back.
  const [inPlay, over] = [false, true].map((decided) => renderToStaticMarkup(
    <DeviceScorePad
      token="dl_test"
      deviceLinkId={LINK}
      fixture={{ id: "f1", round_no: 1, venue: null, court_label: null, competition_name: "Cup", division_name: "Open" }}
      sport={{ key: sport, config: {}, scorerLabel: "Referee", positionGroups: [], roles: [], lineupSize: teams.home.slots.length, benchMax: 0 }}
      home={sideOf(teams.home, "Westbrook")}
      away={sideOf(teams.away, "Eastfield")}
      initialState={{ status: decided ? "decided" : "in_play", last_seq: rows.length, summary: null, state, outcome: decided ? { kind: "win", winner: teams.home.entrantId, method: "regulation" } : null }}
      initialEvents={rows}
      scorePadV2={{ moduleVersion: engine.version, resolvedConfig: cfg, initialEvents: events, entitlements: {}, stageKind: null, identity: { recordedBy: null, deviceLinkId: LINK } }}
    />,
  )) as [string, string];
  const [, which] = /data-testid="device-void-which" class="ph-no-capture [^>]*>([^<]*)/.exec(over) ?? []; // the class keeps it out of a replay
  const newest = new RegExp(`data-event-id="ev-${rows.length}"[\\s\\S]*?data-role="v3-activity-caption"[^>]*>([^<]*)`).exec(inPlay)?.[1];
  const titles = [inPlay, over].map((html) => plain(/data-testid="device-void-mine"[^>]* title="([^"]*)"/.exec(html)?.[1] ?? "no button"));
  return {
    voids: plain(which ?? "no line").replace(/^This voids entry \d+: (.*)$/, "$1"),
    listed: plain(newest ?? "no row"),
    titles,
    pressed: [inPlay, over].map((html) => pressed(html, "device-void-mine")),
  };
}

describe("Void my last entry says which entry, in the words of the pad's list", () => {
  it("every sport that has such an entry is here", () => expect(Object.keys(ENTRIES).sort()).toEqual(builtinModules.map(({ key }) => key).filter((key) => key !== "badminton").sort()));

  it.each(Object.keys(ENTRIES))("%s", (sport) => {
    const { voids, listed } = page(sport);
    expect(voids).toBe(listed);
  });

  it("a card of field hockey: which, who and what for, and no code", () => {
    expect(page("hockey").voids).toBe("Card recorded — Eastfield · Yellow card · #3 Eastfield 3 · Time-wasting");
  });

  it("the end of a quarter that has no time: which quarter it was is in the entries before it", () => {
    const { voids, listed } = page("hockey", { before: [["hockey.period.advance", { to: "Q2" }]], last: ["hockey.period.advance", { to: "Q3" }] });
    expect([voids, listed]).toEqual(["2nd quarter ended", "2nd quarter ended"]);
  });

  it("an entry that not even the list has words for: its name, and no code", () => {
    expect(page("hockey", { last: ["hockey.nothing_known", { by: "A" }] }, false).voids).toBe("Nothing known");
  });
});

// The line on the page is for the scorer. What a press on the button sends to analytics has nobody's name in it, and not what he was given a card for.
describe("what a press on Void my last entry tells analytics", () => {
  it.each(Object.keys(ENTRIES))("%s: which kind of entry, and no player", (sport) => {
    const { voids, titles, pressed: sent } = page(sport);
    for (const words of [...titles, ...sent]) {
      expect(words).toMatch(/Void .+ \(seq \d+\)/);
      expect(words).not.toMatch(/(Westbrook|Eastfield) \d|[HA]-p\d|Time-wasting|Hooking/);
    }
    if (sport === "hockey") expect(voids, "rig: the line under it has them").toMatch(/Eastfield 3 · Time-wasting/);
  });
});
