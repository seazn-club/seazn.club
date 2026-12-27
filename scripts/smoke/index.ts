// End-to-end smoke test against the running dev server (http://localhost:3000).
// Run with: node --experimental-strip-types scripts/smoke/index.ts
//
// Teardown: when DATABASE_URL is set (CI, or `node --env-file=.env.local`), the
// run's own test users + their orgs are purged afterwards (see cleanup). The DB
// must be the same one the target server uses.
import { selectSmokeSuites, type SmokeSelection } from "../smoke-select.ts";
// Shared state and helpers (pass/fail counters, check, sessions, the HTTP/DB helpers, tag): see the header of that file.
import {
  type Session, newSession, call, check, writeManifest, signIn, tag, insertEntitlementOverride, setPlan, cleanup,
  counts,
  summary,
} from "./harness.ts";
import { main } from "./main.ts";
import { disciplineSuite } from "./suites/discipline.ts";
import { discountSwitchSuite } from "./suites/discountSwitch.ts";
import { bracketFinishSuite } from "./suites/bracketFinish.ts";
import { walkoverCreditSuite } from "./suites/walkoverCredit.ts";
import { outboxTrialWarningSuite } from "./suites/outboxTrialWarning.ts";
import { w2cStageRulesSuite } from "./suites/w2cStageRules.ts";
import { w2dTablesSuite } from "./suites/w2dTables.ts";
import { w2eRefusalsSuite } from "./suites/w2eRefusals.ts";
import { w3SwissASuite } from "./suites/w3SwissA.ts";
import { w5RoundRobinASuite } from "./suites/w5RoundRobinA.ts";
import { w5RoundRobinBSuite } from "./suites/w5RoundRobinB.ts";
import { publicQualificationStandingsSuite } from "./suites/publicQualificationStandings.ts";
import { w3SwissBSuite } from "./suites/w3SwissB.ts";
import { w4KnockoutASuite } from "./suites/w4KnockoutA.ts";
import { w6DoubleElimASuite } from "./suites/w6DoubleElimA.ts";
import { w6DoubleElimBSuite } from "./suites/w6DoubleElimB.ts";
import { w7AmericanoASuite } from "./suites/w7AmericanoA.ts";
import { w7AmericanoBSuite } from "./suites/w7AmericanoB.ts";
import { w7bLadderSuite } from "./suites/w7bLadder.ts";
import { finalPlacesSuite } from "./suites/finalPlaces.ts";
import { tvSlideshowSuite } from "./suites/tvSlideshow.ts";
import { orgNameNoteSuite } from "./suites/orgNameNote.ts";
import { directorySuite } from "./suites/directory.ts";
import { staleLiveSuite } from "./suites/staleLive.ts";
import { hubTeamSearchSuite } from "./suites/hubTeamSearch.ts";
import { w4KnockoutBSuite } from "./suites/w4KnockoutB.ts";
import { divisionSettingsSuite } from "./suites/divisionSettings.ts";
import { funnelReminderSuite } from "./suites/funnelReminder.ts";
import { v1Suite } from "./suites/v1.ts";
import { streamTargetsSuite } from "./suites/streamTargets.ts";
import { captureV2Suite } from "./suites/captureV2.ts";
import { captureRecordSuite } from "./suites/captureRecord.ts";
import { matchDayRealtimeSuite } from "./suites/matchDayRealtime.ts";
import { divisionRealtimeDoorSuite } from "./suites/divisionRealtimeDoor.ts";
import { deviceLinkFootballSuite } from "./suites/deviceLinkFootball.ts";
import { streamOverlaySuite } from "./suites/streamOverlay.ts";
import { matchRoomSuite } from "./suites/matchRoom.ts";
import { arbiterSuite } from "./suites/arbiter.ts";
import { onlineChessDeskSuite } from "./suites/onlineChessDesk.ts";
import { epochFloorOverrideSuite } from "./suites/epochFloorOverride.ts";
import { registrationOpenFlowSuite } from "./suites/registrationOpenFlow.ts";
import { youtubeConnectSuite } from "./suites/youtubeConnect.ts";
import { registrationPayPageSuite } from "./suites/registrationPayPage.ts";
import { quickMatchSuite } from "./suites/quickMatch.ts";
import { contactSuite } from "./suites/contact.ts";
import { funnelSuite } from "./suites/funnel.ts";
import { marketingSuite } from "./suites/marketing.ts";
import { revshareSaleSuite } from "./suites/revshareSale.ts";
import { seaznHostedSuite } from "./suites/seaznHosted.ts";
import { openInAppSuite } from "./suites/openInApp.ts";
import { billingGroupsAttachSuite } from "./suites/billingGroupsAttach.ts";
import { billingGroupRoundTripSuite } from "./suites/billingGroupRoundTrip.ts";
import { extraOrgAddonSuite, extraOrgPlacesStaffSuite } from "./suites/extraOrgAddon.ts";
import { planLimitsSuite } from "./suites/planLimits.ts";
import { passGrantsSuite } from "./suites/passGrants.ts";
import { passLockEnforcementSuite } from "./suites/passLockEnforcement.ts";
import { pricingV3Suite } from "./suites/pricingV3.ts";

