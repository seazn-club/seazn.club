"use client";
// Theme B — the corner bug (_THEMES.md §4), the pad's own stadium-night tile
// so the stream matches the app. `cells[].value` is always "home–away" by
// construction in `overlayModel`, so each row renders its own half of it —
// that split lives here, in the renderer, rather than widening the model.
import { useLayoutEffect, useRef, useState } from "react";
import type { OverlayDetailLine, OverlayModel, OverlayMsg } from "@/lib/overlay-model";
import { detailCopy, detailEntryClass } from "./overlay-detail-copy";
import { strikerLineOf } from "@/lib/overlay-cricket";
import { CODE_TEXT_FLOOR_PX, codeColumnWidth, codeFitScale } from "./name-ladder";

const halfOf = (value: string, row: 0 | 1): string => {
  const parts = value.split("–");
  return parts[row] ?? value;
};

/**
 * The row's code, fitted to `.ovl-bug-code`'s column (#987 confirm pass N2; `codeFitScale` says why and how). R51: the
 * label may be the name itself, up to `BOX_NAME_MAX_CHARS` (8) code points — about 200 px of capitals at 48 px, which the
 * 96 px column holds only at 23 px type, below the 30 px text floor (D9). So the scale is held at the floor (the floor
 * over the code's COMPUTED font size, read at the call, never typed) and a code that still does not fit there WIDENS the
 * column to the scaled code (`codeColumnWidth`): it never paints into the cells and never drops under 30 px.
 *
 * The widths are read from the COMPUTED style — layout px, sub-pixel, and blind to any transform (this one, or a
 * gallery preview's) — so the scale it applies never feeds back into the width it is computed from. The column's
 * DECLARED width is its own custom property (`--ovl-bug-code-w`), not its current width: an inline widening would
 * otherwise become the next measurement's room, and the column could never shrink back for a shorter label. Observed,
 * because the face can load after the first measurement and change the code's width under it.
 */
function BugCode({ code }: { code: string }) {
  const columnRef = useRef<HTMLSpanElement>(null);
  const inkRef = useRef<HTMLSpanElement>(null);
  const [fit, setFit] = useState<{ scale: number; width: number | null }>({ scale: 1, width: null });
  useLayoutEffect(() => {
    const column = columnRef.current;
    const ink = inkRef.current;
    if (column === null || ink === null) return;
    const measure = () => {
      const columnStyle = getComputedStyle(column);
      const natural = parseFloat(getComputedStyle(ink).width);
      const room = parseFloat(columnStyle.getPropertyValue("--ovl-bug-code-w"));
      const scale = codeFitScale(natural, room, CODE_TEXT_FLOOR_PX / parseFloat(columnStyle.fontSize));
      const width = codeColumnWidth(natural, room, scale);
      setFit((prev) => (prev.scale === scale && prev.width === width ? prev : { scale, width }));
    };
    measure();
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(measure);
    observer.observe(ink);
    observer.observe(column);
    return () => observer.disconnect();
  }, [code]);
  return (
    <span
      ref={columnRef}
      className="ovl-bug-code"
      data-code-scale={fit.scale < 1 ? fit.scale.toFixed(3) : undefined}
      data-code-widened={fit.width === null ? undefined : fit.width.toFixed(1)}
      style={fit.width === null ? undefined : { width: `${fit.width}px` }}
    >
      <span ref={inkRef} className="ovl-bug-code-ink" style={fit.scale < 1 ? { transform: `scale(${fit.scale})` } : undefined}>
        {code}
      </span>
    </span>
  );
}

