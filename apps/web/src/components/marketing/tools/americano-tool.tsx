"use client";

import { useState } from "react";
import { TOOL_CONFIG, TOOL_LIMITS } from "@/lib/marketing/tool-pages";
import {
  parseEntrantLines,
  type AmericanoDrawResult,
  type AmericanoVariant,
} from "@/lib/marketing/tool-draw-types";
import { buildPresetNames } from "./draw-client";
import { formatAmericanoCopy } from "./draw-copy";
import type { AmericanoToolLabels } from "./tool-labels";
import { ToolShell, fillVars, useToolRunner } from "./tool-shell";

const COURT_OPTIONS = [1, 2, 3, 4, 5, 6, 7, 8] as const;
const ROUND_OPTIONS = [1, 2, 3, 5, 7, 9, 11] as const;

export function AmericanoTool({
  lang,
  initialDraw,
  labels,
}: {
  lang: string;
  initialDraw: AmericanoDrawResult;
  labels: AmericanoToolLabels;
}) {
  const defaults = TOOL_CONFIG["americano-generator"].defaultEntrants;
  const [draw, setDraw] = useState<AmericanoDrawResult>(initialDraw);
  const [entrantsText, setEntrantsText] = useState(() => initialDraw.entrants.map((e) => e.name).join("\n"));
  const [variant, setVariant] = useState<AmericanoVariant>(initialDraw.variant);
  const [courtCount, setCourtCount] = useState<number>(initialDraw.courtCount);
  const [rounds, setRounds] = useState<number>(initialDraw.roundsRequested);
  const [seed, setSeed] = useState(0);
  const { busy, error, setError, submit } = useToolRunner<AmericanoDrawResult>(labels.networkError);

  const runDraw = (opts: {
    entrants?: string[];
    variant?: AmericanoVariant;
    courtCount?: number;
    rounds?: number;
    shuffleSeed?: number;
  }) => {
    const list = opts.entrants ?? parseEntrantLines(
      entrantsText,
      TOOL_LIMITS.americanoMaxPlayers,
      TOOL_LIMITS.maxNameLength,
    );
    if (list.length < TOOL_LIMITS.americanoMinPlayers) {
      setError(fillVars(labels.minPlayersError, { min: TOOL_LIMITS.americanoMinPlayers }));
      return;
    }
    const usedSeed = opts.shuffleSeed ?? 0;
    const nextVariant = opts.variant ?? variant;
    const nextCourts = opts.courtCount ?? courtCount;
    const nextRounds = opts.rounds ?? rounds;
    void submit(
      {
        tool: "americano-generator",
        variant: nextVariant,
        entrants: list,
        courtCount: nextCourts,
        rounds: nextRounds,
        shuffleSeed: usedSeed,
      },
      (next) => {
        setDraw(next);
        setVariant(next.variant);
        setCourtCount(next.courtCount);
        if (next.variant === "americano") setRounds(next.roundsRequested);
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
    const autoCourts = Math.min(4, Math.max(1, Math.floor(count / 4)));
    runDraw({ entrants: list, courtCount: autoCourts, shuffleSeed: 0 });
  };

  const sheetTitle = draw.variant === "mexicano" ? labels.mexicanoLabel : labels.americanoLabel;
  const sheetMeta = `${fillVars(labels.teamsCount, { n: draw.entrants.length })} · ${fillVars(labels.roundsCount, { n: draw.rounds.length })} · ${fillVars(labels.matchesCount, { n: draw.matchCount })}`;

  return (
    <ToolShell
      testId="americano-tool"
      labels={labels}
      entrantsText={entrantsText}
      onEntrantsChange={setEntrantsText}
      presets={[4, 8, 12, 16]}
      onApplyPreset={applyPreset}
      onGenerate={() => runDraw({ shuffleSeed: 0 })}
      onShuffle={() => runDraw({ shuffleSeed: seed + 1 })}
      busy={busy}
      error={error}
      sheetTitle={sheetTitle}
      sheetMeta={sheetMeta}
      handoffHref={`/${lang}/login?tab=signup`}
      handoffFormat="americano"
      handoffEntrants={draw.entrants.map((e) => e.name)}
      formatCopyText={(heading, meta) => formatAmericanoCopy(draw, heading, meta, labels)}
      extraControls={
        <>
          <div className="mkp-choice mt-0">
            <span>{labels.modeLabel}</span>
            <div className="mkp-track grid-cols-2">
              <button
                type="button"
                aria-pressed={variant === "americano"}
                data-testid="americano-variant-americano"
                onClick={() => runDraw({ variant: "americano" })}
              >
                {labels.americanoLabel}
              </button>
              <button
                type="button"
                aria-pressed={variant === "mexicano"}
                data-testid="americano-variant-mexicano"
                onClick={() => runDraw({ variant: "mexicano", rounds: 2 })}
              >
                {labels.mexicanoLabel}
              </button>
            </div>
          </div>
          <div className="grid grid-cols-2 gap-2">
            <div>
              <label className="mkt-label" htmlFor="americano-courts">
                {labels.courtsLabel}
              </label>
              <select
                id="americano-courts"
                data-testid="americano-courts"
                className="mkt-input"
                value={courtCount}
                onChange={(e) => runDraw({ courtCount: Number(e.target.value) })}
              >
                {COURT_OPTIONS.map((c) => (
                  <option key={c} value={c}>
                    {fillVars(labels.courtPrefix, { n: c })}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="mkt-label" htmlFor="americano-rounds-select">
                {labels.roundsLabel}
              </label>
              <select
                id="americano-rounds-select"
                data-testid="americano-rounds-select"
                className="mkt-input"
                disabled={variant === "mexicano"}
                value={variant === "mexicano" ? 2 : rounds}
                onChange={(e) => runDraw({ rounds: Number(e.target.value) })}
              >
                {ROUND_OPTIONS.map((r) => (
                  <option key={r} value={r}>
                    {fillVars(labels.roundsCount, { n: r })}
                  </option>
                ))}
              </select>
            </div>
          </div>
        </>
      }
    >
      {draw.variant === "mexicano" ? (
        <div className="mkt-ko-banner" data-testid="americano-mexicano-note">
          {labels.mexicanoNote}
        </div>
      ) : null}
      <div className="mkt-rounds" data-testid="americano-rounds">
        {draw.rounds.map((r) => (
          <div key={r.roundNo} className="mkt-round" data-testid={`americano-round-${r.roundNo}`}>
            <h5>{fillVars(labels.roundPrefix, { n: r.roundNo })}</h5>
            <ul className="mkt-match-list">
              {r.matches.map((m) => (
                <li key={m.id}>
                  <span className="min-w-0 break-words font-medium">
                    <span className="mr-1.5 text-xs text-[#5b21b6]">{fillVars(labels.courtPrefix, { n: m.court })}:</span>
                    {m.team1[0]} &amp; {m.team1[1]}
                  </span>
                  <span className="shrink-0 text-[#6b6482]">vs</span>
                  <span className="min-w-0 break-words text-right font-medium">
                    {m.team2[0]} &amp; {m.team2[1]}
                  </span>
                </li>
              ))}
            </ul>
            {r.byes.length > 0 ? (
              <p className="mkt-bye-note">{fillVars(labels.sitOutNote, { names: r.byes.join(", ") })}</p>
            ) : null}
          </div>
        ))}
      </div>
    </ToolShell>
  );
}
