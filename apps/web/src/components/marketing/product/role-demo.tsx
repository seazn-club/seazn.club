"use client";

import Link from "next/link";
import { useState } from "react";

export interface RoleScenarioCopy {
  id: "primary" | "secondary";
  chip: string;
  format: string;
  cadence: string;
  outcome: string;
  ctaLabel: string;
  handoffHref: string;
}

export interface RoleDemoLabels {
  stepPick: string;
  stepPreview: string;
  formatLabel: string;
  cadenceLabel: string;
  spectatorsLabel: string;
  scenarios: readonly [RoleScenarioCopy, RoleScenarioCopy];
}

/**
 * Interactive workflow preview for /for/[role]: toggles between two realistic
 * event setups for that organiser type and links straight to /start or signup.
 */
export function RoleDemo({ lang, labels }: { lang: string; labels: RoleDemoLabels }) {
  const [selectedId, setSelectedId] = useState<"primary" | "secondary">("primary");
  const active = labels.scenarios.find((s) => s.id === selectedId) ?? labels.scenarios[0];

  return (
    <div className="mkp-stage mkp-s2" data-testid="role-demo">
      <div className="mkp-tile">
        <small>
          <b>1</b>
          {labels.stepPick}
        </small>
        <div className="mkp-day-tray" role="group" aria-label={labels.stepPick}>
          {labels.scenarios.map((s) => (
            <button
              key={s.id}
              type="button"
              className="mkp-day-chip"
              aria-pressed={active.id === s.id}
              data-testid={`role-scenario-${s.id}`}
              onClick={() => setSelectedId(s.id)}
            >
              {s.chip}
            </button>
          ))}
        </div>
        <div className="mt-4">
          <Link
            href={active.handoffHref.startsWith("/start") ? `/${lang}${active.handoffHref}` : active.handoffHref}
            data-testid="role-demo-cta"
            className="mkp-btn mkp-btn-l inline-flex min-h-11 items-center"
          >
            {active.ctaLabel}
          </Link>
        </div>
      </div>

      <div className="mkp-tile">
        <small>
          <b>2</b>
          {labels.stepPreview}
        </small>
        <div className="mkp-day-pubcard" data-testid="role-preview-card">
          <ol>
            <li className="!grid-cols-[auto_minmax(0,1fr)] gap-x-3 gap-y-1">
              <b>1</b>
              <div className="min-w-0">
                <span className="block text-xs font-medium uppercase tracking-wide text-[#b9b0d8]">{labels.formatLabel}</span>
                <p className="mt-0.5 text-sm font-medium text-[#f5f0e8]">{active.format}</p>
              </div>
            </li>
            <li className="!grid-cols-[auto_minmax(0,1fr)] gap-x-3 gap-y-1">
              <b>2</b>
              <div className="min-w-0">
                <span className="block text-xs font-medium uppercase tracking-wide text-[#b9b0d8]">{labels.cadenceLabel}</span>
                <p className="mt-0.5 text-sm font-medium text-[#f5f0e8]">{active.cadence}</p>
              </div>
            </li>
            <li className="!grid-cols-[auto_minmax(0,1fr)] gap-x-3 gap-y-1">
              <b>3</b>
              <div className="min-w-0">
                <span className="block text-xs font-medium uppercase tracking-wide text-[#b9b0d8]">{labels.spectatorsLabel}</span>
                <p className="mt-0.5 text-sm font-medium text-[#f5f0e8]">{active.outcome}</p>
              </div>
            </li>
          </ol>
        </div>
      </div>
    </div>
  );
}
