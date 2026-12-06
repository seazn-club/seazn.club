// T1 (per-sport overlay plan, Batch 1): the legacy bug design draws, from a frame, exactly what the stage drew before
// the seam (overlay-stage.tsx:447-528 at cb03490fcc) — the match card, the bug inside its `ovl-template` wrapper, the
// toss card, the sponsor slot and the moment slot, in that order, as one fragment (`.ovl-scene ~ .ovl-moment-slot`
// needs the slot to stay a SIBLING of the core's backdrop). Each expected fragment is the markup of the real component
// the stage mounted, rendered here on its own — never a string typed into the test.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { OverlayBug } from "../../overlay-bug";
import { OverlayMatchCard } from "../../overlay-slate";
import { OverlayMomentSlab } from "../../overlay-moment";
import { OverlayEndOfOverCard } from "../../overlay-end-of-over";
import { OverlayTossCard } from "../../overlay-toss-card";
import { SponsorCardView, TitleLockup } from "../../sponsor-card";
import { GALLERY_SPONSOR_CARDS } from "../../gallery-matrix";
import { SPONSOR_STYLE_BY_TIER } from "@/lib/sponsor-plan";
import { OVERLAY_MOMENT_FOLD_MS } from "../../moment-timing";
import { LEGACY_BUG_DESIGN } from "../index";
import { BREAK_ITEM_KINDS, type OverlayFrame } from "../types";
import { END_OF_OVER_HOLD_MS } from "@/lib/overlay-end-of-over";
import { OverlayStage, type OverlayStageProps } from "../../overlay-stage";
import { CLOCK_SPORT_KEYS } from "../../use-match-elapsed";
import { builtinModules } from "@seazn/engine/sports";
import { decidedOutcomeTemplates } from "@/lib/scoring-vocab";
import type { OverlayLiveData } from "@/components/public-site/live-score-data";
import { lineupFromCatalog, makeEnvelope } from "@seazn/engine/testkit";
import { overlayModel } from "@/lib/overlay-model";
import { foldFrom } from "@/server/engine-db/fold";
import { projectOverlayLiveData } from "@/server/overlay/project";
import { nameServe, serveIdsOf } from "@/server/overlay/serve";
import { BASE_MODEL, ON_AIR_SAMPLES, SPONSOR_STYLES, frameOf, keyMsg, sponsorOnAir } from "./_frame";

const draw = (frame: OverlayFrame): string => renderToStaticMarkup(createElement(LEGACY_BUG_DESIGN.Component, { frame }));
const markup = (el: Parameters<typeof renderToStaticMarkup>[0]) => renderToStaticMarkup(el);
const SLOT_OPEN = `<div data-testid="ovl-moment-slot" class="ovl-moment-slot ovl-moment-slot--bug" style="--ovl-slab-fold:${OVERLAY_MOMENT_FOLD_MS}ms">`;

