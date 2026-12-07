import "server-only";
// The sponsor lockup of a hall TV screen's bottom strip (hall TV court screens, plan Task 8; spec §5.2, §6d): who the competition is
// "presented by", read once for the competition and carried on the view (`CourtView.sponsor`, `WallView.sponsor`), so the screen's own
// poll keeps it current with no second door.
//
// ONE AUTHORITY PER FACT. Nothing here decides who a sponsor is; it asks the places that already do:
//  - WHO: the public competition page's own rule (`hasTitleSponsor`, `components/public-site/sponsors-board.tsx`): a TITLE sponsor of an
//    org whose plan has sponsor tiers, in `resolveSponsors`' order (the competition's own before an org-wide one; active and
//    unarchived only). A gold, silver or partner sponsor is on the public board's strip but is never "presented by", and an org
//    without tiers has no title tier at all (`resolveSponsors({ tiered: false })` collapses every row to a partner chip). It is NOT the
//    stream's `on_stream` tick (`titleSponsorOf`, the overlay's lockup): that tick says "put this sponsor on the broadcast", and a hall
//    screen is the public kiosk's sibling, not the broadcast's. The first title wins; there is no rotation on a strip.
//  - THE COLOUR: the org's public accent, behind the same entitlement the public pages read it under (`dashboard.theme`, V397, the
//    same gate as `public_competitions_v` and `loadOrg`), in the same chain (the competition's own colour, then the org's; the first
//    blob that carries one wins, and a winner that is not a usable colour is no colour, not the next blob's: `publicThemeStyleChain`).
//    It is painted through an inline style on a no-login screen, so it is a `#rgb` / `#rrggbb` colour or nothing.
//  - THE LOGO: `sponsors.logo_path`, which the board renders as an image `src`; here it is an absolute http(s) address or a site path
//    or nothing (a bare storage path, `javascript:`, `data:` and a protocol-relative address are no logo; the name still shows).
//
// THE READ IS A COURTESY. A screen is a score first: a sponsors read that fails leaves the screen with no lockup (warned, ids only) and
// the next poll tries again, never a failed poll for a strip.
import { hexOrNull } from "@/components/tv/designs/shared/colour";
import { sql } from "@/lib/db";
import { hasFeature } from "@/lib/entitlements";
import { publicBrandColor } from "@/lib/public-theme";
import { log } from "@/server/logger";
import { sponsorTiersOn } from "@/server/sponsors/card-source";
import { resolveSponsors } from "@/server/usecases/sponsors";
import type { CourtSponsor } from "./court-view";

/** The logo as an image source: an absolute http(s) address, or a path on this site (a single leading slash: `//host` and `/\host` are
 *  other sites'). Anything else, or nothing, is no logo. */
function logoOf(logo: string | null): string | null {
  if (logo === null) return null;
  if (/^\/(?![/\\])/.test(logo)) return logo;
  try {
    const url = new URL(logo);
    return url.protocol === "https:" || url.protocol === "http:" ? logo : null;
  } catch {
    return null;
  }
}

/** The org's brand colour for this competition, or null: the theme key must be on, the first blob that carries a colour wins, and that
 *  colour must be a hex colour. */
async function brandColourOf(orgId: string, competitionId: string): Promise<string | null> {
  if (!(await hasFeature(orgId, "dashboard.theme"))) return null;
  const [row] = await sql<{ competition: unknown; org: unknown }[]>`
    select c.branding as competition, o.branding as org
      from competitions c
      join organizations o on o.id = c.org_id
     where c.id = ${competitionId}`;
  if (row === undefined) return null;
  for (const blob of [row.competition, row.org]) {
    const colour = publicBrandColor(blob);
    if (colour) return hexOrNull(colour);
  }
  return null;
}

/** The sponsor a competition's screens say they are presented by, or null (no title sponsor, or the read failed). */
export async function presentingSponsorOf(scope: { orgId: string; competitionId: string }): Promise<CourtSponsor | null> {
  try {
    const tiered = await sponsorTiersOn(scope.orgId, scope.competitionId);
    const title = (await resolveSponsors(scope.orgId, scope.competitionId, { tiered })).find((s) => s.tier === "title");
    if (title === undefined) return null;
    return { name: title.name, logoUrl: logoOf(title.logo), colour: await brandColourOf(scope.orgId, scope.competitionId) };
  } catch (err) {
    log.warn({ err, orgId: scope.orgId, competitionId: scope.competitionId }, "tv court view: the sponsor read failed; the lockup is left off");
    return null;
  }
}