// --- SMOKE_ONLY (review R1): run named suites alone, without a full smoke -----
type SubsetCtx = { admin: Session; orgId: string; org2Id: string; org2Slug: string };

/** Suites that may run alone under SMOKE_ONLY (name = the function name without `Suite`). Add a suite here only if it
 *  needs nothing beyond SubsetCtx. */
const SELECTABLE_SUITES: Record<string, (c: SubsetCtx) => Promise<void>> = {
  streamTargets: (c) => streamTargetsSuite(c.admin, c.org2Id),
  v1: (c) => v1Suite(c.admin, c.org2Id, c.org2Slug),
  captureV2: () => captureV2Suite(),
  captureRecord: () => captureRecordSuite(),
  matchDayRealtime: () => matchDayRealtimeSuite(),
  divisionRealtimeDoor: () => divisionRealtimeDoorSuite(),
  bracketFinish: () => bracketFinishSuite(),
  walkoverCredit: () => walkoverCreditSuite(),
  streamOverlay: () => streamOverlaySuite(),
  matchRoom: () => matchRoomSuite(),
  arbiter: () => arbiterSuite(),
  onlineChessDesk: () => onlineChessDeskSuite(),
  w2cStageRules: () => w2cStageRulesSuite(),
  divisionSettings: (c) => divisionSettingsSuite(c.admin),
  epochFloorOverride: () => epochFloorOverrideSuite(),
  registrationOpenFlow: () => registrationOpenFlowSuite(),
  outboxTrialWarning: () => outboxTrialWarningSuite(),
  w2dTables: () => w2dTablesSuite(),
  funnelReminder: () => funnelReminderSuite(),
  w2eRefusals: () => w2eRefusalsSuite(),
  w3SwissA: () => w3SwissASuite(),
  w3SwissB: () => w3SwissBSuite(),
  w4KnockoutA: () => w4KnockoutASuite(),
  w4KnockoutB: () => w4KnockoutBSuite(),
  w5RoundRobinA: () => w5RoundRobinASuite(),
  w5RoundRobinB: () => w5RoundRobinBSuite(),
  w6DoubleElimA: () => w6DoubleElimASuite(),
  w6DoubleElimB: () => w6DoubleElimBSuite(),
  w7AmericanoA: () => w7AmericanoASuite(),
  w7AmericanoB: () => w7AmericanoBSuite(),
  w7bLadder: () => w7bLadderSuite(),
  // Final places (Option A, 2026-12-02): the card above a bracket, over real HTTP; its own org and sign-in, nothing from SubsetCtx.
  finalPlaces: () => finalPlacesSuite(),
  // Hall TV slideshow (Task 7): the link, its ticks, the poll's language, Regenerate and Revoke; its own owner, nothing from SubsetCtx.
  tvSlideshow: () => tvSlideshowSuite(),
  // #240: own org and sign-in; needs DATABASE_URL to age one match's state row.
  staleLive: () => staleLiveSuite(),
  // #239: own org and sign-in; the hub-rounds team read, nothing from SubsetCtx.
  hubTeamSearch: () => hubTeamSearchSuite(),
  // W5 app PR B Task 6: the frozen-cut checks live here (X-QS-1)
  publicQualificationStandings: () => publicQualificationStandingsSuite(),
  youtubeConnect: () => youtubeConnectSuite(),
  deviceLinkFootball: () => deviceLinkFootballSuite(),
  registrationPayPage: () => registrationPayPageSuite(),
  quickMatch: () => quickMatchSuite(),
  funnel: () => funnelSuite(),
  marketing: () => marketingSuite(),
  revshareSale: () => revshareSaleSuite(),
  seaznHosted: () => seaznHostedSuite(),
  openInApp: () => openInAppSuite(),
  billingGroupsAttach: () => billingGroupsAttachSuite(),
  // main()'s billing-group round trip, moved into a suite so it can run alone: admin's Pro org
  // and org2 are exactly the two SubsetCtx carries.
  billingGroupRoundTrip: (c) => billingGroupRoundTripSuite(c.admin, c.orgId, c.org2Id),
  extraOrgAddon: () => extraOrgAddonSuite(),
  // The contact page and POST /api/contact, signed out and as the admin.
  contact: (c) => contactSuite(c.admin),
  // Staff set the places at the wire; its Stripe arm refuses two customers on a real subscription.
  extraOrgPlacesStaff: () => extraOrgPlacesStaffSuite(),
  // The plan's entrant cap on held places, at the add, Reinstate and sign-up doors; a started division is exempt.
  planLimits: () => planLimitsSuite(),
  // What an Event Pass delivers, as passed-vs-sibling pairs in one fresh community org, and the paid purchase through the real
  // webhook; its own org and sign-in, nothing from SubsetCtx.
  passGrants: () => passGrantsSuite(),
  // The active count and the checkout, which read a pass outside the resolver; its own two orgs and sign-ins.
  passLockEnforcement: () => passLockEnforcementSuite(),
  // Free -> pass -> Pro -> downgrade, and what every screen says of a pass that has ended; its own org and sign-in.
  pricingV3: () => pricingV3Suite(),
  // Discipline (C4b): the Pro org's rules, bans and public strip, then the free org's gate and a division that keeps its suspensions after
  // its pass ends. main() hands it org2, which a billing group has made Pro by then; the subset runs it on the admin's own Pro org.
  discipline: async (c) => {
    const orgs = (await call(c.admin, "/api/orgs")) as { id: string; slug: string }[];
    await disciplineSuite(c.admin, c.orgId, orgs.find((o) => o.id === c.orgId)!.slug);
  },
  // The staff sale switch at the wire: refusals that write nothing, then (with a sandbox key) the Event Pass checkout carries the coupon and
  // no code box, a changed percent mints a new coupon, and off brings the box back. Its own staff, support and buyer sign-ins; nothing from SubsetCtx.
  discountSwitch: () => discountSwitchSuite(),
  // The org-name banner: a fresh sign-in's invented name is asked for on the organisation home, and Keep stops it; its own owner and
  // sign-in, nothing from SubsetCtx.
  orgNameNote: () => orgNameNoteSuite(),
  // The Directory on the free plan and on Pro: landing page, a player on the list and on a page, one save of two courts' hours, an old
  // address; its own two owners and sign-ins, nothing from SubsetCtx.
  directory: () => directorySuite(),
};

