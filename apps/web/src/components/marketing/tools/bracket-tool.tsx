"use client";

import { useState } from "react";
import {
  doubleElimBracket,
  lbRowUnit,
  rowCenter,
  twoSidedBracket,
  type BracketLayout,
  type DoubleElimLayout,
} from "@seazn/engine/scheduling/bracket-layout";
import { TOOL_CONFIG, TOOL_LIMITS } from "@/lib/marketing/tool-pages";
import {
  parseEntrantLines,
  type BracketDrawFixture,
  type BracketDrawResult,
  type BracketVariant,
} from "@/lib/marketing/tool-draw-types";
import { buildPresetNames } from "./draw-client";
import { bracketMatchTag, bracketSlotLabel, formatBracketCopy } from "./draw-copy";
import type { BracketToolLabels } from "./tool-labels";
import { ToolShell, fillVars, useToolRunner } from "./tool-shell";

const CARD_W = 168;
const CARD_H = 46;
const COL_GAP = 28;
const SLOT_H = 58;

function MatchCard({
  fixture,
  seedById,
  matchNoById,
  labels,
  style,
}: {
  fixture: BracketDrawFixture;
  seedById: Map<string, number>;
  matchNoById: ReadonlyMap<string, number | undefined>;
  labels: BracketToolLabels;
  style?: React.CSSProperties;
}) {
  const isBye = fixture.awardName !== undefined;
  const home = bracketSlotLabel(fixture.homeName, fixture.homeFrom, isBye && !fixture.homeName, matchNoById, labels);
  const away = bracketSlotLabel(fixture.awayName, fixture.awayFrom, isBye && !fixture.awayName, matchNoById, labels);
  const homeSeed = fixture.homeId ? seedById.get(fixture.homeId) : undefined;
  const awaySeed = fixture.awayId ? seedById.get(fixture.awayId) : undefined;

  return (
    <div
      className={`mkt-brk-match${fixture.isFinal ? " mkt-brk-final" : ""}`}
      data-testid={`bracket-match-${fixture.id}`}
      style={{ width: CARD_W, height: CARD_H, ...style }}
    >
      <span
        className="mkt-brk-no"
        data-testid="bracket-number"
      >
        {bracketMatchTag(fixture.matchNo, labels)}
      </span>
      <div className={`mkt-brk-slot${home.muted ? " mkt-brk-bye" : ""}`}>
        <span className="truncate">{home.text}</span>
        {homeSeed !== undefined ? <span className="mkt-brk-seed">#{homeSeed}</span> : null}
      </div>
      <div className={`mkt-brk-slot${away.muted ? " mkt-brk-bye" : ""}`}>
        <span className="truncate">{away.text}</span>
        {awaySeed !== undefined ? <span className="mkt-brk-seed">#{awaySeed}</span> : null}
      </div>
    </div>
  );
}

function SingleElimView({
  draw,
  layout,
  seedById,
  matchNoById,
  labels,
}: {
  draw: BracketDrawResult;
  layout: BracketLayout;
  seedById: Map<string, number>;
  matchNoById: ReadonlyMap<string, number | undefined>;
  labels: BracketToolLabels;
}) {
  const byId = new Map(draw.fixtures.map((f) => [f.id, f]));
  const totalCols = layout.colsPerSide === 0 ? 1 : layout.colsPerSide * 2 + 1;
  const r0Rows = Math.max(1, 2 ** Math.max(0, layout.colsPerSide - 1));
  const width = totalCols * CARD_W + Math.max(0, totalCols - 1) * COL_GAP;
  const height = Math.max(CARD_H + 8, r0Rows * SLOT_H + (layout.thirdPlaceId ? CARD_H + 28 : 0));

  const xOf = (side: "L" | "R" | "center", col: number) => {
    if (side === "L") return col * (CARD_W + COL_GAP);
    if (side === "center") return layout.colsPerSide * (CARD_W + COL_GAP);
    return (totalCols - 1 - col) * (CARD_W + COL_GAP);
  };

  const yOf = (side: "L" | "R" | "center", col: number, row: number) => {
    if (side === "center") {
      const centerBase = rowCenter(Math.max(0, layout.colsPerSide - 1), 0) * SLOT_H - CARD_H / 2;
      return row === 0 ? Math.max(4, centerBase) : Math.max(4, centerBase) + CARD_H + 20;
    }
    return rowCenter(col, row) * SLOT_H - CARD_H / 2;
  };

  return (
    <div className="mkt-brk-canvas" style={{ width, height }} data-testid="bracket-tree-single">
      <svg aria-hidden width={width} height={height} className="pointer-events-none absolute inset-0">
        {layout.connectors.map((c, idx) => {
          const fromCol = c.col - 1;
          const x1 = c.side === "L" ? xOf("L", fromCol) + CARD_W : xOf("R", fromCol);
          const x2 = c.side === "L" ? xOf(c.col === layout.colsPerSide ? "center" : "L", c.col) : xOf(c.col === layout.colsPerSide ? "center" : "R", c.col) + CARD_W;
          const xm = (x1 + x2) / 2;
          const y1 = rowCenter(fromCol, c.fromRow) * SLOT_H;
          const y2 =
            c.col === layout.colsPerSide
              ? Math.max(4, rowCenter(Math.max(0, layout.colsPerSide - 1), 0) * SLOT_H - CARD_H / 2) + CARD_H / 2
              : rowCenter(c.col, c.toRow) * SLOT_H;
          return (
            <path
              key={idx}
              d={`M ${x1} ${y1} H ${xm} V ${y2} H ${x2}`}
              fill="none"
              stroke="#c4b5fd"
              strokeWidth={1.5}
            />
          );
        })}
      </svg>
      {layout.nodes.map((node) => {
        const f = byId.get(node.fixtureId);
        if (!f) return null;
        return (
          <MatchCard
            key={f.id}
            fixture={f}
            seedById={seedById}
            matchNoById={matchNoById}
            labels={labels}
            style={{ left: xOf(node.side, node.col), top: yOf(node.side, node.col, node.row) }}
          />
        );
      })}
    </div>
  );
}

function DoubleElimLane({
  title,
  cols,
  rows,
  nodes,
  connectors,
  byId,
  seedById,
  matchNoById,
  labels,
  isLb,
}: {
  title: string;
  cols: number;
  rows: number;
  nodes: { fixtureId: string; col: number; row: number }[];
  connectors: { col: number; fromRow: number; toRow: number }[];
  byId: Map<string, BracketDrawFixture>;
  seedById: Map<string, number>;
  matchNoById: ReadonlyMap<string, number | undefined>;
  labels: BracketToolLabels;
  isLb?: boolean;
}) {
  // Lines the byes emptied are not drawn, nor is any connector touching one; a lane that would start with empty columns
  // starts at its first match instead.
  const drawn = nodes.filter((n) => !byId.get(n.fixtureId)?.phantom);
  const at = new Set(drawn.map((n) => `${n.col}:${n.row}`));
  const firstCol = Math.min(...drawn.map((n) => n.col));
  const width = (cols - firstCol) * CARD_W + Math.max(0, cols - firstCol - 1) * COL_GAP;
  const height = Math.max(CARD_H + 8, rows * SLOT_H);
  const unit = (c: number) => (isLb ? lbRowUnit(c) : c);
  const xOf = (c: number) => (c - firstCol) * (CARD_W + COL_GAP);
  const yOf = (c: number, r: number) => rowCenter(unit(c), r) * SLOT_H - CARD_H / 2;

  return (
    <div className="mkt-brk-lane">
      <h4 className="mkt-brk-lane-title">{title}</h4>
      <div className="mkt-brk-canvas" style={{ width, height }}>
        <svg aria-hidden width={width} height={height} className="pointer-events-none absolute inset-0">
          {connectors
            .filter((c) => at.has(`${c.col - 1}:${c.fromRow}`) && at.has(`${c.col}:${c.toRow}`))
            .map((c, idx) => {
              const x1 = xOf(c.col - 1) + CARD_W;
              const x2 = xOf(c.col);
              const xm = (x1 + x2) / 2;
              const y1 = rowCenter(unit(c.col - 1), c.fromRow) * SLOT_H;
              const y2 = rowCenter(unit(c.col), c.toRow) * SLOT_H;
              return (
                <path
                  key={idx}
                  d={`M ${x1} ${y1} H ${xm} V ${y2} H ${x2}`}
                  fill="none"
                  stroke="#c4b5fd"
                  strokeWidth={1.5}
                />
              );
            })}
        </svg>
        {drawn.map((node) => {
          const f = byId.get(node.fixtureId);
          if (!f) return null;
          return (
            <MatchCard
              key={f.id}
              fixture={f}
              seedById={seedById}
              matchNoById={matchNoById}
              labels={labels}
              style={{ left: xOf(node.col), top: yOf(node.col, node.row) }}
            />
          );
        })}
      </div>
    </div>
  );
}

function DoubleElimView({
  draw,
  layout,
  seedById,
  matchNoById,
  labels,
}: {
  draw: BracketDrawResult;
  layout: DoubleElimLayout;
  seedById: Map<string, number>;
  matchNoById: ReadonlyMap<string, number | undefined>;
  labels: BracketToolLabels;
}) {
  const byId = new Map(draw.fixtures.map((f) => [f.id, f]));
  const wbNodes = layout.nodes.filter((n) => n.lane === "WB");
  const lbNodes = layout.nodes.filter((n) => n.lane === "LB");
  const gfNodes = layout.nodes.filter((n) => n.lane === "GF");
  const wbConnectors = layout.connectors.filter((c) => c.lane === "WB");
  const lbConnectors = layout.connectors.filter((c) => c.lane === "LB");

  return (
    <div data-testid="bracket-tree-double">
      <DoubleElimLane
        title={labels.wbTitle}
        cols={layout.k}
        rows={layout.wbRows}
        nodes={wbNodes}
        connectors={wbConnectors}
        byId={byId}
        seedById={seedById}
        matchNoById={matchNoById}
        labels={labels}
      />
      {lbNodes.some((n) => !byId.get(n.fixtureId)?.phantom) ? (
        <DoubleElimLane
          title={labels.lbTitle}
          cols={layout.lbCols}
          rows={layout.lbRows}
          nodes={lbNodes}
          connectors={lbConnectors}
          byId={byId}
          seedById={seedById}
          matchNoById={matchNoById}
          labels={labels}
          isLb
        />
      ) : null}
      <div className="mkt-brk-lane">
        <h4 className="mkt-brk-lane-title">{labels.gfTitle}</h4>
        <div className="flex flex-wrap gap-4">
          {gfNodes.map((n) => {
            const f = byId.get(n.fixtureId);
            return f ? (
              <MatchCard key={f.id} fixture={f} seedById={seedById} matchNoById={matchNoById} labels={labels} />
            ) : null;
          })}
        </div>
      </div>
    </div>
  );
}

export function BracketTool({
  lang,
  initialDraw,
  labels,
}: {
  lang: string;
  initialDraw: BracketDrawResult;
  labels: BracketToolLabels;
}) {
  const defaults = TOOL_CONFIG["bracket-generator"].defaultEntrants;
  const [draw, setDraw] = useState<BracketDrawResult>(initialDraw);
  const [entrantsText, setEntrantsText] = useState(() => initialDraw.entrants.map((e) => e.name).join("\n"));
  const [variant, setVariant] = useState<BracketVariant>(initialDraw.variant);
  const [thirdPlace, setThirdPlace] = useState(initialDraw.thirdPlace);
  // A single-elimination draw reports no reset; double elimination still opens with it on. Only a double-elimination
  // answer writes this back, so the visitor's choice survives switching formats.
  const [bracketReset, setBracketReset] = useState(
    initialDraw.variant === "double" ? initialDraw.bracketReset : true,
  );
  const [seed, setSeed] = useState(0);
  const { busy, error, setError, submit } = useToolRunner<BracketDrawResult>(labels.networkError);

  const runDraw = (opts: {
    entrants?: string[];
    variant?: BracketVariant;
    thirdPlace?: boolean;
    bracketReset?: boolean;
    shuffleSeed?: number;
  }) => {
    const list = opts.entrants ?? parseEntrantLines(entrantsText, TOOL_LIMITS.maxEntrants, TOOL_LIMITS.maxNameLength);
    if (list.length < TOOL_LIMITS.minEntrants) {
      setError(fillVars(labels.minError, { min: TOOL_LIMITS.minEntrants }));
      return;
    }
    const nextVariant = opts.variant ?? variant;
    const usedSeed = opts.shuffleSeed ?? 0;
    void submit(
      {
        tool: "bracket-generator",
        variant: nextVariant,
        entrants: list,
        thirdPlace: opts.thirdPlace ?? thirdPlace,
        bracketReset: opts.bracketReset ?? bracketReset,
        shuffleSeed: usedSeed,
      },
      (next) => {
        setDraw(next);
        setVariant(next.variant);
        if (next.variant === "single") setThirdPlace(next.thirdPlace);
        else setBracketReset(next.bracketReset);
        if (usedSeed > 0) {
          setSeed(usedSeed);
          setEntrantsText(next.entrants.map((e) => e.name).join("\n"));
        }
      },
    );
  };

  const applyPreset = (count: number) => {
    const list = buildPresetNames(defaults, count, labels.teamPrefix);
    setEntrantsText(list.join("\n"));
    setSeed(0);
    runDraw({ entrants: list, shuffleSeed: 0 });
  };

  const currentCount = parseEntrantLines(entrantsText, TOOL_LIMITS.maxEntrants, TOOL_LIMITS.maxNameLength).length;

  const seedById = new Map(draw.entrants.map((e) => [e.id, e.seed]));
  const matchNoById = new Map(draw.fixtures.map((f) => [f.id, f.matchNo]));
  const layoutInput = draw.fixtures.map((f) => ({
    id: f.id,
    round_no: f.layoutRoundNo,
    seq_in_round: f.seqInRound,
  }));

  const seLayout = draw.variant === "single" ? twoSidedBracket(layoutInput) : null;
  const deLayout = draw.variant === "double" ? doubleElimBracket(layoutInput) : null;

  const handoffFormat = draw.variant === "double" ? "double_elim" : "knockout";
  const handoffHref = `/${lang}/start?format=${handoffFormat}&entrants=${draw.entrants.length}`;

  // Compute exact canvas dimensions so brackets wider than portrait automatically switch
  // the print dialog to landscape and scale cleanly onto the printable sheet without clipping.
  let maxW = 560;
  let maxH = 300;
  if (seLayout?.ok) {
    const totalCols = seLayout.layout.colsPerSide === 0 ? 1 : seLayout.layout.colsPerSide * 2 + 1;
    const r0Rows = Math.max(1, 2 ** Math.max(0, seLayout.layout.colsPerSide - 1));
    maxW = totalCols * CARD_W + Math.max(0, totalCols - 1) * COL_GAP;
    maxH = Math.max(CARD_H + 8, r0Rows * SLOT_H + (seLayout.layout.thirdPlaceId ? CARD_H + 28 : 0));
  } else if (deLayout?.ok) {
    const { k, lbCols } = deLayout.layout;
    const wbW = k * CARD_W + Math.max(0, k - 1) * COL_GAP;
    const lbW = lbCols * CARD_W + Math.max(0, lbCols - 1) * COL_GAP;
    maxW = Math.max(wbW, lbW);
    maxH = maxW; // Double-elim stacks separate WB/LB/GF lanes that can wrap pages; scale by width.
  }
  const needsLandscape = maxW > 680 || draw.entrants.length > 4;
  const targetW = needsLandscape ? 940 : 680;
  const targetH = needsLandscape ? 610 : 860;
  const printZoom = Number(
    Math.min(1, targetW / maxW, deLayout?.ok ? 1 : targetH / maxH).toFixed(3),
  );

  const sheetTitle = draw.variant === "single" ? labels.singleLabel : labels.doubleLabel;
  const sheetMeta = `${fillVars(labels.teamsCount, { n: draw.entrants.length })} · ${fillVars(labels.matchesCount, { n: draw.matchCount })} · ${fillVars(labels.roundsCount, { n: draw.rounds })}`;

  return (
    <ToolShell
      testId="bracket-tool"
      labels={labels}
      entrantsText={entrantsText}
      onEntrantsChange={setEntrantsText}
      presets={[4, 8, 16, 32]}
      onApplyPreset={applyPreset}
      onGenerate={() => runDraw({ shuffleSeed: 0 })}
      onShuffle={() => runDraw({ shuffleSeed: seed + 1 })}
      busy={busy}
      error={error}
      sheetTitle={sheetTitle}
      sheetMeta={sheetMeta}
      handoffHref={handoffHref}
      handoffFormat={handoffFormat}
      formatCopyText={(heading, meta) => formatBracketCopy(draw, heading, meta, labels)}
      extraControls={
        <>
          <div className="mkp-choice mt-0">
            <span>{labels.variantLabel}</span>
            <div className="mkp-track grid-cols-2">
              <button
                type="button"
                aria-pressed={variant === "single"}
                data-testid="bracket-variant-single"
                onClick={() => runDraw({ variant: "single" })}
              >
                {labels.singleLabel}
              </button>
              <button
                type="button"
                aria-pressed={variant === "double"}
                data-testid="bracket-variant-double"
                onClick={() => runDraw({ variant: "double" })}
              >
                {labels.doubleLabel}
              </button>
            </div>
          </div>
          {variant === "single" ? (
            <label className="mkt-check">
              <input
                type="checkbox"
                data-testid="bracket-third-place"
                checked={thirdPlace && currentCount >= 4}
                disabled={currentCount < 4}
                onChange={(e) => runDraw({ thirdPlace: e.target.checked })}
              />
              <span>{labels.thirdPlaceLabel}</span>
            </label>
          ) : (
            <label className="mkt-check">
              <input
                type="checkbox"
                data-testid="bracket-reset"
                checked={bracketReset}
                onChange={(e) => runDraw({ bracketReset: e.target.checked })}
              />
              <span>{labels.bracketResetLabel}</span>
            </label>
          )}
        </>
      }
    >
      <div
        className="mkt-scroll mkt-brk-print-fit"
        tabIndex={0}
        role="region"
        aria-label={labels.scrollAria}
        data-print-landscape={needsLandscape ? "true" : undefined}
        style={{ "--brk-print-zoom": String(printZoom) } as React.CSSProperties}
      >
        {needsLandscape ? <style media="print">{`@page{size:landscape;margin:10mm}`}</style> : null}
        {seLayout && seLayout.ok ? (
          <SingleElimView
            draw={draw}
            layout={seLayout.layout}
            seedById={seedById}
            matchNoById={matchNoById}
            labels={labels}
          />
        ) : deLayout && deLayout.ok ? (
          <DoubleElimView
            draw={draw}
            layout={deLayout.layout}
            seedById={seedById}
            matchNoById={matchNoById}
            labels={labels}
          />
        ) : (
          <div className="flex flex-wrap gap-3" data-testid="bracket-fallback-list">
            {draw.fixtures
              .filter((f) => !f.phantom)
              .map((f) => (
                <MatchCard key={f.id} fixture={f} seedById={seedById} matchNoById={matchNoById} labels={labels} />
              ))}
          </div>
        )}
      </div>
    </ToolShell>
  );
}
