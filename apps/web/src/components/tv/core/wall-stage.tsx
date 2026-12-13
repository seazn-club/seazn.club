// The court WALL's stage (hall TV court screens, Task 8; spec §5.2, §5.4): every court of a competition on one screen, each as its own
// sport's small board, in a grid. The wall is the screen that shows ALL the courts, so it shows no scoring QR (a QR belongs to one court's
// screen, and the court's own link is where a scorer opens it), and its bottom strip is the sponsor lockup and nothing else.
//
// WHAT THIS DECIDES (and a cell must not): the grid and the pages (`wall-layout.ts`: nine to a screen, `ceil(sqrt(N))` columns, more than
// nine in pages that turn every 15 s), the header (the product, the competition, which page), the strip, and the words of an empty wall
// and of one that is not available. WHAT IT LEAVES: each court is drawn by ITS sport's cell (`designFor(sport).WallCell`, a draw-only
// design that never carries a QR), from a frame built the same way as a board's (`buildTvFrame`) with NO scoring link.
//
// STATELESS: the page to draw is a prop, so the markup is a function of its inputs. The shell (`wall-screen.tsx`) owns the clock
// (`useWallPage`, keyed on `wallPageCountOf`). The grid's TRACKS are written inline (and the cell is a container sized by them), so a last
// page that is not full keeps its cells the size of a full page's.
import type { CSSProperties, ReactElement } from "react";
import { interpolate } from "@/lib/i18n-runtime";
import type { CourtView, WallView } from "@/server/tv/court-view";
import { designFor } from "../designs";
import { Lockup } from "../designs/generic/parts";
import { SeaznMark } from "../designs/shared/seazn-mark";
import type { TvHealth, TvLabels } from "../designs/types";
import { buildTvFrame } from "./build-tv-frame";
import type { TvWallWords } from "./tv-labels";
import { HealthMarker } from "./health-marker";
import { TvStageShell } from "./tv-stage";
import { wallGridOf, wallPagesOf } from "./wall-layout";
import "./wall-stage.css";

export interface WallStageProps {
  view: WallView;
  /** The page to draw, from 0; read modulo the page count, so a wall that lost courts never draws a page that is gone. */
  page: number;
  health: TvHealth;
  /** The cell's words and the wall's own chrome words (the brand, `presented by`, the offline markers, the unavailable words). */
  labels: TvLabels;
  words: TvWallWords;
  /** The dictionary's tag (en, es, fr, nl): a cell's clock is written in it. */
  locale: string;
  reducedMotion: boolean;
}

/** The courts the wall draws: those of a READY wall. Anything else (a link that opens nothing, or a view that is not a wall's at all, a
 *  court's in the wall's seat) draws none, so such a view can never reach a cell. */
export function wallCourtsOf(view: WallView): readonly CourtView[] {
  return view.state === "ready" && Array.isArray(view.courts) ? view.courts : [];
}

/** How many pages the wall turns through (0 for a wall that draws no court): the ONE number the page clock is keyed on. */
export function wallPageCountOf(view: WallView): number {
  return wallGridOf(wallCourtsOf(view).length).pages;
}

function Message({ kind, title, body }: { kind: "empty" | "unavailable"; title: string; body: string }): ReactElement {
  return (
    <div className="tv-wall-message" data-testid="tv-wall-message" data-kind={kind}>
      <b>{title}</b>
      <span>{body}</span>
    </div>
  );
}

/** A cell's identity across reads: its court's name, and for a name two courts share (two venues) its place among them. A court view carries
 *  no id (a TV needs none), and an index would hand a cell to the NEXT court when one leaves the wall. */
export function courtKeysOf(courts: readonly CourtView[]): string[] {
  const seen = new Map<string, number>();
  return courts.map((c) => {
    const n = seen.get(c.courtName) ?? 0;
    seen.set(c.courtName, n + 1);
    return `${n}:${c.courtName}`;
  });
}

export function WallStage({ view, page, health, labels, words, locale, reducedMotion }: WallStageProps): ReactElement {
  const ready = view.state === "ready" && Array.isArray(view.courts);
  const courts = wallCourtsOf(view);
  const keys = courtKeysOf(courts);
  const pages = wallPagesOf(courts.map((court, i) => ({ court, key: keys[i]! })));
  const grid = wallGridOf(courts.length);
  const at = pages.length === 0 ? 0 : ((page % pages.length) + pages.length) % pages.length;
  const sponsor = ready ? (view.sponsor ?? null) : null;
  const tracks: CSSProperties = {
    gridTemplateColumns: `repeat(${grid.cols}, minmax(0, 1fr))`,
    gridTemplateRows: `repeat(${grid.rows}, minmax(0, 1fr))`,
  };
  return (
    <TvStageShell>
      <div className="tv-wall" data-testid="tv-wall" data-health={health} data-page={at}>
        <header className="tv-wall-head">
          <SeaznMark className="tv-wall-mark" alt={labels.brand} />
          {ready && view.competitionName !== "" ? (
            <span className="tv-wall-title" data-testid="tv-wall-title">
              {view.competitionName}
            </span>
          ) : null}
          <span className="tv-wall-end">
            <HealthMarker health={health} labels={labels} />
            {pages.length > 1 ? (
              <span className="tv-wall-page" data-testid="tv-wall-page">
                {interpolate(words.page, { n: at + 1, total: pages.length })}
              </span>
            ) : null}
          </span>
        </header>
        {!ready ? (
          <Message kind="unavailable" title={labels.unavailableTitle} body={labels.unavailableBody} />
        ) : courts.length === 0 ? (
          <Message kind="empty" title={words.emptyTitle} body={words.emptyBody} />
        ) : (
          <div className="tv-wall-grid" data-testid="tv-wall-grid" data-cols={grid.cols} data-rows={grid.rows} style={tracks}>
            {(pages[at] ?? []).map(({ court, key }) => {
              // No scoring link, ever: a wall has no QR to draw, whatever a court's own flag says.
              const frame = buildTvFrame(court, { health }, { scoringQr: null }, { labels, locale, reducedMotion });
              const { WallCell } = designFor(frame.sportKey);
              return <WallCell key={key} frame={frame} />;
            })}
          </div>
        )}
        {sponsor === null ? null : (
          <div className="tv-strip tv-wall-strip" data-testid="tv-strip">
            <Lockup sponsor={sponsor} presentedBy={labels.presentedBy} />
          </div>
        )}
      </div>
    </TvStageShell>
  );
}
