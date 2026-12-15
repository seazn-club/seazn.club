"use client";

// Court multi-picker (P9 scope item 5) — replaces the free-text court list in
// schedule setup (settings-panel.tsx, division-builder.tsx) with a multi-select
// of the org's REAL courts (`courts.id`, since P9 pass 1's CourtId cutover —
// `ScheduleConfig.courts` is `z.array(CourtId)`, api-v1/schemas/). Archived
// courts are never OFFERED, selection ORDER is preserved and shown —
// `config.courts`' array position IS the wire index the solver reads, so it
// is never sorted by id.
//
// Layout (owner, 2026-12-15, option A "venues that open in place"): the picked
// courts sit on top as numbered chips, each with its venue under the name;
// below them one search box and one row per venue ("2 of 9 picked") that opens
// in place to that venue's courts as toggle buttons. A lone venue opens by
// itself; a search opens the venues it matches. The closed bodies stay in the
// DOM (`hidden`), so the row's `aria-controls` always points at something.
//
// Copy-free, like DateTimeField/TagChipInput: every string is a prop,
// resolved by the caller's own useMsg(). Two callers (settings-panel.tsx,
// division-builder.tsx) need IDENTICAL selection/reorder/archived-filter
// behaviour, so it lives here once — same reasoning tag-chip-input.tsx's
// header gives for TagChipInput living once instead of twice.
//
// `Venue`/`Court` types imported TYPE-ONLY from venues-panel.tsx (P8) rather
// than redeclared: same wire shape (`listVenues`, server/usecases/venues.ts),
// reusing the existing repo primitive. The archived-filter helpers there
// (`filterVenuesByArchived`/`filterCourtsByArchived`) are deliberately NOT
// imported as values, though — that would statically pull venues-panel.tsx's
// whole module graph (1000+ lines, ConfirmProvider, TagChipInput, ...) into
// the schedule board and division-wizard bundles, which never otherwise load
// it. The filter itself is three lines; reimplemented inline below instead.
import { useEffect, useId, useRef, useState } from "react";
import { useDirectoryHref } from "@/components/use-org-paths";
import Link from "next/link";
import type { Venue as FullVenue, Court as FullCourt } from "@/components/v2/venues-panel";

/** P9: the board side needs court IDENTITY and display only — never the
 *  calendar. `hours`/`exceptions` are the Directory calendar editor's
 *  business (and P10's lattice input); shipping them to every board render
 *  put the five-division RSC payload 33KB over its budget
 *  (board-v3.spec.ts:287). Narrowing the TYPE rather than blanking the arrays
 *  keeps this honest: a future consumer cannot read a calendar that the board
 *  prop does not carry. `FullCourt` remains assignable to `Court` here, so the
 *  Directory can pass its richer rows unchanged. */
export type Court = Omit<FullCourt, "hours" | "exceptions">;
export type Venue = Omit<FullVenue, "courts"> & { courts: Court[] };
import { buildCourtDirectory } from "@/lib/court-directory";

/** Non-archived venues, each holding only its non-archived courts; a venue
 *  left with zero courts after that is dropped so no empty group heading
 *  renders. Server order (`sort, name, id` — venues.ts `listVenues`) is
 *  trusted and never re-sorted here — sorting by id is the defect this
 *  session's brief calls out as already having appeared five times. */
export function courtGroups(venues: readonly Venue[]): { venue: Venue; courts: Court[] }[] {
  return venues
    .filter((v) => v.archived_at === null)
    .map((venue) => ({ venue, courts: venue.courts.filter((c) => c.archived_at === null) }))
    .filter((group) => group.courts.length > 0);
}

