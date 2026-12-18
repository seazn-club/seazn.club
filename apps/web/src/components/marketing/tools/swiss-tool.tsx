"use client";

import { useState } from "react";
import { TOOL_CONFIG, TOOL_LIMITS } from "@/lib/marketing/tool-pages";
import {
  parseEntrantLines,
  type SwissDrawResult,
  type SwissPairingMode,
  type SwissSampleOutcome,
} from "@/lib/marketing/tool-draw-types";
import { buildPresetNames } from "./draw-client";
import { formatSwissCopy } from "./draw-copy";
import type { SwissToolLabels } from "./tool-labels";
import { ToolShell, fillVars, useToolRunner } from "./tool-shell";

export function SwissTool({
  lang,
  initialDraw,
  labels,
}: {
  lang: string;
  initialDraw: SwissDrawResult;
  labels: SwissToolLabels;
}) {
  const defaults = TOOL_CONFIG["swiss-pairing"].defaultEntrants;
  const [draw, setDraw] = useState<SwissDrawResult>(initialDraw);
  const [entrantsText, setEntrantsText] = useState(() => initialDraw.entrants.map((e) => e.name).join("\n"));
  const [pairing, setPairing] = useState<SwissPairingMode>(initialDraw.pairing);
  const [roundNo, setRoundNo] = useState<1 | 2>(initialDraw.roundNo);
  const [outcomes, setOutcomes] = useState<SwissSampleOutcome[]>(initialDraw.round1Results);
  const [seed, setSeed] = useState(0);
  const { busy, error, setError, submit } = useToolRunner<SwissDrawResult>(labels.networkError);

  const runDraw = (opts: {
    entrants?: string[];
    pairing?: SwissPairingMode;
    roundNo?: 1 | 2;
    round1Results?: SwissSampleOutcome[];
    shuffleSeed?: number;
  }) => {
    const list = opts.entrants ?? parseEntrantLines(entrantsText, TOOL_LIMITS.maxEntrants, TOOL_LIMITS.maxNameLength);
    if (list.length < TOOL_LIMITS.minEntrants) {
      setError(fillVars(labels.minError, { min: TOOL_LIMITS.minEntrants }));
      return;
    }
    const usedSeed = opts.shuffleSeed ?? 0;
    const requestedRound = opts.roundNo ?? roundNo;
    const effectiveRound: 1 | 2 = requestedRound === 2 && list.length < 4 ? 1 : requestedRound;
    void submit(
      {
        tool: "swiss-pairing",
        pairing: opts.pairing ?? pairing,
        entrants: list,
        roundNo: effectiveRound,
        round1Results: opts.round1Results ?? outcomes,
        shuffleSeed: usedSeed,
      },
      (next) => {
        setDraw(next);
        setPairing(next.pairing);
        setRoundNo(next.roundNo);
        setOutcomes(next.round1Results);
        if (usedSeed > 0) {
          setSeed(usedSeed);
          setEntrantsText(next.entrants.map((e) => e.name).join("\n"));
        }
      },
    );
  };

  const applyPreset = (count: number) => {
    const list = buildPresetNames(defaults, count, labels.playerPrefix);
    setEntrantsText(list.join("\n"));
    setSeed(0);
    runDraw({ entrants: list, roundNo: 1, shuffleSeed: 0 });
  };

  const setBoardOutcome = (board: number, result: SwissSampleOutcome["result"]) => {
    const nextOutcomes = outcomes.map((o) => (o.board === board ? { ...o, result } : o));
    const hasBoard = nextOutcomes.some((o) => o.board === board);
    setOutcomes(hasBoard ? nextOutcomes : [...nextOutcomes, { board, result }]);
  };

  const outcomeFor = (board: number) => outcomes.find((o) => o.board === board)?.result ?? "white";
  const parsedCount = parseEntrantLines(entrantsText, TOOL_LIMITS.maxEntrants, TOOL_LIMITS.maxNameLength).length;
  const canSampleRound2 = parsedCount >= 4;
  const handoffHref = `/${lang}/start?format=swiss&entrants=${draw.entrants.length}`;
  const sheetTitle = draw.roundNo === 1 ? labels.round1Label : labels.round2Label;
  const sheetMeta = `${fillVars(labels.teamsCount, { n: draw.entrants.length })} · ${fillVars(labels.matchesCount, { n: draw.pairings.length })}`;

  return (
    <ToolShell
      testId="swiss-tool"
      labels={labels}
      entrantsText={entrantsText}
      onEntrantsChange={setEntrantsText}
      presets={[6, 8, 12, 16]}
      onApplyPreset={applyPreset}
      onGenerate={() => runDraw({ shuffleSeed: 0 })}
      onShuffle={() => runDraw({ shuffleSeed: seed + 1 })}
      busy={busy}
      error={error}
      sheetTitle={sheetTitle}
      sheetMeta={sheetMeta}
      handoffHref={handoffHref}
      handoffFormat="swiss"
      handoffEntrants={draw.entrants.map((e) => e.name)}
      formatCopyText={(heading, meta) => formatSwissCopy(draw, heading, meta, labels)}
      extraControls={
        <>
          <div className="mkp-choice mt-0">
            <span>{labels.pairingLabel}</span>
            <div className="mkp-track grid-cols-2">
              <button
                type="button"
                aria-pressed={pairing === "fold"}
                data-testid="swiss-pairing-fold"
                onClick={() => runDraw({ pairing: "fold" })}
              >
                {labels.foldLabel}
              </button>
              <button
                type="button"
                aria-pressed={pairing === "rank_adjacent"}
                data-testid="swiss-pairing-adjacent"
                onClick={() => runDraw({ pairing: "rank_adjacent" })}
              >
                {labels.adjacentLabel}
              </button>
            </div>
          </div>
          <div className="mkp-choice mt-0">
            <span>{labels.roundLabel}</span>
            <div className="mkp-track grid-cols-2">
              <button
                type="button"
                aria-pressed={roundNo === 1}
                data-testid="swiss-round-1"
                onClick={() => runDraw({ roundNo: 1 })}
              >
                {labels.round1Label}
              </button>
              <button
                type="button"
                aria-pressed={roundNo === 2}
                data-testid="swiss-round-2"
                disabled={!canSampleRound2}
                onClick={() => runDraw({ roundNo: 2 })}
              >
                {labels.round2Label}
              </button>
            </div>
          </div>
        </>
      }
    >
      <div className="mkt-scroll" tabIndex={0} role="region" aria-label={labels.scrollAria}>
        <table className="mkt-swiss-table" data-testid="swiss-pairings-table">
          <thead>
            <tr>
              <th>{labels.boardCol}</th>
              <th>{labels.whiteCol}</th>
              <th>{labels.blackCol}</th>
              {draw.roundNo === 1 ? <th className="mkt-print-hide">{labels.r1ResultCol}</th> : null}
            </tr>
          </thead>
          <tbody>
            {draw.pairings.map((p) => (
              <tr key={p.board} data-testid={`swiss-board-${p.board}`}>
                <td className="font-semibold">{p.board}</td>
                <td>
                  <span className="font-medium">{p.whiteName}</span>
                  {draw.roundNo === 2 ? <span className="ml-1.5 text-xs text-[#5d5873]">({p.whiteScore})</span> : null}
                </td>
                <td>
                  <span className="font-medium">{p.blackName}</span>
                  {draw.roundNo === 2 ? <span className="ml-1.5 text-xs text-[#5d5873]">({p.blackScore})</span> : null}
                </td>
                {draw.roundNo === 1 ? (
                  <td className="mkt-print-hide">
                    <div className="mkt-swiss-res">
                      {(
                        [
                          ["white", labels.whiteWin],
                          ["draw", labels.drawLabel],
                          ["black", labels.blackWin],
                        ] as const
                      ).map(([code, lbl]) => (
                        <button
                          key={code}
                          type="button"
                          aria-pressed={outcomeFor(p.board) === code}
                          onClick={() => setBoardOutcome(p.board, code)}
                        >
                          {lbl}
                        </button>
                      ))}
                    </div>
                  </td>
                ) : null}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {draw.byeName ? (
        <p className="mkt-bye-note" data-testid="swiss-bye-note">
          {fillVars(labels.byeNote, { name: draw.byeName })}
        </p>
      ) : null}
    </ToolShell>
  );
}
