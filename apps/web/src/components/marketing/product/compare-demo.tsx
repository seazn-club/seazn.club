"use client";

import Link from "next/link";
import { useState } from "react";

export type CompareSituationId = "draw" | "scoring" | "withdrawals" | "parents";

export interface CompareSituationItem {
  id: CompareSituationId;
  tab: string;
  spreadsheetIssue: string;
  seaznFix: string;
}

export interface CompareDemoLabels {
  stepPick: string;
  stepContrast: string;
  beforeHeading: string;
  afterHeading: string;
  ctaLabel: string;
  situations: readonly CompareSituationItem[];
}

/**
 * Interactive workflow comparison inside /compare/spreadsheets: contrasts
 * manual spreadsheet + WhatsApp workflows against Seazn Sports for four match-day moments.
 */
export function CompareDemo({ lang, labels }: { lang: string; labels: CompareDemoLabels }) {
  const [activeId, setActiveId] = useState<CompareSituationId>(labels.situations[0]?.id ?? "draw");
  const active = labels.situations.find((s) => s.id === activeId) ?? labels.situations[0]!;

  return (
    <div className="mkp-stage mkp-s2" data-testid="compare-demo">
      <div className="mkp-tile">
        <small>
          <b>1</b>
          {labels.stepPick}
        </small>
        <div className="mkp-day-tray" role="group" aria-label={labels.stepPick}>
          {labels.situations.map((s) => (
            <button
              key={s.id}
              type="button"
              className="mkp-day-chip"
              aria-pressed={active.id === s.id}
              data-testid={`compare-tab-${s.id}`}
              onClick={() => setActiveId(s.id)}
            >
              {s.tab}
            </button>
          ))}
        </div>
        <div className="mt-4">
          <Link
            href={`/${lang}/start`}
            data-testid="compare-demo-cta"
            className="mkp-btn mkp-btn-l inline-flex min-h-11 items-center"
          >
            {labels.ctaLabel}
          </Link>
        </div>
      </div>

      <div className="mkp-tile">
        <small>
          <b>2</b>
          {labels.stepContrast}
        </small>
        <div className="grid gap-3 sm:grid-cols-2" data-testid="compare-cards">
          <div className="rounded-2xl border border-[#d9d5e6] bg-white p-4 text-[#1e1b2e]">
            <p className="text-xs font-bold uppercase tracking-wider text-[#6b6385]">{labels.beforeHeading}</p>
            <p className="mt-2 text-sm leading-relaxed" data-testid="compare-before">
              {active.spreadsheetIssue}
            </p>
          </div>
          <div className="mkp-day-pubcard min-h-0 rounded-2xl p-4">
            <p className="text-xs font-bold uppercase tracking-wider text-[var(--mk-lime)]">{labels.afterHeading}</p>
            <p className="mt-2 text-sm leading-relaxed text-[#f5f0e8]" data-testid="compare-after">
              {active.seaznFix}
            </p>
          </div>
        </div>
      </div>
    </div>
  );
}
