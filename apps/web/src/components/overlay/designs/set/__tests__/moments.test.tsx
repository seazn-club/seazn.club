// Groups 1-2 G5a - the set design's MOMENT SLABS (ace, set / game won, break / set / game / match point, MATCH WON), each the one the
// REAL moment rules raise on a REAL ledger (`_set-frames.ts`: the engine's schemas and write gate, the loader's assembly, the model,
// `momentsFor`, the core's own `onAirOf`), drawn by the design and read back through its testids. Expected values come from the
// engine's summary and the dictionaries, never from the design. Every sweep reports how many it checked; zero is a failure.
import { describe, expect, it } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { matchWonMoment } from "@/lib/overlay-match-won";
import { momentsFor } from "@/lib/overlay-moments";
import { moduleOf, type LedgerRig } from "@/server/overlay/__tests__/_ledgers";
import { HOME, AWAY, SET_SPORTS, SIDES, engineOf, msgOf, point, pointMomentsOf, points, setFrame, setScript, startedLedger, withMoment, winMatch, winSet, momentsAt } from "./_set-frames";
import { englishRunsIn, forbiddenIn } from "../../clock-goal/__tests__/_english-runs";
import { slabOf, matchScoreOf } from "../moments";
import { setDesign } from "../set-design";
import type { SetSport } from "../box";
import type { OverlayFrame } from "../../types";

const LOCALES = ["en", "es", "fr", "nl"] as const;
const en = msgOf("en");
const draw = (frame: OverlayFrame, sport: SetSport): string => renderToStaticMarkup(createElement(setDesign(sport).Component, { frame }));
const decode = (s: string): string => s.replace(/&#x27;/g, "'").replace(/&quot;/g, '"').replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&amp;/g, "&");
const textsOf = (html: string, id: string): string[] =>
  [...html.matchAll(new RegExp(`<(\\w+)[^>]*data-testid="${id}"[^>]*>([\\s\\S]*?)</\\1>`, "g"))].map((m) => decode(m[2]!.replace(/<[^>]*>/g, "")));
const slabClass = (html: string): string => /data-testid="overlay-moment"[^>]*class="([^"]*)"/.exec(html)?.[1] ?? "";

/** The first moment of `kind` the real rules raise at any event of the ledger, with the frame at that seq. */
function momentOf(rig: LedgerRig, kind: string, opts: Parameters<typeof setFrame>[1] = {}) {
  const frame = setFrame(rig, opts);
  for (let seq = 1; seq <= rig.events.length; seq++) {
    const m = momentsAt(frame, seq).find((x) => x.kind === kind);
    if (m !== undefined) return { frame, moment: m };
  }
  return null;
}

const seen = { slabs: 0 };

describe("ACE (tennis): the lime word and the SIDE that won the point", () => {
  it("names the side by the R37 rule - team in full, person initial + surname, masked whole, pair per partner - never the recorded scorer", () => {
    const cases: { what: string; sides: typeof SIDES; want: [string, string] }[] = [
      { what: "team", sides: SIDES, want: ["Harbour Hawks", "Riverside Royals"] },
      {
        what: "person",
        sides: [
          { id: HOME, name: "Nkechi Okonkwo", kind: "person", masked: false },
          { id: AWAY, name: "Ike Varga", kind: "person", masked: false },
        ],
        want: ["N. Okonkwo", "I. Varga"],
      },
      {
        what: "masked youth",
        sides: [
          { id: HOME, name: "Arun K.", kind: "person", masked: true },
          { id: AWAY, name: "Dev R.", kind: "person", masked: true },
        ],
        want: ["Arun K.", "Dev R."],
      },
      {
        what: "pair",
        sides: [
          { id: HOME, name: "Nkechi Okonkwo / Tom Ashdown", kind: "pair", masked: false },
          { id: AWAY, name: "Ike Varga / Rory Penn", kind: "pair", masked: false },
        ],
        want: ["N. Okonkwo / T. Ashdown", "I. Varga / R. Penn"],
      },
    ];
    let checked = 0;
    for (const c of cases) {
      for (const side of [0, 1] as const) {
        const rig = startedLedger("tennis");
        rig.add("tennis.point", { by: side === 0 ? HOME : AWAY, scorer: side === 0 ? "H-p1" : "A-p1", server: "H-p1", meta: { kind: "ace" } });
        const frame = setFrame(rig, { sides: c.sides });
        const moment = momentsAt(frame, 2).find((m) => m.kind === "ace");
        expect(moment, `${c.what}: the rules raise an ace`).toBeDefined();
        const html = draw(withMoment(frame, moment!), "tennis");
        expect(textsOf(html, "overlay-moment-word"), `${c.what}: the word`).toEqual([en("overlay.moment.ace")]);
        expect(textsOf(html, "overlay-moment-side"), `${c.what}/${side}: the side`).toEqual([c.want[side]]);
        expect(slabClass(html), `${c.what}: lime`).toContain("st-slab--lime");
        // R36: a doubles ace names the SIDE, never the partner who struck it - the recorded scorer's name is nowhere in the slab.
        expect(html, `${c.what}: the scorer's name stays off`).not.toContain("Nkechi Okonkwo");
        expect(html).not.toContain(">Ike Varga<");
        checked++;
        seen.slabs++;
      }
    }
    expect(checked).toBe(8);
  });

  it("every locale writes its own ACE word", () => {
    const rig = startedLedger("tennis");
    rig.add("tennis.point", { by: HOME, meta: { kind: "ace" } });
    const words = new Set<string>();
    for (const locale of LOCALES) {
      const msg = msgOf(locale);
      const frame = setFrame(rig, { msg });
      const html = draw(withMoment(frame, momentsAt(frame, 2).find((m) => m.kind === "ace")!), "tennis");
      expect(textsOf(html, "overlay-moment-word")).toEqual([msg("overlay.moment.ace")]);
      words.add(msg("overlay.moment.ace"));
    }
    expect(words.size, "a word per locale was read").toBeGreaterThan(0);
  });
});

