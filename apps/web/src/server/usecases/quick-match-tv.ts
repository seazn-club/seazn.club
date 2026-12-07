import "server-only";
// Hall TV court screens, plan Task 10 (docs/superpowers/plans/2026-12-06-hall-tv-court-screens.md; spec
// docs/superpowers/specs/2026-12-06-hall-tv-court-screens-and-slideshow-design.md §5.4, §5.5): a quick match's "Show on a TV".
//
// A quick match has no courts, so its screen is its ONE implicit court (`createQuickMatchTvLink`, `server/tv/links.ts`): the live match,
// else the next unplayed, else the standings. The link is made on the guest's tap and never at creation, ON for the scoring QR (the
// guest can untick it), and it dies with the quick match (`tv_links.quick_match_id ... on delete cascade`: the sweep and every other
// delete of a quick match take it along, with the scoring links it minted).
//
// WHO MAY DO WHAT. The guest has no session: the credential is the quick match's home token (`/q/<token>`), resolved by the caller
// (`resolveQuickMatchToken`) into the row these functions take. The link service's own managing doors ask for an owner or admin
// session, so they are driven as the quick match system user (`systemAuth`, the actor of every guest-made row), AFTER one check made
// here and nowhere else: the link named by the guest must be THIS quick match's own (`tvLinkInQuickMatch`). Every quick match's link
// lives in the one system org, so RLS cannot tell one guest from another; the check can. A link of another quick match, an
// organiser's link and an id that is no link at all are the same answer, a 404 that says nothing more.
//
// RATE LIMIT. The tap and Regenerate each mint a code, so each spends the quick match's own mint bucket (`qm-tv:<id>`, the device
// link mint's number), asked BEFORE anything is read, as `ensureGuestDeviceLink` does. The switch and Revoke mint nothing and are not
// limited: a guest can always turn their screen off.
//
// NEVER LOGGED. The link service logs ids only; this module logs nothing, and no code, token or scoring link is ever put in a message.
import { withTenant } from "@/lib/db";
import { HttpError } from "@/lib/errors";
import { systemAuth } from "@/lib/quick-match-auth";
import { QUICK_MATCH_SYSTEM_ORG_ID } from "@/lib/quick-match-constants";
import { DEVICE_LINK_MINT_LIMIT, rateLimit } from "@/lib/rate-limit";
import { assertUuid } from "@/server/api-v1/auth";
import {
  createQuickMatchTvLink,
  regenerateTvLink,
  revokeTvLink,
  setScoringQr,
  tvLinkInQuickMatch,
  type QuickMatchCtx,
  type TvLink,
} from "@/server/tv/links";

/** The mint bucket of one quick match's screen. */
async function spendMint(qm: QuickMatchCtx): Promise<void> {
  await rateLimit(`qm-tv:${qm.id}`, DEVICE_LINK_MINT_LIMIT);
}

/** The link `linkId` of THIS quick match, live or revoked; a 404 for any other. */
async function ownLink(qm: QuickMatchCtx, linkId: string): Promise<TvLink> {
  assertUuid(linkId, "tv link");
  const link = await withTenant(QUICK_MATCH_SYSTEM_ORG_ID, (tx) => tvLinkInQuickMatch(tx, qm.id, linkId));
  if (link === null) throw new HttpError(404, "tv link not found");
  return link;
}

/**
 * The guest's "Show on a TV" tap: the quick match's screen link, made now if it has none. IDEMPOTENT: a quick match with a live link
 * answers it unchanged (a second tap, a second phone, a reload), including the guest's own switch setting; after Revoke the next tap
 * makes a new link under a new code. A quick match that is gone is a 404 and nothing is written.
 */
export async function ensureQuickMatchTv(qm: QuickMatchCtx): Promise<TvLink> {
  await spendMint(qm);
  return createQuickMatchTvLink(qm);
}

/** The guest's switch: the screen shows a scoring QR for the match now up (`on`) or the score only. The link must be this quick match's
 *  own and live (404 otherwise); the code does not move. Untick kills every scoring link the screen minted. */
export async function setQuickMatchTvScoringQr(qm: QuickMatchCtx, linkId: string, on: boolean): Promise<TvLink> {
  const own = await ownLink(qm, linkId);
  return setScoringQr(systemAuth(), own.id, on);
}

/** A new code for this quick match's live screen, the old one retired at once; the switch is kept as it was. 404 for a link that is not
 *  this quick match's own or is revoked. */
export async function regenerateQuickMatchTv(qm: QuickMatchCtx, linkId: string): Promise<TvLink> {
  await spendMint(qm);
  const own = await ownLink(qm, linkId);
  return regenerateTvLink(systemAuth(), own.id);
}

/** Turn this quick match's screen off: its code answers nothing from now on. Idempotent for its own link; 404 for any other. */
export async function revokeQuickMatchTv(qm: QuickMatchCtx, linkId: string): Promise<void> {
  const own = await ownLink(qm, linkId);
  await revokeTvLink(systemAuth(), own.id);
}
