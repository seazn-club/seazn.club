"use client";

// The Players list: find a player, open their page, add one, invite one who has no login. Everything else about a player (details, consent,
// account, merging) is on their own page.
//
// `persons` is ONE page of the list, picked by the address (lib/players-list.ts).
import { useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { apiV1, ApiV1Error } from "@/lib/client-v1";
import { Avatar } from "@/components/avatar";
import { useLocaleOrDefault, useMsg, useMsgPlural } from "@/components/i18n/dict-provider";
import Link from "@/components/ui/console-link";
import { ClaimInviteDialog } from "@/components/v2/invite-claim";
import { ListHeader } from "@/components/v2/list-header";
import { ListPager, usePageTurn } from "@/components/v2/list-pager";
import { NewPlayerDialog, type NewPlayerNote } from "@/components/v2/new-player-dialog";
import { uploadPersonPhoto, type PersonDraft } from "@/components/v2/person-form";
import { PlayersFilterBar } from "@/components/v2/players-filter-bar";
import { DuplicatesBar, DuplicatesLink, PlayerRecord, useLastAnswer } from "@/components/v2/waiting-duplicates";
import { mergeHref } from "@/lib/merge-address";
import { recordLine } from "@/lib/person-words";
import { playerHref, playersHref, type PlayersQuery } from "@/lib/players-list";

interface Person {
  id: string;
  full_name: string;
  dob: string | null;
  gender: string | null;
  photo_path: string | null;
  user_id: string | null;
  claim_pending?: boolean;
  /** The teams they are in, and the clubs of those. */
  clubs: string[];
  teams: string[];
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

/** Under `md` there are no columns: the player with their account beside them, then their club and teams on a line of their own, under the
 *  name. One copy of every row at every width. */
const ROW = "max-md:grid max-md:grid-cols-[minmax(0,1fr)_auto] max-md:items-center max-md:gap-x-3 max-md:px-3 max-md:py-2.5";
const CELL = "max-md:block max-md:min-w-0 max-md:p-0";

/** The link that a row's name is. */
const nameId = (personId: string) => `player-${personId}`;

function PlayerRow({
  person: p,
  inPairs,
  href,
  storageBase,
  onInvite,
}: {
  person: Person;
  inPairs: Promise<string[]>;
  href: string;
  storageBase: string;
  /** Absent for a viewer. */
  onInvite?: () => void;
}) {
  const msg = useMsg();
  const plural = useMsgPlural();
  const locale = useLocaleOrDefault();
  const clubs = p.clubs.join(", ");
  const rest = p.teams.length - 2;
  const teams = rest > 0 ? plural("persons.teams.more", rest, { names: p.teams.slice(0, 2).join(", "), count: rest }) : p.teams.join(", ");
  const [account, look] = p.user_id
    ? (["linked", "bg-emerald-100 text-emerald-700"] as const)
    : p.claim_pending
      ? (["invited", "bg-amber-100 text-amber-800"] as const)
      : (["none", "bg-slate-100 text-slate-600"] as const);
  return (
    <tr className={ROW}>
      <td className={CELL}>
        <span className="flex min-w-0 items-center gap-2.5">
          <span aria-hidden="true" className="shrink-0">
            <Avatar name={p.full_name} src={p.photo_path && `${storageBase}/${p.photo_path}`} size={32} />
          </span>
          <span className="block min-w-0 flex-1">
            {/* 44px to press on a 20px line; the margin takes the padding back, so the row is as tall as its two lines. `relative`: over the
                record below, not under it. More of it below than above: the row can be the first of the card, which cuts off what is higher. */}
            <Link
              id={nameId(p.id)}
              href={href}
              className="relative -mb-3.5 -mt-2.5 flex min-h-11 w-fit min-w-11 max-w-full rounded-md pb-3.5 pt-2.5 text-sm font-medium text-slate-800 hover:text-purple-700 hover:underline"
            >
              <span className="block truncate">{p.full_name}</span>
            </Link>
            <span className="block text-xs tabular-nums text-slate-500">
              <PlayerRecord inPairs={inPairs} personId={p.id} record={recordLine(p, locale, msg)} />
            </span>
          </span>
        </span>
      </td>
      <td
        className={`[overflow-wrap:anywhere] ${
          clubs || teams ? `${CELL} max-md:col-span-2 max-md:row-start-2 max-md:pl-[2.625rem] max-md:pt-1 max-md:text-xs max-md:text-slate-500` : "max-md:hidden"
        }`}
      >
        {clubs}
        {clubs && teams && <span className="md:hidden"> · </span>}
        {teams && <span className="md:block md:text-xs md:text-slate-500">{teams}</span>}
        {!clubs && !teams && "—"}
      </td>
      <td className={`${CELL} max-md:col-start-2 max-md:row-start-1`}>
        {/* `shrink-0`: beside a long name on a phone the name gives way, not this. */}
        {account === "none" && onInvite ? (
          <button
            type="button"
            onClick={onInvite}
            aria-label={msg("officials.list.invite.title", { name: p.full_name })}
            className="btn btn-ghost min-h-11 shrink-0 whitespace-nowrap"
          >
            {msg("officials.invite")}
          </button>
        ) : (
          <span className={`badge shrink-0 whitespace-nowrap normal-case ${look}`}>{msg(`persons.account.${account}`)}</span>
        )}
      </td>
    </tr>
  );
}

export function PersonsPanel({
  persons,
  inPairs,
  storageBase,
  canEdit,
  list,
}: {
  persons: Person[];
  /** Who of `persons` may be on the list twice. Not waited for: the list is there first. */
  inPairs: Promise<string[]>;
  storageBase: string;
  canEdit: boolean;
  list: PlayersListPosition;
}) {
  const msg = useMsg();
  const plural = useMsgPlural();
  const locale = useLocaleOrDefault();
  const router = useRouter();
  const [adding, setAdding] = useState(false);
  const [creating, setCreating] = useState(false);
  /** The state answers a render later: this stops a second press, and a close, while the player is on the way. */
  const createInFlight = useRef(false);
  const [refusal, setRefusal] = useState<NewPlayerNote | null>(null);
  /** Who was just added. The list is in name order, one page of it, so they are often not in front of the organiser. */
  const [added, setAdded] = useState<{ id: string; name: string; photoFailed: boolean } | null>(null);
  /** Who is being invited. Kept here and not in their row, whose button goes once the invite is out: its answer is still being read. */
  const [inviting, setInviting] = useState<Person | null>(null);

  const lastInPairs = useLastAnswer(inPairs);
  const { orgSlug, query, total, pages, clubs } = list;
  const picky = query.club !== "" || query.added;
  const narrowed = picky || query.q !== "";
  const { listTop, onPaged } = usePageTurn(persons, playersHref(orgSlug, query));
  const duplicates = mergeHref(orgSlug, {}, { list: "players", state: query });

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
      <ListHeader
        title={msg("directory.tab.players")}
        count={plural("persons.count", total, { count: total.toLocaleString(locale) })}
        // Importing takes the same rights as adding.
        actions={
          canEdit
            ? [
                { label: msg("directory.import"), href: "/import" },
                { label: msg("persons.form.add"), testId: "add-player-open", onSelect: openAdd },
              ]
            : []
        }
      />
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
      {inviting && (
        <ClaimInviteDialog
          personId={inviting.id}
          personName={inviting.full_name}
          onClose={() => setInviting(null)}
          invitedFocusId={nameId(inviting.id)}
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

      <DuplicatesBar href={duplicates} />

      {/* Nobody at all: there is nothing to search. */}
      {(total > 0 || narrowed) && <PlayersFilterBar orgSlug={orgSlug} query={query} clubs={clubs} />}

      {/* `scroll-mt`: clear of the sticky top bar. */}
      <section ref={listTop} className="card scroll-mt-20 overflow-hidden">
        {persons.length > 0 ? (
          <table aria-label={msg("persons.tableLabel")} className="table max-md:block md:table-fixed">
            <thead className="max-md:hidden">
              <tr>
                <th className="w-[45%]">{msg("persons.col.player")}</th>
                <th>{msg("persons.col.clubTeams")}</th>
                <th className="w-36">{msg("persons.col.account")}</th>
              </tr>
            </thead>
            <tbody className="max-md:block">
              {persons.map((p) => (
                <PlayerRow
                  key={p.id}
                  person={p}
                  inPairs={lastInPairs}
                  href={playerHref(orgSlug, p.id, query)}
                  storageBase={storageBase}
                  onInvite={canEdit ? () => setInviting(p) : undefined}
                />
              ))}
            </tbody>
          </table>
        ) : narrowed ? (
          <div className="flex flex-col items-center gap-3 px-4 py-8 text-center" data-testid="players-no-match">
            <p className="max-w-full break-words text-sm font-medium text-slate-700">
              {query.q === "" ? msg("persons.noMatch.filters") : msg(picky ? "persons.noMatch.both" : "persons.noMatch.search", { q: query.q })}
            </p>
            <div className="flex flex-wrap justify-center gap-2">
              {query.q !== "" && (
                <Link href={playersHref(orgSlug, { ...query, q: "", page: 1 })} scroll={false} className="btn btn-ghost min-h-11">
                  {msg("persons.clearSearch")}
                </Link>
              )}
              {picky && (
                <Link href={playersHref(orgSlug, { ...query, club: "", added: false, page: 1 })} scroll={false} className="btn btn-ghost min-h-11">
                  {msg("persons.clearFilters")}
                </Link>
              )}
            </div>
          </div>
        ) : (
          <div className="space-y-2 px-4 py-6 text-center text-sm">
            <p className="text-slate-500">{msg("persons.empty")}</p>
            <p className="mx-auto max-w-xl text-slate-500">{msg("directory.players.desc")}</p>
          </div>
        )}
        <ListPager
          label={msg("persons.pager.label")}
          page={query.page}
          per={query.per}
          total={total}
          pages={pages}
          hrefOf={(page, per) => playersHref(orgSlug, { ...query, page, per })}
          onPaged={onPaged}
        />
      </section>
      <DuplicatesLink href={duplicates} />
    </div>
  );
}
