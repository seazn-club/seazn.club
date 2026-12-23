"use client";

// The Clubs & Teams list: find a club or a team and open its page, add either one in a pop-up.
//
// `clubs` or `teams` is ONE page of the list, picked by the address (lib/clubs-list.ts); the other one is empty.
import { useState, type FormEvent, type ReactNode } from "react";
import { useRouter } from "next/navigation";
import { apiV1 } from "@/lib/client-v1";
import { UpgradeGate } from "@/components/upgrade-gate";
import type { ViewerPlan } from "@/lib/viewer-plan";
import { Modal } from "@/components/modal";
import { useLocaleOrDefault, useMsg, useMsgPlural } from "@/components/i18n/dict-provider";
import Link from "@/components/ui/console-link";
import { ClubsFilterBar } from "@/components/v2/clubs-filter-bar";
import { useClubWrite } from "@/components/v2/club-hub/use-club-write";
import { ListHeader } from "@/components/v2/list-header";
import { ListPager, usePageTurn } from "@/components/v2/list-pager";
import { initialsOf } from "@/lib/account-menu";
import { clubsHref, type ClubsQuery } from "@/lib/clubs-list";
import { routes } from "@/lib/routes";
import type { ClubsAndTeamsTotals } from "@/server/usecases/clubs-teams-list";

export interface ClubListItem {
  id: string;
  name: string;
  short_name: string | null;
  logo_path: string | null;
  team_count: number;
  /** The players in its teams, each once. */
  member_count: number;
  contact: string | null;
}
export interface TeamListItem {
  id: string;
  name: string;
  short_name: string | null;
  club: { id: string; name: string } | null;
  logo_path: string | null;
  squad_count: number;
}

/** Where the rows sit in the whole list. */
export interface ClubsListPosition {
  orgSlug: string;
  /** The list and the search in force, and the page on screen (inside 1..`pages`). */
  query: ClubsQuery;
  /** Everything that matches, on every page. */
  total: number;
  pages: number;
  /** Everything the organisation has, whatever is searched for. */
  totals: ClubsAndTeamsTotals;
}

/** Under `md` there are no columns: a row is its name with the rest on the lines below. One copy of every row at every width. */
const ROW = "max-md:block max-md:px-3 max-md:py-2.5";
const CELL = "max-md:block max-md:p-0 [overflow-wrap:anywhere]";
/** Under the name: past the badge (32px) and its gap (10px). */
const UNDER_NAME = `${CELL} max-md:pl-[2.625rem]`;

/** 44px to press on a 20px line, of which the margin takes back what is past the text. No link reaches out of its own row, whatever the name
 *  takes: the next row's would lie over it. In a column that is 6px above and below, inside the cell's 8px. */
const LINK = "flex min-h-11 w-fit min-w-11 max-w-full hover:text-purple-700 hover:underline md:-my-1.5 md:items-center md:py-1.5";
const NAME = `${LINK} font-medium text-slate-800`;
/** On a phone: up to the row's edge, and (`relative`) over the line below. */
const CLUB_NAME = `${NAME} max-md:relative max-md:-mb-3.5 max-md:-mt-2.5 max-md:pb-3.5 max-md:pt-2.5`;
/** On a phone the club is a link too, 8px under the name. The name's 44px end where the club's text starts, and the club's go on from there,
 *  over the number of players. */
const TEAM_NAME = `${NAME} max-md:-mb-0.5 max-md:-mt-2.5 max-md:items-end max-md:pb-2 max-md:pt-2.5`;
const CLUB_OF_TEAM = `${LINK} text-slate-700 max-md:relative max-md:-mb-6 max-md:pb-6`;

/** A club's or a team's badge, or its initials. */
function Crest({ src, name }: { src: string | null; name: string }) {
  if (src) {
    // eslint-disable-next-line @next/next/no-img-element
    return <img src={src} alt="" aria-hidden className="h-8 w-8 shrink-0 rounded-md object-contain" />;
  }
  return (
    <span aria-hidden className="grid h-8 w-8 shrink-0 place-items-center rounded-md bg-slate-100 text-xs font-semibold text-slate-600">
      {initialsOf(name)}
    </span>
  );
}

