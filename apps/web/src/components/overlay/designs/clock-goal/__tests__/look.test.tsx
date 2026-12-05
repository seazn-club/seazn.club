// Groups 1-2 G4b — the clock-and-goal design's SPONSOR LOOK at a break (title banner with its caption, every other look in the declared
// slot), MATCH WON, and the MATCH TAG. Frames: real ledgers (`group1Frame`) with a break sponsor staged by the core's own item shape, MATCH WON
// raised by the REAL producer (`matchWonMoment`) over a ledger the engine's own walk decided.
import { describe, expect, it } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { matchWonMoment } from "@/lib/overlay-match-won";
import { sponsorMomentId } from "@/lib/sponsor-moment-id";
import { SPONSOR_STYLE_BY_TIER, type SponsorCard } from "@/lib/sponsor-plan";
import { SPONSOR_TIERS } from "@/lib/sponsor-tiers";
import { walkToDecision } from "@/server/overlay/gallery-snapshots";
import { newLedger } from "@/server/overlay/__tests__/_ledgers";
import { GALLERY_SPONSOR_CARDS } from "../../../gallery-matrix";
import { CLOCK_GOAL_BREAK_CARDS } from "../break-cards";
import { clockGoalDesign, type ClockGoalSport } from "../clock-goal-design";
import { matchTagLineOf } from "../match-tag";
import { BREAK_CAPTION_KEYS, titleCaptionOf } from "../sponsor-look";
import { SPONSOR_SLOTS } from "../sponsor-slots";
import { SIDES, group1Frame, liveOf, msgOf, withMoment } from "./_group1-frames";
import { SPORTS, started, VARIANT } from "./_break-frames";
import { englishRunsIn, forbiddenIn } from "./_english-runs";

const en = msgOf("en");
const draw = (sport: ClockGoalSport, frame: ReturnType<typeof group1Frame>): string => renderToStaticMarkup(createElement(clockGoalDesign(sport).Component, { frame }));
const textOf = (html: string, id: string): string[] =>
  [...html.matchAll(new RegExp(`<(\\w+)[^>]*data-testid="${id}"[^>]*>([\\s\\S]*?)</\\1>`, "g"))].map((m) => m[2]!.replace(/<[^>]*>/g, ""));
const card = (tier: (typeof SPONSOR_TIERS)[number], over: Partial<SponsorCard> = {}): SponsorCard => ({ ...GALLERY_SPONSOR_CARDS[0]!, id: `c-${tier}`, sponsorId: `s-${tier}`, tier, name: "Kestrel & Finch Roofing", shortCode: "AB34CD", ...over });
function sponsorOn(sport: ClockGoalSport, c: SponsorCard, breakKind: string, msg = en) {
  const base = group1Frame(started(sport), { msg });
  const style = SPONSOR_STYLE_BY_TIER[c.tier];
  return { ...base, onAir: { kind: "sponsor" as const, momentId: sponsorMomentId(7, breakKind), card: c, style }, faces: { ...base.faces, plan: { cards: [c], airings: [] } } };
}

