// Per-sport overlay T6b (slice 1) — what the cricket cards share: the shell (placement, phase, entry), the kicker and the
// cell of a card's grid. Pure markup; `Fit` is the one child that measures.
//
// The card is keyed by its moment's id by the CALLER (`<CardShell key=…>` is the component's returned element, so a new
// moment mounts afresh and its entry plays from the start — the moments' own rule, `moments.tsx`).
import type { CSSProperties, ReactNode } from "react";
import type { OverlayMoment } from "@/lib/overlay-moments";
import { OVERLAY_MOMENT_FOLD_MS } from "../../moment-timing";
import type { OverlayFrame } from "../types";
import { Fit } from "./fit";

/** The id a card is keyed by — the moment's seq and kind, as `CricketMoment` keys its banner. */
export const momentKeyOf = (m: OverlayMoment): string => `${m.seq}:${m.kind}`;

/** The card's box (`cricket.css`: left 48, bottom 192, its own width) and its phase. The body carries the entry, so the
 *  fold-out's opacity stays the shell's alone (a `forwards` fill on the body cannot hold a card on air). */
export function CardShell({
  testId,
  look,
  moment,
  phase,
  children,
}: {
  testId: string;
  look: "over" | "batter" | "innings" | "toss";
  moment: OverlayMoment;
  phase: OverlayFrame["phase"];
  children: ReactNode;
}): ReactNode {
  return (
    <div
      data-testid={testId}
      data-moment={momentKeyOf(moment)}
      className={`cx-card cx-card--${look} cx-phase-${phase}`}
      // The fold's length crosses into CSS from `moment-timing.ts`, so the paint and the queue agree on it.
      style={{ "--cx-fold": `${OVERLAY_MOMENT_FOLD_MS}ms` } as CSSProperties}
    >
      <div className="cx-card-body">{children}</div>
    </div>
  );
}

export function Kicker({ children }: { children: ReactNode }): ReactNode {
  return (
    <small data-testid="cricket-card-kicker" className="cx-kick">
      {children}
    </small>
  );
}

/** One cell of a card's grid: its label, then its parts (`CellValue`, `CellSub`). `index` staggers the entry. A cell with
 *  nothing to say is never built — the caller leaves it out, so there is no dash and no empty box. */
export function Cell({
  id,
  index,
  label,
  children,
}: {
  id: string;
  index: number;
  label: string;
  children: ReactNode;
}): ReactNode {
  return (
    <div data-testid="cricket-card-cell" data-cell={id} className="cx-cell" style={{ "--cx-i": index } as CSSProperties}>
      <Fit className="cx-cell-l" testId="cricket-cell-label">
        {label}
      </Fit>
      {children}
    </div>
  );
}

/** The cell's big figure (or name): one FIT line. */
export function CellValue({ children }: { children: ReactNode }): ReactNode {
  return (
    <Fit className="cx-cell-v" testId="cricket-cell-value">
      {children}
    </Fit>
  );
}

/** The cell's small line under the figure: one FIT line. */
export function CellSub({ children, testId = "cricket-cell-sub" }: { children: ReactNode; testId?: string }): ReactNode {
  return (
    <Fit className="cx-cell-s" testId={testId}>
      {children}
    </Fit>
  );
}