export function OverlayBug({
  model,
  tick,
  elapsed = null,
}: {
  model: OverlayModel;
  tick: [boolean, boolean];
  msg: OverlayMsg;
  /** R25 (per-sport overlay T1 Step 9a): time since the match started, for a sport whose header has no clock of its
   *  own — drawn in the clock's slot and type. The core decides it and its gate (`useMatchElapsed`); null = none. */
  elapsed?: string | null;
}) {
  // §4 rule 1 (at most TWO entries), over the lines a corner footer can carry. Review a (PR #974) took the whole
  // crease off the bug: at the 30 px floor its 512 px footer could not hold a PAIR's figures beside the chase, let alone
  // the bowler's analysis and this over's glyphs — it showed "Haruto Fuj… · J…", every figure gone. R2005 change 12
  // puts back the one batter a viewer is watching: the STRIKER alone, `▸ <name> <runs> (<balls>)`. One batter's
  // figures are ~6 characters where the pair's were ~14 plus the joint, so they fit whole beside the chase, and the
  // name is the thing that yields (`.ovl-detail-name` ellipses; `.ovl-detail-figures` never shrinks). The non-striker,
  // the bowler and the glyphs stay the bar band's. The cap stays two: the striker, then the most recent other line.
  const others = model.detail.filter((line) => !line.crease);
  const striker = strikerLineOf(model.detail);
  const footer: readonly OverlayDetailLine[] = striker ? [striker, ...others.slice(-1)] : others.slice(-2);
  return (
    <div className="ovl-bug">
      <div className="ovl-bug-header">
        {model.live ? <span data-testid="ovl-live-dot" className="ovl-live-dot" /> : null}
        {model.header.context ? (
          <span className="ovl-bug-status">{model.header.context}</span>
        ) : null}
        {/* §4 (product ruling 2026-09-10, review finding IMPORTANT 1) — "the
            bug's header never carries the result sentence". `header.period`
            is ONE field and BOTH themes read it, but once a fixture is decided
            it holds the short RESULT sentence, and §4 puts the bug's result in
            the FOOTER while spec'ing this slot at 19.5/500 for "2nd half"-sized
            labels. ~291px ≈ 32 characters are free here after the status word, the gaps
            and "seazn": "NOR won by 8 wickets with 12 balls remaining" wraps
            inside a fixed 48px header and clips, and fr/nl run 15-25% longer.
            `decided` covers a verdict-carrying void too; a void with NO verdict
            is not decided and keeps the sport's own line (I2's regression). */}
        {!model.decided && model.header.period ? (
          <span className="ovl-bug-context">{model.header.period}</span>
        ) : null}
        {/* Fix round 5, I3 — the football family's clock is its OWN type token (Barlow 33/700 LED), never the
            brand's. The header's brand word is gone (owner, 2026-11-17): the core's watermark (R14,
            `core/watermark.tsx`) carries the brand for every design, so a header without a clock ends at its
            context line — or at the match timer (R25). */}
        {model.header.clock ? <span className="ovl-bug-clock ovl-display">{model.header.clock}</span> : null}
        {/* R25 — one timer per picture: the sport's own clock wins, and the core never hands a clock sport a reading. */}
        {!model.header.clock && elapsed ? (
          <span data-testid="ovl-bug-timer" className="ovl-bug-clock ovl-display">
            {elapsed}
          </span>
        ) : null}
      </div>
      {model.focus?.strip ? (
        <div data-testid="ovl-innings-strip" className="ovl-bug-innings-strip ovl-label">
          {model.focus.strip}
        </div>
      ) : null}
      {(model.focus ? ([model.focus.hero] as const) : ([0, 1] as const)).map((row) => {
        const side = model.sides[row];
        return (
          <div
            key={side.short + row}
            data-testid={row === 0 ? "ovl-side-home" : "ovl-side-away"}
            className={`ovl-bug-row ovl-display${model.focus ? " ovl-bug-row--hero" : ""}${side.led ? " ovl-side-led" : ""}${model.voided ? " ovl-voided" : ""}`}
          >
            {side.led ? <span data-testid="ovl-led" className="ovl-led" /> : null}
            <BugCode code={side.short} />
            {side.serving ? <span className="ovl-serve-dot" /> : null}
            {model.cellsKind === "sets" ? (
              <span data-testid="ovl-cells" className="ovl-bug-cells">
                {model.cells.map((cell, i) => (
                  <span key={cell.key} className={i === model.cells.length - 1 ? "ovl-bug-cell-current" : undefined}>
                    {halfOf(cell.value, row)}
                  </span>
                ))}
              </span>
            ) : null}
            <span
              data-testid={row === 0 ? "ovl-big-home" : "ovl-big-away"}
              className={`ovl-bug-score${tick[row] ? " ovl-tick" : ""}`}
            >
              {side.big}
            </span>
            {/* Fix round 4, R4 (F8's twin, unfixed in round 3) — an empty
                meta span still reserves width 78 + gap 18 in every row;
                football has no meta per §4 and must not pay for it. */}
            {side.sub ? <span className="ovl-bug-meta">{side.sub}</span> : null}
          </div>
        );
      })}
      {model.result || model.chase || footer.length > 0 ? (
        <div data-testid="ovl-detail" className="ovl-bug-footer ovl-label">
          {model.result ? (
            <span data-testid="ovl-result" className="ovl-detail-emphasis">{model.result}</span>
          ) : model.chase ? (
            <span data-testid="ovl-chase" className="ovl-detail-emphasis">{model.chase}</span>
          ) : null}
          {/* §4 rules 1 and 2 (product rulings 2026-09-10, on the defect Task
              8's hockey seed photographed). "A corner bug is not a log": AT
              MOST THE TWO MOST RECENT entries — `slice(-2)`, because
              `detailOf` pushes the serve/strength lines first and the
              discipline list in engine order, so the newest card is last. With
              `11v8` plus three cards this row wrapped and `.ovl-bug`'s
              `overflow: hidden` cut "AWA Red" in half; the tile must NOT grow
              instead (an OBS operator frames the bug against their camera).
              §3's bar keeps the full list — it has 1776px and a dedicated
              51px band, and this cap is the BUG's, not the model's.

              And each entry is a REAL BOX, not `className="contents"`:
              `display: contents` put separator, chip and label straight into
              the flex container as three independent items, which is what let
              the `·` land on the clipped line as a stray dot detached from its
              label. The bar (deleted in per-sport overlay T1) carried the same
              shim and lost it the same way. */}
          {footer.map((line, i) => (
            <span key={line.text + i} className={detailEntryClass(line)}>
              {i > 0 ? "·" : null}
              {line.tone ? (
                <span data-testid="ovl-chip" className={`ovl-chip ovl-chip-${line.tone}`} />
              ) : null}
              {/* A REAL box round the text, not a bare text node: §4's
                  corrected footer rule ("overflowing text ELLIPSES; it never
                  clips and never wraps") is `text-overflow: ellipsis`, which
                  paints only on a block container whose own inline content
                  overflows. An anonymous flex item is not one, so without this
                  span the rule has nothing to match and a long locale
                  overflows the tile again. */}
              {detailCopy(line)}
            </span>
          ))}
        </div>
      ) : null}
    </div>
  );
}