describe("the title sponsor at a MAJOR break: the banner with its caption; everything else in the declared slot", () => {
  it("every sport x every card kind it airs: caption '{tier} · {break}' in ONE dictionary phrase, the sponsor's name apart, the link; counted", () => {
    let checked = 0;
    for (const sport of SPORTS) {
      for (const kind of CLOCK_GOAL_BREAK_CARDS[sport]!) {
        expect(Object.hasOwn(BREAK_CAPTION_KEYS, kind), `${sport}/${kind}: a caption word`).toBe(true);
        const html = draw(sport, sponsorOn(sport, card("title"), kind));
        expect(html, `${sport}/${kind}`).toContain('data-look="title"');
        expect(textOf(html, "ovl-sponsor-caption"), `${sport}/${kind}`).toEqual([en("overlay.sponsor.atBreak", { tier: en("overlay.sponsor.titleSponsor"), break: en(BREAK_CAPTION_KEYS[kind]!) })]);
        expect(textOf(html, "ovl-sponsor-name"), `${sport}/${kind}: the name stands apart from the caption`).toEqual(["Kestrel &amp; Finch Roofing"]);
        expect(textOf(html, "ovl-sponsor-link")[0], `${sport}/${kind}`).toMatch(/\/s\/AB34CD$/);
        checked++;
      }
    }
    expect(checked).toBe(SPORTS.reduce((n, s) => n + CLOCK_GOAL_BREAK_CARDS[s]!.length, 0));
    expect(checked).toBeGreaterThanOrEqual(8);
  });

  it("the caption table is exactly the break kinds the design cards (every card kind has a word; no word without a kind)", () => {
    const kinds = new Set(Object.values(CLOCK_GOAL_BREAK_CARDS).flat());
    // `half_time`, `period_end`, `quarter_end`, `shootout_break`: the four kinds the three sports card.
    expect([...kinds].sort()).toEqual(Object.keys(BREAK_CAPTION_KEYS).sort());
    expect(titleCaptionOf("after_goal", en), "a kind the design draws no card for has no caption").toBeNull();
  });

  it("the caption belongs to the break kinds THIS sport cards: a kind another sport cards (and the table words) is no banner here", () => {
    // The caption table is the union over the three sports; a sport cards only its own kinds (football has no quarter_end), so the
    // table alone must not decide — `isMajorBreakOf` reads the sport's own. Two guards covering each other are each untested.
    let checked = 0;
    for (const sport of SPORTS) {
      const own = new Set(CLOCK_GOAL_BREAK_CARDS[sport]!);
      for (const kind of Object.keys(BREAK_CAPTION_KEYS).filter((k) => !own.has(k))) {
        const html = draw(sport, sponsorOn(sport, card("title"), kind));
        expect(html, `${sport}/${kind}: not this sport's major break`).not.toContain('data-look="title"');
        expect(textOf(html, "ovl-sponsor-caption"), `${sport}/${kind}: no caption`).toEqual([]);
        expect(html, `${sport}/${kind}: the declared slot's card`).toContain('data-testid="ovl-sponsor-slot"');
        checked++;
      }
    }
    expect(checked, "anti-vacuity: every sport lacks at least one kind of the union").toBeGreaterThanOrEqual(SPORTS.length);
  });

  it("not the banner: a title sponsor at a MINOR break, and every lower tier at any break, take the declared slot's card (cricket's look untouched)", () => {
    let checked = 0;
    for (const sport of SPORTS) {
      const minor = draw(sport, sponsorOn(sport, card("title"), "after_goal"));
      expect(minor, `${sport}: title at after_goal`).not.toContain('data-look="title"');
      expect(minor).toContain('data-testid="ovl-sponsor-slot"');
      for (const tier of SPONSOR_TIERS.filter((t) => t !== "title")) {
        const style = SPONSOR_STYLE_BY_TIER[tier];
        const html = draw(sport, sponsorOn(sport, card(tier), CLOCK_GOAL_BREAK_CARDS[sport]![0]!));
        expect(html, `${sport}/${tier}`).not.toContain('data-look="title"');
        expect(html, `${sport}/${tier}: the slot for ${style}`).toContain(`data-slot="${style}"`);
        const box = SPONSOR_SLOTS[style];
        expect(html, `${sport}/${tier}: the box's variables`).toContain(`${box.width}px`);
        checked++;
      }
    }
    expect(checked).toBe(SPORTS.length * (SPONSOR_TIERS.length - 1));
  });

  it("a card the plan does not hold draws nothing; a sponsor on air draws no break card (one item at a time)", () => {
    for (const sport of SPORTS) {
      const frame = sponsorOn(sport, card("title"), "half_time");
      const strangers = { ...frame, faces: { ...frame.faces, plan: { cards: [], airings: [] } } };
      expect(draw(sport, strangers), `${sport}: not in the plan`).not.toContain("ovl-sponsor");
      expect(draw(sport, frame), `${sport}: no break card with a sponsor on air`).not.toContain("ovl-break-card");
    }
  });

  it("a logo-less sponsor gets the monogram plate; a short code outside the pattern prints no link", () => {
    const html = draw("football", sponsorOn("football", card("title", { logoUrl: null, name: "Zephyr Foods", shortCode: "x" }), "half_time"));
    expect(html).toContain('class="cg-tb-mono"');
    expect(textOf(html, "ovl-sponsor-link")).toEqual([]);
    expect(html).not.toContain("<img");
  });

  it("R62: the caption in es / fr / nl carries no English run", () => {
    let scanned = 0;
    for (const locale of ["es", "fr", "nl"] as const) {
      const msg = msgOf(locale);
      const texts: string[] = [];
      for (const sport of SPORTS) for (const kind of CLOCK_GOAL_BREAK_CARDS[sport]!) texts.push(...textOf(draw(sport, sponsorOn(sport, card("title"), kind, msg)), "ovl-sponsor-caption"));
      const r = englishRunsIn(texts, forbiddenIn(locale), []);
      expect(r.hits, locale).toEqual([]);
      scanned += r.scanned;
    }
    expect(scanned, "anti-vacuity").toBeGreaterThanOrEqual(24);
  });
});

