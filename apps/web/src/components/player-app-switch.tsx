import Link from "@/components/ui/console-link";

/**
 * The two-part switch in the night top bar (owner, 2026-12-22): Player is the player home, App is the organisation's. Two real
 * links, for whoever has both sides; the bar that mounts it decides who that is, where each side goes, and the words.
 *
 * `aria-current` is "true", not "page": in the organisation's bar App is current on every page below its home, not only on it.
 * Each link is a 44px target around a 32px box, the height every other control in the bar is painted at. Focus is the bar's own
 * lime ring (`.app-gantry`, globals.css).
 */
export function PlayerAppSwitch({
  current,
  playerHref,
  appHref,
  labels,
}: {
  current: "player" | "app";
  playerHref: string;
  appHref: string;
  /** `label` names the pair for a screen reader; the other two are the words on it. */
  labels: { label: string; player: string; app: string };
}) {
  const sides = [
    { key: "player", href: playerHref, words: labels.player, edge: "rounded-l-lg" },
    { key: "app", href: appHref, words: labels.app, edge: "rounded-r-lg" },
  ] as const;
  return (
    <nav aria-label={labels.label} data-testid="player-app-switch" className="flex shrink-0">
      {sides.map((side) => (
        <Link
          key={side.key}
          href={side.href}
          aria-current={side.key === current ? "true" : undefined}
          data-testid={`player-app-switch-${side.key}`}
          className="group inline-flex min-h-11 min-w-11 items-center rounded-lg"
        >
          <span
            className={`flex min-h-8 w-full items-center justify-center border px-2.5 text-sm font-medium transition-colors sm:px-3 ${side.edge} ${
              side.key === current
                ? "border-cream bg-cream text-night"
                : "border-cream/25 text-cream/80 group-hover:bg-cream/10 group-hover:text-cream"
            }`}
          >
            {side.words}
          </span>
        </Link>
      ))}
    </nav>
  );
}
