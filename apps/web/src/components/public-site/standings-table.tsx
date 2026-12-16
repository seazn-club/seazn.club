// Server component: MetricSpec-driven standings table (doc 09 §2 — zero
// per-sport table code). Two cells explain themselves through the shared
// client `StandingsPopover`: the rank of a tied row (the snapshot's tieBreak
// trace) and a point/board ratio with a ledger behind it (`ratioNote`). The
// popover is the only client island; everything else still renders here. It
// replaced a native `<details>` that never closed on an outside tap.
//
// Every word is the caller's dictionary's (Task 16 review, I1): the header
// letters and their titles, "Team", and the tie note come from the SAME
// helpers the competition hub's table resolves them with
// (`server/public-site/standings-view.ts`), so the division page, the embed and
// the organiser console print what the hub prints over the same column.
//
// Standings qualification status (spec 2026-09-22 §5, Option B) rides on the
// optional `qualification` prop: a marker beside each rank, a cut line after
// place N, a legend under the box, and the status in the rank's popover —
// which is the SAME popover as the tie note, one per rank cell. Every word is
// the builder's (`buildQualificationView`). Without it the table renders
// exactly as it did before (pinned by a captured golden).
import type { ReactElement } from "react";
import { isLevelTable, rankText, type StandingsRow } from "@seazn/engine/competition";
import type { MetricSpecLike } from "@/lib/public-site";
import type { Dict } from "@/lib/i18n-constants";
import { t, type TKey } from "@/lib/i18n-runtime";
import { formatPublicInstant } from "@/lib/public-date-locale";
import {
  NAME_HEADER_KEYS,
  cellText,
  columnHeader,
  derivedText,
  ratioNote,
  rowMarkers,
  tableColumns,
  tableLayoutFor,
  tieNoteText,
  type TableRulesLike,
} from "@/server/public-site/standings-view";
import type { SwissRowFacts } from "@/server/public-site/swiss-row-facts";
import type { QualificationView } from "@/server/public-site/qualification-view";
import type { QualRowT } from "@/server/public-site/competition-hub-schema";
import { bracketPlaceLabels, isBracketPlacement } from "@/lib/bracket-places";
import { SHARED_PLACE_MSG_KEY } from "@/server/public-site/standings-view";
import { withdrawalNoteText, type WithdrawalNote } from "@/lib/table-withdrawal-note";
import { AmericanoTieLine, TableFootnotes } from "./table-footnotes";
import { byesOf, creditMarker, isPlayerTable, isSharedPlace } from "@/lib/americano-public-table";
import { adjustmentNoteText, type AdjustmentNote } from "@/lib/points-adjustment-note";
import {
  FIND_ENTRANT_KEYS,
  SEARCH_LABEL_KEYS,
  SEARCH_NONE_KEYS,
  arrangeStandings,
  cutIndexAfterArranging,
  entrantNounOf,
  hasLeft,
  jointPlaces,
  waitingRow,
} from "@/lib/standings-display";
import { LIST_PAGE_SIZE } from "@/lib/visible-rows";
import { EntityLogo } from "@/components/ui/entity-logo";
import { PagedRows, PagedStandings, PagingControls, PagingMore, type PagingCopy } from "./standings-paging";
import { StandingsPopover } from "./standings-popover";
import { StandingsRowMarkers } from "./standings-row-markers";
import { QualCutRow, QualLegend, QualMarker, QualPopoverBody, TieNoteText } from "./qualification-bits";

// The departed vocabulary (which statuses mean "left the field" and the chip each wears) lives in `@/lib/departed-status-chips` since
// W5 T20, so the hub's client table can read it too; re-exported here for every existing importer.
import { DEPARTED_STATUS_CHIPS, type DepartedStatus } from "@/lib/departed-status-chips";
export { DEPARTED_STATUS_CHIPS };

