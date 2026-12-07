// Hall TV Task 4: what the GENERIC design draws, state by state (spec §5.2, the owner's rulings on the look): the court is the
// stage, each side's figure sits in its own half, one signal colour means live or serving, the strip is the sponsor lockup only.
// Expected figures come from the engine-shaped summaries in `_frame.ts` read through the real `scoreLevels`, or from the frame's
// own fields; the side tones from `side-tones.test.ts`'s own rules, never from this design's output.
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { scoreLevels } from "@/lib/score/levels";
import { contrastRatio } from "@/lib/contrast";
import { resolveSportPalette } from "@/components/v2/scorepad/v3/sport-theme";
import { GENERIC_DESIGN } from "../index";
import { sideTonesOf } from "../shared/side-tones";
import type { TvFrame } from "../types";
import { BADMINTON_SUMMARY, SIDES, TEAM_COLOUR, TENNIS_SUMMARY, countOf, footballFrame, frameOf, keyLabels, matchOf, partOf, textOf } from "./_frame";

const board = (frame: TvFrame): string => renderToStaticMarkup(createElement(GENERIC_DESIGN.Board, { frame }));
const cell = (frame: TvFrame): string => renderToStaticMarkup(createElement(GENERIC_DESIGN.WallCell, { frame }));

describe("generic board, live", () => {
  it("each side's plate carries its name; a side with no team colour takes the sport's fixed tone for that side", () => {
    const b = board(frameOf());
    const [t0, t1] = sideTonesOf("badminton");
    expect(textOf(partOf(b, "tv-plate-0")!)).toBe(SIDES[0].name);
    expect(textOf(partOf(b, "tv-plate-1")!)).toBe(SIDES[1].name);
    expect(partOf(b, "tv-plate-0")).toContain(`--tv-side:${t0}`);
    expect(partOf(b, "tv-plate-1")).toContain(`--tv-side:${t1}`);
  });

  it("PREMISE: the team-colour fixture clears the board's contrast, the line the read model holds a team colour to (4.5:1, WCAG AA)", () => {
    expect(contrastRatio(TEAM_COLOUR, resolveSportPalette("badminton").board)).toBeGreaterThanOrEqual(4.5);
  });

  it("a team's own colour paints its plate and the other side keeps its tone (colour is per side, not per match)", () => {
    const frame = frameOf({ match: matchOf({ sides: [{ name: "Hawks", colour: TEAM_COLOUR }, { name: "Forest FC", colour: null }] }) });
    const b = board(frame);
    expect(partOf(b, "tv-plate-0")).toContain(`--tv-side:${TEAM_COLOUR}`);
    expect(partOf(b, "tv-plate-1")).toContain(`--tv-side:${sideTonesOf("badminton")[1]}`);
    expect(partOf(b, "tv-plate-1")).not.toContain(TEAM_COLOUR);
  });

  it("a colour that is not a hex never reaches the markup: the plate falls back to its tone and the sponsor swatch is not drawn (positive pair: a hex does)", () => {
    const evil = `${TEAM_COLOUR};background:url(//evil.example/x)`;
    const frame = frameOf({
      match: matchOf({ sides: [{ name: "Hawks", colour: evil }, { name: "Forest FC", colour: "#2b82d9" }] }),
      sponsor: { name: "Northfield Sports", logoUrl: null, colour: evil },
    });
    const b = board(frame);
    expect(b).not.toContain("evil.example");
    expect(partOf(b, "tv-plate-0")).toContain(`--tv-side:${sideTonesOf("badminton")[0]}`);
    expect(partOf(b, "tv-plate-1")).toContain("--tv-side:#2b82d9");
    expect(b).not.toContain("tv-spon-swatch");
    const good = board(frameOf({ sponsor: { name: "Northfield Sports", logoUrl: null, colour: "#ff8a5c" } }));
    expect(good).toContain("tv-spon-swatch");
    expect(good).toContain("background-color:#ff8a5c");
  });

  it("a set sport in play draws the open set's points in the halves and the sets won in the pill (levels read by the real reader)", () => {
    const levels = scoreLevels(BADMINTON_SUMMARY)!;
    expect(levels.live).not.toBeNull();
    const b = board(frameOf());
    expect(textOf(partOf(b, "tv-figure-0")!)).toBe(levels.live!.sides[0]);
    expect(textOf(partOf(b, "tv-figure-1")!)).toBe(levels.live!.sides[1]);
    const pill = partOf(b, "tv-levels")!;
    expect(pill).toContain(keyLabels.levelWon);
    expect(textOf(pill)).toContain(`${levels.won[0]}–${levels.won[1]}`);
    expect(pill, "a set sport has no middle level").not.toContain(keyLabels.levelMid);
    // The figures sit INSIDE their halves.
    expect(partOf(b, "tv-half-0")).toContain('data-testid="tv-figure-0"');
    expect(partOf(b, "tv-half-1")).toContain('data-testid="tv-figure-1"');
  });

  it("tennis draws the game's points, with the sets won and the games of the set in the pill", () => {
    const levels = scoreLevels(TENNIS_SUMMARY)!;
    const b = board(frameOf({ sportKey: "tennis", match: matchOf({ levels }) }));
    expect(textOf(partOf(b, "tv-figure-0")!)).toBe(levels.live!.sides[0]);
    expect(textOf(partOf(b, "tv-figure-1")!)).toBe(levels.live!.sides[1]);
    const pill = textOf(partOf(b, "tv-levels")!);
    expect(pill).toContain(`${levels.won[0]}–${levels.won[1]}`);
    expect(pill).toContain(`${levels.mid![0]}–${levels.mid![1]}`);
    expect(partOf(b, "tv-levels")).toContain(keyLabels.levelMid);
  });

  it("an advantage point is the reader's word, not the engine's English abbreviation", () => {
    const levels = scoreLevels({ ...TENNIS_SUMMARY, detail: { ...TENNIS_SUMMARY.detail, game: "Ad–40" } })!;
    expect(levels.live!.sides[0]).toBe("Ad");
    const b = board(frameOf({ sportKey: "tennis", match: matchOf({ levels }) }));
    expect(textOf(partOf(b, "tv-figure-0")!)).toBe(keyLabels.advantage);
    expect(textOf(partOf(b, "tv-figure-1")!), "the other side is a number").toBe("40");
  });

  it("a sport with no set table draws the engine's per-side headline figures and no pill", () => {
    const b = board(footballFrame());
    expect(textOf(partOf(b, "tv-figure-0")!)).toBe("2");
    expect(textOf(partOf(b, "tv-figure-1")!)).toBe("1");
    expect(countOf(b, "tv-levels")).toBe(0);
  });

  it("a match in play the engine has published nothing for draws a dash in each half, never an invented 0", () => {
    const b = board(frameOf({ match: matchOf({ levels: null, lines: null }) }));
    expect(textOf(partOf(b, "tv-figure-0")!)).toBe("–");
    expect(textOf(partOf(b, "tv-figure-1")!)).toBe("–");
  });

  it("between sets (no open level) the halves read the sets won and the pill is not drawn twice", () => {
    const levels = scoreLevels({ perSide: [{ line: "1" }, { line: "0" }], detail: { sets: [{ home: 21, away: 17, closed: true }] } })!;
    expect(levels.live).toBeNull();
    const b = board(frameOf({ match: matchOf({ levels, lines: ["1", "0"] }) }));
    expect(textOf(partOf(b, "tv-figure-0")!)).toBe("1");
    expect(textOf(partOf(b, "tv-figure-1")!)).toBe("0");
    expect(countOf(b, "tv-levels")).toBe(0);
  });

  // The serving dot (spec §5.6, T2 ruling): a SIDE, from the data; never a person, never guessed.
  it("the serving dot sits in the serving side's half, in no other, and is absent when the data names no side", () => {
    let checked = 0;
    for (const serving of [0, 1] as const) {
      const b = board(frameOf({ match: matchOf({ serving }) }));
      expect(countOf(b, "tv-dot"), `serving ${serving}`).toBe(1);
      expect(partOf(b, `tv-half-${serving}`), `serving ${serving}: in its own half`).toContain('data-testid="tv-dot"');
      expect(partOf(b, `tv-half-${1 - serving}`), `serving ${serving}: not in the other`).not.toContain('data-testid="tv-dot"');
      expect(partOf(b, "tv-dot")).toContain(keyLabels.servingAria);
      checked++;
    }
    expect(countOf(board(frameOf({ match: matchOf({ serving: null }) })), "tv-dot"), "null: no dot").toBe(0);
    expect(checked).toBe(2);
  });

  it("the clock counts the seconds since kick-off up as minutes:seconds, and is absent when there is no kick-off", () => {
    // 872 s is 14 min 32 s; 4032 s is 67 min 12 s (football's clock).
    expect(textOf(partOf(board(frameOf()), "tv-clock")!)).toBe("14:32");
    expect(textOf(partOf(board(footballFrame()), "tv-clock")!)).toBe("67:12");
    expect(countOf(board(frameOf({ match: matchOf({ elapsed: null }) })), "tv-clock")).toBe(0);
  });

  it("the context line names the court", () => {
    expect(textOf(partOf(board(frameOf()), "tv-ctx")!)).toBe("Court 3");
  });

  it("the Live chip shows only while the feed is live; a stale or offline feed never claims it (positive pair)", () => {
    expect(countOf(board(frameOf({ health: "live" })), "tv-live")).toBe(1);
    expect(partOf(board(frameOf({ health: "live" })), "tv-live")).toContain(keyLabels.live);
    for (const health of ["stale", "offline"] as const) {
      const b = board(frameOf({ health }));
      expect(countOf(b, "tv-live"), health).toBe(0);
      expect(partOf(b, "tv-board"), health).toContain(`data-health="${health}"`);
    }
  });

  it("the scoring QR makes room in the right corner and says so on the root", () => {
    expect(partOf(board(frameOf({ qr: { scoring: "https://seazn.club/score/x" } })), "tv-board")).toContain('data-qr="on"');
    expect(partOf(board(frameOf()), "tv-board")).toContain('data-qr="off"');
  });

  it("reduced motion is the frame's say-so, on the root", () => {
    expect(partOf(board(frameOf({ reducedMotion: true })), "tv-board")).toContain('data-motion="reduced"');
    expect(partOf(board(frameOf({ reducedMotion: false })), "tv-board")).toContain('data-motion="on"');
  });

  it("a long figure steps down so it stays inside its half (the size is a bucket on the element)", () => {
    const sized = (a: string) => partOf(board(frameOf({ match: matchOf({ levels: null, lines: [a, "0"] }) })), "tv-figure-0")!;
    expect(sized("7")).toContain('data-size="xl"');
    expect(sized("142/4")).not.toContain('data-size="xl"');
    expect(sized("142/4")).toContain('data-size="m"');
  });
});

