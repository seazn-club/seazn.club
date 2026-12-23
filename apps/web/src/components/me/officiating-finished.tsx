"use client";
// The finished matches on /me's Officiating tab, newest first, with the average of the marks organisers gave. A match report belongs
// to a role, not to the match: somebody who was umpire and scorer files each on its own.
import { useState } from "react";
import {
  MatchDetails,
  MatchNames,
  OFF_HEADING,
  OFF_ROW,
  RoleAnswers,
  useOfficiatingWords,
} from "@/components/me/officiating-parts";
import type { OfficiatingMatch, OfficiatingRole } from "@/components/me/officiating-model";
import { ReportForm } from "@/components/officials/report-form";
import { fmtNumber } from "@/lib/format";
import { scoreStatusLabel } from "@/lib/score-status-label";

/** How many are on the page before "Show n more": the read goes back fifty. */
const SHOWN = 5;

// A report opens when a match ENDS, for a role that was accepted: `match-reports.ts` keeps the same rule.
const REPORTABLE = new Set(["decided", "finalized", "abandoned"]);

// Played to its end: its score says all there is to say. Any other keeps its word beside the score it stopped at or was given.
const PLAYED_OUT = new Set(["decided", "finalized"]);

const REPORT_CTA = { submitted: "report.cta.filed", draft: "report.cta.draft", none: "report.cta.file" } as const;

export function FinishedDuties({
  matches,
  average,
}: {
  matches: readonly OfficiatingMatch[];
  average: { average: number; count: number } | null;
}) {
  const { msg, locale } = useOfficiatingWords();
  const [all, setAll] = useState(false);
  return (
    <section data-testid="me-official-finished" className="mb-8">
      <div className="mb-2 flex flex-wrap items-baseline justify-between gap-x-4">
        <h2 className={OFF_HEADING}>{msg("me.off.completed")}</h2>
        <p data-testid="me-official-average" className="text-sm text-slate-500">
          {average
            ? msg("me.off.average", {
                average: fmtNumber(locale, average.average, { minimumFractionDigits: 1, maximumFractionDigits: 1 }),
                count: average.count,
              })
            : msg("marks.collecting")}
        </p>
      </div>
      <div className="card overflow-hidden">
        <ul>
          {(all ? matches : matches.slice(0, SHOWN)).map((m) => (
            <FinishedCard key={m.fixture_id} m={m} />
          ))}
        </ul>
        {matches.length > SHOWN && (
          <button
            type="button"
            data-testid="me-official-finished-more"
            aria-expanded={all}
            onClick={() => setAll(!all)}
            className="min-h-11 w-full border-t border-purple-100 px-4 text-left text-sm font-medium text-purple-700 focus-visible:-outline-offset-2!"
          >
            {all ? msg("me.undated.less") : msg("me.undated.more", { count: matches.length - SHOWN })}
          </button>
        )}
      </div>
    </section>
  );
}

/** French, Spanish and Dutch call a referee and an umpire one thing: a name that stands twice is numbered. */
const numbered = (names: readonly string[]): string[] =>
  names.map((name, i) =>
    names.indexOf(name) === names.lastIndexOf(name) ? name : `${name} ${names.slice(0, i + 1).filter((n) => n === name).length}`,
  );

function FinishedCard({ m }: { m: OfficiatingMatch }) {
  const { msg, date, roles } = useOfficiatingWords();
  const [open, setOpen] = useState<OfficiatingRole | null>(null);
  const reports = REPORTABLE.has(m.fixture_status) ? m.roles.filter((r) => r.response === "accepted") : [];
  const names = numbered(reports.map((r) => roles([r.role_key])));
  return (
    <li data-testid="me-official-finished-card" data-fixture-id={m.fixture_id} className={OFF_ROW}>
      <p className={`text-[15px] font-semibold tabular-nums text-slate-800 ${m.day === null ? "max-md:hidden" : ""}`}>
        {m.day !== null && date(m.day)}
      </p>
      <div className="min-w-0 [overflow-wrap:anywhere]">
        <p className="text-[15px] font-semibold text-slate-800">
          <MatchNames m={m} vsClassName="font-normal text-slate-500" />{" "}
          {m.score && <span className="font-normal tabular-nums text-slate-500">{m.score}</span>}{" "}
          {(!m.score || !PLAYED_OUT.has(m.fixture_status)) && (
            // `normal-case`, not `.badge`'s `capitalize`: the word is the dictionary's own.
            <span className="badge bg-slate-100 normal-case text-slate-600">{scoreStatusLabel(msg, m.fixture_status)}</span>
          )}
        </p>
        <p className="mt-0.5 text-[13px] text-slate-500">
          <MatchDetails m={m} />
        </p>
        <RoleAnswers m={m} finished />
      </div>
      {reports.length > 0 && (
        <div className="grid gap-2">
          {reports.map((role, i) => (
            <button
              key={role.fixture_official_id}
              type="button"
              aria-expanded={open?.fixture_official_id === role.fixture_official_id}
              onClick={() => setOpen(open?.fixture_official_id === role.fixture_official_id ? null : role)}
              className="btn btn-ghost min-h-11"
            >
              {reports.length > 1 && `${names[i]}: `}
              {msg(REPORT_CTA[role.report_status ?? "none"])}
            </button>
          ))}
        </div>
      )}
      {open && (
        <div className="md:col-span-full">
          <ReportForm
            key={open.fixture_official_id}
            fixtureOfficialId={open.fixture_official_id}
            venueTz={m.venue_tz ?? "UTC"}
            onClose={() => setOpen(null)}
          />
        </div>
      )}
    </li>
  );
}
