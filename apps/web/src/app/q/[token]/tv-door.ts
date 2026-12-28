// Hall TV court screens, plan Task 10 (docs/superpowers/plans/2026-12-06-hall-tv-court-screens.md): the door every guest "Show on a TV"
// route goes through (`/q/<token>/tv`, `/q/<token>/tv/<linkId>`, `.../regenerate`), and the quick match streaming doors
// (`/q/<token>/stream` and under it). The order of the checks, and what every answer carries, are `guestDoor`'s. What opens this one is
// the home token (`resolveQuickMatchToken`: trimmed as the home trims it; an unknown, changed, malformed or EXPIRED one answers null).
import { HttpError } from "@/lib/errors";
import { guestDoor, type DoorAnswer } from "@/lib/guest-door";
import { resolveQuickMatchToken } from "@/server/usecases/quick-match-home";
import type { QuickMatchRow } from "@/server/usecases/quick-match-row";

export function tvDoor<P extends { token: string }>(
  req: Request,
  params: Promise<P>,
  run: (qm: QuickMatchRow, p: P) => Promise<DoorAnswer>,
): Promise<Response> {
  return guestDoor(req, params, {
    open: (p) => resolveQuickMatchToken(p.token.trim()),
    dead: () => new HttpError(404, "quick match not found"),
    run,
  });
}