describe("LEGACY_BUG_DESIGN — the bug as the stage drew it", () => {
  it("the bug renders from a frame exactly as the stage drew it", () => {
    const frame = frameOf({ tick: [true, false] });
    const html = draw(frame);
    const bug = markup(<OverlayBug model={frame.model} tick={frame.tick} msg={keyMsg} />);
    expect(html.startsWith(`<div data-testid="ovl-template" data-design="default" style="display:contents">${bug}</div>`), html).toBe(true);
    // bug-clock-and-brand.test.tsx's I3 assertions, on the frame's model: the clock is its own token, never the brand's.
    expect(html).toContain(`class="ovl-bug-clock ovl-display">${BASE_MODEL.header.clock}<`);
    // Nothing on air: the slot is drawn, empty; no card, no toss, no sponsor slot.
    expect(html.endsWith(`${SLOT_OPEN}</div>`), html).toBe(true);
    for (const absent of ["ovl-toss-card", "ovl-sponsor-slot", "ovl-slate"]) expect(html, absent).not.toContain(absent);
  });

  it("the match card is drawn FIRST, before the bug, whenever the frame names one; with a scene it carries the scene's card", () => {
    const cases: [OverlayFrame["scene"], boolean][] = [
      [{ scene: null, card: "upcoming" }, false],
      [{ scene: "reconnecting", card: "reconnecting" }, true],
    ];
    let checked = 0;
    for (const [scene, carriesCard] of cases) {
      const frame = frameOf({ scene });
      const card = markup(
        <OverlayMatchCard
          model={frame.model}
          msg={keyMsg}
          sportKey={frame.sportKey}
          cricketToss={frame.live.cricketToss}
          carromToss={frame.live.carromToss}
          tennisToss={frame.live.tennisToss}
          {...(carriesCard ? { card: scene.card } : {})}
        />,
      );
      const html = draw(frame);
      expect(html.startsWith(card), `${JSON.stringify(scene)}: the card leads`).toBe(true);
      expect(html.indexOf('data-testid="ovl-template"'), "then the bug").toBeGreaterThan(card.length - 1);
      checked++;
    }
    expect(checked).toBe(cases.length);
    expect(draw(frameOf({ scene: { scene: "starting", card: null } })), "no card named: none drawn").not.toContain("ovl-slate");
  });

  it("a moment draws the bug's slab IN the moment slot; the over card draws in the same slot", () => {
    const moment = ON_AIR_SAMPLES.moment!;
    const over = ON_AIR_SAMPLES["over-card"]!;
    if (moment.kind !== "moment" || over.kind !== "over-card") throw new Error("PREMISE: sample kinds");
    const slab = markup(<OverlayMomentSlab moment={moment.moment} phase="hold" placement="bug" />);
    expect(draw(frameOf({ onAir: moment })).endsWith(`${SLOT_OPEN}${slab}</div>`)).toBe(true);
    const card = markup(<OverlayEndOfOverCard moment={over.moment} phase="in" msg={keyMsg} />);
    expect(draw(frameOf({ onAir: over, phase: "in" })).endsWith(`${SLOT_OPEN}${card}</div>`)).toBe(true);
  });

  it("the toss is a CENTRE card, outside the moment slot, which stays empty", () => {
    const toss = ON_AIR_SAMPLES.toss!;
    if (toss.kind !== "toss") throw new Error("PREMISE: sample kind");
    const html = draw(frameOf({ onAir: toss, phase: "out" }));
    expect(html.endsWith(`${markup(<OverlayTossCard moment={toss.moment} phase="out" />)}${SLOT_OPEN}</div>`), html).toBe(true);
  });

  it("a sponsor draws its card in the slot the design declares for its look, before the moment slot", () => {
    let checked = 0;
    for (const style of SPONSOR_STYLES) {
      const item = sponsorOnAir(style);
      if (item.kind !== "sponsor") throw new Error("PREMISE: sample kind");
      const box = LEGACY_BUG_DESIGN.sponsorSlots[style];
      const vars = `--ovl-sponsor-x:${box.x}px;--ovl-sponsor-y:${box.y}px;--ovl-sponsor-w:${box.width}px;--ovl-sponsor-h:${box.height}px;--ovl-slab-fold:${OVERLAY_MOMENT_FOLD_MS}ms`;
      const slot = `<div data-testid="ovl-sponsor-slot" data-slot="${style}" class="ovl-sponsor-slot" style="${vars}">${markup(
        <SponsorCardView card={item.card} style={style} phase="hold" />,
      )}</div>`;
      expect(draw(frameOf({ onAir: item })).endsWith(`${slot}${SLOT_OPEN}</div>`), style).toBe(true);
      checked++;
    }
    expect(checked).toBe(SPONSOR_STYLES.length);
  });

  it("its timing is the end-of-over card's own and its break order the declared kinds' order", () => {
    expect(LEGACY_BUG_DESIGN.overCard).toEqual({ holdMs: END_OF_OVER_HOLD_MS, beats: 2 });
    expect(LEGACY_BUG_DESIGN.breakOrder).toEqual(BREAK_ITEM_KINDS);
  });

  it("its boxes are the old registry's `bug` entry, verbatim (the numbers the registry declared before T1)", () => {
    expect(LEGACY_BUG_DESIGN.sceneCardSafeArea).toEqual({ x: 60, y: 54, width: 560, height: 296 });
    // The two the registry declared, verbatim; T4 added the chip (the partner tier's look) — its rules are
    // sponsor-slots.test.ts's, not a registry's.
    const { chip, ...registry } = LEGACY_BUG_DESIGN.sponsorSlots;
    expect(registry).toEqual({
      lower_third: { x: 60, y: 810, width: 1000, height: 120 },
      banner: { x: 60, y: 374, width: 560, height: 480 },
    });
    expect(chip, "T4: the chip slot is declared").toBeDefined();
  });
});