interface Props {
  rows: StandingsRow[];
  metricSpecs: MetricSpecLike[];
  cascade: readonly string[];
  entrantNames: Record<string, string>;
  /** entrant_id → badge URL (v3/03 §5 placement matrix). Omit = no badge
   *  column at all; null values fall back to initials via EntityLogo. */
  entrantLogos?: Record<string, string | null>;
  /** entrant_id → the palette steps that tell the division's NAMESAKES apart (`colourSteps`, P1 g5); a missing key is no step. */
  entrantColourSteps?: Record<string, number>;
  /** entrant_id → that entrant's own `status`, for EVERY entrant the caller
   *  holds — not a pre-filtered list of the departed. A departed entrant's
   *  played results STAND (the withdrawal or disqualification settles their
   *  remaining matches through the normal ledger and leaves what they actually
   *  played), so the row is carried rather than voided — and this is what lets
   *  it SAY so. `StandingsRow` itself has no status field, so this arrives
   *  beside the rows rather than on them. Omit and nothing is marked.
   *
   *  A status map rather than an id list, on purpose. The first version of this
   *  marking took `withdrawnEntrantIds`, and all three call sites derived it
   *  with `entrants.filter((e) => e.status === "withdrawn")` — so "which
   *  statuses mean this entrant has left" was answered three times, in three
   *  files, and every one of them missed `disqualified`: a disqualified
   *  entrant sat in the public standings ranked among the competing with
   *  nothing whatever to tell her apart (C1, 2026-09-21). Handing over the raw
   *  status moves that judgement here, to `DEPARTED_STATUS_CHIPS`, where it is
   *  made once and can be checked against the product's whole vocabulary. */
  entrantStatuses?: Record<string, string>;
  /** Task 17 (#122): entrant_id → `entrants.kind` (team / individual / pair), for the name column's word: Player over a division of
   *  individuals, Pair over pairs, Entrant over a mix. Omit and the column is headed "Team" as it always was. */
  entrantKinds?: Record<string, string>;
  caption?: string;
  /** The PUBLIC dictionary, in the language the page is read in: the org's on
   *  the public division page and the embed, the viewer's in the console. */
  dict: Dict;
  /** Standings qualification (spec 2026-09-22), from `buildQualificationView`
   *  for THIS table (its stage and pool). Absent or null: the table renders
   *  exactly as before — no marker, no cut line, no legend (golden-pinned). */
  qualification?: QualificationView | null;
  /** W2d T17: THIS table's stage rules (`StageTableRulesDoc`): its result columns — IIHF's OTW/OTL — and how its points
   *  print (chess's half-points). Absent or null: W and L as folded, whole points (a stage the loader refused). */
  rules?: TableRulesLike | null;
  /** W3 app-B T3 (owner Q2): a SWISS stage's per-entrant bye rounds and join round (`swissRowFactsFor`), which become the marks
   *  beside a name ("Bye R3", "From R3"). Absent: nothing is marked - every table but a Swiss one. */
  swissFacts?: Readonly<Record<string, SwissRowFacts>>;
  /** The stage's kind (`stages.kind`): "swiss" spells the Swiss ladders (Buchholz, Cut-1, Sonneborn-Berger, Opp diff) in the
   *  table's own points format (`tableLayoutFor`); absent or any other kind prints the engine's text (owner Q2 is the Swiss table). */
  stageKind?: string;
  /** The stage is complete (`stages.status === "complete"`): a tie the lots or the seeding settled reads the real places 1, 2, 3 and wears
   *  the podium colours, not "=1" (owner, 2026-12-16, amending spec D6). Absent: the stage is still being played. */
  stageComplete?: boolean;
  /** The locale and zone the page prints a date in (the lots note's "Drawn by lots on {date}"): the org's on the
   *  public page and the embed, the viewer's in the console. Absent: en, UTC. */
  locale?: string;
  tz?: string;
  /** W5 T8 (RB5-W7; owner R24 pick 11 A): THIS table's departure notes (`withdrawalNotesFor`, its stage and its rows), one line
   *  each under the table naming the rule applied. Absent or empty: nothing renders. */
  withdrawalNotes?: readonly WithdrawalNote[];
  /** W5 app PR B T7 (X-ADJ-4; R24 pick 15 A): THIS table's points adjustments (`adjustmentNotesFor`, its stage and its rows), one
   *  line each under the departure notes, with the reason and the date. Absent or empty: nothing renders. */
  adjustmentNotes?: readonly AdjustmentNote[];
}