describe("MATCH WON — drawn by the design that lists it, raised by the real producer", () => {
  it("every sport's decided ledger: the producer raises it, the slab names the WINNER (R37) and shows the final score, nothing else", () => {
    let checked = 0;
    for (const sport of SPORTS) {
      let reached = 0;
      for (const seed of [1, 2, 3, 4, 5, 6]) {
        const probe = newLedger(sport, { variant: VARIANT[sport] });
        const rig = newLedger(sport, { variant: VARIANT[sport] });
        for (const ev of walkToDecision(sport, probe.module, probe.cfg, probe.lineups, seed)) rig.add(ev.type, ev.payload);
        const outcome = rig.fold().outcome as { kind?: string; winner?: string } | null;
        if (outcome?.kind !== "win") continue;
        const frame = group1Frame(rig, { status: "decided" });
        const moment = matchWonMoment({ live: frame.live, baselineSeq: 0, departed: false, msg: frame.msg });
        expect(moment, `${sport}/${seed}: the real producer raises it`).not.toBeNull();
        const html = draw(sport, withMoment(frame, moment!));
        const winnerName = outcome.winner === rig.home ? SIDES[0].name : SIDES[1].name;
        expect(textOf(html, "overlay-moment-word"), `${sport}/${seed}`).toEqual([en("overlay.moment.matchWon")]);
        expect(textOf(html, "overlay-moment-side"), `${sport}/${seed}: the winner`).toEqual([winnerName]);
        expect(textOf(html, "overlay-moment-time"), `${sport}/${seed}: the final score`).toEqual([`${frame.model.sides[0].big} – ${frame.model.sides[1].big}`]);
        expect(html, `${sport}/${seed}`).toContain('data-kind="matchWon"');
        reached++;
        checked++;
      }
      expect(reached, `${sport}: at least one seed reached a win`).toBeGreaterThan(0);
    }
    expect(checked).toBeGreaterThanOrEqual(SPORTS.length);
  });

  it("no winner named when the model leads nobody (the slab keeps its word and score)", () => {
    const rig = started("football");
    rig.add("football.goal", { by: rig.home, scorer: "H-p4", at: { period: "H1", elapsed: 60 } });
    const frame = group1Frame(rig);
    const moment = { seq: 3, kind: "matchWon", graphic: "matchWon", tone: "led", headline: en("overlay.moment.matchWon"), holdMs: 8000 } as const;
    const html = draw("football", withMoment({ ...frame, model: { ...frame.model, sides: [{ ...frame.model.sides[0], led: false }, { ...frame.model.sides[1], led: false }] } }, moment));
    expect(textOf(html, "overlay-moment-word")).toEqual([en("overlay.moment.matchWon")]);
    expect(textOf(html, "overlay-moment-side")).toEqual([]);
  });
});

describe("the match tag — visible only when the core says so, with the sides' NAMES", () => {
  it("drawn iff `matchTag.visible`; the line is the label then both names (R37), never the codes", () => {
    let checked = 0;
    for (const sport of SPORTS) {
      const frame = group1Frame(started(sport));
      const shown = { ...frame, matchTag: { ...frame.matchTag, visible: true } };
      const hidden = { ...frame, matchTag: { ...frame.matchTag, visible: false } };
      expect(draw(sport, hidden), `${sport}: hidden`).not.toContain("ovl-match-tag");
      const html = draw(sport, shown);
      expect(textOf(html, "ovl-match-tag-text"), sport).toEqual([matchTagLineOf(shown)]);
      expect(matchTagLineOf(shown), sport).toContain(`${SIDES[0].name.toUpperCase()} ${en("overlay.vs")} ${SIDES[1].name.toUpperCase()}`);
      checked++;
    }
    expect(checked).toBe(SPORTS.length);
    void liveOf;
  });

  it("the stage's label leads the line when the model names one", () => {
    const frame = group1Frame(started("football"));
    const labelled = { ...frame, model: { ...frame.model, slateMeta: { ...(frame.model.slateMeta ?? {}), stage: "Semi-final" } } } as typeof frame;
    expect(matchTagLineOf(labelled).startsWith("SEMI-FINAL · ")).toBe(true);
  });
});