// R25 (T1 Step 9a): the match timer moved from the corner badge into the bug's header, in the clock's slot and type. MOVED
// from `brand-badge.test.tsx`'s timer block (at 7f766b06ab), driven through the REAL stage: the core decides the reading
// and its gate (`useMatchElapsed`), the design draws it. Each negative keeps a positive pair — the bug header is drawn.
describe("R25 — the match timer sits in the bug header (moved from the corner badge)", () => {
  const HERE = dirname(fileURLToPath(import.meta.url));
  const DICT: Record<string, string> = JSON.parse(readFileSync(join(HERE, "../../../../dictionaries/en/public.json"), "utf8"));
  const START = Date.parse("2026-11-17T10:00:00.000Z");
  const NOW = START + (12 * 60 + 34) * 1000;
  const live = (over: Partial<OverlayLiveData> = {}): OverlayLiveData => ({
    status: "in_play",
    summary: null,
    outcome: null,
    lastSeq: 3,
    venueTz: "Europe/London",
    matchStartedAtMs: START,
    ...over,
  });
  const props = (over: Partial<OverlayStageProps>): OverlayStageProps => ({
    fixtureId: "f1",
    initial: live(),
    realtime: false,
    sportKey: "boardgame", // a sport still on the legacy bug (badminton left it at G5b's switch, carrom at H6's) and outside CLOCK_SPORT_KEYS
    sides: [
      { id: "home", name: "Dev Patel" },
      { id: "away", name: "Arjun Mehta" },
    ],
    startLabel: "Sat 14:30 BST",
    dict: DICT,
    decidedTemplates: decidedOutcomeTemplates((k) => k),
    ...over,
  });
  const render = (over: Partial<OverlayStageProps>) => renderToStaticMarkup(<OverlayStage {...props(over)} />);
  /** The timer's text, read inside the bug's header and nowhere else. */
  const timerOf = (html: string): string | null => {
    const at = html.indexOf('class="ovl-bug-header"');
    if (at < 0) return null;
    // The header holds spans only, so its markup ends at the first closing div after it.
    const header = html.slice(at, html.indexOf("</div>", at));
    return header.match(/data-testid="ovl-bug-timer" class="ovl-bug-clock ovl-display">([^<]*)</)?.[1] ?? null;
  };

  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(NOW);
  });
  afterEach(() => vi.useRealTimers());

  it("the design draws the frame's reading in the header's clock slot, in the clock's own type", () => {
    // A header with no clock of its own: a copy with the field removed (no binding left unread).
    const header = { ...BASE_MODEL.header };
    delete header.clock;
    const noClock = { ...BASE_MODEL, header };
    const html = draw(frameOf({ model: noClock, matchElapsed: "47:13" }));
    expect(timerOf(html)).toBe("47:13");
    // The positive/negative pair: no reading, no timer — the header itself stays.
    const none = draw(frameOf({ model: noClock, matchElapsed: null }));
    expect(none).toContain('class="ovl-bug-header"');
    expect(none).not.toContain("ovl-bug-timer");
    // The design's own guard, apart from the core's: a header that carries its clock draws no second timer even if a
    // reading arrives — and the clock itself is drawn.
    expect(BASE_MODEL.header.clock, "the fixture's header carries a clock").toBeTruthy();
    const clocked = draw(frameOf({ model: BASE_MODEL, matchElapsed: "47:13" }));
    expect(clocked).toContain(`<span class="ovl-bug-clock ovl-display">${BASE_MODEL.header.clock}</span>`);
    expect(clocked).not.toContain("ovl-bug-timer");
  });

  it("reads the time since the match started — 12:34 here, off matchStartedAtMs and nothing else", () => {
    const html = render({});
    expect(timerOf(html)).toBe("12:34");
    // One timer per picture: the reading is drawn once.
    expect(html.split(">12:34<").length - 1, "the reading is drawn exactly once").toBe(1);
    // A different start gives a different reading: the timer is not a constant.
    expect(timerOf(render({ initial: live({ matchStartedAtMs: START + 60_000 }) }))).toBe("11:34");
  });

  it("shows no timer before the match starts, once it is over, or without a start — the bug header itself stays", () => {
    const cases = [
      live({ status: "scheduled", matchStartedAtMs: undefined }),
      live({ status: "decided" }),
      live({ status: "finalized" }),
      live({ matchStartedAtMs: undefined }),
    ];
    let checked = 0;
    for (const initial of cases) {
      const html = render({ initial });
      expect(html, initial.status).toContain('class="ovl-bug-header"');
      expect(timerOf(html), initial.status).toBeNull();
      expect(html, `${initial.status}: no timer anywhere`).not.toContain("ovl-bug-timer");
      checked++;
    }
    expect(checked).toBe(cases.length);
  });

  // G4b: the three clock sports left the legacy bug for the clock-and-goal design (the second switch), which draws its own clock
  // (`ovl-clock`) and has no corner or header timer at all. What stays pinned here is the CORE's half: a clock sport never gets
  // the elapsed timer (`useMatchElapsed`'s gate), and the stage draws the clock sport's own design, not the legacy header.
  it("a sport whose scorebug carries its own clock gets no second timer — and its own clock IS drawn", () => {
    const football = live({
      clock: { phase: "H1", anchorSeconds: 300, anchorAtWallMs: NOW - 5000, nominalSeconds: 2700, running: true },
    });
    const html = render({ sportKey: "football", initial: football });
    expect(html).toContain('data-testid="ovl-design-clock-goal"');
    expect(html).toMatch(/data-testid="cg-clock-reading">\d+:\d\d</);
    expect(html).not.toContain("ovl-bug-timer");
    expect(html, "not the legacy header").not.toContain('class="ovl-bug-header"');
  });

  // Owner, 2026-11-17: before the scorer starts the match clock a football scorebug has no clock yet — and a timer shown
  // then would vanish the moment the clock starts. A clock sport never gets the elapsed timer.
  it.each([...CLOCK_SPORT_KEYS])("%s: no elapsed timer even while its own clock is not on air yet", (sportKey) => {
    const html = render({ sportKey, initial: live() });
    expect(html, "the clock sport's own design is drawn").toContain('data-testid="ovl-design-clock-goal"');
    expect(html).not.toContain("ovl-bug-timer");
  });

  it("CLOCK_SPORT_KEYS is exactly the engine's modules that declare a clock event", () => {
    const declared = builtinModules
      .filter((m) => (m.eventSchemas as Record<string, unknown> | undefined)?.[`${m.key}.clock`] !== undefined)
      .map((m) => m.key)
      .sort();
    expect(declared.length).toBeGreaterThan(0);
    expect([...CLOCK_SPORT_KEYS].sort()).toEqual(declared);
  });
});

