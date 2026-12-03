// Hub Overview, "Champions" panel (owner ruling 2026-12-02, Option A): one dark panel, one row per DECIDED division,
// carrying the division banner's three shapes - one champion, joint winners, a vacant title - in the banner's own look
// (the house court, a gold bar) and its own words (`knockout.championLine`, `title.joint`, `title.vacant`), so the hard
// translations already exist.
//
// WHAT IT READS. `HubDivisionT.title` and nothing else: names are resolved on the server (`hub-division-title.ts`), so a
// row needs no match, no knockout view and no entrant id. That is deliberate - the hub's `matches` can be windowed and a
// table champion has no final at all, so a name looked up client-side would be missing in exactly the cases that matter.
// A division with no `title` has no row, and a competition with none has no panel: `decidedDivisions` is what the
// Overview asks first, and an empty answer means the section does not exist (the tab's rule: absent, never an empty shell).
//
// NO PLACES FIELD. "5th, shared" is a division-page fact; the hub names winners only (owner ruling, same day).
//
// SERVER-SAFE: no state, no `"use client"`, no hooks - the Overview is one tree and this is a leaf of it.
import type { Dict as PublicDict, Locale } from "@/lib/i18n-constants";
import { plural, t } from "@/lib/i18n-runtime";
import type { HubDivisionT, HubDivisionTitleT } from "@/server/public-site/competition-hub-schema";

/** A division that carries a title, narrowed so the row never re-checks it. */
export type DecidedDivision = HubDivisionT & { title: HubDivisionTitleT };

/**
 * The divisions the panel has a row for, in the document's own division order.
 *
 * Exported because the Overview asks it BEFORE rendering anything: the section is absent when this is empty, and the
 * ladder tests pin that rule through it. `title === undefined` also covers a document cached before the field existed.
 */
export function decidedDivisions(divisions: readonly HubDivisionT[]): DecidedDivision[] {
  return divisions.filter((d): d is DecidedDivision => d.title !== undefined);
}

/** Row tag in the banner's vocabulary: gold for a title that exists, muted for the one that does not. */
const TAG_CLASS = "text-[11px] font-semibold uppercase tracking-[0.2em]";
/** A winner's name: the one string this panel exists for, so it WRAPS and never takes an ellipsis. `anywhere` rather
 *  than `break-words` because a grid cell's min-content width counts the unbroken run under `break-word` - a 38-character
 *  surname would still push the 320 px panel wider than its column. */
const NAME_CLASS =
  "font-display text-xl font-bold uppercase leading-tight tracking-tight [overflow-wrap:anywhere]";
const SUB_CLASS = "text-sm text-court-muted [overflow-wrap:anywhere]";

function Winner({ title, dict }: { title: HubDivisionTitleT; dict: PublicDict }) {
  if (title.kind === "vacant") {
    return (
      <div className="min-w-0">
        <p className={`${TAG_CLASS} text-court-muted`}>{t(dict, "title.vacant")}</p>
        <p className={SUB_CLASS}>{t(dict, "title.vacantReason")}</p>
      </div>
    );
  }
  if (title.kind === "joint") {
    return (
      <div className="min-w-0">
        <p className={`${TAG_CLASS} text-amber-300`}>{t(dict, "title.joint")}</p>
        <p className={NAME_CLASS}>{t(dict, "title.jointNames", { a: title.names[0], b: title.names[1] })}</p>
      </div>
    );
  }
  return (
    <div className="min-w-0">
      <p className={NAME_CLASS}>{title.name}</p>
      {/* A table champion has no final, so no line: an empty cell is not information (desk rules). A final won by a
          forfeit with nothing played says so in its own sentence - "Beat X" would report a match that did not happen. */}
      {title.beat === undefined ? null : (
        <p className={SUB_CLASS}>
          {t(dict, title.beat.walkover ? "knockout.championLineWalkover" : "knockout.championLine", {
            name: title.beat.name,
            round: title.beat.round,
          })}
        </p>
      )}
    </div>
  );
}

export function ChampionsPanel({
  divisions,
  total,
  showAllBrackets,
  dict,
  locale,
}: {
  /** The decided divisions only, from `decidedDivisions` - never empty (the caller drops the section instead). */
  divisions: readonly DecidedDivision[];
  /** How many divisions the competition has, decided or not - the "of m" in "4 of 5 decided". */
  total: number;
  /** Whether the Knockout tab exists for this competition (`doc.tabs`): the link is absent rather than dead without it. */
  showAllBrackets: boolean;
  dict: PublicDict;
  locale: Locale;
}) {
  return (
    <div
      data-testid="mh-champions"
      className="relative min-w-0 overflow-hidden rounded-2xl bg-court py-4 pl-6 pr-4 text-court-ink"
    >
      <span aria-hidden="true" className="absolute inset-y-0 left-0 w-1 bg-amber-400" />
      <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
        <h2
          id="mh-champions-label"
          className="flex min-w-0 items-center gap-2 font-display text-xl font-semibold tracking-tight"
        >
          <span aria-hidden="true" className="animate-trophy text-2xl">
            🏆
          </span>
          {t(dict, "landing.champions")}
        </h2>
        <p data-testid="mh-champions-count" className="text-sm text-court-muted">
          {plural(dict, "landing.championsDecided", divisions.length, locale, { total })}
        </p>
      </div>
      {/* `role="list"` explicitly: Tailwind's preflight removes list styling, which takes the semantics with it in
          Safari/VoiceOver. Below `sm` each row stacks (division, then winner) so a long name has the whole width. */}
      <ul role="list" aria-labelledby="mh-champions-label" className="mt-2">
        {divisions.map((d) => (
          <li
            key={d.id}
            data-testid={`mh-champions-row-${d.slug}`}
            data-kind={d.title.kind}
            className="grid min-w-0 gap-1 border-t border-white/10 py-3 first:border-t-0 sm:grid-cols-[9rem_minmax(0,1fr)] sm:gap-x-4"
          >
            <p className="min-w-0 text-sm text-court-muted [overflow-wrap:anywhere]">{d.name}</p>
            <Winner title={d.title} dict={dict} />
          </li>
        ))}
      </ul>
      {showAllBrackets ? (
        // A plain anchor, not `next/link`: the tab is chosen client-side from `?tab=` on arrival (`use-tab-param.ts`
        // reads it through `useSyncExternalStore` on popstate only), so a soft navigation would change the URL and
        // leave the Overview showing. A document load re-reads it. 44px tall, the tap-target floor.
        <p className="border-t border-white/10">
          <a
            data-testid="mh-champions-all"
            href="?tab=knockout"
            className="inline-flex min-h-11 items-center text-sm text-court-ink underline underline-offset-4"
          >
            {t(dict, "landing.championsAll")}
          </a>
        </p>
      ) : null}
    </div>
  );
}
