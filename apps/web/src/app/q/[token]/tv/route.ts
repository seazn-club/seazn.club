// POST /q/<token>/tv: the guest's "Show on a TV" tap (hall TV court screens, plan Task 10; spec
// docs/superpowers/specs/2026-12-06-hall-tv-court-screens-and-slideshow-design.md §5.5). Answers the quick match's screen link, made now
// if it has none: `{ id, kind, code, court_id: null, scoring_qr }` (the Screens panel's own wire shape), `scoring_qr` READ BACK from the
// row, on for a link this tap makes and as the guest left it for one that is already live. IDEMPOTENT (200 either way: a second tap, a
// second phone, a reload). The home token rides the path only, under `/q/`, a scrubbed secret path (lib/scrub-score-url.ts); the order
// of the checks is `tvDoor`'s. Rate limited per quick match (`qm-tv:<id>`), inside the usecase.
import { tvLinkWire } from "@/server/tv/screens-wire";
import { ensureQuickMatchTv } from "@/server/usecases/quick-match-tv";
import { tvDoor } from "../tv-door";

export async function POST(req: Request, { params }: { params: Promise<{ token: string }> }) {
  return tvDoor(req, params, async (qm) => ({ status: 200, body: tvLinkWire(await ensureQuickMatchTv(qm)) }));
}
