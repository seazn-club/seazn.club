"use client";

// The Clubs & Teams list: find a club and open its page, find a team and open its squad here, add either one. Create runs through an in-app
// inline form (never window.prompt): a native dialog is unstylable, unlocalisable and inconsistent with the rest of the console.
//
// `clubs` or `teams` is ONE page of the list, picked by the address (lib/clubs-list.ts); the other one is empty.
import { Fragment, useState, type FormEvent, type ReactNode } from "react";
import { useRouter } from "next/navigation";
import { ChevronDown } from "lucide-react";
import { apiV1, ApiV1Error } from "@/lib/client-v1";
import { UpgradeGate } from "@/components/upgrade-gate";
import type { ViewerPlan } from "@/lib/viewer-plan";
import { useLocaleOrDefault, useMsg, useMsgPlural } from "@/components/i18n/dict-provider";
import Link from "@/components/ui/console-link";
import { TeamSquadPanel } from "@/components/v2/club-hub/team-squad-editor";
import { ClubsFilterBar } from "@/components/v2/clubs-filter-bar";
import { ListPager, usePageTurn } from "@/components/v2/list-pager";
import { clubsHref, type ClubsQuery } from "@/lib/clubs-list";

export interface ClubListItem {
  id: string;
  name: string;
  short_name: string | null;
  logo_path: string | null;
  team_count: number;
  primary_contact: string | null;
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
  /** The organisation has no club and no team at all. */
  nothingYet: boolean;
}

/** Under `sm` there are no columns: a row is its name with the rest on the line below. One copy of every row at every width. */
const ROW = "max-sm:flex max-sm:flex-wrap max-sm:items-center max-sm:gap-x-3 max-sm:px-3 max-sm:pb-3 max-sm:pt-1";
const FIRST = "max-sm:block max-sm:w-full max-sm:p-0 [overflow-wrap:anywhere]";
const CELL = "max-sm:block max-sm:min-w-0 max-sm:p-0 [overflow-wrap:anywhere]";
const NAME = "flex min-h-11 w-fit max-w-full items-center gap-2 text-left font-medium text-slate-800 hover:text-purple-700 hover:underline";

// Monogram fallback when a club/team has no badge — a small kit-coloured chip
// keeps the list scannable instead of a blank square.
function Crest({ src, name }: { src: string | null; name: string }) {
  if (src) {
    // eslint-disable-next-line @next/next/no-img-element
    return <img src={src} alt="" aria-hidden className="h-6 w-6 shrink-0 rounded object-contain" />;
  }
  return (
    <span
      aria-hidden
      className="inline-flex h-6 w-6 shrink-0 items-center justify-center rounded bg-slate-100 text-[10px] font-semibold text-slate-500"
    >
      {name.slice(0, 1).toUpperCase()}
    </span>
  );
}

/** A number under its column's heading; on a phone, where there is no heading, the number in words. */
function Count({ n, words }: { n: number; words: string }) {
  const locale = useLocaleOrDefault();
  return (
    <>
      <span className="tabular-nums max-sm:hidden">{n.toLocaleString(locale)}</span>
      <span className="text-slate-500 sm:hidden">{words}</span>
    </>
  );
}

