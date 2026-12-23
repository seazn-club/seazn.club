"use client";

// A club's Overview for someone who cannot change it: what an editor's form holds, to read.
import { useMsg } from "@/components/i18n/dict-provider";
import { kitChipStyle } from "./kit-style";

export function ClubFacts({
  club,
}: {
  club: {
    short_name: string | null;
    slug: string | null;
    home_ground: string | null;
    website: string | null;
    notes: string | null;
    colors: Record<string, string> | null;
  };
}) {
  const msg = useMsg();
  const facts = [
    [msg("clubs.form.short"), club.short_name],
    [msg("clubs.overview.slug"), club.slug],
    [msg("clubs.overview.homeGround"), club.home_ground],
    [msg("clubs.overview.website"), club.website],
    [msg("clubs.overview.notes"), club.notes],
  ] as const;
  return (
    <section className="card p-4 sm:p-5">
      <dl className="grid grid-cols-1 gap-x-8 gap-y-4 text-sm sm:grid-cols-2">
        {facts.map(([label, value]) => (
          <div key={label} className="min-w-0">
            <dt className="text-xs font-medium text-slate-500">{label}</dt>
            <dd className="mt-0.5 whitespace-pre-line text-slate-800 [overflow-wrap:anywhere]">{value || "—"}</dd>
          </div>
        ))}
        <div className="min-w-0">
          <dt className="text-xs font-medium text-slate-500">{msg("clubs.overview.kitColours")}</dt>
          <dd className="mt-1 flex flex-wrap gap-x-6 gap-y-2 text-slate-800">
            {(["home", "away"] as const).map((kit) => (
              <span key={kit} className="inline-flex items-center gap-2">
                <span
                  aria-hidden
                  className="h-3.5 w-3.5 rounded-sm ring-1 ring-slate-200"
                  style={kitChipStyle(club.colors?.[`${kit}_primary`], club.colors?.[`${kit}_secondary`])}
                />
                {msg(`clubs.overview.kit.${kit}`)}
                {!club.colors?.[`${kit}_primary`] && !club.colors?.[`${kit}_secondary`] && " —"}
              </span>
            ))}
          </dd>
        </div>
      </dl>
    </section>
  );
}