export function StandingsTable({
  rows,
  metricSpecs,
  cascade,
  entrantNames,
  entrantLogos,
  entrantColourSteps,
  entrantStatuses,
  entrantKinds,
  caption,
  dict,
  qualification: qualificationIn,
  rules,
  swissFacts,
  stageKind,
  stageComplete = false,
  locale = "en",
  tz = "UTC",
  withdrawalNotes,
  adjustmentNotes,
}: Props) {
  const msg = (key: TKey, vars?: Record<string, string | number>) => t(dict, key, vars);
  const layout = tableLayoutFor(rules, stageKind);
  const columns = tableColumns(metricSpecs, cascade, rows, layout);
  const stored = [...rows].sort((a, b) => (a.rank ?? Number.MAX_SAFE_INTEGER) - (b.rank ?? Number.MAX_SAFE_INTEGER));
  // X-TB-6 (anti-goal 3): a table with no counted fixture is level — every rank the level dash, no leader row, no
  // medal, and no qualification marker, cut line or legend (nobody is through on a table nobody has played).
  const level = isLevelTable(rows);
  // Task 18 (#285, #288, #311): what a SWISS table draws is not what it stores. The stored rows keep their order (the pairing and the
  // cut read them); the view lists a late player no round has seated yet (0 points, no place) after the last active player, and
  // whoever has left below everyone still playing, the places behind her closed up. A league or group keeps the stored order.
  const rowIds = new Set(rows.map((r) => r.entrantId));
  const waitingIds = new Set(
    Object.entries(swissFacts ?? {})
      .filter(([id, facts]) => facts.joinsRound !== undefined && !rowIds.has(id))
      .map(([id]) => id),
  );
  const ranked = arrangeStandings(rows, {
    swiss: stageKind === "swiss",
    departed: (id) => hasLeft(entrantStatuses?.[id]),
    waiting: [...waitingIds].map(waitingRow),
  });
  // Task 17 (#286): a row still tied after every step shares its class's place ("=1"); the stored rank stays the engine's.
  // Once the stage is complete the places are the real ones and nothing is shared (`jointPlaces`).
  const joint = level ? new Map<string, number>() : jointPlaces(ranked, stageComplete);
  // Task 17 (#122): the name column's word, from who is competing; a caller that does not say keeps "Team".
  const noun =
    entrantKinds === undefined
      ? "team"
      : entrantNounOf(ranked.flatMap((r) => (entrantKinds[r.entrantId] === undefined ? [] : [entrantKinds[r.entrantId]!])));
  const qualification = level ? null : qualificationIn;
  const leader = (row: StandingsRow) => !level && row.rank === 1 && !joint.has(row.entrantId);
  // W7a T15 round 2 (N2, TEAM header): an americano/mexicano table - "Player" over the names, the credit mark, a Byes column before
  // Pts, a shared place printed "2=", and the ranking line under it (lib/americano-public-table.ts, the hub's view reads the same).
  const players = isPlayerTable(stageKind);
  // X-TP-3 (R24 pick 2A): a bracket's shared place (two semi-final losers both 3rd) wears a small "Shared place" chip beside
  // the name; the number is the stored RANK (C8), so the next row reads 5. Only a bracket kind: a league's level rows are
  // an unbroken tie with their own popover, not a shared place.
  const places = stageKind !== undefined && isBracketPlacement(stageKind) && !level ? bracketPlaceLabels(rows, stageKind) : null;
  const dateOf = (iso: string) => formatPublicInstant(locale, tz, iso, { dateStyle: "medium" });
  // Podium chips are fixed vocabulary (gold/silver/bronze) — deliberately NOT
  // org-themeable, so a red-branded org still reads gold as first place.
  const medal: Record<number, string> = {
    1: "bg-amber-300 text-amber-950",
    2: "bg-slate-300 text-slate-900",
    3: "bg-orange-300 text-orange-950",
  };
  // Fixed-size cell for every rank so podium chips and plain numbers line up.
  const rankChip = (row: StandingsRow) => {
    const tiedPlace = level ? undefined : joint.get(row.entrantId);
    const rank = level ? undefined : (tiedPlace ?? row.rank);
    return (
      <span
        className={`inline-flex h-5 ${players || tiedPlace !== undefined ? "min-w-5 px-0.5" : "w-5"} items-center justify-center rounded-full font-display text-[12px] font-bold ${
          rank && tiedPlace === undefined && medal[rank] ? medal[rank] : "text-ink-muted"
        }`}
      >
        {level ? (
          <>
            <span aria-hidden="true">{rankText(row, true)}</span>
            <span className="sr-only">{msg("table.level")}</span>
          </>
        ) : tiedPlace !== undefined ? (
          `=${tiedPlace}`
        ) : waitingIds.has(row.entrantId) ? (
          <>
            <span aria-hidden="true">–</span>
            <span className="sr-only">{msg("table.unranked")}</span>
          </>
        ) : players && isSharedPlace(row, rows) ? (
          `${rank}=`
        ) : (
          rank
        )}
      </span>
    );
  };

  // A derived cell prints the engine's text; a ratio with a ledger behind it
  // also opens onto the two totals it divides. `ratioNote` is null for every
  // other derived column and for a row with no ledger ("—"), and null means a
  // plain cell — never a button that explains nothing. `end`: these columns
  // sit at the table's right, so the panel hangs left, inside the scroll box.
  const derivedCell = (row: StandingsRow, key: string) => {
    const text = derivedText(row, key, layout);
    const note = ratioNote(row, key, msg);
    if (note === null) return text;
    return (
      <StandingsPopover
        testid={`standings-ratio-${key}-${row.entrantId}`}
        align="end"
        className="-my-2.5 py-2.5 text-right underline decoration-zinc-300 decoration-dotted underline-offset-4"
        trigger={text}
      >
        {note}
      </StandingsPopover>
    );
  };

  // The snapshot's tie trace, in the page's language — what a tied row's rank
  // explains, whether or not the table has a cut.
  // W2d T17: and, each on its own line, why a step did not apply and when a stored drawing of lots was made. A level
  // table shows none (X-TB-6, anti-goal 3): its rows still carry the ranking pass's trace ("split on seeding"), which
  // would explain a place the table does not print — the tie trigger below is gated on `!level`, and a level table has
  // no qualification popover to hold one.
  const tieNote = (row: StandingsRow): string | null =>
    tieNoteText(row, rows, msg, (id) => entrantNames[id] ?? "—", dateOf);

  // A row with a qualification status: its rank opens ONE popover holding the
  // status headline, what a loss would do, the tie note when the row is tied,
  // and the what-if (spec §5, in that order). The builder names the button
  // ("Rank 2, Win and in, show details"), because the marker beside the chip
  // is aria-hidden and the chip alone says only "2". The hit area is the tie
  // trigger's below: 40px wide from the popover's `min-w-10`, 40px tall from
  // `-my-2.5 py-2.5` over the cell's padding. A tied row keeps its
  // `standings-tie-` test id, so a spec that finds a tie by it still does.
  const qualRank = (row: StandingsRow, qual: QualRowT) => (
    <StandingsPopover
      testid={`standings-${row.tieBreak ? "tie" : "rank"}-${row.entrantId}`}
      ariaLabel={qual.ariaLabel}
      className="-my-2.5 inline-flex items-center gap-1 whitespace-nowrap py-2.5"
      trigger={
        <>
          {rankChip(row)}
          <QualMarker status={qual.status} />
        </>
      }
    >
      <QualPopoverBody qual={qual} tieNote={tieNote(row)} />
    </StandingsPopover>
  );

  // Task 22 (#278): a table of more than `LIST_PAGE_SIZE` rows gets a search box and "Show more" (an island, `standings-paging.tsx`);
  // every row is still rendered here, so a reader with no script reads the whole table. The box asks for the noun the name column
  // says (a player, a pair, an entrant), the words are this page's dictionary's.
  const paged = ranked.length > LIST_PAGE_SIZE;
  const pagingCopy: PagingCopy = {
    label: msg(SEARCH_LABEL_KEYS[players ? "player" : noun]),
    placeholder: msg(FIND_ENTRANT_KEYS[players ? "player" : noun]),
    clear: msg("paging.search.clear"),
    clearSearch: msg("paging.search.clearAll"),
    none: msg(SEARCH_NONE_KEYS[players ? "player" : noun]),
    more: msg("paging.list.more"),
    showing: msg("paging.list.showing"),
    matches: msg("paging.list.matches"),
  };

  const region = (
    // `relative`: the containing block for the `.sr-only` column words in the
    // header. Left static, their containing block was `<body>`, outside this
    // box's `overflow-x` clip, and a table wider than a phone scrolled the
    // whole PAGE sideways with no visible culprit (T17 HB9c, 80px at 320).
    // A named, focusable region: a keyboard user scrolls to the hidden columns
    // only through `tabIndex` (final review B m3), as on the hub's table.
    <div
      role="region"
      tabIndex={0}
      aria-label={caption ? msg("table.regionCaptioned", { caption }) : msg("table.region")}
      className="relative overflow-x-auto rounded-xl border border-zinc-200/80 bg-surface shadow-sm"
    >
      <table className="w-full text-sm">
        {caption ? (
          <caption className="px-4 pb-1 pt-3 text-left font-display text-lg font-semibold text-ink">
            {caption}
          </caption>
        ) : null}
        <thead>
          <tr className="border-b border-zinc-200 text-left text-[11px] uppercase tracking-wider text-ink-muted">
            <th scope="col" className="sticky left-0 z-10 w-12 bg-surface py-2.5 pl-4 pr-2 font-semibold">#</th>
            <th scope="col" className="py-2.5 pr-3 font-semibold">{msg(players ? "table.player" : NAME_HEADER_KEYS[noun])}</th>
            {columns.map((col) => {
              // The letters are what fits; the word is what a hover and a
              // screen reader get — a `<th>`'s text wins its accessible name,
              // so the word rides as sr-only text and the letters are hidden.
              const { abbr, title } = columnHeader(col, msg);
              const th = (
                <th key={col.key} scope="col" title={title} className="px-2.5 py-2.5 text-right font-semibold last:pr-4">
                  <span className="sr-only">{title}</span>
                  <span aria-hidden="true">{abbr}</span>
                </th>
              );
              // W7a T15 round 2 (N2): an americano/mexicano table's Byes, just before Pts.
              return players && col.key === "points" ? [
                <th key="byes" scope="col" data-col="byes" className="px-2.5 py-2.5 text-right font-semibold">
                  {msg("table.americano.byes")}
                </th>,
                th,
              ] : th;
            })}
          </tr>
        </thead>
        {/* Task 22 (#278): above `LIST_PAGE_SIZE` rows the body is `PagedRows` - the same row nodes, those a search and "Show more" leave
            drawn; at or below it the body is the plain `<tbody>` it always was. */}
        {(() => {
          // A FLAT list of rows — each entrant's, then the cut line after place N — rather than a Fragment per entrant. With no cut the
          // list is exactly the rows it always was, so every row keeps its tree position and every popover its `useId`: the no-cut table
          // is byte-for-byte what it was before qualification existed.
          const items = ranked.map((row, index) => {
            const qual = qualification?.rows[row.entrantId] ?? null;
            // Never under the last row: there it says nothing, and it would
            // take `tr:last-child` — the upward-opening panel — from the last
            // entrant.
            const cut =
              qualification && index === cutIndexAfterArranging(qualification.table.cutIndex, stored, ranked) - 1 && index < ranked.length - 1 ? (
                <QualCutRow key="qual-cut" colSpan={2 + columns.length + (players ? 1 : 0)} label={qualification.table.label} />
              ) : null;
            const tr = (
              <tr
                key={row.entrantId}
                data-qual={qual?.status}
                className={`border-b border-zinc-100 last:border-0 ${
                  leader(row) ? "bg-amber-50/60" : ""
                }`}
              >
                {/* Rank column frozen inside the scroll container (v3/02 §3.3)
                    — solid bg so scrolled columns pass underneath, not through.

                    `has-[[data-open]]:z-20` is what stops the tie-break
                    popover being painted over by the rows BELOW it. Every one of
                    these cells is `z-10`, and an open panel is trapped in its
                    own cell's stacking context, so however high the panel's own
                    z-index it tied with the sticky cell of the next row and lost
                    on DOM order: the next rank chip punched through the
                    popover's left edge, and the row after that covered its
                    bottom-left corner. Raising the CELL — not the panel — is the
                    fix, because the comparison happens between the cells'
                    stacking contexts, not between the panel and its cousins.
                    Measured with `elementFromPoint` on every row, before and
                    after. `data-open` is `StandingsPopover`'s open-state mark
                    (the `<details open>` it replaced was the old one).

                    The LAST row's panel opens UPWARD — the popover's own
                    `[tr:last-child_&]` classes, because the `overflow-x-auto`
                    box above clips a panel hanging below the final row, and
                    clipping happens before stacking (measured at 1280: panel
                    bottom 704 against a container bottom of 679). Any other
                    row whose panel would still cross that bottom edge is
                    flipped the same way, measured on open (`data-side`). */}
                <td
                  className={`sticky left-0 z-10 py-2.5 pl-4 pr-2 tabular-nums has-[[data-open]]:z-20 ${
                    leader(row) ? "bg-amber-50" : "bg-surface"
                  }`}
                >
                  {qual ? (
                    qualRank(row, qual)
                  ) : row.tieBreak && !level ? (
                    // `-my-2.5 py-2.5`: the button's hit area takes in the cell's
                    // vertical padding (a 40px band, not the 20px chip) without
                    // making the row any taller; a row a wrapped name has made
                    // taller still has its top and bottom beyond it. Its 40px of
                    // width is the popover's own `min-w-10`, inside its box. The
                    // STRETCH is vertical only —
                    // a horizontal overhang (`-mx-1 px-1`, tried first) widens
                    // the button past its own box, which the public board's
                    // clip scan (`overflowingIn`) rightly reads as clipped
                    // content at 320.
                    <StandingsPopover
                      testid={`standings-tie-${row.entrantId}`}
                      className="-my-2.5 inline-flex items-start whitespace-nowrap py-2.5"
                      trigger={
                        <>
                          {rankChip(row)}
                          <span aria-hidden="true" className="text-[10px] text-accent">*</span>
                        </>
                      }
                    >
                      <TieNoteText text={tieNote(row) ?? ""} />
                    </StandingsPopover>
                  ) : (
                    rankChip(row)
                  )}
                </td>
                {/* An Out row reads muted, as its marker does (spec §5). */}
                {/* Long names (P4 option C, owner-approved 2026-09-24): below
                    `md` the name is a flex row — crest, then the name clamped
                    to TWO lines with an ellipsis, the full name in `title` —
                    over a 7.5rem floor, so auto layout cannot squeeze it to
                    one word a line (a 43-character club took five). Every
                    class here is `max-md:`, so from `md` up the cell draws
                    exactly as before. `min-w-0` down the chain lets the
                    clamped span shrink inside the flex row. The name opts
                    into browser hyphenation (ruling (a), 2026-09-24, as the
                    hub's name does), by the rules of `<html lang>` — the
                    org's locale, set by the org layout. Safari (WebKit)
                    breaks "North- / gate"; Chromium never hyphenates a word
                    that starts with a capital, so there `break-words` stays
                    the fallback and a long word still breaks at a letter. */}
                <th
                  scope="row"
                  className={`py-2.5 pr-3 text-left font-medium max-md:min-w-[7.5rem] ${hasLeft(entrantStatuses?.[row.entrantId]) ? "text-zinc-500" : qual?.status === "out" ? "text-ink-muted" : "text-ink"}`}
                >
                  <span className="max-md:flex max-md:min-w-0 max-md:items-center">
                    {entrantLogos && (
                      <EntityLogo
                        src={entrantLogos[row.entrantId]}
                        name={entrantNames[row.entrantId] ?? ""}
                        colourStep={entrantColourSteps?.[row.entrantId]}
                        size={20}
                        className="mr-2"
                      />
                    )}
                    <span
                      className="max-md:line-clamp-2 max-md:min-w-0 max-md:break-words max-md:hyphens-auto"
                      title={entrantNames[row.entrantId] ?? row.entrantId}
                    >
                      {entrantNames[row.entrantId] ?? row.entrantId}
                    </span>
                    {(() => {
                      const status = entrantStatuses?.[row.entrantId] ?? "";
                      const chip = DEPARTED_STATUS_CHIPS[status as DepartedStatus];
                      // An unknown or competing status is NOT a chip: this prop
                      // carries the whole field, so marking on mere presence would
                      // brand every entrant in the table.
                      if (!chip) return null;
                      return (
                        <span
                          data-testid={`standings-${status}`}
                          className={`ml-2 shrink-0 rounded-full px-2 py-0.5 align-middle text-[10px] font-medium ${chip.className}`}
                        >
                          {msg(chip.label)}
                        </span>
                      );
                    })()}
                  </span>
                  {/* X-TP-3: below `md` the chip sits on a line of its own under the name (beside it, a 43-character name
                      was squeezed to four letters at 320); from `md` it stays inline after the name. */}
                  {places?.get(row.entrantId)?.shared ? (
                    <span
                      data-testid={`standings-shared-place-${row.entrantId}`}
                      className="inline-block whitespace-nowrap rounded-full bg-orange-100 px-2 py-0.5 align-middle text-[10px] font-medium text-orange-900 max-md:mt-1 md:ml-2"
                    >
                      {msg(SHARED_PLACE_MSG_KEY)}
                    </span>
                  ) : null}
                  {/* W3 app-B T3: a Swiss bye / late join, on a line of its own under the name. Nothing for an unmarked row. */}
                  <StandingsRowMarkers
                    markers={(() => {
                      // W7a T15 round 2 (N2): an americano/mexicano row's credit mark rides the marker line.
                      const credit = players ? creditMarker(row, msg) : null;
                      return [...rowMarkers(swissFacts?.[row.entrantId], msg), ...(credit !== null ? [credit] : [])];
                    })()}
                    testid={`standings-marker-${row.entrantId}`}
                    indented={entrantLogos !== undefined}
                  />
                </th>
                {columns.map((col) => {
                  const td = (
                    <td
                      key={col.key}
                      className={`px-2.5 py-2.5 text-right tabular-nums last:pr-4 ${
                        col.key === "points"
                          ? `font-display text-base font-bold ${hasLeft(entrantStatuses?.[row.entrantId]) ? "text-zinc-500" : "text-accent-strong"}`
                          : "text-zinc-600"
                      }`}
                    >
                      {col.kind === "derived" ? derivedCell(row, col.key) : cellText(row, col, layout)}
                    </td>
                  );
                  return players && col.key === "points" ? [
                    <td key="byes" data-testid={`standings-byes-${row.entrantId}`} className="px-2.5 py-2.5 text-right tabular-nums text-zinc-600">
                      {byesOf(row)}
                    </td>,
                    td,
                  ] : td;
                })}
              </tr>
            );
            return { id: row.entrantId, nodes: cut ? [tr, cut] : [tr] };
          });
          return paged ? <PagedRows items={items} colSpan={2 + columns.length + (players ? 1 : 0)} /> : <tbody>{items.flatMap((item) => item.nodes)}</tbody>;
        })()}
      </table>
    </div>
  );

  // W5 T8: the departure notes sit under the box (and under the legend), outside its sideways scroll, so a long name wraps
  // to the page's width rather than the table's.
  const notes = (withdrawalNotes ?? []).map((n) => withdrawalNoteText(n, msg));
  const adjustments = (adjustmentNotes ?? []).map((n) => adjustmentNoteText(n, msg, dateOf, locale));
  // W7a T15 round 2 (N2): an americano/mexicano table's ranking line (not on a level table: nothing is ranked yet).
  const tieLine = players && !level ? msg("table.americano.tieLine") : null;
  // The search box above the table and "Show more" right under it, inside the one provider that holds the query and the page.
  const framed = paged ? (
    <>
      <PagingControls />
      {region}
      <PagingMore />
    </>
  ) : (
    region
  );
  const wrap = (inner: ReactElement) =>
    paged ? (
      <PagedStandings entries={ranked.map((r) => ({ id: r.entrantId, name: entrantNames[r.entrantId] ?? r.entrantId }))} copy={pagingCopy}>
        {inner}
      </PagedStandings>
    ) : (
      inner
    );
  if (!qualification && notes.length === 0 && adjustments.length === 0 && tieLine === null) return wrap(framed);
  // The legend sits under the box, outside its sideways scroll, so it wraps
  // to the page's width rather than the table's.
  return wrap(
    <div>
      {framed}
      {/* One slot for both, as the hub's view: a further sibling would renumber every `useId` in the region above. */}
      <>
        {qualification ? <QualLegend legend={qualification.table.legend} /> : null}
        <TableFootnotes withdrawals={notes} adjustments={adjustments} />
        {tieLine !== null ? <AmericanoTieLine text={tieLine} testid="standings-americano-tie-line" /> : null}
      </>
    </div>,
  );
}