/** `columns`: each heading with its width, so that turning a page does not move them. */
function RowsTable({ label, columns, children }: { label: string; columns: [header: string, width: string][]; children: ReactNode }) {
  return (
    <table aria-label={label} className="table max-md:block md:table-fixed">
      <thead className="max-md:hidden">
        <tr>
          {columns.map(([header, width]) => (
            <th key={header} className={width}>
              {header}
            </th>
          ))}
        </tr>
      </thead>
      <tbody className="max-md:block">{children}</tbody>
    </table>
  );
}

export function ClubsTeamsList({
  clubs,
  teams,
  joinable,
  storageBase,
  canEdit,
  viewerPlan,
  list,
}: {
  clubs: ClubListItem[];
  teams: TeamListItem[];
  /** Every club a team without one can be put in. */
  joinable: { id: string; name: string }[];
  storageBase: string;
  canEdit: boolean;
  viewerPlan: ViewerPlan;
  list: ClubsListPosition;
}) {
  const msg = useMsg();
  const plural = useMsgPlural();
  const locale = useLocaleOrDefault();
  const router = useRouter();
  const { busy, error, paywall, run, clear } = useClubWrite();
  /** Which pop-up is open. */
  const [creating, setCreating] = useState<"club" | "team" | null>(null);
  const [draft, setDraft] = useState("");
  /** The team just added. It is often not in front of the organiser: not in a list of clubs, and not on this page of a list of teams. */
  const [added, setAdded] = useState<{ id: string; name: string } | null>(null);

  const { orgSlug, query, total, pages, totals } = list;
  const nothingYet = totals.clubs + totals.teams === 0;
  const ofClubs = query.show === "clubs";
  const { listTop, onPaged } = usePageTurn(ofClubs ? clubs : teams, clubsHref(orgSlug, query));

  function startCreate(kind: "club" | "team") {
    setCreating(kind);
    setDraft("");
    clear();
    setAdded(null);
  }

  /** Not while it is on its way: whether it was added would never be said. */
  function closeCreate() {
    if (busy) return;
    setCreating(null);
    clear();
  }

  /** Puts a team that is in no club into one. The team's page takes it out again. */
  const joinClub = (teamId: string, clubId: string) =>
    run(async () => {
      await apiV1(`/api/v1/teams/${teamId}`, { method: "PATCH", json: { club_id: clubId } });
      // The line about it says that it is in no club.
      setAdded((team) => (team?.id === teamId ? null : team));
      router.refresh();
    });

  async function submitCreate(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const name = draft.trim();
    if (!name || !creating) return;
    let id = "";
    const made = await run(async () => {
      const json = { name };
      ({ id } =
        creating === "club"
          ? await apiV1<{ id: string }>("/api/v1/clubs", { method: "POST", json })
          : await apiV1<{ id: string }>("/api/v1/teams", { method: "POST", json }));
    });
    if (!made) return;
    // Only now: the pop-up gives the focus back to the button that opened it, which is off while something is on its way.
    setCreating(null);
    if (creating === "club") {
      // A new club goes straight to its page, where badge, contacts and teams live.
      router.push(routes.directoryClub(orgSlug, id));
    } else {
      setAdded({ id, name });
      router.refresh();
    }
  }

  const crestOf = (row: { logo_path: string | null }) => row.logo_path && `${storageBase}/${row.logo_path}`;
  const numberOf = (of: "clubs" | "teams", n: number) => plural(`clubs.list.count.${of}`, n, { count: n.toLocaleString(locale) });
  const refusal = (
    <>
      {paywall && <UpgradeGate feature={paywall} viewerPlan={viewerPlan} />}
      {error && <p role="alert" className="rounded-md bg-red-50 px-3 py-2 text-sm text-red-600">{error}</p>}
    </>
  );
  const promptKey = creating === "club" ? "clubs.list.newClubPrompt" : "clubs.list.newTeamPrompt";

  return (
    <div className="space-y-4">
      <ListHeader
        title={msg("directory.tab.clubs")}
        // Read out when it changes, so while there is a search it is what the search found.
        count={
          query.q === ""
            ? msg("clubs.list.totals", { clubs: numberOf("clubs", totals.clubs), teams: numberOf("teams", totals.teams) })
            : numberOf(ofClubs ? "clubs" : "teams", total)
        }
        // Importing takes the same rights as adding.
        actions={
          canEdit
            ? [
                { label: msg("directory.import"), href: "/import" },
                { label: msg("clubs.list.newTeam"), testId: "new-team-open", disabled: busy, onSelect: () => startCreate("team") },
                { label: msg("clubs.list.newClub"), testId: "new-club-open", disabled: busy, onSelect: () => startCreate("club") },
              ]
            : []
        }
      />

      {!creating && refusal}
      {added && (
        <p
          role="status"
          data-testid="team-added"
          className="flex flex-wrap items-center gap-x-3 rounded-md bg-emerald-50 px-3 text-sm text-emerald-800"
        >
          <span className="min-w-0 py-2 [overflow-wrap:anywhere]">{msg("clubs.list.teamAdded", { name: added.name })}</span>
          <Link
            href={clubsHref(orgSlug, { show: "teams", q: added.name })}
            scroll={false}
            className="inline-flex min-h-11 items-center font-medium underline underline-offset-2"
          >
            {msg("clubs.list.teamAdded.open")}
          </Link>
        </p>
      )}

      {/* Nothing at all: there is nothing to choose from or to search. */}
      {!nothingYet && <ClubsFilterBar orgSlug={orgSlug} query={query} totals={totals} />}

      {/* `scroll-mt`: clear of the sticky top bar. */}
      <section ref={listTop} className="card scroll-mt-20 overflow-hidden">
        {total === 0 ? (
          <div className="flex flex-col items-center gap-3 px-4 py-8 text-center" data-testid="clubs-none">
            <p className="max-w-full break-words text-sm text-slate-500">
              {query.q !== ""
                ? msg(`clubs.list.noMatch.${query.show}`, { q: query.q })
                : msg(nothingYet ? "clubs.list.invite" : `clubs.list.empty.${query.show}`)}
            </p>
            {query.q !== "" && (
              <Link href={clubsHref(orgSlug, { ...query, q: "", page: 1 })} scroll={false} className="btn btn-ghost min-h-11">
                {msg("persons.clearSearch")}
              </Link>
            )}
            {/* No clubs, and still not an empty organisation: it has teams. */}
            {ofClubs && query.q === "" && !nothingYet && (
              <Link href={clubsHref(orgSlug, { show: "teams", per: query.per })} scroll={false} className="btn btn-ghost min-h-11">
                {msg("clubs.list.empty.clubs.teams")}
              </Link>
            )}
          </div>
        ) : ofClubs ? (
          <RowsTable
            label={msg("clubs.list.show.clubs")}
            columns={[
              [msg("clubs.col.club"), ""],
              [msg("clubs.form.short"), "w-32"],
              [msg("clubs.list.col.teams"), "w-24"],
              [msg("clubs.hub.tab.members"), "w-24"],
              [msg("clubs.list.col.contact"), "w-1/4"],
            ]}
          >
            {clubs.map((club) => (
              <tr key={club.id} className={ROW}>
                <td className={CELL}>
                  <span className="flex min-w-0 items-center gap-2.5">
                    <Crest src={crestOf(club)} name={club.name} />
                    <span className="block min-w-0 flex-1">
                      <Link href={routes.directoryClub(orgSlug, club.id)} className={CLUB_NAME}>
                        <span className="min-w-0">{club.name}</span>
                      </Link>
                      <span className="block text-xs tabular-nums text-slate-500 md:hidden">
                        {numberOf("teams", club.team_count)}
                        {club.contact && ` · ${club.contact}`}
                      </span>
                    </span>
                  </span>
                </td>
                <td className="[overflow-wrap:anywhere] max-md:hidden">{club.short_name ?? "—"}</td>
                <td className="tabular-nums max-md:hidden">{club.team_count.toLocaleString(locale)}</td>
                <td className="tabular-nums max-md:hidden">{club.member_count.toLocaleString(locale)}</td>
                <td className="[overflow-wrap:anywhere] max-md:hidden">{club.contact ?? "—"}</td>
              </tr>
            ))}
          </RowsTable>
        ) : (
          <RowsTable
            label={msg(`clubs.list.show.${query.show}`)}
            columns={[
              [msg("clubs.list.col.team"), "w-5/12"],
              [msg("clubs.col.club"), "w-5/12"],
              [msg("clubs.list.col.players"), "w-1/6"],
            ]}
          >
            {teams.map((team) => (
              <tr key={team.id} className={ROW}>
                <td className={CELL}>
                  <span className="flex min-w-0 items-center gap-2.5">
                    <Crest src={crestOf(team)} name={team.name} />
                    <Link href={routes.directoryTeam(orgSlug, team.id)} className={TEAM_NAME}>
                      <span className="min-w-0">
                        {team.name}
                        {team.short_name && <span className="text-xs font-normal text-slate-500"> ({team.short_name})</span>}
                      </span>
                    </Link>
                  </span>
                </td>
                <td className={`${UNDER_NAME} max-md:pb-2 max-md:pt-0.5`}>
                  {team.club ? (
                    <Link
                      href={routes.directoryClub(orgSlug, team.club.id, "teams")}
                      className={CLUB_OF_TEAM}
                    >
                      {team.club.name}
                    </Link>
                  ) : (
                    <span className="flex flex-wrap items-center gap-2">
                      <span className="rounded-full bg-slate-100 px-2 py-0.5 text-xs text-slate-600">{msg("clubs.list.standalone")}</span>
                      {canEdit && joinable.length > 0 && (
                        <select
                          className="select min-h-11 w-auto max-w-full text-sm"
                          aria-label={msg("clubs.list.addToClubAria", { name: team.name })}
                          value=""
                          disabled={busy}
                          onChange={(e) => {
                            if (e.target.value) void joinClub(team.id, e.target.value);
                          }}
                        >
                          <option value="">{msg("clubs.list.addToClub")}</option>
                          {joinable.map((club) => (
                            <option key={club.id} value={club.id}>
                              {club.name}
                            </option>
                          ))}
                        </select>
                      )}
                    </span>
                  )}
                </td>
                <td className={UNDER_NAME}>
                  {/* Under its heading, a number; on a phone, where there is no heading, the number in words. */}
                  <span className="tabular-nums max-md:hidden">{team.squad_count.toLocaleString(locale)}</span>
                  <span className="block text-xs text-slate-500 md:hidden">{plural("persons.count", team.squad_count, { count: team.squad_count.toLocaleString(locale) })}</span>
                </td>
              </tr>
            ))}
          </RowsTable>
        )}
        <ListPager
          label={msg(`clubs.list.pager.${ofClubs ? "clubs" : "teams"}`)}
          page={query.page}
          per={query.per}
          total={total}
          pages={pages}
          hrefOf={(page, per) => clubsHref(orgSlug, { ...query, page, per })}
          onPaged={onPaged}
        />
      </section>

      {creating && (
        <Modal
          title={msg(creating === "club" ? "clubs.list.newClub" : "clubs.list.newTeam")}
          closeLabel={msg("persons.page.close")}
          closeSize="lg"
          onClose={closeCreate}
        >
          <div className="space-y-4">
            {creating === "club" && <p>{msg("directory.clubs.desc")}</p>}
            {refusal}
            <form className="space-y-4" onSubmit={submitCreate}>
              <label className="flex flex-col gap-1">
                {msg(promptKey)}
                <input className="input min-h-11 w-full" value={draft} onChange={(e) => setDraft(e.target.value)} autoFocus required />
              </label>
              <div className="flex flex-wrap justify-end gap-2">
                <button type="button" className="btn btn-ghost min-h-11" disabled={busy} onClick={closeCreate}>
                  {msg("clubs.list.cancel")}
                </button>
                <button type="submit" className="btn btn-primary min-h-11" disabled={busy || !draft.trim()}>
                  {msg("clubs.list.create")}
                </button>
              </div>
            </form>
          </div>
        </Modal>
      )}
    </div>
  );
}
