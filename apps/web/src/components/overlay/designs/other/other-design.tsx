// Per-sport overlay group 3 H6-H8 - the "OTHER" design: carrom (H6), generic (H7) and chess, the engine's `boardgame` (H8). Mock `g3m06d1` (the compact scorebug, owner ruling
// 2026-12-04, with the HEADER STRIP the other sports dropped: the board and the timer for carrom, LIVE for generic, the board and the time control for chess), the box
// flush left in the BOTTOM-left corner. One FACTORY (`otherDesign(sport)`), one design per sport, because the sports differ only in what a ROW says, what the HEADER says,
// what a SLAB says and whether the sport has a toss - each a small reader in `<sport>/` handed to the shell - and share every pixel.
//
// The factory is keyed by the readers it holds (`READERS`), never by a sport name in its body, so H7 adds generic and H8 chess by adding a reader and a constant: nothing here
// hard-codes carrom. `READERS` is the one table a new sport extends.
//
// H9 declares carrom's break cards (`OTHER_BREAK_CARDS`, the engine's `board_end` and `game_end`; drawn by `carrom/break-card.tsx`): the reader that holds one draws it, and the
// design's `draws`, `breakCards` and air band follow from it; the title sponsor at the MAJOR one (`OTHER_MAJOR_BREAKS`) draws the title banner (`sponsor.tsx`). Chess and generic declare no natural break, so they hold none. The match
// screens (Starting soon, Result, Stream ended, Reconnecting) are H11's (`scenes.tsx`, signed mock g3m06d1), drawn from `scene-view.ts`; the legacy `OverlayMatchCard` is no longer drawn.
//
// R14 / R25: the core draws the one Seazn mark; this design draws no logo. The match timer is the header's for carrom and generic (no game clock: `clock: "up"` is inert); chess draws NONE (R41, R59e: an elapsed time reads as a chess clock) - its strip says the time control as a label.
// The top component is HOOKLESS - a pure function of the frame - and `prefers-reduced-motion` reaches it as `frame.reducedMotion`, one class, the same DOM.
import type { ReactNode } from "react";
import type { OverlayMoment } from "@/lib/overlay-moments";
import { OVER_CARD_HOLD_MS } from "@/lib/overlay-end-of-over";
import { declaresToss } from "@/lib/overlay-toss";
import { TitleLockup } from "../../sponsor-card";
import type { OutcomeMoment, OverlayFrame, SportDesign } from "../types";
import { BoxShell, type OtherHead, type OtherRow } from "./box-shell";
import { OTHER_BREAK_CARDS } from "./break-cards";
import { CarromBreakCard } from "./carrom/break-card";
import { carromHeadOf } from "./carrom/header";
import { carromSlabOf } from "./carrom/moments";
import { carromRowsOf } from "./carrom/rows";
import { chessHeadOf } from "./chess/header";
import { chessSlabOf } from "./chess/moments";
import { chessRowsOf } from "./chess/rows";
import { genericHeadOf } from "./generic/header";
import { genericSlabOf } from "./generic/moments";
import { genericRowsOf } from "./generic/rows";
import { LOCKUP_BOX, SAFE_AREA, SPONSOR_SLOTS, airBandsOf } from "./geometry";
import { OtherMatchTag } from "./match-tag";
import { otherSceneCard } from "./scenes";
import { OtherMomentSlot, type OtherSlab } from "./slab";
import { OTHER_MAJOR_BREAKS, OtherSponsor } from "./sponsor";
import { OtherToss } from "./toss";

/** What a sport hands the shared design: how its rows read, what its header says, how its moments are drawn, which outcome producers it airs. */
export interface OtherReader {
  rows: (frame: OverlayFrame) => [OtherRow, OtherRow];
  header: (frame: OverlayFrame) => OtherHead | null;
  slab: (frame: OverlayFrame, moment: OverlayMoment) => OtherSlab;
  outcomeMoments: readonly OutcomeMoment[];
  /** The sport's break card, drawn for the break kinds `OTHER_BREAK_CARDS` lists for it; absent for a sport that declares no natural break. */
  card?: (props: { frame: OverlayFrame }) => ReactNode;
}

/** THE table a new sport extends. Chess is the engine's `boardgame`; it lists NO outcome producer (C2, P18): it ends on its own method slab (`chess/moments.tsx`), so the core
 *  stages neither MATCH WON nor the producer's DRAW for it. */
const READERS = {
  boardgame: { rows: chessRowsOf, header: chessHeadOf, slab: chessSlabOf, outcomeMoments: [] },
  carrom: { rows: carromRowsOf, header: carromHeadOf, slab: carromSlabOf, outcomeMoments: ["matchWon", "matchDrawn"], card: CarromBreakCard },
  generic: { rows: genericRowsOf, header: genericHeadOf, slab: genericSlabOf, outcomeMoments: ["matchWon", "matchDrawn"] },
} as const satisfies Record<string, OtherReader>;

export type OtherSport = keyof typeof READERS;