/** `columns`: each heading with its width, so that turning a page does not move them. */
function RowsTable({ label, columns, children }: { label: string; columns: [header: string, width: string][]; children: ReactNode }) {
  return (
    <table aria-label={label} className="table max-sm:block sm:table-fixed">
      <thead className="max-sm:hidden">
        <tr>
          {columns.map(([header, width]) => (
            <th key={header} className={width}>
              {header}
            </th>
          ))}
        </tr>
      </thead>
      <tbody className="max-sm:block">{children}</tbody>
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
  const router = useRouter();
  const [error, setError] = useState<string | null>(null);
  const [paywall, setPaywall] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [openTeam, setOpenTeam] = useState<string | null>(null);
  const [creating, setCreating] = useState<"club" | "team" | null>(null);
  const [draft, setDraft] = useState("");
  /** The team just added. It is often not in front of the organiser: not in a list of clubs, and not on this page of a list of teams. */
  const [added, setAdded] = useState<{ id: string; name: string } | null>(null);

  const { orgSlug, query, total, pages, nothingYet } = list;
  const ofClubs = query.show === "clubs";
  const { listTop, onPaged } = usePageTurn(ofClubs ? clubs : teams, clubsHref(orgSlug, query));

  function startCreate(kind: "club" | "team") {
    setCreating((prev) => (prev === kind ? null : kind));
    setDraft("");
    setError(null);
    setPaywall(null);
    setAdded(null);
  }

  /** One write at a time. A plan limit shows the way to a bigger plan, any other refusal the server's own words. */
  async function write(work: () => Promise<void>) {
    setBusy(true);
    setError(null);
    setPaywall(null);
    try {
      await work();
    } catch (err) {
      if (err instanceof ApiV1Error && err.code === "PAYMENT_REQUIRED") setPaywall(String(err.extra.feature_key ?? ""));
      else setError(err instanceof Error ? err.message : msg("officials.failed"));
    } finally {
      setBusy(false);
    }
  }

  /** Puts a team that is in no club into one (the reverse of the club page's Detach). */
  const joinClub = (teamId: string, clubId: string) =>
    write(async () => {
      await apiV1(`/api/v1/teams/${teamId}`, { method: "PATCH", json: { club_id: clubId } });
      // The line about it says that it is in no club.
      setAdded((team) => (team?.id === teamId ? null : team));
      router.refresh();
    });

  async function submitCreate(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const name = draft.trim();
    if (!name || !creating) return;
    await write(async () => {
      if (creating === "club") {
        // A new club goes straight to its page, where badge, contacts and teams live.
        const club = await apiV1<{ id: string }>("/api/v1/clubs", { method: "POST", json: { name } });
        router.push(`/clubs/${club.id}`);
      } else {
        const team = await apiV1<{ id: string }>("/api/v1/teams", { method: "POST", json: { name } });
        setCreating(null);
        setDraft("");
        setAdded({ id: team.id, name });
        router.refresh();
      }
    });
  }

  const nameOf = (row: { name: string; short_name: string | null; logo_path: string | null }) => (
    <>
      <Crest src={row.logo_path ? `${storageBase}/${row.logo_path}` : null} name={row.name} />
      <span className="min-w-0">
        {row.name}
        {row.short_name && <span className="text-xs font-normal text-slate-500"> ({row.short_name})</span>}
      </span>
    </>
  );
  const promptKey = creating === "club" ? "clubs.list.newClubPrompt" : "clubs.list.newTeamPrompt";

  return (
    <div className="space-y-4">
      {canEdit && (
        <div className="flex flex-wrap items-center gap-2">
          {/* The active kind carries btn-primary — the highlight follows the
              open form instead of sitting on New club permanently. */}
          <button
            type="button"
            className={`btn min-h-11 ${creating === "club" ? "btn-primary" : ""}`}
            disabled={busy}
            aria-expanded={creating === "club"}
            onClick={() => startCreate("club")}
          >
            {msg("clubs.list.newClub")}
          </button>
          <button
            type="button"
            className={`btn min-h-11 ${creating === "team" ? "btn-primary" : ""}`}
            disabled={busy}
            aria-expanded={creating === "team"}
            onClick={() => startCreate("team")}
          >
            {msg("clubs.list.newTeam")}
          </button>
          <Link href="/import" className="btn btn-ghost min-h-11">
            {msg("directory.clubs.import")}
          </Link>
        </div>
      )}

      {canEdit && creating && (
        <form className="card flex flex-wrap items-end gap-2 p-3" onSubmit={submitCreate}>
          <label className="flex min-w-0 flex-1 flex-col gap-1 text-sm text-slate-600">
            {msg(promptKey)}
            <input
              className="input min-h-11 w-full"
              value={draft}
              onChange={(e) => setDraft(e.target.value)}
              autoFocus
              required
              aria-label={msg(promptKey)}
            />
          </label>
          <button type="submit" className="btn btn-primary min-h-11" disabled={busy || !draft.trim()}>
            {msg("clubs.list.create")}
          </button>
          <button type="button" className="btn min-h-11" disabled={busy} onClick={() => setCreating(null)}>
            {msg("clubs.list.cancel")}
          </button>
        </form>
      )}

      {paywall && <UpgradeGate feature={paywall} viewerPlan={viewerPlan} />}
      {error && <p className="rounded-md bg-red-50 px-3 py-2 text-sm text-red-600">{error}</p>}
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
      {!nothingYet && <ClubsFilterBar orgSlug={orgSlug} query={query} total={total} />}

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
              [msg("clubs.col.club"), "w-1/2"],
              [msg("clubs.list.col.teams"), "w-1/6"],
              [msg("clubs.list.col.contact"), "w-1/3"],
            ]}
          >
            {clubs.map((club) => (
              <tr key={club.id} className={ROW}>
                <td className={FIRST}>
                  <Link href={`/clubs/${club.id}`} className={NAME}>
                    {nameOf(club)}
                  </Link>
                </td>
                <td className={CELL}>
                  <Count n={club.team_count} words={plural("clubs.list.count.teams", club.team_count)} />
                </td>
                <td className={club.primary_contact ? CELL : "max-sm:hidden"}>{club.primary_contact ?? "—"}</td>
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
            {teams.map((team) => {
              const open = openTeam === team.id;
              return (
                <Fragment key={team.id}>
                  <tr className={ROW}>
                    <td className={FIRST}>
                      <button type="button" className={NAME} aria-expanded={open} onClick={() => setOpenTeam(open ? null : team.id)}>
                        {nameOf(team)}
                        <ChevronDown aria-hidden className={`h-4 w-4 shrink-0 text-slate-500 transition ${open ? "rotate-180" : ""}`} />
                      </button>
                    </td>
                    <td className={CELL}>
                      {team.club ? (
                        <Link
                          href={`/clubs/${team.club.id}?tab=teams`}
                          className="inline-flex min-h-11 min-w-11 items-center text-slate-700 hover:text-purple-700 hover:underline"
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
                    <td className={CELL}>
                      <Count n={team.squad_count} words={plural("persons.count", team.squad_count)} />
                    </td>
                  </tr>
                  {open && (
                    <tr className="border-t-0 max-sm:block max-sm:px-3 max-sm:pb-3">
                      <td colSpan={3} className="max-sm:block max-sm:p-0">
                        <TeamSquadPanel
                          teamId={team.id}
                          canEdit={canEdit}
                          viewerPlan={viewerPlan}
                          // The row above says how many players there are.
                          onSaved={() => router.refresh()}
                        />
                      </td>
                    </tr>
                  )}
                </Fragment>
              );
            })}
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
    </div>
  );
}
