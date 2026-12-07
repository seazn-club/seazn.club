import "server-only";
// The scoring QR of a hall TV court screen (plan docs/superpowers/plans/2026-12-06-hall-tv-court-screens.md Task 3; spec
// docs/superpowers/specs/2026-12-06-hall-tv-court-screens-and-slideshow-design.md §5.4, §6c ruling 2).
//
// THE TRADE THE OWNER ACCEPTED. A screen's code opens with no login, and while the screen's scoring QR is on, the screen shows a
// LIVE scoring link for its court's current match: anyone who can see the screen can score that match. Mitigated by the switch
// being off by default (organiser courts), the link being marked private in the organiser UI, and the scoring link being scoped
// to one match and dying with it. Every rule below exists to keep that scope:
//  - only the match the screen shows NOW: the fixture a caller passes is re-checked against the court read model (`getCourtView`,
//    the screen's own read, by the link's code), then again inside the minting transaction against the screen link's own
//    competition and court (`provideTvScoringLink`);
//  - never while the switch is off: the caller's link object is not trusted to say "on"; the screen link row is re-read under
//    its row lock, so a switch-off, a Revoke or a Regenerate either happens before (nothing minted) or after (it stamps what was
//    minted, in its own transaction: `links.ts`);
//  - never for a wall (the wall has no scoring QR, Task 2), never for a revoked link;
//  - it dies when its match ends, read live by the token resolver (`device-links.ts` `tvScoringLinkState`): no hook to miss;
//  - one live link per screen: the next match's link stamps the last one;
//  - vouched for (`issued_by`) by the person who turned the switch on (`tv_links.scoring_qr_by`, V579): the event log and the
//    exports name whoever vouches for a scoring link. No voucher, no link;
//  - the secret, the path and the screen code are never logged: ids only.
// The answer is the pad's PATH (`/score/{token}`); the caller (the screen's route) puts the public origin in front and draws the
// QR with `renderSeaznQr`. It is shown ONLY on `/tv/{code}`: never on a stream scene, the public kiosk or the wall.
import { withTenant } from "@/lib/db";
import { log } from "@/server/logger";
import { provideTvScoringLink } from "@/server/usecases/device-links";
import { getCourtView } from "./court-view";
import type { TvLink } from "./links";

/** The pad's path with a `dl_` secret (32 random bytes, base64url: `mintDeviceLinkSecret`). */
const SCORE_PATH = /^\/score\/dl_[A-Za-z0-9_-]{43}$/;

/**
 * The scoring link a court screen shows for `fixtureId`, its court's current match: the screen's live link re-shown, or one
 * minted. Null when the switch is off, the link is a wall or revoked, `fixtureId` is not the match the screen offers now, the
 * match is no longer to be played, or nobody vouches for the switch. Throws the 503 `DEVICE_LINK_KEK_MISSING` when this server
 * cannot seal a scoring link.
 */
export async function getScoringQrUrl(link: TvLink, fixtureId: string): Promise<string | null> {
  // What the caller's object says is enough to say NO, never to say yes: no query for these.
  if (link.kind !== "court" || !link.scoringQr || link.revokedAt !== null) return null;
  // The screen's own read, by its code: the match it offers now, and only while its switch is on (read from the database).
  const view = await getCourtView(link.code);
  if (view.scoringQr.fixtureId !== fixtureId) return null;
  const got = await withTenant(link.orgId, async (tx) => {
    // The row lock serialises this mint with the switch, Revoke and Regenerate (each updates this row first). A quick match's
    // screen reads its competition through its quick match.
    const [row] = await tx<{ scoring_qr: boolean; scoring_qr_by: string | null; competition_id: string | null; court_id: string | null }[]>`
      select l.scoring_qr, l.scoring_qr_by, coalesce(l.competition_id, q.competition_id) as competition_id, l.court_id
        from tv_links l
        left join quick_matches q on q.id = l.quick_match_id
       where l.id = ${link.id} and l.revoked_at is null
         for update of l`;
    if (!row || !row.scoring_qr || row.scoring_qr_by === null || row.competition_id === null) return null;
    return provideTvScoringLink(tx, { tvLinkId: link.id, fixtureId, competitionId: row.competition_id, courtId: row.court_id, issuer: row.scoring_qr_by });
  });
  if (got === null) return null;
  log.info({ tvLinkId: link.id, fixtureId, deviceLinkId: got.linkId, minted: got.minted }, "tv_scoring_link_ready");
  const path = `/score/${got.secret}`;
  // An assumption made a guard: every secret is `mintDeviceLinkSecret`'s. Never with the path in the message.
  if (!SCORE_PATH.test(path)) throw new Error("getScoringQrUrl: the scoring link does not have the pad's shape");
  return path;
}