/**
 * The options a PER-FIXTURE, single-select court picker needs (Competition Desk
 * W2, ruling R35 — the picker restored inside the run sheet's inline editor).
 *
 * `courtGroups` gives the selectable list, and that is correct: you cannot
 * newly assign a fixture to an archived court. But a single `<select>` differs
 * from the multi-picker in one way that matters — when its `value` matches no
 * `<option>`, the browser silently displays the FIRST option instead. A fixture
 * scheduled onto a court that was archived afterwards (or one belonging to a
 * venue this caller never loaded) would therefore read "Unassigned" while
 * actually sitting on a court: two contradicting facts in one row, which is the
 * class this wave exists to remove.
 *
 * So the currently-assigned court is returned separately when it is not already
 * offered — to be rendered as its own option, never folded into `groups`, so it
 * stays un-pickable for every OTHER fixture. `name` falls back to the id rather
 * than to nothing: a raw uuid is ugly, but an empty option is a court silently
 * disappearing on the next save.
 */
export function courtOptionsFor(
  venues: readonly Venue[],
  courtId: string | null,
  courtName: string | null,
): { groups: { venue: Venue; courts: Court[] }[]; current: { id: string; name: string } | null } {
  const groups = courtGroups(venues);
  if (courtId === null || courtId === "") return { groups, current: null };
  const offered = groups.some((g) => g.courts.some((c) => c.id === courtId));
  return { groups, current: offered ? null : { id: courtId, name: courtName ?? courtId } };
}

/** Every selectable (non-archived) court across every non-archived venue, in
 *  the same server order `courtGroups` renders — the pool a "pick the next
 *  unselected court" caller (the capacity card's add_court suggestion) draws
 *  from. */
export function flattenCourts(venues: readonly Venue[]): Court[] {
  return courtGroups(venues).flatMap((g) => g.courts);
}

/** Every court across every venue, INCLUDING archived venues and archived
 *  courts — the rows `resolveCourtNames` needs (review finding #6, P9). Never
 *  used for the selectable option list: `courtGroups` stays archived-filtered
 *  for that. Server order is preserved but not load-bearing here — the rows
 *  feed `buildCourtDirectory`, which sorts (name, venue_name, id) itself. */
function allCourtRows(
  venues: readonly Venue[],
): { id: string; name: string; venue_name: string; tags: readonly string[] }[] {
  return venues.flatMap((venue) =>
    venue.courts.map((c) => ({ id: c.id, name: c.name, venue_name: venue.name, tags: c.tags })),
  );
}

/**
 * id -> display name for EVERY court across `venues`, including archived
 * venues and archived courts, venue-qualified ("Name (Venue)") wherever the
 * bare name collides with another court's — active or archived alike.
 * REUSES `buildCourtDirectory` (usecases/schedule-ai/ folder's AI-pack rule, lifted to the
 * client-safe `@/lib/court-directory` in P9 pass 4d) rather than a second
 * "is this name ambiguous" implementation.
 *
 * Archived rows are deliberately INCLUDED (review finding #6, P9): a fixture
 * placed before its court — or its whole venue — was archived still needs
 * that court's name to render, which is why the schedule page fetches
 * `listVenues(auth, { includeArchived: true })` in the first place; dropping
 * archived rows here (the old bug) defeated that fetch and left the board
 * rendering a bare uuid. An archived court sharing a bare name with another
 * court (active or archived, same or different venue) counts toward
 * ambiguity exactly like an active one, so two different courts are never
 * shown identical text. This is a NAME-resolution widening ONLY — the
 * selectable option list (`courtGroups`, above) stays archived-filtered; an
 * archived court must still never be offered as a new choice.
 *
 * The board's own `courtNamesById` (schedule-board.tsx), stages-panel.tsx's
 * fixture editor/badges, and this component's own selected-order strip
 * (review finding #13) all build their id->name map through this one
 * function — see P9 pass 4d.
 */
export function resolveCourtNames(venues: readonly Venue[]): Record<string, string> {
  const directory = buildCourtDirectory(allCourtRows(venues));
  const map: Record<string, string> = {};
  for (const [id, info] of directory) map[id] = info.label;
  return map;
}

/** Toggle one court id in/out of the ordered selection. Checking APPENDS —
 *  the organiser's pick order becomes the array order; unchecking removes it
 *  and closes the gap, never leaving a hole. A `max` cap (the Pro
 *  multi-venue gate, division-builder.tsx) makes a check past the cap a
 *  no-op — the caller renders WHY separately (UpgradeGate); this just
 *  refuses the write. */