describe("a kind this design has no layout for draws its WORD ALONE - never the producer's own line (it can carry a person's name)", () => {
  it("an ace's line IS the scorer's name: the same moment under a kind with no layout shows the word and nothing else; the real ace layout still names the SIDE", () => {
    const rig = startedLedger("tennis");
    rig.add("tennis.point", { by: HOME, scorer: "H-p1", server: "H-p1", meta: { kind: "ace" } });
    const frame = setFrame(rig);
    const real = momentsAt(frame, 2).find((m) => m.kind === "ace")!;
    expect(real.line, "premise: the producer's line is the scorer's name (R22: initial + surname)").toBe("N. Okonkwo");
    // The refusal is reached: a kind the design has no case for (another rule's slab) carries the same line.
    const unlaid = { ...real, kind: "tennis.unlaid" };
    const slab = slabOf(frame, unlaid);
    expect(slab.fallback, "the refusal is the named fallback").toBe(true);
    expect(slab.text, "no line").toBeNull();
    const html = draw(withMoment(frame, unlaid), "tennis");
    // The surname is what survives R22, so it is the word the markup must not hold (the first name never reaches the line any more).
    expect(html, "the scorer's name is nowhere in the markup").not.toContain("Okonkwo");
    expect(textsOf(html, "overlay-moment-word"), "the word still airs").toEqual([real.headline]);
    expect(textsOf(html, "overlay-moment-side")).toEqual([]);
    expect(slabClass(html)).toContain("st-slab--solo");
    // And the layout that IS validated still names the side, never the person.
    const laid = draw(withMoment(frame, real), "tennis");
    expect(textsOf(laid, "overlay-moment-side")).toEqual(["Harbour Hawks"]);
    expect(laid).not.toContain("Okonkwo");
    seen.slabs += 2;
  });
});

describe("SET / GAME WON: the word, the winning side, the set's own score", () => {
  it("every sport: the engine's closed set, the winner's name, home-first score", () => {
    let checked = 0;
    for (const sport of SET_SPORTS) {
      for (const winner of [0, 1] as const) {
        const rig = startedLedger(sport);
        winSet(rig, winner);
        const found = momentOf(rig, "setWon");
        expect(found, `${sport}: the rules raise setWon`).not.toBeNull();
        const eng = engineOf(rig).detail.sets[0]!;
        const html = draw(withMoment(found!.frame, found!.moment), sport);
        expect(textsOf(html, "overlay-moment-word"), `${sport}: the word`).toEqual([
          en(sport === "badminton" || sport === "tabletennis" ? "overlay.moment.gameWon" : "overlay.moment.setWon", { n: 1 }),
        ]);
        expect(textsOf(html, "overlay-moment-side"), `${sport}/${winner}: the winner`).toEqual([winner === 0 ? "Harbour Hawks" : "Riverside Royals"]);
        expect(textsOf(html, "overlay-moment-score"), `${sport}: the set's score`).toEqual([`${eng.home}–${eng.away}`]);
        expect(slabClass(html)).toContain("st-slab--lime");
        checked++;
        seen.slabs++;
      }
    }
    expect(checked).toBe(8);
  });

  it("when the event has left the recent window the producer's own line stands in, still a slab with its word", () => {
    const rig = startedLedger("tennis");
    winSet(rig, 0);
    const { frame, moment } = momentOf(rig, "setWon")!;
    const gone: OverlayFrame = { ...frame, live: { ...frame.live, recent: [] } };
    const slab = slabOf(gone, moment);
    expect(slab.fallback, "premise: the window no longer holds the event").toBe(true);
    expect(slab.text, "the producer's own line").toBe(moment.line);
    expect(slab.word).toBe(moment.headline);
    const html = draw(withMoment(gone, moment), "tennis");
    expect(textsOf(html, "overlay-moment-word")).toEqual([moment.headline]);
    expect(textsOf(html, "overlay-moment-side")).toEqual([moment.line!]);
  });
});

