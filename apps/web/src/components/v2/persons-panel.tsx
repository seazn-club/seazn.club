"use client";

// The Players list: find a player, open their page, add one. Everything else about a player (details, consent, account, merging) is on
// their own page.
//
// `persons` is ONE page of the list, picked by the address (lib/players-list.ts).
import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { apiV1, ApiV1Error } from "@/lib/client-v1";
import { useMsg } from "@/components/i18n/dict-provider";
import Link from "@/components/ui/console-link";
import { NewPlayerDialog, type NewPlayerNote } from "@/components/v2/new-player-dialog";
import { uploadPersonPhoto, type PersonDraft } from "@/components/v2/person-form";
import { PlayersFilterBar } from "@/components/v2/players-filter-bar";
import { PlayersPager } from "@/components/v2/players-pager";
import { recordLine } from "@/lib/person-words";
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
  external_ref: string | null;
  photo_path: string | null;
  user_id: string | null;
  claim_pending?: boolean;
  /** The clubs whose teams they are in. */
  clubs: string[];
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
  const [adding, setAdding] = useState(false);
  const [creating, setCreating] = useState(false);
  /** The state answers a render later: this stops a second press, and a close, while the player is on the way. */
  const createInFlight = useRef(false);
  const [refusal, setRefusal] = useState<NewPlayerNote | null>(null);
  /** Who was just added. The list is in name order, one page of it, so they are often not in front of the organiser. */
  const [added, setAdded] = useState<{ id: string; name: string; photoFailed: boolean } | null>(null);

  const { orgSlug, query, total, pages, clubs } = list;
  const picky = query.club !== "" || query.added;
  const narrowed = picky || query.q !== "";
  const address = playersHref(orgSlug, query);

  // A page turned from the pager starts at its first player. Only the pager does this: Back keeps the browser's own scroll position.
  // `persons` changes with every answer, so a turn that something newer overtook is forgotten with the answer to that.
  const listTop = useRef<HTMLElement>(null);
  const turningTo = useRef<string | null>(null);
  useEffect(() => {
    const landed = turningTo.current === address;
    turningTo.current = null;
    if (landed) listTop.current?.scrollIntoView({ block: "start" });
  }, [persons, address]);

  function openAdd() {
    setAdded(null);
    setRefusal(null);
    setAdding(true);
  }

  async function addPlayer(draft: PersonDraft, photo: File | null) {
    if (createInFlight.current) return;
    createInFlight.current = true;
    setCreating(true);
    setRefusal(null);
    try {
      const person = await apiV1<{ id: string; full_name: string }>("/api/v1/persons", { method: "POST", json: draft });
      // The player exists from here, so a photo that fails is said, not retried as a second player.
      let photoFailed = false;
      if (photo) await uploadPersonPhoto(person.id, photo).catch(() => (photoFailed = true));
      setAdded({ id: person.id, name: person.full_name, photoFailed });
      setAdding(false);
      router.refresh();
    } catch (err) {
      // Everything typed is still in the pop-up.
      setRefusal({ tone: "error", text: err instanceof ApiV1Error ? err.message : msg("entrants.add.newPlayer.failed") });
    } finally {
      createInFlight.current = false;
      setCreating(false);
    }
  }

  return (
    <div className="space-y-4">
      {canEdit && (
        <button type="button" data-testid="add-player-open" onClick={openAdd} className="btn btn-primary min-h-11">
          {msg("persons.form.add")}
        </button>
      )}
      {adding && (
        <NewPlayerDialog
          busy={creating}
          note={refusal}
          onCreate={addPlayer}
          onClose={() => {
            if (!createInFlight.current) setAdding(false);
          }}
        />
      )}
      {added && (
        <p
          role="status"
          data-testid="player-added"
          className={`flex flex-wrap items-center gap-x-3 rounded-md px-3 text-sm ${
            added.photoFailed ? "bg-amber-50 text-amber-900" : "bg-emerald-50 text-emerald-800"
          }`}
        >
          <span className="min-w-0 py-2 [overflow-wrap:anywhere]">
            {msg(added.photoFailed ? "persons.added.photoFailed" : "persons.added", { name: added.name })}
          </span>
          <Link href={playerHref(orgSlug, added.id, query)} className="inline-flex min-h-11 items-center font-medium underline underline-offset-2">
            {msg("persons.added.open")}
          </Link>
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
            <span className="block min-w-0 flex-1">
              {/* 44px to press, the name line of layout: the negative margin keeps the row as tall as its two lines. */}
              <Link
                href={playerHref(orgSlug, p.id, query)}
                className="-my-3 flex min-h-11 w-fit min-w-11 max-w-full items-center rounded-md text-sm font-medium text-slate-800 hover:text-purple-700 hover:underline"
              >
                <span className="block truncate">{p.full_name}</span>
              </Link>
              <span className="block text-xs tabular-nums text-slate-500">{recordLine(p, msg) || "—"}</span>
            </span>
          </span>
        );

        const accountChip = (p: Person) =>
          p.user_id ? (
            <span className="badge bg-emerald-100 text-emerald-700">{msg("claim.claimed")}</span>
          ) : p.claim_pending ? (
            <span className="badge bg-amber-100 text-amber-700">{msg("claim.invited")}</span>
          ) : (
            <span className="text-xs text-slate-500">—</span>
          );

        const columns: ResponsiveColumn<Person>[] = [
          { key: "player", header: msg("persons.col.player"), render: identity },
          {
            key: "club",
            header: msg("persons.col.club"),
            render: (p) => <span className="text-sm text-slate-600 [overflow-wrap:anywhere]">{p.clubs.join(", ") || "—"}</span>,
          },
          { key: "account", header: msg("persons.col.account"), render: accountChip },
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
                <div className="space-y-1.5">
                  <div className="flex items-start justify-between gap-2">
                    {identity(p)}
                    {accountChip(p)}
                  </div>
                  {p.clubs.length > 0 && <p className="text-sm text-slate-600 [overflow-wrap:anywhere]">{p.clubs.join(", ")}</p>}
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
    </div>
  );
}
