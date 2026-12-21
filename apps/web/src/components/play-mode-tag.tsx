import { MapPin, Monitor, type LucideIcon } from "lucide-react";
import type { PlayMode } from "@/lib/play-mode";

const LOOK: Record<PlayMode, { Icon: LucideIcon; tint: string }> = {
  online: { Icon: Monitor, tint: "bg-purple-50 text-purple-700 ring-purple-200" },
  over_the_board: { Icon: MapPin, tint: "bg-slate-100 text-slate-600 ring-slate-200" },
};

/**
 * Where a chess division is played: a screen with "Online", or a map pin with "Over the board". Organiser and public pages both
 * draw it, so the caller passes the words (`playMode.*`, in `ui` and `public`) and there is no hook here. A division whose mode
 * is unknown gets no tag, so the caller draws this only when it has a mode.
 *
 * `id` is on the element that holds the words: a link whose `aria-label` replaces its contents points `aria-describedby` at it.
 * `compact` shows the icon alone below `md`; the words stay for a screen reader. `relative` keeps those hidden (absolute) words
 * inside the tag: without it they can escape a sideways-scrolling rail and widen the page.
 * `normal-case tracking-normal`: `.badge` capitalises, and a match card's top line is upper case with wide tracking.
 */
export function PlayModeTag({ mode, label, id, compact = false }: { mode: PlayMode; label: string; id?: string; compact?: boolean }) {
  const { Icon, tint } = LOOK[mode];
  return (
    <span
      id={id}
      data-testid="play-mode-tag"
      data-mode={mode}
      className={`badge relative inline-flex items-center gap-1.5 whitespace-nowrap normal-case tracking-normal ring-1 ring-inset ${tint}`}
    >
      <Icon aria-hidden className="h-3.5 w-3.5 shrink-0" />
      <span className={compact ? "max-md:sr-only" : undefined}>{label}</span>
    </span>
  );
}
