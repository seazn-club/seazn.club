"use client";

// Club page → Teams tab (W1 §5.2): the club's teams, each with the way to its own page, and add-a-team. A team's squad, its badge and the
// club it belongs to are on its page. Every row shows its EFFECTIVE badge (own override, or the club crest it inherits).
import { useState } from "react";
import { useRouter } from "next/navigation";
import { apiV1 } from "@/lib/client-v1";
import { UpgradeGate } from "@/components/upgrade-gate";
import type { ViewerPlan } from "@/lib/viewer-plan";
import { useMsg } from "@/components/i18n/dict-provider";
import Link from "@/components/ui/console-link";
import { routes } from "@/lib/routes";
import { effectiveBadge } from "./effective-badge";
import { useClubWrite } from "./use-club-write";

interface TeamEntry {
  division_id: string;
  division_name: string;
}
interface HubTeam {
  id: string;
  name: string;
  logo_path: string | null;
  entries: TeamEntry[];
}

export function TeamsTab({
  club,
  orgSlug,
  canEdit,
  storageBase,
  viewerPlan,
}: {
  club: { id: string; logo_path: string | null; teams: HubTeam[] };
  orgSlug: string;
  canEdit: boolean;
  storageBase: string;
  viewerPlan: ViewerPlan;
}) {
  const msg = useMsg();
  return (
    <div className="space-y-5">
      {canEdit && <AddTeamForm clubId={club.id} viewerPlan={viewerPlan} />}

      <section className="card space-y-2 p-4" aria-label={msg("clubs.teams.title")}>
        <h2 className="text-sm font-semibold text-slate-900">{msg("clubs.teams.title")}</h2>
        {club.teams.length === 0 ? (
          <p className="rounded-md border border-dashed border-slate-200 px-3 py-6 text-center text-sm text-slate-500">
            {msg(canEdit ? "clubs.teams.empty" : "clubs.list.empty.teams")}
          </p>
        ) : (
          <ul className="divide-y divide-slate-100 text-sm">
            {club.teams.map((team) => {
              const badge = effectiveBadge(team.logo_path, club.logo_path);
              return (
                <li key={team.id} className="flex flex-wrap items-center gap-x-2 gap-y-1 py-1">
                  <Link
                    href={routes.directoryTeam(orgSlug, team.id)}
                    className="inline-flex min-h-11 min-w-11 items-center gap-2 font-medium text-slate-800 [overflow-wrap:anywhere] hover:text-purple-700 hover:underline"
                  >
                    {badge.path ? (
                      // eslint-disable-next-line @next/next/no-img-element
                      <img src={`${storageBase}/${badge.path}`} alt="" aria-hidden className="h-5 w-5 shrink-0 rounded object-contain" />
                    ) : null}
                    {team.name}
                  </Link>
                  {badge.inherited && (
                    <span className="rounded-full border border-slate-200 px-2 py-0.5 text-[10px] uppercase tracking-wide text-slate-500">
                      {msg("clubs.team.inheritedChip")}
                    </span>
                  )}
                  {team.entries.map((e) => (
                    <span key={e.division_id} className="rounded-full bg-slate-100 px-2 py-0.5 text-xs text-slate-600">
                      {e.division_name}
                    </span>
                  ))}
                </li>
              );
            })}
          </ul>
        )}
      </section>
    </div>
  );
}

// Add a team directly under this club (Pro clubs.hierarchy).
function AddTeamForm({ clubId, viewerPlan }: { clubId: string; viewerPlan: ViewerPlan }) {
  const msg = useMsg();
  const router = useRouter();
  const { busy, error, paywall, run } = useClubWrite();
  const [name, setName] = useState("");
  const [shortName, setShortName] = useState("");

  async function add() {
    const added = await run(() =>
      apiV1(`/api/v1/clubs/${clubId}/teams`, {
        method: "POST",
        json: { name: name.trim(), ...(shortName.trim() ? { short_name: shortName.trim() } : {}) },
      }),
    );
    if (!added) return;
    setName("");
    setShortName("");
    router.refresh();
  }

  return (
    <>
      {paywall && <UpgradeGate feature={paywall} viewerPlan={viewerPlan} />}
      {error && (
        <p role="alert" className="rounded-md bg-red-50 px-3 py-2 text-sm text-red-600">
          {error}
        </p>
      )}
      <form
        className="card grid grid-cols-1 gap-2 p-4 sm:flex sm:flex-wrap sm:items-end"
        onSubmit={(e) => {
          e.preventDefault();
          if (name.trim()) void add();
        }}
      >
        <label className="label flex flex-col gap-1 text-xs">
          {msg("clubs.team.name")}
          <input
            className="input min-h-11"
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder={msg("clubs.team.namePlaceholder")}
          />
        </label>
        <label className="label flex flex-col gap-1 text-xs">
          {msg("clubs.team.short")}
          <input className="input min-h-11 w-full sm:w-24" value={shortName} onChange={(e) => setShortName(e.target.value)} />
        </label>
        <button type="submit" className="btn btn-primary mb-1 min-h-11 w-full text-sm sm:w-auto" disabled={busy || !name.trim()}>
          {msg("clubs.team.add")}
        </button>
      </form>
    </>
  );
}
