// The Summary tab's panel under a match that is not cricket, from the engine's own records: ledger -> fold -> document ->
// the page's text. A fixture typed by hand on both ends would prove only itself (AGENTS.md, class 1).
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { foldMatchWithStoppage, outcomeOf, resolveVoids, summaryOf, type EventEnvelope, type LineupPair } from "@seazn/engine/core";
import { registry, resolvePositions, type AnySportModule } from "@seazn/engine/sport";
import { defaultLineupPair } from "@seazn/engine/testkit";
import en from "@/dictionaries/en/public.json";
import type { Dict } from "@/lib/i18n-constants";
import { CORPORA, SPORTS } from "@/lib/score/__tests__/_golden";
import { LiveScoreBody } from "@/components/public-site/live-score";
import { buildMatchCentre } from "../match-centre";
import { MatchCentreDoc, type MatchCentreDocT, type SideT } from "../match-centre-schema";
import type { PublicFixture } from "../data";
import type { PublicPerson } from "../public-lineups";

const side = (entrantId: string, name: string, short: string): SideT => ({ masked: false, entrantId, name, short, colour: null, badgeUrl: null });
const env = (seq: number, type: string, payload: unknown, voids?: string): EventEnvelope => ({
  id: `e-${seq}`,
  fixtureId: "fx-panel",
  seq,
  type,
  payload,
  recordedAt: "2026-12-31T12:00:00.000Z",
  recordedBy: null,
  ...(voids === undefined ? {} : { voids }),
});

/** One ledger as the public page gets it: the document beside the fixture's own summary, and the panel's text. */
function panelOf(sportKey: string, rawCfg: unknown, events: EventEnvelope[], over: { lineups?: LineupPair; masked?: string; unlisted?: string } = {}): { doc: MatchCentreDocT; html: string } {
  const mod = registry.latest(sportKey) as AnySportModule;
  const cfg = mod.configSchema.parse(rawCfg);
  const lineups = over.lineups ?? defaultLineupPair(resolvePositions(mod, cfg));
  const folded = foldMatchWithStoppage(mod, cfg, lineups, events);
  const outcome = outcomeOf(mod, folded);
  const summary = summaryOf(mod, folded);
  const { home, away } = lineups;
  const fixture = {
    id: "fx-panel", division_id: "d1", stage_id: "s1", pool_id: null, round_no: 1, seq_in_round: 1,
    home_entrant_id: home.entrantId, away_entrant_id: away.entrantId, home_slot_label: null, away_slot_label: null,
    scheduled_at: null, venue: null, court_label: null, venue_name: null, court_name: null,
    status: outcome === null ? "in_play" : "decided", outcome, summary, last_seq: events.length,
  } as unknown as PublicFixture;
  const people = (pair: LineupPair["home"]): PublicPerson[] =>
    pair.slots.filter(({ personId }) => personId !== over.unlisted).map(({ personId }) => ({ personId, name: personId === over.masked ? "A player" : `Name of ${personId}`, masked: personId === over.masked, slot: "starting" }));
  const doc = buildMatchCentre({
    fixture, sportKey, cfg, events,
    lineups: { [home.entrantId]: people(home), [away.entrantId]: people(away) },
    sides: [side(home.entrantId, "Harbour Rovers", "HAR"), side(away.entrantId, "Avenue Athletic", "AVE")],
    venueTz: "UTC", locale: "en", now: new Date("2026-12-31T13:00:00.000Z"),
    hrefs: { division: "/d/1", competition: "/c/1", calendar: null },
    stage: null, moduleVersion: mod.version, formatLabel: null,
  });
  const html = renderToStaticMarkup(
    <LiveScoreBody
      data={{ status: fixture.status, summary, outcome, match_centre: doc } as never}
      entrantNames={{ [home.entrantId]: "Harbour Rovers", [away.entrantId]: "Avenue Athletic" }}
      sportKey={sportKey}
      decidedTemplates={{ tie: "", plain: "", shootoutPlain: "", byMethod: {} }}
      dict={en as Dict}
      suppressScorebug
    />,
  );
  return { doc, html };
}

const OTHERS = CORPORA.filter(({ key }) => key !== "cricket"); // cricket has a panel of its own
const recorded = OTHERS.flatMap(({ key, configs, streams }) =>
  streams.map((stream, i) => ({
    key,
    at: `${key} #${i}`,
    cfg: configs[stream.config],
    lineups: stream.lineups,
    events: stream.events.map((e, seq) => env(seq, e.type, e.payload, e.voids)),
  })),
);

/** The sports whose panel has no table of its own, and the entries of theirs that are points. */
const POINTS: Record<string, string[]> = { generic: ["generic.score"], carrom: ["carrom.board.summary"], boardgame: [] };