export function toggleCourtSelection(
  selected: readonly string[],
  courtId: string,
  max?: number,
): string[] {
  if (selected.includes(courtId)) return selected.filter((id) => id !== courtId);
  if (max !== undefined && selected.length >= max) return [...selected];
  return [...selected, courtId];
}

/** "Pick all" for one venue: append every court of `ids` that is not selected yet, in the order given, and stop at
 *  `max` — the same cap, by the same rule, as ticking them one by one (`toggleCourtSelection`). */
export function pickAllCourts(selected: readonly string[], ids: readonly string[], max?: number): string[] {
  return ids.reduce<string[]>(
    (acc, id) => (acc.includes(id) ? acc : toggleCourtSelection(acc, id, max)),
    [...selected],
  );
}

/** The venues and courts a search keeps, in the order they came. A venue whose NAME matches keeps all its courts; a
 *  court whose name matches keeps just the matching courts of its venue; a venue left with none is dropped. Case is
 *  ignored and an empty (or blank) search keeps everything. */
export function filterVenues(
  groups: readonly { venue: Venue; courts: Court[] }[],
  query: string,
): { venue: Venue; courts: Court[] }[] {
  const q = query.trim().toLocaleLowerCase();
  if (q === "") return [...groups];
  return groups.flatMap((group) => {
    if (group.venue.name.toLocaleLowerCase().includes(q)) return [group];
    const courts = group.courts.filter((c) => c.name.toLocaleLowerCase().includes(q));
    return courts.length > 0 ? [{ venue: group.venue, courts }] : [];
  });
}

/** Swap the entry at `index` with its neighbour in `direction`. A no-op past
 *  either end, so callers can wire it straight to an unconditionally-mounted
 *  button and disable it using the SAME bounds check. */
export function reorderSelection(
  selected: readonly string[],
  index: number,
  direction: -1 | 1,
): string[] {
  const target = index + direction;
  if (index < 0 || index >= selected.length || target < 0 || target >= selected.length) {
    return [...selected];
  }
  const next = [...selected];
  const a = next[index]!;
  const b = next[target]!;
  next[index] = b;
  next[target] = a;
  return next;
}


export interface CourtMultiPickerProps {
  /** Org venues with nested courts (`listVenues` shape, venues.ts) — fetched
   *  server-side by the page and threaded down, the same pattern
   *  `VenuesPanel`'s own `venues` prop already uses. Archived venues/courts
   *  are filtered HERE regardless of what the caller passed (defence in
   *  depth — see `courtGroups`), so a caller that fetched with
   *  `includeArchived` by mistake still cannot leak an archived court into
   *  the option list. */
  venues: readonly Venue[];
  /** `config.courts` — real `courts.id` uuids, in solver-wire order. */
  value: readonly string[];
  onChange: (next: string[]) => void;
  disabled?: boolean;
  /** The Pro multi-venue gate (division-builder.tsx only): picking a court
   *  past this count is refused, "Pick all" included. `undefined` =
   *  unlimited (still capped at 50 by the caller's own save path, unchanged
   *  from the free-text era). */
  maxSelected?: number;
  /** The group's accessible name (never drawn: the two headings below name the parts). */
  label: string;
  /** One line under the "in use" heading: the order is the order Auto-schedule fills. */
  description?: string;
  /** Shown INSTEAD of the picker when the org has no (unarchived) courts at
   *  all — never an empty box (design requirement). */
  emptyTitle: string;
  emptyBody: string;
  directoryLinkLabel: string;
  /** The "in use" heading, already resolved with the count interpolated
   *  (`msg("courtPicker.selected", { n })`) — copy-free component, see file header. */
  selectedLabel: string;
  noneSelectedLabel: string;
  /** The heading over the search box and the venue rows ("Pick courts"). */
  pickLabel: string;
  /** The search box's accessible name and placeholder. */
  searchLabel: string;
  /** A `value` entry with no matching court (deleted since, or a legacy
   *  free-text label from before this picker existed) still renders as SOME
   *  chip rather than silently vanishing or crashing. */
  unknownCourtLabel: string;
  changeOrderLabel: string;
  orderDoneLabel: string;
  /** A venue row's count: "2 of 9 picked", or "9 courts" when none is picked. */
  venueCountLabel: (picked: number, total: number) => string;
  /** "Pick all N" — N is how many courts the venue shows right now (a search narrows it). */
  pickAllLabel: (count: number) => string;
  removeAllLabel: string;
  /** Shown beside the venues when the plan's limit is what stops a pick. */
  limitLabel?: string;
  noMatchLabel: (query: string) => string;
  /** The three chip buttons are named by the court itself (venue-qualified when its bare name is shared), so a
   *  reordered chip is still announced as the same court and two "Court 1"s are never one voice command. */
  removeLabelFor: (court: string) => string;
  moveEarlierLabelFor: (court: string) => string;
  moveLaterLabelFor: (court: string) => string;
  /** The root's test id. Two pickers on one page (the Auto-schedule confirmation opens over a board that may hold the
   *  settings card's picker) need two names; omitted, it is the one every existing caller and spec reads. */
  testId?: string;
  /** Leave the "in use" part out until something is picked, for a caller that has already said nothing is. In a phone's
   *  dialog it would push the venues out of sight. */
  hideEmptySelection?: boolean;
}