describe("BREAK / SET / GAME / MATCH POINT: the orange word alone, off the engine's own probe", () => {
  it("every sport: each point kind the engine raises while a match is played draws orange, with the sport's own word, no side", () => {
    const keyOf = (sport: SetSport, kind: string): string =>
      kind === "point.match" ? "overlay.moment.matchPoint" : kind === "point.break" ? "overlay.moment.breakPoint" : sport === "badminton" || sport === "tabletennis" ? "overlay.moment.gamePoint" : "overlay.moment.setPoint";
    const kindsSeen = new Set<string>();
    let checked = 0;
    for (const sport of SET_SPORTS) {
      // A serve to break (tennis: 0-40 on the server), a match with a set each way before the deciding one: every probe the rules read.
      const breaker = startedLedger(sport);
      if (sport === "tennis") points(breaker, "AAA");
      const played = startedLedger(sport);
      winSet(played, 1);
      winMatch(played, 0);
      for (const rig of [breaker, played]) {
        for (let seq = 1; seq <= rig.events.length; seq++) {
          // The page's view when this event was the tip: the 8-event recent window holds it, so the rules raise what they raised live.
          const frame = setFrame(rig, { lastSeq: seq });
          for (const m of momentsAt(frame, seq).filter((x) => x.kind.startsWith("point."))) {
            const html = draw(withMoment(frame, m), sport);
            expect(textsOf(html, "overlay-moment-word"), `${sport} seq ${seq} ${m.kind}`).toEqual([en(keyOf(sport, m.kind))]);
            expect(slabClass(html), `${sport} ${m.kind}: orange`).toContain("st-slab--orange");
            expect(slabClass(html), `${sport} ${m.kind}: alone`).toContain("st-slab--solo");
            expect(textsOf(html, "overlay-moment-side"), `${sport} ${m.kind}: no side`).toEqual([]);
            kindsSeen.add(`${sport}:${m.kind}`);
            checked++;
            seen.slabs++;
          }
        }
      }
    }
    // Every sport reaches its set/game point and match point; tennis alone has break point (a serve to break).
    for (const sport of SET_SPORTS) expect(kindsSeen, `${sport}: match point`).toContain(`${sport}:point.match`);
    expect(kindsSeen, "tennis: break point").toContain("tennis:point.break");
    expect(kindsSeen.has("badminton:point.set") || kindsSeen.has("badminton:point.game"), "badminton: a game point").toBe(true);
    expect(checked, "orange slabs checked").toBeGreaterThanOrEqual(8);
  });
});

