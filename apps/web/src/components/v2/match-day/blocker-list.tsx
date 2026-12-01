"use client";
// Match Day's blockers (spec 2026-12-01-match-day-blockers-design.md, layout B): one summary line ("In 3 unfinished matches ·
// oldest 14 Jul") and Show, which lists every blocking match with Open, the link to its console, where it is finished or
// abandoned. A blocked candidate (candidate-list.tsx) and a court another competition has in use (court-focus.tsx) mount it.
//
// Whether it is open is this component's own state, so it lasts as long as the parent keeps it mounted: a candidate's row is
// keyed by its match and the court's list by its court, so a poll keeps it open and another court starts closed.
// The server sends a list to editors only. With an empty one the parent draws today's text instead and mounts nothing.
import { useId, useState } from "react";
import Link from "@/components/ui/console-link";
import { t } from "@/lib/i18n-runtime";
import { blockerSummary, blockerWhen, type BlockerClock, type BlockerScope } from "@/lib/match-day/blockers";
import type { MatchDayBlocker } from "@/lib/match-day/types";
import { matchLabel } from "@/lib/match-day/view";
import type { MatchDayCtx } from "./court-focus";

/** Show / Hide and Open: the quiet text action, 44px tall at every width, so Call stays the list's only filled action. */
const ACTION =
  "inline-flex min-h-11 shrink-0 cursor-pointer items-center justify-center rounded-lg px-3 text-sm font-semibold text-purple-700 hover:bg-purple-50";

export function BlockerList({
  ctx,
  blockers,
  scope = "candidate",
  testId = "md-blockers",
}: {
  ctx: MatchDayCtx;
  blockers: readonly MatchDayBlocker[];
  scope?: BlockerScope;
  testId?: string;
}) {
  const { dict } = ctx;
  const [open, setOpen] = useState(false);
  const id = useId();
  const listId = `${id}-list`;
  const summaryId = `${id}-summary`;
  const clock: BlockerClock = { locale: ctx.locale, tz: ctx.tz, now: ctx.viewNow ?? "" };
  return (
    <div data-testid={testId} className="min-w-0">
      <div className="flex min-w-0 items-center justify-between gap-3">
        <p id={summaryId} className="min-w-0 text-xs font-medium text-slate-700 [overflow-wrap:anywhere]">
          {blockerSummary(dict, blockers, clock, scope)}
        </p>
        <button
          type="button"
          aria-expanded={open}
          aria-controls={open ? listId : undefined}
          aria-describedby={summaryId}
          onClick={() => setOpen((was) => !was)}
          className={ACTION}
        >
          {t(dict, open ? "matchDay.blockers.hide" : "matchDay.blockers.show")}
        </button>
      </div>
      {open && (
        <ul id={listId} className="mt-1 min-w-0 divide-y divide-purple-50 rounded-xl bg-white ring-1 ring-inset ring-purple-100">
          {blockers.map((b) => (
            <BlockerRow key={b.fixture_id} ctx={ctx} blocker={b} clock={clock} scope={scope} />
          ))}
        </ul>
      )}
    </div>
  );
}

/** One blocking match. On a candidate's list: its court and the waiting match's people held there (a side's name too when the
 *  person plays for a differently named one). On a court's list, where the court is the one on screen and nobody is waiting:
 *  its two sides. Under either, when it last moved (nothing when it has no date). */
function BlockerRow({ ctx, blocker: b, clock, scope }: { ctx: MatchDayCtx; blocker: MatchDayBlocker; clock: BlockerClock; scope: BlockerScope }) {
  const { dict } = ctx;
  const ref = t(dict, "matchDay.blockers.ref", { competition: b.competition_name, division: b.division_name, no: b.fixture_no });
  const detail =
    scope === "court"
      ? [matchLabel(dict, b)]
      : [
          b.court_name ?? t(dict, "matchDay.blockers.noCourt"),
          ...b.people.map((p) =>
            p.person_name === p.entrant_name
              ? p.person_name
              : t(dict, "matchDay.blockers.playingFor", { person: p.person_name, entrant: p.entrant_name }),
          ),
        ];
  const when = blockerWhen(dict, b.activity, clock);
  return (
    <li data-testid="md-blocker" data-fixture-id={b.fixture_id} className="flex min-w-0 items-center gap-2 py-1 pl-3 pr-1">
      <div className="min-w-0 flex-1 py-1.5">
        <p className="text-sm text-slate-700 [overflow-wrap:anywhere]">
          <span className="font-medium text-slate-900">{ref}</span>
          {` · ${detail.join(" · ")}`}
        </p>
        {when !== null && <p className="mt-0.5 text-xs text-slate-600">{when}</p>}
      </div>
      <Link href={b.path} aria-label={t(dict, "matchDay.blockers.openLabel", { match: ref })} className={ACTION}>
        {t(dict, "matchDay.blockers.open")}
      </Link>
    </li>
  );
}