/** Every control is at least 44px each way (owner, 2026-12-15): a one-word button ("Done") is narrower than that on its own. */
const TARGET = "min-h-11 min-w-11";

export function CourtMultiPicker({
  venues,
  value,
  onChange,
  disabled = false,
  maxSelected,
  label,
  description,
  emptyTitle,
  emptyBody,
  directoryLinkLabel,
  selectedLabel,
  noneSelectedLabel,
  pickLabel,
  searchLabel,
  unknownCourtLabel,
  changeOrderLabel,
  orderDoneLabel,
  venueCountLabel,
  pickAllLabel,
  removeAllLabel,
  limitLabel,
  noMatchLabel,
  removeLabelFor,
  moveEarlierLabelFor,
  moveLaterLabelFor,
  testId = "court-picker",
  hideEmptySelection = false,
}: CourtMultiPickerProps) {
  const directoryVenuesHref = useDirectoryHref("venues");
  const bodyIdBase = useId();
  const rootRef = useRef<HTMLDivElement>(null);
  const [query, setQuery] = useState("");
  // A venue opens by hand (`manual`) or because a search matched it (`duringSearch`). Two layers, so a venue opened
  // before the search is still open once the search is cleared, and a search never fights a click.
  const [manual, setManual] = useState<ReadonlyMap<string, boolean>>(() => new Map());
  const [duringSearch, setDuringSearch] = useState<ReadonlyMap<string, boolean>>(() => new Map());
  const [reordering, setReordering] = useState(false);
  // The control that should hold focus after the next render. A chip that is removed or moved is a different DOM
  // position, so focus is handed to a named neighbour instead of falling to the page. First key that is present and
  // enabled wins (the end of the line disables one direction).
  const focusAfter = useRef<string[] | null>(null);
  useEffect(() => {
    const keys = focusAfter.current;
    focusAfter.current = null;
    if (keys === null || rootRef.current === null) return;
    const all = Array.from(rootRef.current.querySelectorAll<HTMLElement>("[data-focus]"));
    for (const key of keys) {
      const el = all.find((e) => e.dataset.focus === key);
      if (el !== undefined && !(el instanceof HTMLButtonElement && el.disabled)) {
        el.focus();
        return;
      }
    }
  });

  const groups = courtGroups(venues);
  const searching = query.trim() !== "";
  const shown = filterVenues(groups, query);
  // Venue-qualified, same as the board's columns and the AI pack (review
  // finding #13) — two courts named "Court 1" in different venues are legal
  // (the unique index is per-venue) and must not read as the same court in
  // the aria-labels. Also covers an archived selected court (finding #6): it
  // still resolves to a real name here instead of falling through to
  // unknownCourtLabel.
  const nameById = resolveCourtNames(venues);
  // The chips draw the venue on its OWN line under the court's name (owner's pick, option A), read off the ROW —
  // `buildCourtDirectory` appends a ` #<id8>` tie-breaker to a label for the residual case it exists to
  // disambiguate, so the venue is never recovered by slicing the label.
  const rowsById = new Map(allCourtRows(venues).map((r) => [r.id, r] as const));
  const atCap = maxSelected !== undefined && value.length >= maxSelected;
  const canReorder = value.length > 1;
  // Nothing left to order (a court was removed, the list was cleared from outside): leave the mode, or the chips come back
  // in arrow mode the next time there are two. Adjusted during render, not in an effect, so no frame shows the stale mode.
  if (reordering && !canReorder) setReordering(false);
  const isReordering = reordering && canReorder;

  // Review wave 2: the empty state is only correct when there is ALSO nothing
  // selected. `courtGroups` drops archived venues and courts, so a division
  // that already had courts configured, whose venue was later archived, hit
  // this early return and showed the organiser a Directory pointer and nothing
  // else — while `config.courts` still held those ids and the solver still
  // scheduled on them. Unremovable, and invisible. With a selection present we
  // fall through to the normal render: the chips still resolve names (that
  // map is archived-INCLUSIVE by design, finding #6) so the organiser can see
  // and remove them, and the venue list below is simply absent.
  if (groups.length === 0 && value.length === 0) {
    return (
      <div className="rounded-lg border border-dashed border-slate-300 bg-slate-50 p-4 text-sm">
        <p className="font-medium text-slate-700">{emptyTitle}</p>
        <p className="mt-1 text-slate-500">{emptyBody}</p>
        <Link
          href={directoryVenuesHref}
          prefetch={false}
          className="mt-2 inline-flex min-h-11 items-center font-medium text-purple-600 hover:underline"
        >
          {directoryLinkLabel} →
        </Link>
      </div>
    );
  }

  const isOpen = (venueId: string): boolean =>
    searching
      ? (duringSearch.get(venueId) ?? true)
      : (manual.get(venueId) ?? groups.length === 1);
  const toggleOpen = (venueId: string) => {
    const set = searching ? setDuringSearch : setManual;
    set((prev) => new Map(prev).set(venueId, !isOpen(venueId)));
  };
  const changeQuery = (next: string) => {
    setQuery(next);
    setDuringSearch(new Map());
  };

  const remove = (id: string) => {
    const at = value.indexOf(id);
    const neighbour = value[at + 1] ?? value[at - 1];
    focusAfter.current = [neighbour === undefined ? "search" : `remove:${neighbour}`];
    onChange(value.filter((v) => v !== id));
  };
  const move = (index: number, direction: -1 | 1) => {
    const id = value[index]!;
    focusAfter.current = direction < 0 ? [`earlier:${id}`, `later:${id}`] : [`later:${id}`, `earlier:${id}`];
    onChange(reorderSelection(value, index, direction));
  };
  const limitShown =
    limitLabel !== undefined && atCap && shown.some((g) => g.courts.some((c) => !value.includes(c.id)));

  return (
    <div data-testid={testId} ref={rootRef} role="group" aria-label={label} className="min-w-0 space-y-3">
      {/* Courts in use — the order is the information (the array position the solver reads), so a numbered chip per
          court, not checkbox state. Reorder is two buttons per chip behind "Change order", not drag: it has to work with
          a thumb at 320px, and with the keyboard. */}
      {!(hideEmptySelection && value.length === 0) && (
        <>
          <div className="flex items-center justify-between gap-3">
            <h3 className="text-sm font-semibold text-slate-900">{selectedLabel}</h3>
            {canReorder && !disabled && (
              <button
                type="button"
                data-testid="court-change-order"
                data-focus="change-order"
                onClick={() => setReordering(!isReordering)}
                className={`${TARGET} shrink-0 px-1 text-sm font-semibold text-purple-700 hover:underline`}
              >
                {isReordering ? orderDoneLabel : changeOrderLabel}
              </button>
            )}
          </div>
          {description && <p className="text-sm text-slate-600">{description}</p>}
          {value.length === 0 ? (
            <p className="text-sm text-slate-600">{noneSelectedLabel}</p>
          ) : (
            // `list-none` (and Tailwind's reset) drops the list from the accessibility tree in Safari, so the role says it back.
            <ol role="list" className="flex list-none flex-wrap gap-2">
              {value.map((id, i) => {
                const row = rowsById.get(id);
                const courtLabel = nameById[id] ?? unknownCourtLabel;
                return (
                  <li
                    key={id}
                    data-testid="court-chip"
                    data-court-id={id}
                    className={`${TARGET} inline-flex max-w-full items-center gap-2 rounded-xl border border-purple-300 bg-purple-50 py-1 ps-3 pe-1 text-sm text-slate-800`}
                  >
                    <span aria-hidden className="w-4 shrink-0 text-center font-semibold tabular-nums text-purple-700">
                      {i + 1}
                    </span>
                    <span className="min-w-0 [overflow-wrap:anywhere]">
                      <span className="block">{row?.name ?? unknownCourtLabel}</span>
                      {row !== undefined && (
                        <span className="block text-[11px] leading-tight text-slate-600">{row.venue_name}</span>
                      )}
                    </span>
                    {!disabled &&
                      (isReordering ? (
                        <span className="flex shrink-0 items-center">
                          <button
                            type="button"
                            data-testid="court-earlier"
                            data-focus={`earlier:${id}`}
                            disabled={i === 0}
                            onClick={() => move(i, -1)}
                            aria-label={moveEarlierLabelFor(courtLabel)}
                            className="inline-flex size-11 items-center justify-center rounded-lg text-slate-700 hover:bg-purple-100 disabled:opacity-30"
                          >
                            {"←"}
                          </button>
                          <button
                            type="button"
                            data-testid="court-later"
                            data-focus={`later:${id}`}
                            disabled={i === value.length - 1}
                            onClick={() => move(i, 1)}
                            aria-label={moveLaterLabelFor(courtLabel)}
                            className="inline-flex size-11 items-center justify-center rounded-lg text-slate-700 hover:bg-purple-100 disabled:opacity-30"
                          >
                            {"→"}
                          </button>
                        </span>
                      ) : (
                        <button
                          type="button"
                          data-testid="court-remove"
                          data-focus={`remove:${id}`}
                          onClick={() => remove(id)}
                          aria-label={removeLabelFor(courtLabel)}
                          className="inline-flex size-11 shrink-0 items-center justify-center rounded-lg text-slate-700 hover:bg-purple-100"
                        >
                          {"✕"}
                        </button>
                      ))}
                  </li>
                );
              })}
            </ol>
          )}
        </>
      )}

      {/* Pick courts — one search box and a closed row per venue. Skipped when there is no venue to pick from (every
          venue archived, the selection still shown above so it can be removed). */}
      {groups.length > 0 && (
        <>
          <h3 className="pt-1 text-sm font-semibold text-slate-900">{pickLabel}</h3>
          <input
            type="search"
            data-testid="court-search"
            data-focus="search"
            value={query}
            onChange={(e) => changeQuery(e.target.value)}
            onKeyDown={(e) => {
              // The picker sits inside forms (the division builder): Enter here is "search", never "submit".
              if (e.key === "Enter") e.preventDefault();
            }}
            aria-label={searchLabel}
            placeholder={searchLabel}
            autoComplete="off"
            className={`input ${TARGET}`}
          />
          {/* One live region for everything a keystroke or a click can add: the limit note and "Nothing matches". The
              region is always in the DOM, so a line that appears inside it is announced. */}
          <div aria-live="polite">
            {limitShown && (
              <p data-testid="court-limit" className="text-sm text-slate-700">
                {limitLabel}
              </p>
            )}
            {shown.length === 0 && <p className="text-sm text-slate-600">{noMatchLabel(query.trim())}</p>}
          </div>
          {shown.length === 0 ? (
            <Link
              href={directoryVenuesHref}
              prefetch={false}
              className="inline-flex min-h-11 items-center text-sm font-medium text-purple-700 hover:underline"
            >
              {directoryLinkLabel} →
            </Link>
          ) : (
            <ul className="divide-y divide-slate-200 overflow-hidden rounded-xl border border-slate-200 bg-white">
              {shown.map(({ venue, courts }) => {
                const open = isOpen(venue.id);
                const bodyId = `${bodyIdBase}-${venue.id}`;
                // The row's count is the VENUE's, not the search's: a search narrows the list below it, never the fact.
                const all = groups.find((g) => g.venue.id === venue.id)!.courts;
                const picked = all.filter((c) => value.includes(c.id)).length;
                const ids = courts.map((c) => c.id);
                const allPicked = ids.every((id) => value.includes(id));
                return (
                  <li key={venue.id}>
                    <button
                      type="button"
                      data-testid="court-venue"
                      data-venue-id={venue.id}
                      data-focus={`venue:${venue.id}`}
                      aria-expanded={open}
                      aria-controls={bodyId}
                      onClick={() => toggleOpen(venue.id)}
                      className="flex min-h-[3.25rem] w-full items-center gap-3 px-3.5 py-2 text-left hover:bg-purple-50"
                    >
                      <span id={`${bodyId}-name`} className="min-w-0 flex-1 text-sm font-semibold text-slate-800 [overflow-wrap:anywhere]">
                        {venue.name}
                      </span>
                      <span
                        className={`shrink-0 text-xs ${picked > 0 ? "font-semibold text-purple-700" : "text-slate-600"}`}
                      >
                        {venueCountLabel(picked, all.length)}
                      </span>
                      <span aria-hidden className="shrink-0 text-slate-500">
                        {open ? "▴" : "▾"}
                      </span>
                    </button>
                    <div id={bodyId} role="group" aria-labelledby={`${bodyId}-name`} hidden={!open} className="space-y-1 px-3.5 pb-3.5">
                      <button
                        type="button"
                        data-testid="court-pick-all"
                        data-focus={`pickall:${venue.id}`}
                        disabled={disabled || (!allPicked && atCap)}
                        onClick={() => {
                          // Stopping at the limit disables this very button, and a disabled button loses focus: hand it to the
                          // venue's own row (always enabled) when this one cannot keep it.
                          focusAfter.current = [`pickall:${venue.id}`, `venue:${venue.id}`];
                          onChange(
                            allPicked
                              ? value.filter((id) => !ids.includes(id))
                              : pickAllCourts(value, ids, maxSelected),
                          );
                        }}
                        className={`${TARGET} -ms-1 px-1 text-sm font-semibold text-purple-700 hover:underline disabled:opacity-50`}
                      >
                        {allPicked ? removeAllLabel : pickAllLabel(ids.length)}
                      </button>
                      <div className="flex flex-wrap gap-2">
                        {courts.map((court) => {
                          const checked = value.includes(court.id);
                          return (
                            <button
                              key={court.id}
                              type="button"
                              data-testid="court-option"
                              data-court-id={court.id}
                              aria-pressed={checked}
                              disabled={disabled || (!checked && atCap)}
                              onClick={() => onChange(toggleCourtSelection(value, court.id, maxSelected))}
                              className={`${TARGET} inline-flex max-w-full items-center gap-1.5 rounded-xl border px-3.5 text-sm disabled:cursor-not-allowed disabled:opacity-50 ${
                                checked
                                  ? "border-purple-600 bg-purple-600 font-semibold text-white"
                                  : "border-slate-300 bg-white text-slate-800 hover:bg-purple-50"
                              }`}
                            >
                              {checked && <span aria-hidden>{"✓"}</span>}
                              <span className="min-w-0 [overflow-wrap:anywhere]">{court.name}</span>
                              {court.tags.length > 0 && (
                                <span className="flex shrink-0 flex-wrap justify-end gap-1">
                                  {court.tags.map((tag) => (
                                    <span key={tag} className="chip lowercase">
                                      {tag}
                                    </span>
                                  ))}
                                </span>
                              )}
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  </li>
                );
              })}
            </ul>
          )}
        </>
      )}
    </div>
  );
}
