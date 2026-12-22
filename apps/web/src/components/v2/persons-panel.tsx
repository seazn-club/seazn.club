"use client";

// Players directory: add/edit players, search and page the list, rename in place,
// consent toggles, merge duplicates.
//
// `persons` is ONE page of the list, picked by the address (lib/players-list.ts).
// Moving to another page or search keeps this panel mounted, so a player picked
// with Merge… is still picked when the other half of the pair is found.
import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { apiV1 } from "@/lib/client-v1";
import { useMsg } from "@/components/i18n/dict-provider";
import Link from "@/components/ui/console-link";
import { InviteClaim } from "@/components/v2/invite-claim";
import { MergeConfirmDialog } from "@/components/v2/duplicates-panel";
import { Tip } from "@/components/ui/tip";
import { PersonForm, uploadPersonPhoto } from "@/components/v2/person-form";
import { PlayersFilterBar } from "@/components/v2/players-filter-bar";
import { PlayersPager } from "@/components/v2/players-pager";
import { nameFieldCommit, nameFieldEnterCommits, nameFieldEscapeCancels } from "@/lib/inline-name-edit";
import { PERSON_NAME_MAX } from "@/lib/person-name";
import { playerHref, playersHref, type PlayersQuery } from "@/lib/players-list";
import {
  ResponsiveTable,
  type ResponsiveColumn,
} from "@/components/ui/responsive-table";

interface Person {
  id: string;
  full_name: string;
  dob: string | null;
  gender: string | null;
  consent: { public_name?: boolean; public_photo?: boolean };
  external_ref: string | null;
  photo_path: string | null;
  user_id: string | null;
  claim_pending?: boolean;
}

/** Where `persons` sits in the whole list. */
export interface PlayersListPosition {
  orgSlug: string;
  /** The filters in force, and the page on screen (inside 1..`pages`). */
  query: PlayersQuery;
  /** Everyone who matches, on every page. */
  total: number;
  pages: number;
  /** The clubs the club filter offers. */
  clubs: { id: string; name: string }[];
}

