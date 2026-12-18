"use client";

import { useState } from "react";
import { TOOL_CONFIG, TOOL_LIMITS } from "@/lib/marketing/tool-pages";
import {
  parseEntrantLines,
  type RoundRobinDrawResult,
  type RoundRobinVariant,
} from "@/lib/marketing/tool-draw-types";
import { buildPresetNames } from "./draw-client";
import { formatRoundRobinCopy } from "./draw-copy";
import type { RoundRobinToolLabels } from "./tool-labels";
import { ToolShell, fillVars, useToolRunner } from "./tool-shell";

export function RoundRobinTool({
  lang,
  initialDraw,
  labels,
}: {
  lang: string;
  initialDraw: RoundRobinDrawResult;
  labels: RoundRobinToolLabels;
}) {
  const defaults = TOOL_CONFIG["round-robin-generator"].defaultEntrants;
  const [draw, setDraw] = useState<RoundRobinDrawResult>(initialDraw);
  const [entrantsText, setEntrantsText] = useState(() => initialDraw.entrants.map((e) => e.name).join("\n"));
  const [variant, setVariant] = useState<RoundRobinVariant>(initialDraw.variant);
  const [legs, setLegs] = useState<1 | 2>(initialDraw.legs);
  const [seed, setSeed] = useState(0);
  const { busy, error, setError, submit } = useToolRunner<RoundRobinDrawResult>(labels.networkError);

  const runDraw = (opts: {
    entrants?: string[];
    variant?: RoundRobinVariant;
    legs?: 1 | 2;
    shuffleSeed?: number;
  }) => {
    const nextVariant = opts.variant ?? variant;
    const list = opts.entrants ?? parseEntrantLines(entrantsText, TOOL_LIMITS.maxEntrants, TOOL_LIMITS.maxNameLength);
    const minNeeded = nextVariant === "groups-knockout" ? TOOL_LIMITS.groupsMinEntrants : TOOL_LIMITS.minEntrants;
    if (list.length < minNeeded) {
      setError(
        nextVariant === "groups-knockout"
          ? fillVars(labels.groupsMinError, { min: minNeeded })
          : fillVars(labels.minError, { min: minNeeded }),
      );
      return;
    }
    const usedSeed = opts.shuffleSeed ?? 0;
    void submit(
      {
        tool: "round-robin-generator",
        variant: nextVariant,
        entrants: list,
        legs: opts.legs ?? legs,
        shuffleSeed: usedSeed,
      },
      (next) => {
        setDraw(next);
        setVariant(next.variant);
        setLegs(next.legs);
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

  const handoffFormat = draw.variant === "groups-knockout" ? "groups-knockout" : "league";
  const handoffHref = `/${lang}/start?format=${handoffFormat}&entrants=${draw.entrants.length}`;
  const maxRounds = Math.max(0, ...draw.groups.map((g) => g.rounds.length));

  const sheetTitle = draw.variant === "groups-knockout" ? labels.groupsKoLabel : labels.leagueLabel;
  const sheetMeta = `${fillVars(labels.teamsCount, { n: draw.entrants.length })} · ${fillVars(labels.matchesCount, { n: draw.matchCount })} · ${fillVars(labels.roundsCount, { n: maxRounds })}`;

  return (
    <ToolShell
      testId="rr-tool"
      labels={labels}
      entrantsText={entrantsText}
      onEntrantsChange={setEntrantsText}
      presets={[4, 6, 8, 12]}
      onApplyPreset={applyPreset}
      onGenerate={() => runDraw({ shuffleSeed: 0 })}
      onShuffle={() => runDraw({ shuffleSeed: seed + 1 })}
      busy={busy}
      error={error}
      sheetTitle={sheetTitle}
      sheetMeta={sheetMeta}
      handoffHref={handoffHref}
      handoffFormat={handoffFormat}
      handoffEntrants={draw.entrants.map((e) => e.name)}
      formatCopyText={(heading, meta) => formatRoundRobinCopy(draw, heading, meta, labels)}
      extraControls={
        <>
          <div className="mkp-choice mt-0">
            <span>{labels.variantLabel}</span>
            <div className="mkp-track grid-cols-2">
              <button
                type="button"
                aria-pressed={variant === "league"}
                data-testid="rr-variant-league"
                onClick={() => runDraw({ variant: "league" })}
              >
                {labels.leagueLabel}
              </button>
              <button
                type="button"
                aria-pressed={variant === "groups-knockout"}
                data-testid="rr-variant-groups"
                onClick={() => runDraw({ variant: "groups-knockout" })}
              >
                {labels.groupsKoLabel}
              </button>
            </div>
          </div>
          <div className="mkp-choice mt-0">
            <span>{labels.legsLabel}</span>
            <div className="mkp-track grid-cols-2">
              <button
                type="button"
                aria-pressed={legs === 1}
                data-testid="rr-legs-1"
                onClick={() => runDraw({ legs: 1 })}
              >
                {labels.oneLegLabel}
              </button>
              <button
                type="button"
                aria-pressed={legs === 2}
                data-testid="rr-legs-2"
                onClick={() => runDraw({ legs: 2 })}
              >
                {labels.twoLegsLabel}
              </button>
            </div>
          </div>
        </>
      }
    >
      {draw.knockoutPreview ? (
        <div className="mkt-ko-banner" data-testid="rr-ko-preview">
          {fillVars(labels.koPreviewLine, {
            qualified: draw.knockoutPreview.qualifiedCount,
            matches: draw.knockoutPreview.bracketMatches,
          })}
        </div>
      ) : null}
      <div className="mkt-pools">
        {draw.groups.map((group) => (
          <section key={group.key} className="mkt-pool" data-testid={`rr-group-${group.key}`}>
            {draw.groups.length > 1 ? (
              <h4>{fillVars(labels.groupPrefix, { key: group.key })}</h4>
            ) : null}
            <div className="mkt-rounds">
              {group.rounds.map((round) => (
                <div key={`${group.key}-${round.leg}-${round.roundNo}`} className="mkt-round">
                  <h5>
                    {draw.legs > 1 ? `${fillVars(labels.legPrefix, { leg: round.leg })} · ` : ""}
                    {fillVars(labels.roundPrefix, { n: round.roundNo })}
                  </h5>
                  <ul className="mkt-match-list">
                    {round.matches.map((m) => (
                      <li key={m.id}>
                        <span className="min-w-0 break-words font-medium">{m.homeName}</span>
                        <span className="shrink-0 text-[#6b6482]">vs</span>
                        <span className="min-w-0 break-words text-right font-medium">{m.awayName}</span>
                      </li>
                    ))}
                  </ul>
                  {round.byeName ? (
                    <p className="mkt-bye-note">
                      {labels.byeLabel}: {round.byeName}
                    </p>
                  ) : null}
                </div>
              ))}
            </div>
          </section>
        ))}
      </div>
    </ToolShell>
  );
}