// Per-sport overlay T4 (R10, spec §6.2: the legacy bug "gains the title lockup and the partner chip"). Expected markup
// is the real components rendered on their own, placed in the boxes the design DECLARES; the chip's look is the
// planner's own tier table (`SPONSOR_STYLE_BY_TIER.partner`), never a typed string.
describe("T4 — the title lockup and the partner chip", () => {
  const TITLE_CARD = GALLERY_SPONSOR_CARDS[0]!;
  const boxStyle = (b: { x: number; y: number; width: number; height: number }) =>
    `left:${b.x}px;top:${b.y}px;width:${b.width}px;height:${b.height}px`;

  it("title lockup drawn while a title sponsor is on the plan, in the declared lockup box; none without one", () => {
    expect(TITLE_CARD.tier, "premise: the gallery's first card is a title card").toBe("title");
    const box = LEGACY_BUG_DESIGN.lockupBox;
    const lockup = markup(<TitleLockup card={TITLE_CARD} msg={keyMsg} />);
    const html = draw(frameOf({ titleSponsor: TITLE_CARD }));
    expect(html).toContain(`<div data-testid="ovl-lockup-slot" class="ovl-lockup-slot" style="${boxStyle(box)}">${lockup}</div>`);
    // The lockup's words are the dictionary's (keyMsg echoes the key): "PRESENTED BY", then the sponsor's own name.
    expect(lockup).toContain("overlay.sponsor.presentedBy");
    // The name as React writes it (escaped: the gallery's realistic name carries an "&").
    expect(lockup).toContain(`>${markup(<>{TITLE_CARD.name}</>)}</span>`);
    // The pair: no title sponsor on the frame → no lockup.
    expect(draw(frameOf({ titleSponsor: null }))).not.toContain('data-testid="ovl-title-lockup"');
  });

  it("the lockup yields to a match card (its box is inside the card region), and returns when the card leaves", () => {
    const withCard = draw(frameOf({ titleSponsor: TITLE_CARD, scene: { scene: "starting", card: "upcoming" } }));
    expect(withCard).not.toContain('data-testid="ovl-title-lockup"');
    expect(draw(frameOf({ titleSponsor: TITLE_CARD, scene: { scene: null, card: null } }))).toContain('data-testid="ovl-title-lockup"');
  });

  it("a partner airing draws the chip, in the chip slot the design declares", () => {
    const style = SPONSOR_STYLE_BY_TIER.partner;
    const partner = { ...TITLE_CARD, id: "gallery-card-partner", sponsorId: "gallery-sponsor-partner", tier: "partner" as const };
    const box = LEGACY_BUG_DESIGN.sponsorSlots[style];
    const vars = `--ovl-sponsor-x:${box.x}px;--ovl-sponsor-y:${box.y}px;--ovl-sponsor-w:${box.width}px;--ovl-sponsor-h:${box.height}px;--ovl-slab-fold:${OVERLAY_MOMENT_FOLD_MS}ms`;
    const html = draw(frameOf({ onAir: { kind: "sponsor", momentId: "41:sponsor.over_end", card: partner, style } }));
    const card = markup(<SponsorCardView card={partner} style={style} phase="hold" />);
    expect(card).toContain('data-style="chip"');
    expect(html).toContain(`<div data-testid="ovl-sponsor-slot" data-slot="chip" class="ovl-sponsor-slot" style="${vars}">${card}</div>`);
  });

  it("the lockup draws only: rendering it logs nothing (no SIGNAL_SPONSOR_* line — it is not an airing, §9 Q1)", () => {
    const spies = (["log", "info", "warn", "error", "debug"] as const).map((k) => vi.spyOn(console, k).mockImplementation(() => {}));
    try {
      draw(frameOf({ titleSponsor: TITLE_CARD }));
      markup(<TitleLockup card={TITLE_CARD} msg={keyMsg} />);
      for (const s of spies) expect(s).not.toHaveBeenCalled();
    } finally {
      for (const s of spies) s.mockRestore();
    }
  });
});