export function PersonsPanel({
  persons,
  storageBase,
  canEdit,
  list,
}: {
  persons: Person[];
  storageBase: string;
  canEdit: boolean;
  list: PlayersListPosition;
}) {
  const msg = useMsg();
  const router = useRouter();
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [mergeSource, setMergeSource] = useState<Person | null>(null);
  // #404: the hand-picked merge goes through the SAME confirmation as the
  // duplicate queue. It used to POST straight from this button with no
  // `confirmed` field at all, which the route now answers 422
  // MERGE_NOT_CONFIRMED — and even before that gate existed it was a merge
  // nobody had been shown the consequences of.
  const [mergePair, setMergePair] = useState<{ survivor: Person; absorbed: Person } | null>(null);

  const { orgSlug, query, total, pages, clubs } = list;
  const picky = query.club !== "" || query.added;
  const narrowed = picky || query.q !== "";
  const address = playersHref(orgSlug, query);

  /** A player this panel just added or renamed, who is not in front of the organiser: the list is in name order, one page of it. */
  const [elsewhere, setElsewhere] = useState<{ how: "added" | "renamed"; name: string } | null>(null);
  /** A rename that is saved, and the list it was made on, until the list answers and shows whether the player is still there. */
  const [renamed, setRenamed] = useState<{ id: string; name: string; query: PlayersQuery } | null>(null);
  // The same page, or the last one when the rename emptied the page it was on and the list fell back.
  const samePlace =
    renamed !== null &&
    playersHref(orgSlug, { ...renamed.query, page: query.page }) === address &&
    (query.page === renamed.query.page || (query.page < renamed.query.page && query.page === pages));
  const [shown, setShown] = useState({ persons, address });
  if (shown.persons !== persons) {
    setShown({ persons, address });
    setRenamed(null);
    if (renamed && samePlace && !persons.some((p) => p.id === renamed.id)) setElsewhere({ how: "renamed", name: renamed.name });
    else if (elsewhere?.how === "renamed" && shown.address !== address) setElsewhere(null);
  }

  // A page turned from the pager starts at its first player. Only the pager does this: Back keeps the browser's own scroll position.
  // `persons` changes with every answer, so a turn that something newer overtook is forgotten with the answer to that.
  const listTop = useRef<HTMLElement>(null);
  const turningTo = useRef<string | null>(null);
  useEffect(() => {
    const landed = turningTo.current === address;
    turningTo.current = null;
    if (landed) listTop.current?.scrollIntoView({ block: "start" });
  }, [persons, address]);

  const fail = (err: unknown) => setError(err instanceof Error ? err.message : "Failed");

  async function run(fn: () => Promise<unknown>) {
    setError(null);
    setBusy(true);
    try {
      await fn();
      router.refresh();
    } catch (err) {
      fail(err);
    } finally {
      setBusy(false);
    }
  }

  /** A player's rename from the ✎. Deliberately NOT through `run`: its
   *  panel-wide `busy` disables every control while the save is out, and the
   *  field saves on BLUR, which fires on the mousedown of whatever the
   *  organiser clicks next. That control would be disabled before its mouseup
   *  and the click silently dropped. True when the name was saved. */
  async function saveName(personId: string, full_name: string): Promise<boolean> {
    setError(null);
    try {
      const person = await apiV1<Person>(`/api/v1/persons/${personId}`, { method: "PATCH", json: { full_name } });
      setRenamed({ id: personId, name: person.full_name, query });
      router.refresh();
      return true;
    } catch (err) {
      fail(err);
      return false;
    }
  }

  return (
    <div className="space-y-4">
      {canEdit && (
        <PersonForm
          layout="card"
          resetOnSubmit
          submitLabel={msg("persons.form.add")}
          busyLabel={msg("persons.form.adding")}
          busy={busy}
          onSubmit={(payload, photo) =>
            run(async () => {
              setElsewhere(null);
              const person = await apiV1<Person>("/api/v1/persons", {
                method: "POST",
                json: payload,
              });
              setElsewhere({ how: "added", name: person.full_name });
              if (photo) await uploadPersonPhoto(person.id, photo);
            })
          }
        />
      )}

      {error && (
        <p className="rounded-md bg-red-50 px-3 py-2 text-sm text-red-600">{error}</p>
      )}
      {elsewhere && (
        <p
          role="status"
          data-testid={`player-${elsewhere.how}`}
          // A rename happens at the row, which can be a long way down from here, so its line follows the window.
          className={`flex flex-wrap items-center gap-x-3 rounded-md bg-emerald-50 px-3 text-sm text-emerald-800 ${
            elsewhere.how === "renamed" ? "sticky top-16 z-10 shadow-sm ring-1 ring-emerald-200" : ""
          }`}
        >
          <span className="min-w-0 break-words py-2">{msg(`persons.${elsewhere.how}`, { name: elsewhere.name })}</span>
          <Link
            href={playersHref(orgSlug, { q: elsewhere.name })}
            scroll={false}
            onNavigate={() => setElsewhere(null)}
            className="inline-flex min-h-11 items-center font-medium underline"
          >
            {msg("persons.added.find")}
          </Link>
        </p>
      )}
      {mergeSource && (
        <p className="rounded-md bg-sky-50 px-3 py-2 text-sm text-sky-700">
          {msg("persons.mergingPre")} <strong>{mergeSource.full_name}</strong>{" "}
          {msg("persons.mergingPost")}{" "}
          <button
            type="button"
            className="underline"
            onClick={() => setMergeSource(null)}
          >
            {msg("persons.cancel")}
          </button>
        </p>
      )}

      {/* Nobody at all: there is nothing to search. */}
      {(total > 0 || narrowed) && <PlayersFilterBar orgSlug={orgSlug} query={query} total={total} clubs={clubs} />}

      {(() => {
        const identity = (p: Person) => (
          <span className="flex min-w-0 items-center gap-2.5">
            {p.photo_path ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img
                src={`${storageBase}/${p.photo_path}`}
                alt={`${p.full_name} photo`}
                className="h-8 w-8 shrink-0 rounded-full object-cover"
              />
            ) : (
              <span
                aria-hidden
                className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-slate-100 text-xs text-slate-400"
              >
                {p.full_name.charAt(0).toUpperCase()}
              </span>
            )}
            <PersonNameCell
              href={playerHref(orgSlug, p.id, query)}
              name={p.full_name}
              meta={[p.dob, p.gender, p.external_ref].filter(Boolean).join(" · ") || "—"}
              canEdit={canEdit}
              onRename={(next) => saveName(p.id, next)}
            />
          </span>
        );

        const consentPills = (p: Person) => (
          <span className="inline-flex flex-wrap gap-1.5">
            {(
              [
                { key: "public_name" as const, label: msg("persons.consent.name") },
                { key: "public_photo" as const, label: msg("persons.consent.photo") },
              ]
            ).map(({ key, label }) => {
              const on = !!p.consent[key];
              return (
                <button
                  key={key}
                  type="button"
                  aria-pressed={on}
                  disabled={!canEdit || busy}
                  title={
                    on
                      ? msg("persons.consent.shownTip", { label })
                      : msg("persons.consent.hiddenTip", { label })
                  }
                  onClick={() =>
                    run(() =>
                      apiV1(`/api/v1/persons/${p.id}`, {
                        method: "PATCH",
                        json: { consent: { ...p.consent, [key]: !on } },
                      }),
                    )
                  }
                  className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-xs font-medium transition ${
                    on
                      ? "border-emerald-200 bg-emerald-50 text-emerald-700"
                      : "border-slate-200 bg-white text-slate-400"
                  } ${canEdit ? "hover:border-slate-400" : ""}`}
                >
                  <span aria-hidden>{on ? "✓" : "–"}</span>
                  {label}
                </button>
              );
            })}
          </span>
        );

        const accountChip = (p: Person) =>
          p.user_id ? (
            <span className="badge bg-emerald-100 text-emerald-700">{msg("claim.claimed")}</span>
          ) : p.claim_pending ? (
            <span className="badge bg-amber-100 text-amber-700">{msg("claim.invited")}</span>
          ) : (
            <span className="text-xs text-slate-400">—</span>
          );

        const actions = (p: Person) => (
          <span className="inline-flex flex-wrap items-center justify-end gap-1.5">
            <InviteClaim
              personId={p.id}
              personName={p.full_name}
              claimed={!!p.user_id}
              claimPending={!!p.claim_pending}
            />
            {mergeSource && mergeSource.id !== p.id ? (
              <button
                type="button"
                disabled={busy}
                data-keep-this={p.id}
                onClick={() => setMergePair({ survivor: p, absorbed: mergeSource })}
                className="btn btn-primary px-2 py-1 text-xs"
              >
                {msg("persons.keepThis")}
              </button>
            ) : (
              <button
                type="button"
                disabled={busy || mergeSource?.id === p.id}
                data-merge-pick={p.id}
                onClick={() => setMergeSource(p)}
                title={msg("persons.merge.tip")}
                className="btn btn-ghost px-2 py-1 text-xs"
              >
                {msg("persons.merge")}
              </button>
            )}
          </span>
        );

        const columns: ResponsiveColumn<Person>[] = [
          { key: "player", header: msg("persons.col.player"), render: identity },
          {
            // Consent is only half the gate — the org's plan is the other
            // half, and neither alone publishes a card.
            key: "public",
            header: (
              <>
                {msg("persons.col.public")}
                <Tip id="persons.public-cards" small className="ml-1 align-middle" />
              </>
            ),
            render: consentPills,
          },
          { key: "account", header: msg("persons.col.account"), render: accountChip },
          ...(canEdit
            ? [
                {
                  key: "actions",
                  header: (
                    <>
                      {msg("persons.col.actions")}
                      <Tip id="persons.actions" small className="ml-1 align-middle" />
                    </>
                  ),
                  headerClassName: "text-right",
                  className: "text-right",
                  render: actions,
                },
              ]
            : []),
        ];

        return (
          // `scroll-mt`: clear of the sticky top bar.
          <section ref={listTop} className="card scroll-mt-20 p-0 sm:p-0">
            <ResponsiveTable
              aria-label={msg("persons.tableLabel")}
              columns={columns}
              rows={persons}
              keyOf={(p) => p.id}
              empty={
                narrowed ? (
                  <div className="flex flex-col items-center gap-3 px-4 py-8 text-center" data-testid="players-no-match">
                    <p className="max-w-full break-words text-sm font-medium text-slate-700">
                      {query.q === ""
                        ? msg("persons.noMatch.filters")
                        : msg(picky ? "persons.noMatch.both" : "persons.noMatch.search", { q: query.q })}
                    </p>
                    <div className="flex flex-wrap justify-center gap-2">
                      {query.q !== "" && (
                        <Link href={playersHref(orgSlug, { ...query, q: "", page: 1 })} scroll={false} className="btn btn-ghost min-h-11">
                          {msg("persons.clearSearch")}
                        </Link>
                      )}
                      {picky && (
                        <Link
                          href={playersHref(orgSlug, { ...query, club: "", added: false, page: 1 })}
                          scroll={false}
                          className="btn btn-ghost min-h-11"
                        >
                          {msg("persons.clearFilters")}
                        </Link>
                      )}
                    </div>
                  </div>
                ) : (
                  <p className="px-4 py-6 text-center text-sm text-slate-500">{msg("persons.empty")}</p>
                )
              }
              renderCard={(p) => (
                <div className="space-y-2.5">
                  <div className="flex items-start justify-between gap-2">
                    {identity(p)}
                    {accountChip(p)}
                  </div>
                  {consentPills(p)}
                  {canEdit && (
                    <div className="flex flex-wrap justify-end gap-1.5 border-t border-slate-100 pt-2">
                      {actions(p)}
                    </div>
                  )}
                </div>
              )}
            />
            <PlayersPager
              orgSlug={orgSlug}
              query={query}
              total={total}
              pages={pages}
              onPaged={(href) => {
                turningTo.current = href;
              }}
            />
          </section>
        );
      })()}

      {mergePair && (
        <MergeConfirmDialog
          a={mergePair.survivor}
          b={mergePair.absorbed}
          onCancel={() => setMergePair(null)}
          onMerged={() => {
            setMergePair(null);
            setMergeSource(null);
            router.refresh();
          }}
        />
      )}
    </div>
  );
}

/** A player's name, a link to their own page, and the line under it (dob · gender · ref), with a ✎
 *  beside the name that renames the player in place (owner design A,
 *  2026-09-22 — before this, a player's name was set once when they were added
 *  and no screen could change it). Editors only. The ✎ lays a field over both
 *  lines (`PersonNameInput`); a derived pair name built from the old name
 *  follows on the server (`patchPerson`).
 *
 *  The field goes OVER the two lines, which stay in the layout, invisible. So
 *  opening and closing it moves nothing: the row keeps its height, the column
 *  its width. That matters because the field closes on blur, which fires on
 *  the mousedown of the organiser's next click. Had the row reflowed, the
 *  control they were clicking would slide out from under the pointer before
 *  the mouseup, and the click would be lost. The e2e pins the no-move.
 *
 *  `ResponsiveTable` renders every row twice, as a table row and as a phone
 *  card, one of them hidden, so each copy keeps its own editing state.
 *  Exported for the markup test. */
export function PersonNameCell({
  href,
  name,
  meta,
  canEdit,
  onRename,
}: {
  /** The player's page, with the list it is opened from in its query (`playerHref`). */
  href: string;
  name: string;
  meta: string;
  canEdit: boolean;
  onRename: (next: string) => Promise<boolean>;
}) {
  const msg = useMsg();
  const [editing, setEditing] = useState(false);
  // A saved rename, shown until the refreshed list brings the new name, so the
  // row does not flash the old one. Dropped as soon as `name` moves.
  const [saved, setSaved] = useState<string | null>(null);
  const [seen, setSeen] = useState(name);
  if (seen !== name) {
    setSeen(name);
    setSaved(null);
  }
  const shown = saved ?? name;
  // A keyboard user who pressed Enter or Escape gets focus back on the ✎,
  // rather than dropped onto the page body.
  const pencil = useRef<HTMLButtonElement>(null);
  const refocus = useRef(false);
  useEffect(() => {
    if (editing || !refocus.current) return;
    refocus.current = false;
    pencil.current?.focus();
  }, [editing]);

  const open = canEdit && editing;
  return (
    <span className="relative block min-w-0 flex-1">
      {/* `invisible` while the field is open: out of sight and out of the
          accessibility tree, but still holding the row's height and the
          column's width. The field is positioned over them and takes no
          layout of its own. */}
      <span className={`block min-w-0${open ? " invisible" : ""}`}>
        <span className="flex min-w-0 items-center gap-1">
          {/* 44px to tap, the name line of layout: the ✎'s negative margin, for the same reason. */}
          <Link href={href} className="-my-3 flex min-h-11 min-w-11 items-center rounded-md text-sm font-medium text-slate-800 hover:text-purple-700 hover:underline">
            <span className="block truncate">{shown}</span>
          </Link>
          {canEdit && (
            <button
              ref={pencil}
              type="button"
              aria-label={msg("persons.rename", { name: shown })}
              title={msg("persons.rename", { name: shown })}
              onClick={() => setEditing(true)}
              // 44px to tap, 20px of layout: the negative margin keeps the
              // row as tall as the name line. slate-500, not 400: the glyph is
              // the control's only mark, and 400 on white is 2.56:1, under
              // the 3:1 a control needs (WCAG 1.4.11).
              className="-my-3 inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-md text-slate-500 transition hover:bg-slate-100 hover:text-slate-700"
            >
              <span aria-hidden="true">✎</span>
            </button>
          )}
        </span>
        <span className="block text-xs text-slate-400">{meta}</span>
      </span>
      {open && (
        <PersonNameInput
          name={shown}
          onSave={async (next) => {
            if (await onRename(next)) setSaved(next);
          }}
          onClose={(byKey) => {
            refocus.current = byKey;
            setEditing(false);
          }}
        />
      )}
    </span>
  );
}

/** The field the ✎ opens: seeded with the player's current name, focused with
 *  the name selected, so typing replaces it. Blur or Enter saves a real change;
 *  an emptied or unchanged name saves nothing and the name comes back
 *  (`nameFieldCommit`); Escape abandons the edit. It stays open, read-only,
 *  while its save is out, so the row does not move under the organiser's next
 *  click. Exported for the markup test. */
export function PersonNameInput({
  name,
  onSave,
  onClose,
}: {
  name: string;
  onSave: (next: string) => Promise<void>;
  /** The edit is over. `byKey`: it ended on Enter or Escape, not a click away. */
  onClose: (byKey: boolean) => void;
}) {
  const msg = useMsg();
  const [saving, setSaving] = useState(false);
  const byKey = useRef(false);
  return (
    <input
      type="text"
      autoFocus
      defaultValue={name}
      maxLength={PERSON_NAME_MAX}
      autoComplete="off"
      aria-label={msg("persons.rename.label")}
      readOnly={saving}
      aria-busy={saving}
      onFocus={(e) => e.currentTarget.select()}
      onBlur={async (e) => {
        const next = nameFieldCommit(e.currentTarget.value, name);
        if (next !== null) {
          setSaving(true);
          try {
            await onSave(next);
          } finally {
            setSaving(false);
          }
        }
        onClose(byKey.current);
      }}
      onKeyDown={(e) => {
        const { isComposing, keyCode } = e.nativeEvent;
        const cancel = nameFieldEscapeCancels(e.key, isComposing, keyCode);
        if (!cancel && !nameFieldEnterCommits(e.key, isComposing, keyCode)) return;
        // Focus goes back to the ✎ as the field closes, and without this the
        // SAME Enter's keypress lands on it and opens the field again.
        e.preventDefault();
        byKey.current = true;
        if (cancel) e.currentTarget.value = name;
        e.currentTarget.blur();
      }}
      // Laid over the two lines it replaces (`PersonNameCell`), centred on
      // them, and out of the flow: the row and the column size exactly as
      // they do idle. 44px tall to touch.
      className="input absolute inset-x-0 top-1/2 h-11 w-full min-w-0 -translate-y-1/2 text-sm"
      data-testid="person-name-field"
    />
  );
}
