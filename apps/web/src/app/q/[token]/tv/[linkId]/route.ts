// PATCH /q/<token>/tv/<linkId> (the guest's scoring QR checkbox) and DELETE (turn the screen off): hall TV court screens, plan Task 10
// (spec docs/superpowers/specs/2026-12-06-hall-tv-court-screens-and-slideshow-design.md §5.4, §5.5). `<linkId>` must be THIS quick match's
// own link (`quick-match-tv.ts`: another quick match's, an organiser's and an unknown id are the same 404, and nothing is changed). The
// home token rides the path only; the order of the checks is `tvDoor`'s.
import { HttpError } from "@/lib/errors";
import { SetTvScoringQr } from "@/server/api-v1/schemas";
import { tvLinkWire } from "@/server/tv/screens-wire";
import { revokeQuickMatchTv, setQuickMatchTvScoringQr } from "@/server/usecases/quick-match-tv";
import { tvDoor } from "../../tv-door";

type Params = Promise<{ token: string; linkId: string }>;

/** `{ scoring_qr: boolean }` and nothing else (strict), answered with the link as the row holds it afterwards. */
export async function PATCH(req: Request, { params }: { params: Params }) {
  return tvDoor(req, params, async (qm, p) => {
    const body = SetTvScoringQr.parse(await req.json().catch(() => {
      throw new HttpError(400, "the body must be JSON");
    }));
    return { status: 200, body: tvLinkWire(await setQuickMatchTvScoringQr(qm, p.linkId, body.scoring_qr)) };
  });
}

/** Idempotent: a link already revoked answers 204 again. */
export async function DELETE(req: Request, { params }: { params: Params }) {
  return tvDoor(req, params, async (qm, p) => {
    await revokeQuickMatchTv(qm, p.linkId);
    return { status: 204 };
  });
}