describe("the Summary panel over the engine's own records", () => {
  it("every sport is here", () => {
    expect([...OTHERS.map(({ key }) => key), "cricket"].sort()).toEqual([...SPORTS].sort());
  });

  it("says 'recorded as a result only' of no match whose points are on the Timeline, and sends no reader to a Timeline without any", () => {
    const seen: Record<string, number> = {};
    for (const { key, at, cfg, lineups, events } of recorded) {
      const { html } = panelOf(key, cfg, events, { lineups });
      const sentence = /data-testid="mc-summary-empty"[^>]*>([^<]*)</.exec(html)?.[1];
      if (POINTS[key] === undefined) continue; // sets or periods: the other two sweeps read those
      const points = resolveVoids(events).some((e) => POINTS[key]!.includes(e.type));
      const resultOnly = en["matchCentre.empty.noDetail"];
      const there = en["matchCentre.empty.seeTimeline"].replace("{tab}", en["matchCentre.tab.timeline"]);
      if (points) expect(sentence, at).toBe(there);
      else expect([resultOnly, en["matchCentre.empty.inPlay"]], at).toContain(sentence);
      const kind = `${key} ${points ? "with points" : "without"}`;
      seen[kind] = (seen[kind] ?? 0) + 1;
    }
    console.info(`[panel] ${JSON.stringify(seen)}`);
    for (const kind of ["generic with points", "generic without", "carrom with points", "boardgame without"]) expect(seen[kind], kind).toBeGreaterThan(0);
  });

  it("every period the records reach stands over its column in the dictionary's words", () => {
    const short = new Set(Object.entries(en).filter(([key]) => key.startsWith("term.short.")).map(([, value]) => value));
    const read = new Map<string, Set<string>>();
    for (const { key, at, cfg, lineups, events } of recorded) {
      const { html } = panelOf(key, cfg, events, { lineups });
      for (const [, name, shown] of html.matchAll(/<th scope="col" title="[^"]*" aria-label="([^"]*)"[^>]*>([^<]*)</g)) {
        expect(short.has(shown!), `${at}: ${shown}`).toBe(true);
        expect(name, at).not.toBe(shown);
        read.set(key, (read.get(key) ?? new Set()).add(shown!));
      }
    }
    console.info(`[panel] periods ${[...read].map(([key, set]) => `${key}: ${[...set].join(" ")}`).join("; ")}`);
    expect([...read.keys()].sort()).toEqual(["football", "hockey", "icehockey"]);
    for (const [key, set] of read) expect(set.size, key).toBeGreaterThan(1);
  });

  it("both hockeys: a card's row has the player's public name, a team's own has the team, and no id of the ledger is on the page", () => {
    for (const key of ["hockey", "icehockey"]) {
      const corpus = OTHERS.find((c) => c.key === key)!;
      const cfg = Object.values(corpus.configs)[0];
      const classKey = corpus.streams.flatMap((s) => s.events).find((e) => e.type === `${key}.suspension.start`)!.payload as { class: string };
      const start = (seq: number, by: string, person?: string) => env(seq, `${key}.suspension.start`, { by, class: classKey.class, ...(person === undefined ? {} : { person }) });
      const events = [env(0, "core.start", {}), start(1, "H", "H-p1"), start(2, "A", "A-p2"), start(3, "A")];
      const { doc, html } = panelOf(key, cfg, events, { masked: "A-p2" });
      const rows = [...html.matchAll(/<li[^>]*>(.*?)<\/li>/g)].map((m) => m[1]!.replace(/<[^>]*>/g, "").split("— ")[1]);
      expect(rows, key).toEqual(["Name of H-p1 · Harbour Rovers", "A player · Avenue Athletic", "Avenue Athletic"]);
      expect(MatchCentreDoc.parse(doc).discipline, key).toEqual(doc.discipline);
      expect(JSON.stringify(doc.discipline), `${key}: a masked person's id`).not.toContain("A-p2");
      // Somebody the public line-ups do not name: the team, never a "?".
      expect(panelOf(key, cfg, events, { unlisted: "H-p1" }).doc.discipline?.map((c) => c.person?.name ?? null), key).toEqual([null, "Name of A-p2", null]);
      // Before any card there is no list, and a card taken back leaves none.
      expect(panelOf(key, cfg, events.slice(0, 1)).doc.discipline, key).toBeUndefined();
      const takenBack = panelOf(key, cfg, [events[0]!, events[1]!, env(2, "core.void", {}, "e-1")]);
      expect(takenBack.doc.discipline, key).toBeUndefined();
      expect(takenBack.html, key).not.toContain("H-p1");
    }
  });
});