describe("generic board, the other states", () => {
  it("up next: the two sides, the up-next heading, and no score, no clock, no live chip (no countdown exists)", () => {
    const b = board(frameOf({ state: "upnext", match: matchOf({ status: "scheduled", elapsed: null }) }));
    const root = partOf(b, "tv-board")!;
    expect(root).toContain('data-state="upnext"');
    const up = partOf(b, "tv-upnext")!;
    expect(up).toContain(keyLabels.upNext);
    expect(up).toContain(keyLabels.versus);
    for (const s of SIDES) expect(textOf(up)).toContain(s.name);
    for (const id of ["tv-figure-0", "tv-figure-1", "tv-clock", "tv-live", "tv-dot", "tv-levels"]) expect(countOf(b, id), id).toBe(0);
  });

  it("up next with nothing left to draw says the court is free", () => {
    const b = board(frameOf({ state: "upnext", match: null }));
    expect(partOf(b, "tv-upnext")).toContain(keyLabels.free);
    expect(partOf(b, "tv-ctx")).toContain("Court 3");
  });

  it("standings: the heading and the words the caller gave, the court's name, and no score", () => {
    const b = board(frameOf({ state: "standings", match: null }));
    const s = partOf(b, "tv-standings")!;
    expect(s).toContain(keyLabels.standingsTitle);
    expect(s).toContain(keyLabels.standingsBody);
    expect(partOf(b, "tv-board")).toContain('data-state="standings"');
    for (const id of ["tv-figure-0", "tv-clock", "tv-live", "tv-qr"]) expect(countOf(b, id), id).toBe(0);
  });

  it("unavailable: neutral. Only the caller's words; no court, no names, no sponsor, no QR, no clock (it holds none of the org's data)", () => {
    const b = board(
      frameOf({ state: "unavailable", sportKey: "generic", courtName: "", match: null, qr: { scoring: null }, sponsor: { name: "Northfield Sports", logoUrl: null, colour: null } }),
    );
    const u = partOf(b, "tv-unavailable")!;
    expect(u).toContain(keyLabels.unavailableTitle);
    expect(u).toContain(keyLabels.unavailableBody);
    for (const id of ["tv-ctx", "tv-strip", "tv-qr", "tv-clock", "tv-plate-0", "tv-figure-0"]) expect(countOf(b, id), id).toBe(0);
    expect(b).not.toContain("Northfield");
  });

  it("an unavailable screen draws nothing of a match even when the frame carries one (a stale frame must not leak a name)", () => {
    const b = board(frameOf({ state: "unavailable", qr: { scoring: "https://seazn.club/score/x" } }));
    for (const s of SIDES) expect(b).not.toContain(s.name);
    expect(countOf(b, "tv-qr")).toBe(0);
  });
});

