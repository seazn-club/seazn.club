// The door of a watch link's JSON (quick match streaming, the watch link): `/watch/<code>/stream` and the video under it. Both are GETs that
// change nothing a person made. The order of the checks, and what every answer carries, are `guestDoor`'s. What opens it is the watch code
// and nothing else: a quick match's home token is refused here, as this code is refused by every `/q/` door.
import { WATCH_GONE } from "@/lib/quick-match-watch";
import { HttpError } from "@/lib/errors";
import { guestDoor, type DoorAnswer } from "@/lib/guest-door";
import type { QuickMatchRef } from "@/server/usecases/quick-match-row";
import { resolveWatchCode } from "@/server/usecases/quick-match-watch";

export function watchDoor<P extends { code: string }>(
  req: Request,
  params: Promise<P>,
  run: (qm: QuickMatchRef, p: P) => Promise<DoorAnswer>,
): Promise<Response> {
  return guestDoor(req, params, {
    open: (p) => resolveWatchCode(p.code.trim()),
    dead: () => new HttpError(404, "this video is not available", WATCH_GONE),
    run,
  });
}
