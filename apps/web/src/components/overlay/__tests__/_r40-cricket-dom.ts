// Per-sport overlay T6b Step 5 (R40 on the cricket design) — reading what CRICKET_DESIGN puts in the DOM at each step of a
// real-path row. NOT a test file.
//
// The stage tree the hook harness walks leaves every cricket child (`CricketOverCard`, `CricketBatterCard`, …) as an
// ELEMENT: a child that returns null is still an element in that tree, so an element is no evidence of a drawn card. This
// renders the design's top component over the frame the stage handed it and reads the MARKUP — what a viewer would see:
// `renderToStaticMarkup(createElement(CRICKET_DESIGN.Component, { frame }))`.
//
// What it reads is the markup's own testids (`data-testid`, `data-moment`, `data-cell`, `data-kind`); the numbers are the
// text the design drew. No expected value lives here: the rows compare these faces against the route's own answer.
import { createElement, type ReactElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { CRICKET_DESIGN } from "../designs/cricket/cricket-design";
import type { OverlayFrame } from "../designs/types";
import { attrOf, byTestId, textOf } from "../designs/cricket/__tests__/_markup";
import { frameOf } from "./_design-tree";

/** The three position cards the design draws, by their root testids (`over-card.tsx`, `batter-card.tsx`, `innings-card.tsx`). */
export const CARD_TESTID = {
  over: "cricket-over-card",
  batter: "cricket-batter-card",
  innings: "cricket-innings-card",
} as const;
export type CardKind = keyof typeof CARD_TESTID;

/** The design's markup for the frame the stage drew — `CRICKET_DESIGN`, never `designFor`, so a switch back to the legacy
 *  bug would fail on `cricket-design`'s absence (every row asserts the root) rather than be read through. */
export function cricketMarkup(tree: readonly ReactElement[]): string {
  const frame = frameOf(tree);
  if (frame === undefined) throw new Error("the stage handed no design a frame");
  return renderToStaticMarkup(createElement(CRICKET_DESIGN.Component, { frame }));
}

export function frameFor(tree: readonly ReactElement[]): OverlayFrame {
  const frame = frameOf(tree);
  if (frame === undefined) throw new Error("the stage handed no design a frame");
  return frame;
}

const cellsOf = (card: string): Record<string, string> =>
  Object.fromEntries(
    byTestId(card, "cricket-card-cell").map((c) => [attrOf(c, "data-cell") ?? "?", textOf(byTestId(c, "cricket-cell-value")[0] ?? "")]),
  );
const numberOf = (html: string, id: string): number => {
  const m = byTestId(html, id);
  if (m.length !== 1) throw new Error(`expected one [data-testid="${id}"], found ${m.length}`);
  const n = Number(textOf(m[0]!).replace(/[^\d.-]/g, ""));
  if (!Number.isFinite(n)) throw new Error(`[data-testid="${id}"] is not a number: ${textOf(m[0]!)}`);
  return n;
};
const optText = (html: string, id: string): string | null => {
  const m = byTestId(html, id);
  return m.length === 0 ? null : textOf(m[0]!);
};

export interface ChipFace {
  kind: string;
  text: string;
}
const chipsOf = (html: string, id: string): ChipFace[] =>
  byTestId(html, id).map((c) => ({ kind: attrOf(c, "data-kind") ?? "?", text: textOf(c) }));

export interface OverCardFace {
  title: string;
  runs: number;
  chips: ChipFace[];
  cells: Record<string, string>;
}
export interface BatterCardFace {
  name: string;
  runs: number;
  balls: number;
  cells: Record<string, string>;
}
export interface InningsCardFace {
  name: string;
  score: string;
  overs: string;
  target: string | null;
}

export function overCardFace(card: string): OverCardFace {
  return {
    title: textOf(byTestId(card, "cricket-over-title")[0] ?? ""),
    runs: numberOf(card, "cricket-over-runs-n"),
    chips: chipsOf(card, "cricket-over-chip"),
    cells: cellsOf(card),
  };
}
export function batterCardFace(card: string): BatterCardFace {
  return {
    name: textOf(byTestId(card, "cricket-card-name")[0] ?? ""),
    runs: numberOf(card, "cricket-card-runs"),
    balls: numberOf(card, "cricket-card-balls"),
    cells: cellsOf(card),
  };
}
export function inningsCardFace(card: string): InningsCardFace {
  return {
    name: textOf(byTestId(card, "cricket-card-name")[0] ?? ""),
    score: optText(card, "cricket-innings-score") ?? "",
    overs: optText(card, "cricket-innings-overs") ?? "",
    target: optText(card, "cricket-innings-target"),
  };
}

export interface StripFace {
  batters: { name: string; runs: number; balls: number; onStrike: boolean }[];
  team: string | null;
  score: string | null;
  overs: string | null;
  /** The plate's note: the run rate, the chase's need and rate, or the innings break's words. */
  note: string | null;
  bowler: string | null;
  figures: string | null;
  chips: ChipFace[];
}
export function stripFace(strip: string): StripFace {
  return {
    batters: byTestId(strip, "cricket-batter").map((b) => ({
      name: optText(b, "cricket-batter-name") ?? "",
      runs: numberOf(b, "cricket-runs"),
      balls: numberOf(b, "cricket-balls"),
      onStrike: attrOf(b, "data-on-strike") === "1",
    })),
    team: optText(strip, "cricket-team"),
    score: optText(strip, "cricket-score"),
    overs: optText(strip, "cricket-overs"),
    note: optText(strip, "cricket-note"),
    bowler: optText(strip, "cricket-bowler-name"),
    figures: optText(strip, "cricket-figures"),
    chips: chipsOf(strip, "cricket-chip"),
  };
}

/** One instant of the design's DOM: which position cards are drawn (by the `data-moment` they carry), what each says, the
 *  match tag, and the strip. */
export interface CricketDom {
  /** `data-moment` of every drawn card of that kind — empty = not in the DOM. */
  over: string[];
  batter: string[];
  innings: string[];
  tag: boolean;
  /** The face of the drawn card (the first of its kind), or null when none is drawn. */
  overFace: OverCardFace | null;
  batterFace: BatterCardFace | null;
  inningsFace: InningsCardFace | null;
  strip: StripFace;
  /** The raw strip markup — the log's equality test, so a change the faces do not name is still a change. */
  stripHtml: string;
  /** The design's own root: false would mean the page drew another design. */
  design: boolean;
}

export function domOf(html: string): CricketDom {
  const momentsOf = (kind: CardKind): string[] => byTestId(html, CARD_TESTID[kind]).map((c) => attrOf(c, "data-moment") ?? "?");
  const first = (kind: CardKind): string | null => byTestId(html, CARD_TESTID[kind])[0] ?? null;
  const [over, batter, innings] = [first("over"), first("batter"), first("innings")];
  const stripHtml = byTestId(html, "cricket-strip")[0] ?? "";
  return {
    over: momentsOf("over"),
    batter: momentsOf("batter"),
    innings: momentsOf("innings"),
    tag: byTestId(html, "cricket-match-tag").length > 0,
    overFace: over === null ? null : overCardFace(over),
    batterFace: batter === null ? null : batterCardFace(batter),
    inningsFace: innings === null ? null : inningsCardFace(innings),
    strip: stripFace(stripHtml),
    stripHtml,
    design: byTestId(html, "cricket-design").length > 0,
  };
}

/** A DOM's identity for the log: what a viewer could tell apart. */
export const domKey = (d: CricketDom): string =>
  JSON.stringify([d.over, d.batter, d.innings, d.tag, d.overFace, d.batterFace, d.inningsFace, d.stripHtml, d.design]);