describe("a live frame whose match is not in play", () => {
  // The read model can hand state "live" with a match that has not started (a stale view across a start/finish). The honest picture
  // is the between-matches screen, never a scoreboard of nothing: no clock, no Live chip, no figures, no serving dot.
  const scheduled = (over: Partial<TvFrame> = {}): TvFrame => frameOf({ state: "live", match: matchOf({ status: "scheduled", elapsed: null, serving: 0 }), ...over });

  it("the board draws the up-next screen: the two sides, no clock, no Live chip, no figure, no dot (positive pair: in play draws them)", () => {
    const b = board(scheduled());
    expect(partOf(b, "tv-board")).toContain('data-state="upnext"');
    expect(countOf(b, "tv-upnext")).toBe(1);
    for (const id of ["tv-clock", "tv-live", "tv-figure-0", "tv-figure-1", "tv-dot", "tv-levels"]) expect(countOf(b, id), id).toBe(0);
    for (const s of SIDES) expect(b).toContain(s.name);
    const live = board(frameOf({ match: matchOf({ serving: 0 }) }));
    expect(partOf(live, "tv-board")).toContain('data-state="live"');
    for (const id of ["tv-clock", "tv-live", "tv-figure-0", "tv-dot"]) expect(countOf(live, id), `in play: ${id}`).toBe(1);
  });

  it("the wall cell is the idle variant: it names what is next, with no figure, no Live chip and no dot (positive pair: in play is not idle)", () => {
    const c = cell(scheduled());
    expect(partOf(c, "tv-cell")).toContain('data-idle="true"');
    expect(countOf(c, "tv-cell-next")).toBe(1);
    for (const id of ["tv-figure-0", "tv-figure-1", "tv-live", "tv-dot"]) expect(countOf(c, id), id).toBe(0);
    expect(partOf(cell(frameOf()), "tv-cell")).toContain('data-idle="false"');
  });

  it("a live frame with NO match is the same between-matches screen", () => {
    const b = board(frameOf({ state: "live", match: null }));
    expect(partOf(b, "tv-board")).toContain('data-state="upnext"');
    expect(countOf(b, "tv-figure-0")).toBe(0);
  });
});

