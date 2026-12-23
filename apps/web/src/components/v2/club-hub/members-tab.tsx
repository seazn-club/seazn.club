"use client";

// A club's Members tab: everyone in the squads of its teams, each once. Read-only: a squad is changed on its team's page.
import { useMsg } from "@/components/i18n/dict-provider";
import Link from "@/components/ui/console-link";
import { routes } from "@/lib/routes";

const LINK = "inline-flex min-h-11 min-w-11 items-center hover:text-purple-700 hover:underline [overflow-wrap:anywhere]";

export function MembersTab({
  orgSlug,
  members,
}: {
  orgSlug: string;
  members: { person_id: string; full_name: string; teams: { id: string; name: string }[] }[];
}) {
  const msg = useMsg();
  return (
    <section className="card p-4" aria-label={msg("clubs.hub.tab.members")}>
      {members.length === 0 ? (
        <p className="rounded-md border border-dashed border-slate-200 px-3 py-6 text-center text-sm text-slate-500">{msg("clubs.members.empty")}</p>
      ) : (
        <ul className="divide-y divide-slate-100 text-sm">
          {members.map((member) => (
            <li key={member.person_id} className="py-1 sm:flex sm:items-center sm:gap-4">
              <Link href={routes.directoryPlayer(orgSlug, member.person_id)} className={`${LINK} font-medium text-slate-800 max-sm:flex max-sm:w-fit sm:w-2/5 sm:shrink-0`}>
                {member.full_name}
              </Link>
              <span className="flex min-w-0 flex-wrap gap-x-4">
                {member.teams.map((team) => (
                  <Link key={team.id} href={routes.directoryTeam(orgSlug, team.id)} className={`${LINK} text-slate-600`}>
                    {team.name}
                  </Link>
                ))}
              </span>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