/** The subset's setup: the same calls main() makes for this state, in main()'s order — the admin sign-in, the plan
 *  bump that lets the owner create a second org (setPlan also writes this run's staff-audit row through
 *  bustOrgEntitlements, which cleanup()'s audit conjunct needs), org2's create and rename, and org2's public-dashboard
 *  headroom. Every inline check in main() and every unregistered suite is skipped. */
async function subsetSetup(): Promise<SubsetCtx> {
  const admin = newSession();
  const ver = await signIn(admin, `delivered+admin_${tag}@resend.dev`);
  check("subset setup: admin signed in", !!admin.cookies["seazn_session"]);
  await setPlan(ver.org_id, "pro", admin);
  const org2 = (await call(admin, "/api/orgs", "POST", { name: `Second Org ${tag}` })) as { id: string; slug: string };
  const renamed = (await call(admin, `/api/orgs/${org2.id}`, "PATCH", { name: `Renamed Org ${tag}` })) as { slug: string };
  check("subset setup: org2 created and renamed", !!org2.id && !!renamed.slug);
  await insertEntitlementOverride(admin, org2.id, "dashboard.public.max", 100);
  return { admin, orgId: ver.org_id, org2Id: org2.id, org2Slug: renamed.slug };
}

async function runSubset(names: readonly string[]): Promise<void> {
  const ctx = await subsetSetup();
  // Every name here passed selectSmokeSuites against this registry's own keys, so each lookup is defined.
  for (const n of names) await SELECTABLE_SUITES[n](ctx);
  console.log(`SMOKE_ONLY: ran ${names.length} suite(s): ${names.join(", ")} — main()'s inline checks and every other suite were skipped`);
}

// A bad SMOKE_ONLY fails before any request: exit 1 with the selector's own message.
let selection: SmokeSelection;
try {
  selection = selectSmokeSuites(Object.keys(SELECTABLE_SUITES), process.env.SMOKE_ONLY);
} catch (e) {
  console.error("ERROR:", e instanceof Error ? e.message : String(e));
  process.exit(1);
}

(selection.mode === "all" ? main() : runSubset(selection.names))
  .then(async () => {
    await cleanup(tag);
    console.log(summary());
    writeManifest();
    process.exit(counts().fail === 0 ? 0 : 1);
  })
  .catch(async (e) => {
    console.error("ERROR:", e instanceof Error ? e.message : String(e));
    await cleanup(tag);
    console.log(summary());
    writeManifest();
    process.exit(1);
  });