describe("generic wall cell", () => {
  it("a live cell: the court's name, the live chip, a figure in each half and both names; no QR slot, no strip, no clock slot", () => {
    const c = cell(frameOf());
    const root = partOf(c, "tv-cell")!;
    expect(root).toContain('data-idle="false"');
    expect(textOf(partOf(c, "tv-cell-name")!)).toBe("Court 3");
    expect(countOf(c, "tv-live")).toBe(1);
    expect(textOf(partOf(c, "tv-figure-0")!)).toBe("14");
    expect(textOf(partOf(c, "tv-figure-1")!)).toBe("11");
    for (const s of SIDES) expect(root).toContain(s.name);
    for (const id of ["tv-qr", "tv-strip", "tv-ctx"]) expect(countOf(c, id), id).toBe(0);
  });

  it("a live cell with a serving side draws the dot in that half; a stale cell stops claiming live", () => {
    const c = cell(frameOf({ match: matchOf({ serving: 1 }) }));
    expect(partOf(c, "tv-half-1")).toContain('data-testid="tv-dot"');
    expect(partOf(c, "tv-half-0")).not.toContain('data-testid="tv-dot"');
    expect(countOf(cell(frameOf({ health: "offline" })), "tv-live")).toBe(0);
  });

  it("an idle court is the dashed variant: with a next match it names the two sides, with none it says free", () => {
    const next = cell(frameOf({ state: "upnext", match: matchOf({ status: "scheduled", elapsed: null }) }));
    expect(partOf(next, "tv-cell")).toContain('data-idle="true"');
    expect(partOf(next, "tv-cell-next")).toContain(keyLabels.next);
    for (const s of SIDES) expect(partOf(next, "tv-cell-next")).toContain(s.name);
    for (const id of ["tv-figure-0", "tv-live", "tv-dot"]) expect(countOf(next, id), id).toBe(0);
    const free = cell(frameOf({ state: "upnext", match: null }));
    expect(partOf(free, "tv-cell")).toContain('data-idle="true"');
    expect(partOf(free, "tv-cell-free")).toContain(keyLabels.free);
    expect(countOf(free, "tv-cell-next")).toBe(0);
    const done = cell(frameOf({ state: "standings", match: null }));
    expect(partOf(done, "tv-cell")).toContain('data-idle="true"');
    expect(countOf(done, "tv-cell-free")).toBe(1);
  });

  it("each cell carries its own sport's palette, so a mixed-sport hall reads at a glance", () => {
    const a = cell(frameOf({ sportKey: "football" }));
    const b = cell(frameOf({ sportKey: "tennis" }));
    expect(partOf(a, "tv-cell")).toContain('data-sport="football"');
    expect(partOf(b, "tv-cell")).toContain('data-sport="tennis"');
    expect(partOf(a, "tv-cell")).not.toBe(partOf(b, "tv-cell"));
  });

  it("an unavailable cell is neutral: the caller's title and nothing of the court, the match or the sponsor, whatever a stale frame carries (positive pair: an up-next cell shows the same data)", () => {
    const stale = frameOf({
      state: "unavailable",
      courtName: "Court 3",
      match: matchOf({ status: "scheduled" }),
      sponsor: { name: "Northfield Sports", logoUrl: null, colour: null },
    });
    const c = cell(stale);
    expect(partOf(c, "tv-cell")).toContain('data-idle="true"');
    expect(partOf(c, "tv-cell")).toContain(keyLabels.unavailableTitle);
    expect(countOf(c, "tv-cell-name"), "no court name element").toBe(0);
    for (const leak of ["Court 3", "Northfield Sports", ...SIDES.map((x) => x.name)]) expect(c, `no ${leak}`).not.toContain(leak);
    const next = cell({ ...stale, state: "upnext" });
    expect(textOf(partOf(next, "tv-cell-name")!), "positive pair: the court's name is drawn on any other state").toBe("Court 3");
  });
});