describe("MATCH WON (G3's producer, drawn here)", () => {
  it("every sport, both winners: the big lime slab, the winner, and the engine's SETS TALLY with the winner's figure first", () => {
    let checked = 0;
    for (const sport of SET_SPORTS) {
      for (const winner of [0, 1] as const) {
        const rig = startedLedger(sport);
        winMatch(rig, winner);
        const frame = setFrame(rig, { status: "finalized" });
        const moment = matchWonMoment({ live: frame.live, baselineSeq: 0, departed: false, msg: frame.msg });
        expect(moment, `${sport}/${winner}: the producer raises MATCH WON`).not.toBeNull();
        const html = draw(withMoment(frame, moment!), sport);
        const eng = engineOf(rig);
        // The engine's own tally (`perSide[].line`: the sets each side won), the winner's first: "3-1" whoever's the home side, one rule for
        // all four sports (never a per-set list: a long locale's MATCH WON word would squeeze the name).
        const won = eng.perSide[winner]!.line;
        const lost = eng.perSide[winner === 0 ? 1 : 0]!.line;
        expect(Number(won), `${sport}/${winner}: premise: the winner has more sets`).toBeGreaterThan(Number(lost));
        expect(textsOf(html, "overlay-moment-word"), `${sport}: the word`).toEqual([en("overlay.moment.matchWon")]);
        expect(textsOf(html, "overlay-moment-side"), `${sport}/${winner}: the winner`).toEqual([winner === 0 ? "Harbour Hawks" : "Riverside Royals"]);
        expect(textsOf(html, "overlay-moment-score"), `${sport}/${winner}: the tally, winner first`).toEqual([`${won}\u2013${lost}`]);
        expect(slabClass(html)).toContain("st-slab--big");
        checked++;
        seen.slabs++;
      }
    }
    expect(checked).toBe(8);
  });

  it("a match that played more sets tells the same one tally (table tennis best of seven: 4-0 in four games; and 4-3 after a full seven)", () => {
    const tt = moduleOf("tabletennis");
    const variant = Object.entries((tt.variants ?? {}) as Record<string, unknown>).find(([, raw]) => (tt.configSchema.parse(raw) as { bestOf: number }).bestOf === 7)?.[0];
    expect(variant, "premise: the engine declares a best-of-seven table tennis variant").toBeDefined();
    const sweep = startedLedger("tabletennis", { variant });
    winMatch(sweep, 0);
    const eng = engineOf(sweep);
    expect(eng.detail.sets.filter((s) => s.closed), "premise: four games were played").toHaveLength(4);
    const frame = setFrame(sweep, { status: "finalized" });
    const moment = matchWonMoment({ live: frame.live, baselineSeq: 0, departed: false, msg: frame.msg })!;
    expect(textsOf(draw(withMoment(frame, moment), "tabletennis"), "overlay-moment-score")).toEqual([`${eng.perSide[0]!.line}\u2013${eng.perSide[1]!.line}`]);
    // The full distance: three games each way, the away side takes the seventh.
    const full = startedLedger("tabletennis", { variant });
    for (let i = 0; i < 3; i++) {
      winSet(full, 0);
      winSet(full, 1);
    }
    winSet(full, 1);
    const long = engineOf(full);
    expect(long.detail.sets.filter((s) => s.closed), "premise: seven games were played").toHaveLength(7);
    const seventh = setFrame(full, { status: "finalized" });
    const won = matchWonMoment({ live: seventh.live, baselineSeq: 0, departed: false, msg: seventh.msg })!;
    expect(textsOf(draw(withMoment(seventh, won), "tabletennis"), "overlay-moment-score"), "away won 4-3: its figure is first").toEqual([
      `${long.perSide[1]!.line}\u2013${long.perSide[0]!.line}`,
    ]);
  });

  it("a CARD FACE: it keeps its face when the recent window and the fold's live fields are gone (row fields only)", () => {
    const rig = startedLedger("tennis");
    winMatch(rig, 0);
    const frame = setFrame(rig, { status: "finalized" });
    const moment = matchWonMoment({ live: frame.live, baselineSeq: 0, departed: false, msg: frame.msg })!;
    const full = draw(withMoment(frame, moment), "tennis");
    const stripped = draw(withMoment({ ...frame, live: { ...frame.live, recent: [], serve: null } as never }, moment), "tennis");
    expect(textsOf(stripped, "overlay-moment-score")).toEqual(textsOf(full, "overlay-moment-score"));
    expect(textsOf(stripped, "overlay-moment-side")).toEqual(textsOf(full, "overlay-moment-side"));
    expect(matchScoreOf(frame)).not.toBeNull();
  });

  it("a MATCH WON read before the status says decided names no winner (the model's led side is the SERVER then, never a guess)", () => {
    const rig = startedLedger("tennis");
    winMatch(rig, 1);
    const stillOpen = setFrame(rig, { status: "in_play" });
    expect(stillOpen.model.decided, "premise: the model does not read it decided yet").toBe(false);
    const moment = matchWonMoment({ live: stillOpen.live, baselineSeq: 0, departed: false, msg: stillOpen.msg })!;
    const html = draw(withMoment(stillOpen, moment), "tennis");
    expect(textsOf(html, "overlay-moment-side")).toEqual([]);
    // No winner to put first: the tally keeps the box's order (home first).
    const eng = engineOf(rig);
    expect(textsOf(html, "overlay-moment-score")).toEqual([`${eng.perSide[0]!.line}\u2013${eng.perSide[1]!.line}`]);
    expect(textsOf(html, "overlay-moment-word")).toEqual([en("overlay.moment.matchWon")]);
    // The same wire once the status says it: the winner is named.
    const done = setFrame(rig, { status: "finalized" });
    expect(textsOf(draw(withMoment(done, moment), "tennis"), "overlay-moment-side")).toEqual(["Riverside Royals"]);
  });

  it("the same guard with a SERVER on the frame: a MATCH WON handed a mid-match frame (led = the server) names nobody", () => {
    const decidedRig = startedLedger("tennis");
    winMatch(decidedRig, 1);
    const decidedFrame = setFrame(decidedRig, { status: "finalized" });
    const moment = matchWonMoment({ live: decidedFrame.live, baselineSeq: 0, departed: false, msg: decidedFrame.msg })!;
    const midRig = startedLedger("tennis");
    points(midRig, "HH");
    const mid = setFrame(midRig, { status: "in_play" });
    expect(mid.model.sides.map((s) => s.led), "premise: the model's led side is the server (home)").toEqual([true, false]);
    expect(textsOf(draw(withMoment(mid, moment), "tennis"), "overlay-moment-side"), "no winner on a guess").toEqual([]);
  });

  it("a match decided on a side with no led winner draws no winner line (never a blank name)", () => {
    const rig = startedLedger("volleyball");
    winMatch(rig, 0);
    const frame = setFrame(rig, { status: "finalized" });
    const moment = matchWonMoment({ live: frame.live, baselineSeq: 0, departed: false, msg: frame.msg })!;
    const nobody: OverlayFrame = { ...frame, model: { ...frame.model, sides: frame.model.sides.map((s) => ({ ...s, led: false })) as never } };
    const html = draw(withMoment(nobody, moment), "volleyball");
    expect(textsOf(html, "overlay-moment-side")).toEqual([]);
    expect(textsOf(html, "overlay-moment-word")).toEqual([en("overlay.moment.matchWon")]);
  });
});