function drawOther(frame: OverlayFrame, sport: OtherSport, reader: OtherReader, drawsToss: boolean): ReactNode {
  const { titleSponsor, msg } = frame;
  const Card = reader.card;
  return (
    <div data-testid="ovl-design-other" data-sport={frame.sportKey} className={`ot${frame.reducedMotion ? " ot-frozen" : ""}`}>
      {/* The scene's match card (Starting soon, Result, Stream ended; Reconnecting on the compositor): interim until H11 (`scenes.tsx`). */}
      {otherSceneCard(frame)}
      <div className="ot-stack">
        <BoxShell sport={sport} header={reader.header(frame)} rows={reader.rows(frame)} decided={frame.model.decided} />
      </div>
      {/* R10 / section 6.5: the title sponsor's "presented by" lockup is ALWAYS on, attached under the box. Draws only - not an airing. It is a CHILD OF THE ROOT, not of the stack:
          `LOCKUP_BOX` is a canvas box, and `.ot-stack` is positioned (top: 901px), so a slot nested in it would land 901 px lower, off the picture (`other-lockup.test.tsx`). */}
      {titleSponsor !== null ? (
        <div data-testid="ovl-lockup-slot" className="ovl-lockup-slot ot-lockup-slot" style={{ left: LOCKUP_BOX.x, top: LOCKUP_BOX.y, width: LOCKUP_BOX.width, height: LOCKUP_BOX.height }}>
          <TitleLockup card={titleSponsor} msg={msg} />
        </div>
      ) : null}
      <OtherMatchTag frame={frame} />
      <OtherMomentSlot frame={frame} slabOf={reader.slab} />
      <OtherToss frame={frame} drawsToss={drawsToss} />
      {Card === undefined ? null : <Card frame={frame} />}
      <OtherSponsor frame={frame} slots={SPONSOR_SLOTS} />
    </div>
  );
}

const BY_SPORT = new Map<OtherSport, SportDesign>();

/** The design for one "other" sport. Memoised per sport, so `DESIGN_BY_SPORT` and the contract sweep hold ONE object per sport - the same identity every call. */
export function otherDesign(sport: OtherSport): SportDesign {
  const cached = BY_SPORT.get(sport);
  if (cached !== undefined) return cached;
  const reader: OtherReader = READERS[sport];
  // `toss` iff the ENGINE declares a toss for the sport (`declaresToss`: carrom's first break; generic has none) - the contract holds it to the engine's own list.
  const drawsToss = declaresToss(sport);
  // A break card iff the sport has a card to draw AND the engine's kinds it lists (`OTHER_BREAK_CARDS`, held to `naturalBreaks` by `break-mapping.test.ts`): the contract holds `draws` to `breakCards`.
  const breakCards = reader.card === undefined ? [] : (OTHER_BREAK_CARDS[sport] ?? []);
  const drawsCard = breakCards.length > 0;
  // The order the contract reads: the moment slab, the toss card where the sport has one, the break card where it has one, then the break's sponsor.
  const draws: SportDesign["draws"][number][] = ["moment"];
  if (drawsToss) draws.push("toss");
  if (drawsCard) draws.push("break-card");
  draws.push("sponsor");
  const Component: SportDesign["Component"] = ({ frame }) => drawOther(frame, sport, reader, drawsToss);
  const design: SportDesign = {
    id: "default",
    sports: [sport],
    Component,
    draws,
    // A sponsor never airs while a break card of the same break is queued (R11): the card first, then the break's sponsor; no sport here has an over or innings card.
    breakOrder: ["break-card", "sponsor", "over-card", "innings-card"],
    // The engine's own declared kinds this design cards (carrom's two); chess and generic declare no natural break.
    breakCards,
    // No game clock: the field is required and inert (the header carries the match timer, `frame.clock` unread).
    clock: "up",
    outcomeMoments: reader.outcomeMoments,
    // No over card; the field is required, its hold unused.
    overCard: { holdMs: OVER_CARD_HOLD_MS, beats: 1 },
    sceneCardSafeArea: SAFE_AREA,
    sponsorSlots: SPONSOR_SLOTS,
    // The title banner airs at a MAJOR break the sport has (carrom's game end): its box is a band the design paints into.
    airBands: airBandsOf(drawsToss, drawsCard, (OTHER_MAJOR_BREAKS[sport] ?? []).length > 0),
    lockupBox: LOCKUP_BOX,
    // The lockup hangs under the box and is the bottom of the band the design reserves, so it lies inside it.
    lockupInsideSafeArea: true,
  };
  BY_SPORT.set(sport, design);
  return design;
}

/** One design per sport as a NAMED CONSTANT: `designs/index.ts` spells each table row `<sport>: CONSTANT,` (the smoke suite reads the row as text), never a call. */
export const OTHER_CHESS: SportDesign = otherDesign("boardgame");
export const OTHER_CARROM: SportDesign = otherDesign("carrom");
export const OTHER_GENERIC: SportDesign = otherDesign("generic");