// Per-sport overlay T5b (R18, wire only): the group 2 serve rides the wire as `serve`, and NOTHING draws it until the
// group 2 design plan (R19). The legacy bug reads `summary.detail.serving` (tennis), which T5b leaves alone, so its look
// does not change. Pinned until R65 deletes the bug. Every input is the server's own: the module's summary off a real fold,
// `serve` off the engine's reader (`serveIdsOf`), the payload through `projectOverlayLiveData`, the model through
// `overlayModel` — so a model that started reading `serve` would draw it here.
describe("T5b — `serve` is on the wire only", () => {
  const SIDES: [{ id: string; name: string }, { id: string; name: string }] = [
    { id: "E-home", name: "Milton Keynes Rovers" },
    { id: "E-away", name: "Northbridge Athletic" },
  ];
  function liveFrame(key: string, stream: readonly (readonly [string, unknown])[]): OverlayFrame {
    const m = builtinModules.find((mod) => mod.key === key)!;
    const cfg = m.configSchema.parse({});
    const lineups = { home: lineupFromCatalog(m.positions, "E-home"), away: lineupFromCatalog(m.positions, "E-away") };
    const envelopes = stream.map(([type, payload], i) => makeEnvelope(i + 1, { type, payload } as never));
    const folded = foldFrom("fx-t5b", { sportKey: key, module: m, cfg, lineups, envelopes, stageKind: null });
    const live = projectOverlayLiveData({ sportKey: key,
      row: { status: "in_play", summary: folded.summary as OverlayLiveData["summary"], outcome: null, last_seq: envelopes.length },
      folded,
      venueTz: "UTC",
      serve: nameServe(serveIdsOf(m, folded), () => undefined),
    });
    const model = overlayModel({ sportKey: key, data: live, sides: SIDES, startLabel: null, clockLabel: null, msg: keyMsg, decidedTemplates: decidedOutcomeTemplates(keyMsg) });
    return frameOf({ sportKey: key, live, model });
  }

  it("a badminton frame with serve set and no summary.detail.serving draws no serve dot and no serving line", () => {
    const frame = liveFrame("badminton", [
      ["core.start", {}],
      ["badminton.rally", { wonBy: "E-home", serving: "E-home" }],
      ["badminton.rally", { wonBy: "E-away" }],
    ]);
    expect(frame.live.serve, "premise: the wire carries the serve").toEqual({ side: "away" });
    expect((frame.live.summary?.detail as { serving?: unknown } | undefined)?.serving, "premise: the summary names no server").toBeUndefined();
    const html = draw(frame);
    expect(html, "premise: the bug drew").toContain('data-testid="ovl-template"');
    expect(html).not.toContain("ovl-serve-dot");
    expect(html).not.toContain("overlay.detail.serving");
  });

  it("pair: a tennis frame, whose summary names the server, draws the dot and the line", () => {
    const frame = liveFrame("tennis", [
      ["core.start", {}],
      ["tennis.point", { by: "E-away" }],
    ]);
    expect(frame.live.serve, "premise: tennis ships no `serve`").toBeUndefined();
    const html = draw(frame);
    expect(html).toContain('class="ovl-serve-dot"');
    expect(html).toContain("overlay.detail.serving");
  });
});
