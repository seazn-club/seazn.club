// Who this page is: the player's photo or initials, the account's name, and what they have played (spec 2026-12-22 player
// home, Part 1). Only what is there is counted: a new account reads one line, never "0 sports, 0 matches, 0 clubs".
import { initials } from "@/components/ui/entity-logo";
import { plural, t } from "@/lib/i18n";
import type { Dict, Locale } from "@/lib/i18n-constants";
import type { meCounts } from "./me-tabs-model";

const TILE = "h-16 w-16 shrink-0 rounded-2xl md:h-20 md:w-20";

export function MeHeader({
  name,
  photo,
  counts,
  ui,
  locale,
}: {
  name: string;
  photo: string | null;
  counts: ReturnType<typeof meCounts>;
  ui: Dict;
  locale: Locale;
}) {
  const line = [
    counts.sports > 0 && plural(ui, "org.home.sports", counts.sports, locale),
    counts.matches > 0 && plural(ui, "career.matches", counts.matches, locale),
    counts.clubs > 0 && plural(ui, "me.header.clubs", counts.clubs, locale),
  ].filter(Boolean);
  return (
    <div data-testid="me-header" className="mb-6 flex items-center gap-4">
      {photo ? (
        // eslint-disable-next-line @next/next/no-img-element -- storage URL
        <img src={photo} alt="" className={`${TILE} object-cover`} />
      ) : (
        <span
          aria-hidden
          className={`${TILE} app-display flex items-center justify-center bg-purple-50 text-2xl font-bold text-purple-700 md:text-3xl`}
        >
          {initials(name)}
        </span>
      )}
      <div className="min-w-0">
        <p className="page-title [overflow-wrap:anywhere]">{name}</p>
        <p className="mt-1 text-sm text-slate-500">{line.length > 0 ? line.join(", ") : t(ui, "me.header.noMatches")}</p>
      </div>
    </div>
  );
}