describe("generic stylesheet", () => {
  const CSS = readFileSync(join(dirname(fileURLToPath(import.meta.url)), "../generic/generic.css"), "utf8");

  it("the board is a 16:9 container the whole composition is measured in; a wall cell is a container in both axes", () => {
    expect(CSS).toMatch(/\.tv-board\s*\{[^}]*aspect-ratio:\s*16\s*\/\s*9/);
    expect(CSS).toMatch(/\.tv-board\s*\{[^}]*container-type:\s*inline-size/);
    expect(CSS).toMatch(/\.tv-cell\s*\{[^}]*container-type:\s*size/);
  });

  it("no hex literal in the design sheet, and the sheet reads the palette tokens (counted; colour authority is sport-theme.ts)", () => {
    const hexes = CSS.match(/#[0-9a-fA-F]{3,8}\b/g) ?? [];
    expect(hexes, "no hex literal in the design sheet (colour authority is sport-theme.ts)").toEqual([]);
    expect(CSS.match(/var\(--sport-[a-z0-9-]+\)/g)?.length ?? 0, "anti-vacuity: the sheet reads the palette").toBeGreaterThan(5);
  });

  it("motion is opt-in: every animation sits behind data-motion=on, so a reduced-motion frame never animates (counted)", () => {
    const rules = [...CSS.matchAll(/([^{}]+)\{([^{}]*)\}/g)].map((m) => ({ selector: m[1]!.trim(), body: m[2]! }));
    const animated = rules.filter((r) => /(^|[^-])animation\s*:\s*(?!none)/.test(r.body) && !r.selector.startsWith("@keyframes"));
    expect(animated.length, "anti-vacuity: the serving dot pulses").toBeGreaterThan(0);
    for (const r of animated) expect(r.selector, r.selector).toContain('[data-motion="on"]');
  });

  it("the OS's own reduced-motion setting stops every animation too, in case the caller did not resolve it into the frame (positive pair: the animated selectors are the stopped ones)", () => {
    const media = /@media\s*\(prefers-reduced-motion:\s*reduce\)\s*\{([\s\S]*?\})\s*\}/.exec(CSS);
    expect(media, "a prefers-reduced-motion block exists").not.toBeNull();
    const stopped = [...media![1]!.matchAll(/([^{}]+)\{([^{}]*)\}/g)].filter((m) => /animation\s*:\s*none/.test(m[2]!)).flatMap((m) => m[1]!.split(",").map((x) => x.trim()));
    const rules = [...CSS.matchAll(/([^{}]+)\{([^{}]*)\}/g)].map((m) => ({ selector: m[1]!.trim(), body: m[2]! }));
    const animated = rules.filter((r) => /(^|[^-])animation\s*:\s*(?!none)/.test(r.body) && !r.selector.startsWith("@keyframes")).flatMap((r) => r.selector.split(",").map((x) => x.trim()));
    expect(animated.length, "anti-vacuity: something animates").toBeGreaterThan(0);
    for (const sel of animated) expect(stopped, `${sel} is stopped under reduced motion`).toContain(sel);
  });
});