describe("the language kit (R62): no English run in es / fr / nl on any slab or box word", () => {
  it("scans every slab word the REAL rules raise and the design DRAWS (ace, set / game won, break / set / game / match point, MATCH WON) and the box's own words, in each non-English locale", () => {
    let scanned = 0;
    for (const locale of ["es", "fr", "nl"] as const) {
      const msg = msgOf(locale);
      const forbidden = forbiddenIn(locale);
      const texts: string[] = [];
      const kinds = new Set<string>();
      for (const sport of SET_SPORTS) {
        const rig = startedLedger(sport);
        winSet(rig, 0);
        const a = momentOf(rig, "setWon", { msg });
        if (a !== null) texts.push(...textsOf(draw(withMoment(a.frame, a.moment), sport), "overlay-moment-word"));
        const done = startedLedger(sport);
        winMatch(done, 0);
        const frame = setFrame(done, { status: "finalized", msg });
        const won = matchWonMoment({ live: frame.live, baselineSeq: 0, departed: false, msg })!;
        texts.push(...textsOf(draw(withMoment(frame, won), sport), "overlay-moment-word"));
        // The point-state slabs, rendered through the design from the moments the rules raise in this locale (not a dictionary lookup).
        for (const pm of pointMomentsOf(sport, { msg })) {
          texts.push(...textsOf(draw(withMoment(pm.frame, pm.moment), sport), "overlay-moment-word"));
          kinds.add(`${sport}:${pm.kind}`);
        }
      }
      const ace = startedLedger("tennis");
      ace.add("tennis.point", { by: HOME, meta: { kind: "ace" } });
      const aceFrame = setFrame(ace, { msg });
      texts.push(...textsOf(draw(withMoment(aceFrame, momentsAt(aceFrame, 2).find((m) => m.kind === "ace")!), "tennis"), "overlay-moment-word"));
      for (const k of ["tennis:point.break", "tennis:point.match", "badminton:point.match", "tabletennis:point.match", "volleyball:point.match"]) {
        expect(kinds, `${locale}: ${k} was rendered`).toContain(k);
      }
      texts.push(msg("overlay.box.tiebreak"), msg("overlay.toss.servesFirstLine"));
      const found = englishRunsIn(texts, forbidden, ["Harbour Hawks", "Riverside Royals"]);
      expect(found.hits, `${locale}: English runs`).toEqual([]);
      scanned += found.scanned;
    }
    expect(scanned, "texts scanned").toBeGreaterThan(60);
  });
});

describe("the sweep's own count", () => {
  it("drew a real number of slabs across the file", () => {
    // Runs last in this file: the earlier suites tallied what they drew (a file that drew none would be vacuous).
    expect(seen.slabs).toBeGreaterThan(20);
    void momentsFor;
    void point;
    void setScript;
  });
});
