// THE APPROVED WORDING of the billing-help copy that keeps regressing —
// every surface of it, not only its paragraphs.
//
// ── WHY THIS FILE EXISTS ─────────────────────────────────────────────────────
// Three consecutive rounds of the v17 truth-in-copy wave shipped or preserved a
// falsehood in this copy, and each round was caught by a person reading
// the copy against the code — never by a rule. The rules were all denylists
// (banned phrasings, banned vocabularies, banned "grammatical forms"), and a
// denylist can only contain what its author thought of. Measured, each time by
// someone other than the author: 1/12, then 0/12.
//
// This file is the other half of the answer. It does not generalise, so there is
// no phrasing that evades it: the surface either says the approved words or it
// does not.
//
// ── IF A TEST SENT YOU HERE ──────────────────────────────────────────────────
// The test is a GATE, not a bug. You changed one of these surfaces — a
// paragraph, a heading, a list item, a table row or a frontmatter field — and the
// change needs one deliberate step before it ships:
//
//   1. Read your new wording against the code it describes — the source of truth
//      is named in each entry's `why`, and it is a file path, not a memory.
//   2. Paste the failing test's "on disk:" string into that entry's `text`.
//   3. Say in the commit message what changed and what you checked it against.
//
// That is the step that was skipped three times. It costs a few minutes; the
// falsehoods it is meant to catch have each been about money an organiser is
// charged.
//
// The digests here are taken over NORMALISED text — `claimSurfaces` output, so
// markdown emphasis and link syntax are already stripped, headings are their
// text, and a frontmatter field is "<key>: <value>". Copy the digest the failure
// prints rather than recomputing one by hand.
import type { ApprovedParagraph } from "@/lib/copy-truth";

/** `content/help/billing/event-pass.md`. */
export const APPROVED_EVENT_PASS: ApprovedParagraph[] = [
  {
    id: "event-pass.md#opening",
    find: /^An Event Pass upgrades one competition/,
    why: "the pass's SCOPE and LENGTH — one competition, for a counted window from its first match, and never longer than a counted number of days after the day it was bought. The figures are the `{{pass:window}}` and `{{pass:stop}}` help tokens (server/help-switches.ts), read from lib/event-pass-window.ts; the rule is `pass_ends_at` (V582). RE-APPROVED 2026-12-08 (plan-limits C2b): it said \"while it is running\", which the pass no longer does.",
    text: "An Event Pass upgrades one competition for 30 days, counted from its first match. It is not a subscription. It suits the event that comes round once or twice a year: the club championship, a fundraiser, a school sports day. A pass always ends within 90 days of the day it was bought. See when an Event Pass ends.",
  },
  {
    id: "event-pass.md#fee-lock",
    find: /^The pass's lower platform fee applies/,
    why: "what an entrant is charged after the pass ends. Source of truth: server/usecases/registrations/checkout-completion.ts — it is the ONLY writer of competitions.fee_bps (V577: the lock stamps basis points, the legacy fee_percent follows by trigger), its `and (fee_bps is null or fee_bps = 0)` makes the stamp first-wins (a 0 is no lock), and it records what the first paid CARD entry was actually charged (an offline entry carries no rate). A pass bought after that entry cannot lower the locked rate. RE-APPROVED 2026-11-22 (Task 14a rewrite): the same three cases — locked on the pass rate, locked before the pass, and unlocked — in house voice.",
    text: "The pass's lower platform fee applies to entries paid by card while the pass applies. If the competition takes its first paid card entry while the pass applies, its platform fee is locked at the pass's rate for every later entry, even after the pass ends. If it took a paid card entry before you bought the pass, its platform fee stays locked at the rate that first entry was charged. After the pass ends, a competition with no paid card entry yet follows your plan's rate.",
  },
];

/** `content/help/billing/event-pass-ends.md` — split out of event-pass.md in
 *  Task 14a (2026-11-22). The "when it stops" paragraph moved here with it. */
export const APPROVED_PASS_ENDS: ApprovedParagraph[] = [
  {
    id: "event-pass-ends.md#length",
    find: /^An Event Pass lifts its competition for/,
    why: "HOW LONG the pass lasts. Source of truth: `pass_ends_at` (V582, migration __event_pass_clock_and_credits): the earlier of the first match plus PASS_WINDOW_DAYS and the purchase plus PASS_SAFETY_STOP_DAYS (lib/event-pass-window.ts), read here through the `{{pass:window}}` and `{{pass:stop}}` help tokens. Written 2026-12-08 (plan-limits C2b); it replaces the paragraph that said the pass stopped when the competition was completed or archived or a week after its end date.",
    text: "An Event Pass lifts its competition for 30 days, counted from the competition's first match. A pass also ends 90 days after the day it was bought, played or not, so it ends on the earlier of the two dates.",
  },
  {
    id: "event-pass-ends.md#status-plays-no-part",
    find: /^The competition's status and end date play no part/,
    why: "that neither the competition's status nor its end date ends a pass. Source of truth: `pass_ends_at` reads only the purchase, the clock and the stop; the resolver (lib/entitlements.ts) joins no competition column (C2 report, 'Completed or archived competitions'). Written 2026-12-08.",
    text: "The competition's status and end date play no part. Marking a competition completed or archiving it leaves the pass as it is, and a competition that runs past its planned finish keeps its pass.",
  },
  {
    id: "event-pass-ends.md#active-count",
    find: /^The competition counts against your active-competition limit again/,
    why: "the owner's I2 rule of 2026-12-08: out of the active count while a division is started and unfinished, until PASS_UNDER_WAY_DAYS after the pass ended. Source of truth: `liveUnpassedCompetition` in server/usecases/entitlement-freeze.ts (the hours come from lib/event-pass-window.ts). Written 2026-12-08.",
    text: "The competition counts against your active-competition limit again, with one exception. While a division of it is started and not finished, it stays out of the count for up to 90 days after the pass ended. After that it counts, finished or not.",
  },
];

/** `content/help/billing/plans.md`, the `## Event Pass` section only. */
export const APPROVED_PLANS_PASS: ApprovedParagraph[] = [
  {
    id: "plans.md#event-pass-opening",
    find: /^An Event Pass is a one-time payment that lifts one competition/,
    why: "the pass's scope again, on the page most readers meet first. It said 'for that event's lifetime' until this wave, which V328/V334 contradict. Source of truth: lib/entitlements.ts. RE-APPROVED 2026-09-05 (owner decision: the L rung off sale): the trailing 'it comes in two sizes, and the only difference between them is how big that one event may get' went with the size ladder it introduced. The load-bearing half — 'while that competition is still running' — is untouched, which is the clause this fixture exists to hold. RE-APPROVED 2026-11-22 (Task 14a rewrite): 'lifts one competition while it runs' carries the same clause; the caps are tokens (proseBlocks drops their underscores, which is why the text reads 'percompetition'). RE-APPROVED 2026-12-07 (plan-limits F4): entrants per division is no longer a number on the pass (V577 made it NULL, the format's maximum), so the sentence says 'with entrants per division up to <token>' and the token prints the phrase; the load-bearing clause 'while it runs' is untouched. RE-APPROVED 2026-12-08 (plan-limits C2b): \"while it runs\" became the counted window of `pass_ends_at` (V582), through the `{{pass:window}}` help token. RE-APPROVED 2026-12-13 (plan-limits D8, owner decision: Community 16, Pro 64, Event Pass 128): the pass now holds a number of its own, 128, and the limit is named 'teams or players per division' (a place is one team, pair or player); the figure is still the token, read against plan_entitlements.",
    text: "An Event Pass is a one-time payment that lifts one competition for 30 days, counted from its first match. It raises that competition to {{plan:divisions.percompetition.max:eventpass}} divisions, with teams or players per division up to {{plan:entrants.perdivision.max:eventpass}}, and adds most of Pro's features to it. There is no subscription.",
  },
];


/**
 * Every USER-VISIBLE SURFACE of `content/help/billing/event-pass.md`, in order,
 * as a digest: the frontmatter fields, every heading, and every paragraph, list
 * item and table row.
 *
 * FIX ROUND 3 — this used to say "every paragraph … the WHOLE article" while
 * pinning neither frontmatter nor headings, because `proseBlocks` filters both.
 * A reviewer delivered the wave's two flagship falsehoods through a heading and
 * through `description:` and the suite stayed green. Both surfaces are rendered:
 * `description` is the lead paragraph under the title, the page metadata, and
 * the search-result snippet.
 *
 * The whole article, because every paragraph of it is a claim about this one
 * product — there is no part of it that is not a statement about what a buyer
 * gets and for how long.
 *
 * See `inventoryFaults` for why this is a digest list and not prose, and the
 * header of this file for what to do when it fails.
 *
 * REGENERATED 2026-09-05 — the L rung came off sale (owner decision). Both
 * articles described a size the checkout will no longer sell, and `event-pass.md`
 * led with a two-column M-vs-L comparison table, which was the loudest instance
 * of it in the product. What changed, and what each change was read against
 * before it was re-pinned:
 *
 *   event-pass.md — 21 surfaces gone, 19 back: the "Two sizes: M and L" heading
 *   and its table became a one-column "The pass" table; the "pick the size
 *   before you buy" paragraph became "a competition holds one pass", with the
 *   over-128-entrant reader pointed at Pro; the entrants/divisions bullet, the
 *   AI-credit bullet, the ended-marker sentence, the closed-competition
 *   sentence, the on-Pro paragraph and the last three FAQ answers each lost
 *   their L clause. Every figure re-read against `plan_entitlements`
 *   (event_pass: 128 entrants, 10 divisions, 3% against community's 5%) and
 *   the pass's `ai.credits.monthly` row (read at purchase; it was a typed 25 when this was pinned).
 *
 *   plans.md — 6 surfaces gone, 5 back: the Event Pass section lost its
 *   two-bullet size ladder and its "sized with the pass" credit sentence.
 *   Same sources, same figures.
 *
 * AND AGAIN, same day, three more — all in event-pass.md, all the same
 * sentence fragment: the held marker "Event Pass M active" became
 * "Event Pass active". Owner-approved.
 *
 *   This is the HELD side, which the 2026-09-05 ruling deliberately left
 *   alone, so it needs its own justification rather than inheriting that one.
 *   The letter had become something a buyer meets ONLY AFTER paying: the buy
 *   button reads "Buy the pass", /pricing's ticket and matrix column read
 *   "Event Pass", and `config/stripe-plans.json` names this rung's product
 *   "Seazn Sports Event Pass" — no letter on the checkout line or the receipt.
 *   So the active marker was the single place in the whole purchase naming a
 *   size, and it appeared after the money moved.
 *
 *   The L rung is UNCHANGED and still reads "Event Pass L active", which is
 *   what v17 #294 is about: a $44.99 buyer must not read their competition as
 *   holding the $11.99 product. The rule is `heldRungNeedsNaming` — name a
 *   held rung unless it is exactly the one rung on sale — so the letter comes
 *   back on its own the day a second rung does.
 *
 * RE-PINNED AGAIN 2026-09-07 — four surfaces, two per article, owner-approved
 * before the swap (entitlements v18 W3).
 *
 *   TWO were a FALSE PAID CLAIM, and they are the reason this is not a tidy-up.
 *   Both articles sold the pass as carrying "advanced formats including double
 *   elimination". Read against `plan_entitlements`: `formats.double_elim` is
 *   bool_value TRUE on community and has been since V393 — the format is free,
 *   and the pass was being credited with something every organiser already
 *   has. Replaced with "americano and ladders", which is `formats.advanced`,
 *   FALSE on community and true on both pass rungs, so the sentence now names
 *   what the money actually buys. This is the identical defect W3 fixed in
 *   `pricing.pass.f3`; the dictionaries have a guard for it
 *   (`localePaidOverclaimFaults`) and `content/help/**` did not, because that
 *   guard scans the four locale files and this tree has none. A matrix-backed
 *   guard now covers the billing articles too — see help-copy-truth.test.ts,
 *   "billing help does not sell a format community already grants".
 *
 *   TWO were the retired rung letter on a SELLING surface: plans.md's Event
 *   Pass bullet and event-pass.md's price-table header both read "Event Pass M
 *   — $11.99". The owner took the L rung off sale on 2026-09-05 and the suffix
 *   off every selling surface with it; `/pricing` and `/upgrade` were done in
 *   that wave and in `ad73763ca`, and the help tree still named a size that
 *   appears nowhere a reader can reach it. Figures re-read against
 *   `plan_entitlements` and unchanged (event_pass: 128 entrants, 10 divisions,
 *   4% against community's 5%).
 *
 * Nothing about a pass a customer already HOLDS changed: the "Event Pass M
 * active" marker, the receipt, and the pass's own grants are untouched, and the
 * rung is dormant in `plan_entitlements` rather than deleted.
 *
 * RE-PINNED 2026-09-24 — ONE surface added to event-pass.md, none changed or
 * moved: a "Device links and scorer sheets" bullet in "What the pass includes"
 * (surface 22, after "Advanced formats"). Owner-approved 2026-09-24 (relayed to
 * the implementer by the printable-scorer-sheets controller). The list had left
 * out a key the pass lifts. Read against: `lib/pass-features.ts`
 * (`scoring.device_links` is in PASS_FEATURES); `plan_entitlements` (community
 * FALSE — V240 seed, V117; event_pass and event_pass_l TRUE — V393); and
 * `server/usecases/device-links.ts`, whose ensure, Revoke & reissue and print
 * paths all resolve `requireFeature(…, "scoring.device_links", competition)`,
 * so a pass on THAT competition lifts it. No figure, price or window moved.
 *
 * RE-PINNED 2026-11-02 — that bullet is REMOVED again, one surface gone, none
 * changed or moved (every later surface shifts up one position, digests intact).
 * Owner ruling 2026-11-02 ("make it free"): remote scoring (device links, the
 * scoring QR) and the printed scorer sheets that carry its links are free on
 * every plan, so a pass no longer lifts anything there and the bullet would
 * have sold a Community org what it already has. Read against: `V488`
 * (`scoring.device_links` true on every plan in `plans`); `lib/pass-features.ts`
 * (the key left PASS_FEATURES); `server/usecases/device-links.ts` (no gate call
 * remains). The removed digest was 00924962c38ce30e.
 */
/*
 * RE-PINNED 2026-11-22 (help programme, Task 14a — the billing rewrite). Every
 * surface of event-pass.md, plans.md and add-ons.md was rewritten in the house
 * voice and checked sentence by sentence: driven on the helpview environment
 * where a screen could be reached, code-read (file and line on the Task 14a
 * claim sheet, BL rows) where it could not — every checkout, invoice and
 * proration claim is code-read, because no Stripe sandbox was reachable. A
 * digest proves the wording was CHOSEN, not that it is true: review 1 found
 * three approved paragraphs false (API refusal text quoted as screen copy, a
 * finished competition said to stay finished, the extra organisation priced
 * without its seat), all corrected and re-pinned in fix round 1. Plan
 * figures are now `{{plan:<feature>:<plan>}}` tokens, resolved from
 * plan_entitlements at render, so no digest here pins a number.
 *
 *   event-pass.md — split into three pages. This one keeps what the pass is,
 *   what it changes (a Community / Event Pass / Pro comparison table), the fee
 *   lock (golden "event-pass.md#fee-lock") and where it is offered. Buying moved
 *   to buy-an-event-pass.md and ending to event-pass-ends.md, each now gated
 *   below. Read against lib/entitlements.ts (PASS_END_GRACE_DAYS = 7),
 *   lib/pass-features.ts and server/usecases/registrations/checkout-completion.ts.
 *
 *   plans.md — sections renamed ("Community, the free plan", …); the extra-
 *   organisation rate moved out to billing/groups.md (plans links to it).
 *
 *   add-ons.md — the size pack and extra seat are no longer described (no
 *   screen sells either); extra organisations, their timing, the floor and the
 *   annual divergence are restated. Read against server/usecases/extra-orgs.ts
 *   and lib/billing-group.ts.
 */
// RE-APPROVED 2026-12-07 (plan-limits F4), four surfaces, each read against lib/on-sale.ts and server/help-switches.ts: the price sentence
// (now an {{#onsale event_pass}} block that prints {{price:event_pass}}), the 'pass raises its competition' sentence (entrants per division up to
// the NULL-cap phrase), and the two ends of the 'Where you see it' offer list (the {{#onsale}} block around the buy surfaces).
// RE-APPROVED 2026-12-07 (plan-limits F4 fix round 1), five surfaces, each read against lib/pass-vs-plan.ts, lib/upgrade-page-state.ts and lib/on-sale.ts:
// the description (explains the pass, no longer invites a payment), the one-time-credits bullet (the pricing-page pointer sits in an {{#onsale}} block),
// a held-pass sentence for Pro (the higher number wins on each limit), the Pro offer paragraph (offered where the pass raises a limit Pro caps, Enterprise not,
// every figure a plan token, all inside {{#onsale event_pass}}), and the example (the pass is added, not bought).
// RE-APPROVED 2026-12-07 (plan-limits F5), four surfaces, each read against upgrade/page.tsx and the dictionary's `upgrade.beyondPlan` / `upgrade.beyondPlanTable`:
// the opening ("It is not a subscription": no sentence that invites a payment while the pass is off sale), the Pro offer paragraph (it now quotes the page's own two
// lines and says the comparison lists every row: `PASS_COMPARE_ROWS.map` is unfiltered, only the pass COLUMNS are), 'one pass, one competition' ("a second cannot be
// added to it": true with the pass on or off sale) and the example (Autumn Open "holds" the pass).
export const APPROVED_EVENT_PASS_INVENTORY: string[] = [
  // Re-digested by the implementer 2026-12-15 (pl-p1 #21; owner approved 2026-12-15): surface 33, the Where-you-see-it bullet for the overview button, now says
  // 'the Event Pass button, with the price', because the button no longer prints "from" (one pass rung: the dictionary's pass.entry.buy is 'Event Pass — {price}').
  // Read against dictionaries/en/ui.json and lib/pass-cta.ts; no figure or claim moved, only the button's label.
  // Re-approved by the implementer 2026-12-15 (plan-billing-redesign PR 6, Task 11; owner-approved 2026-12-15): one paragraph added at the end of the Pro offer block (surface 40, one surface more than before; surface 39 is the Pro offer paragraph unchanged, its closing `{{/onsale}}` now sits after the new paragraph): on Plan & Billing, under Event Pass, an owner on Pro is shown the same offer, a line naming only what the pass raises for the plan and an Add a pass button for each competition that can take one. Read against app/o/[orgSlug]/settings/billing/page.tsx (`passOfferable`, `passAxes`, `passKind`) and lib/billing-pass-pitch.ts: the pitch lists only the axes where the pass beats the resolved plan, and a paid plan the pass adds nothing to is offered nothing.
  // Fix round 1 of Task 11 (same date; owner-approved 2026-12-15) re-digests both surfaces: the Pro offer paragraph (surface 39) now lists every axis the derived pitch can name, the divisions, the teams or players, the courts streamed at once, streams to your own channel and the platform fee, with the plan tokens for each figure (courts and own channel were missing), and says nothing is offered where the pass raises none of them; the paragraph after it (surface 40) says the offer is shown to an owner whose organisation is on its own bill, and that an owner covered by someone else's bill is shown no offer and keeps the passes already bought listed. Read against lib/billing-pass-pitch.ts (`passPitchAxes`: size, courts, ownChannel, fee) and the billing page (`passOfferable = isOwner && !isGuestOwner`, R3: past purchases stay for a covered owner). The own-channel line follows owner ruling B: Pro keeps paying one credit per own-channel stream.
  // Re-approved by the implementer for the Enterprise removal, 2026-12-14 (plan-limits PR 5 E3b; owner read pending), Enterprise removed from every surface: the Pro offer paragraph (surface 39) no longer ends with the two sentences about a plan above Pro; the pass is offered on Pro exactly as the paragraph says before them (lib/pass-vs-plan.ts).
  // Owner-approved 2026-12-13 (plan-limits D8): the sentence "An Event Pass is built for one big event: more divisions and bigger draws than Pro, for {{pass:window}}."
  // (surface 7), the same line the pricing page prints beside the ticket. Read against the plan table: the pass holds more divisions and more teams or players per
  // division than Pro (pass-comparison.test.ts asserts it on the live catalogue), and the window is the same token the opening paragraph uses.
  // RE-APPROVED 2026-12-13 (plan-limits D8, owner decision: Community 16, Pro 64, Event Pass 128): three surfaces, the third being the Pro offer paragraph (the pass now raises the teams or players per division as well: 128 against Pro's 64, both plan tokens), read against plan_entitlements' entrants.per_division.max
  // and lib/pass-comparison.ts (`upgrade.limit.entrants`): the 'pass raises its competition' sentence and the comparison table's entrants row now say 'teams or players per division'
  // (a place is one team, pair or player) and every figure is still a plan token.
  // APPROVED 2026-12-13 by owner (plan-limits PR 4 final fix wave): the description of the comparison picture (surface 23, the image alt text) says
  // 'teams or players per division' where it said 'entrants per division' — the row label `upgrade.limit.entrants` approved just above; the picture was re-shot the same
  // day and now shows that label with the 4/15/10 and 16/128/64 figures. One phrase changed, nothing else in the sentence.
  // Owner-approved 2026-12-11 (plan-limits C7): the pass's realtime bullet, and the caption of the comparison picture (it names the three screens rows now). `realtime` governs push vs a timer on the slideshow, court screens and public hub (server/tv/court-view.ts); it does not open them.
  // Owner-approved 2026-12-11, second page (changed after the first approval; plan-limits gate-fix point 5, the new "Live scores update instantly" row): the bullet says "live scores that update instantly on the public pages" where it said "the realtime scoreboard", and the caption lists the fourth row.
  // C3 (2026-12-08): the one-time-credits bullet says until when the credits can be spent. Read against server/usecases/event-pass/credits.ts (an ended pass's credits are in no balance) and billing-groups.ts.
  // REGENERATED 2026-12-08 (plan-limits C2b): the pass's length is read from lib/event-pass-window.ts through the `{{pass:...}}` help tokens, no longer from a
  // lifecycle or an end date. Every changed surface was read against `pass_ends_at` (V582), `starts_pass_clock`, `liveUnpassedCompetition` and the C2 gate table.
  "7af62a47607d7223",
  "7aa057ffbd42dc33",
  "a9ea405a3ad2513e",
  "8ea5b3a5f33cba51",
  // APPROVED 2026-12-14 by owner (discount switch, Task 7 fix round 1): surface 5 (the price paragraph, inside its on-sale block) CHANGED in place: the {{price:event_pass}} amounts are LIST prices, and during a sale the upgrade page shows the lower price and the checkout charges it. Read against lib/discount-checkout.ts withSaleDiscount and components/pass-upgrade.tsx.
  "5ae8c54ee03d0c7a",
  "c27678f55e74fd41",
  "a56736ce6a60ceba",
  "198b83a447e2ab00",
  "72d25d5c1ac4d390",
  "7bc95c0f047118eb",
  "dc6c0d1b03ea81a7",
  "706d0321ece8f9fd",
  "ab2e2ae12553a3ed",
  "cc04b97bd05b9257",
  "38814ac79213129b",
  "6fd8f81c667c0c20",
  "d030ba3a1d7ff0ae",
  "50010d1a099d7766",
  // Re-digested by the implementer 2026-12-23 (player home, Task 11; owner said yes 2026-12-23): 'public player cards', was 'public player profiles', because a player's own public profile is free and is not what the pass lifts. Read against server/public-site/data.ts (`dashboard.player_profiles` is asked for one competition's player card) and app/p/[slug]/page.tsx (a player's own page asks no plan).
  "73defdc92304ec8d",
  "fb9eba15c72d7d99",
  "09ae4cd5cfabd421",
  "ddb295ebbe24002f",
  "bd288754e4016288",
  "47575ba7b53d0edb",
  "30d5c541b4a2dd45",
  // APPROVED 2026-12-13 by owner (plan-limits PR 4 D3): the streaming bullet. Read against lib/stream-cost-line.ts + server/relay/domain/stream-cost.ts (own channel free on the event_pass row, Seazn and composed cost 1; V577).
  // APPROVED 2026-12-14 by owner (phrase "Unlimited streams to your own channel", YouTube only): the streaming bullet's lead is now "With an Event Pass: unlimited streams to your own channel (YouTube).", replacing "Free on an Event Pass: streaming to your own channel, like YouTube." The sentences after it are unchanged and the condition stays in front (only an Event Pass makes an own channel cost no credit: streamCost, V577). The phrase is /pricing's own-channel row (pricing.matrix.streaming.own_channel_free.unlimited).
  "c26669a35688a91f",
  "df08806a9a15530e",
  "b90d6ce033e2aacc",
  "363febc178ed3a6d",
  "013e3950b602f09c",
  "40fbc88927e20225",
  "73aa826ddff87619",
  "ac7b23bcac8cc768",
  "2d831d585759b84c",
  "2c71ecc7e7b6fd93",
  "a0aa3d50e6ac79e4",
  "267ed8149cbec988",
  "0f47d78e0a57fb52",
  "d4f53de3ec6a09af",
  "81b63f22032eff06",
  "5ca9255bef66b31f",
  "45a84a443dd08718",
  "f0524d4cbc061210",
];

/**
 * The WHOLE of `content/help/billing/plans.md`, on the same terms.
 *
 * FIX ROUND 3 — this used to pin only the `## Event Pass` section, so the same
 * falsehood pasted into a sibling section raised zero faults. Scoping by section
 * is exactly how the earlier fee mutation escaped (it landed in a fine-print
 * list, not in a named paragraph), and every section of this file makes a
 * money-bearing claim: the fee ladder, the extra-organisation rate, the
 * proration table. Pinning the section and calling it the file was the same
 * defect as pinning the paragraphs and calling it the article.
 *
 * The cost is that every edit to any plan's copy now needs a re-approval. That
 * is a real tax on whoever edits this page next; it is recorded in the wave
 * notes so it is not mistaken for a broken test.
 */
// RE-APPROVED 2026-12-07 (plan-limits F4): the Event Pass and Pro paragraphs say 'entrants per division up to <token>' (V577 made the cap NULL: the format's maximum).
// RE-APPROVED 2026-12-07 (plan-limits F4 fix round 1): the Event Pass section, the pass row of the fee table, the sentence that explains that row and the Riverside example each sit
// in their own {{#onsale event_pass}} block, so the page stops offering a pass while it is off sale (lib/on-sale.ts). Nothing else on the page moved.
// APPROVED 2026-12-13 by owner (plan-limits PR 4 D2 fix 1, M6): one paragraph added after 'When you reach a limit': how many courts stream at once, through the plan tokens (Community, Pro, Event Pass), and that an OBS stream does not count. Read in full; nothing else on the page moved.
// Re-approved by the implementer 2026-12-15 (plan-billing-redesign PR 6, Task 8; owner-approved 2026-12-15): the Usage bullet now names the five bars (competitions, dashboards, members, teams, clubs), "N of M" / "no limit", amber when nearly full, and the Manage credits link; the limits table gains Teams and Clubs rows (plan tokens teams.max, clubs.max, the same two the Usage bars read through getLimit); the Riverside example reads "2 of N" as the bar draws it. Read against components/billing-usage-bars.tsx and lib/billing-usage.ts.
// Re-approved by the implementer 2026-12-15 (plan-billing-redesign PR 6, Task 17 docs sweep; owner-approved 2026-12-15): the "See your plan" bullet now describes the summary card at the top (plan and status, You pay, Next charge, Card, On this bill, and the one action) instead of the removed "Current plan" card, and the upgrade picture's alt text names the two price tiles (surfaces 7 and 10).
export const APPROVED_PLANS_INVENTORY: string[] = [
  // APPROVED 2026-12-14 by owner (plan-limits PR 5 E3b): the closing section, now 'When Pro is not enough' (two things no plan sells, switched on by our team, read against lib/feature-copy.ts STAFF_GRANTED_FEATURES). Read in full.
  // Re-approved by the implementer for the Enterprise removal, 2026-12-14 (plan-limits PR 5 E3b; owner read pending), Enterprise removed from every surface: the description (surface 2), the limits table (one column fewer: Community and Pro, every figure still a plan token), and the fee table's last row removed.
  // RE-APPROVED 2026-12-13 (plan-limits D8, owner decision: Community 16, Pro 64, Event Pass 128), four surfaces, each read against plan_entitlements' entrants.per_division.max:
  // the limits table's entrants row, the pass's opening, Pro's opening and Enterprise's "no limits" sentence now say "teams or players per division" (a place is one team, pair or
  // player); every figure is still a plan token, and Enterprise keeps its typed "No limit".
  // Owner-approved 2026-12-11 (plan-limits C7), two surfaces: the opening paragraph (the slideshow and court screens are on every plan, Community included: `server/tv/__tests__/screens-every-plan.test.ts` opens both as a Community organisation) and the Pro list's realtime bullet (what `realtime` changes is how fast they update).
  // Owner-approved 2026-12-11, second page (changed after the first approval; plan-limits gate-fix point 5): the Pro list's realtime bullet ("live scores that update instantly on the public pages" for "the realtime scoreboard"), and the caption of the Upgrade-to-Pro picture ("live scores updating instantly" for "the realtime scoreboard": the card line says the new row's words).
  // C3 (2026-12-08): the pass paragraph says until when its credits can be spent. Read against server/usecases/event-pass/credits.ts (an ended pass's credits are in no balance) and billing-groups.ts.
  // REGENERATED 2026-12-08 (plan-limits C2b): the pass's length is read from lib/event-pass-window.ts through the `{{pass:...}}` help tokens, no longer from a
  // lifecycle or an end date. Every changed surface was read against `pass_ends_at` (V582), `starts_pass_clock`, `liveUnpassedCompetition` and the C2 gate table.
  "bc2337dbe88e419f",
  "88512b93d4dbd387",
  "c6896e734d6f2567",
  // Re-digested by the implementer 2026-12-15 (pl-p1 #25 follow-up; owner approved 2026-12-15): surface 4, the opening paragraph, now says live streaming 'from an Android phone' (was 'from a phone'), because the camera app that streams from a phone is Android-only. Read against the marketing streaming copy; no figure, limit or plan claim moved. Remote scoring 'from any phone' is unchanged: it is a web link.
  "465c70e8d1d04f44",
  "a1330a9ad92e694e",
  "fffb7fb8767c562c",
  "811f08f8c505f9dc",
  "eeab9d246cbfed18",
  "30b74e6a4b004fc6",
  "e8c5ad6b6af1b43f",
  "0a643f38160e341c",
  "81b84055a5d70271",
  "a20501ea0d945ea6",
  "63157ec501d6eb09",
  "d3a62a5c553b9fd0",
  "7100b700a99107b4",
  "885e32db7b02f497",
  "61dfc6b7516447ab",
  "2435debb0be9451f",
  "861c87da6f9891d6",
  "dbd852c47d3e7828",
  "10408b5aff5e5b86",
  "3ab04ac744228dfb",
  "d49dd18965653f8d",
  "b3d6a35eb89bf4aa",
  "24b56aca3896efce",
  "8d492ed84863d364",
  "33ab85e02777059c",
  "2a074af93f4c9265",
  "a07947b88760f99c",
  "24e84b06c5058fca",
  "1da46ed0536d69c4",
  "89ef41b18d0a9ebd",
  "e5d08ca88472b094",
  "631d2073630b49af",
  "9dab01ca4e2d1286",
  "3051b1364a98c37a",
  // Re-digested by the implementer 2026-12-23 (player home, Task 11; owner said yes 2026-12-23): the Pro list says 'public player cards', was 'public player profiles', and that a player's own public profile is free on every plan. Read against server/public-site/data.ts (`dashboard.player_profiles` is asked for one competition's player card) and app/p/[slug]/page.tsx (a player's own page asks no plan).
  "b19e2931c81dba45",
  "d030ba3a1d7ff0ae",
  "6fd8f81c667c0c20",
  "fb9eba15c72d7d99",
  "27d809e44bcd0c50",
  "de40e564e0c514b0",
  "85507f8c30071ee8",
  "833fd3615cb630fd",
  "ccbae72f993426e3",
  "64292216a6fb9bd2",
  "781ff1aa18a168a6",
  // APPROVED 2026-12-14 by owner (discount switch, Task 7; new wording, approved as is): five surfaces added between 'Several organisations on one bill' and 'The platform fee on entry fees', none changed or moved: the 'When a sale is running' heading and its four
  // paragraphs (what a sale is and that it applies on its own with no code box; Pro, for a billing group that has never had Pro, off the first payment; Seazn credit packs, off the pack's
  // total; the Event Pass, inside its own {{#onsale event_pass}} block). Read against lib/discount-checkout.ts (withSaleDiscount drops allow_promotion_codes), lib/discount-eligibility.ts
  // (proDiscountEligible: no trial stamp and no Stripe subscription) and the Task 0 Stripe proof (the discount lands on the first paid invoice after the trial, renewals full). No figure is typed.
  "7568fc08d2c11ce4",
  // APPROVED 2026-12-14 by owner (discount switch, Task 7 fix round 1): the next two surfaces CHANGED in place. The general paragraph now says 'the price shown at checkout is the price you pay' and 'a checkout that carries the sale has no promotion-code box' (a Pro checkout for a group that has had Pro carries no sale, so it keeps the box); the Pro paragraph adds that such a group may still see the sale on the pricing page (shown to every visitor, pricing/page.tsx) but pays the usual price and its checkout keeps the box (api/billing/checkout/route.ts proDiscountEligible).
  // APPROVED 2026-12-14 by owner (discount switch, Task 7 fix round 2): the general paragraph (surface 47) CHANGED in place: 'the price shown on the buy screens is the price you pay' replaces 'the price shown at checkout', which is not true on Stripe's page for a Pro trial (it shows 0 due today).
  "4bd5b8bfc6fdcbc3",
  // APPROVED 2026-12-14 by owner (billing redesign PR 6, Task 3 review follow-up; the reworded sentence approved exactly as sent): the Pro paragraph (surface 49) CHANGED in place. 'The discount starts with the invoice at the end of the free trial and covers the payments the sale names: the first payment, the first few monthly payments, or a yearly payer's whole first year' replaces 'comes off the first payment ... for the first month, or for the first few months when the sale says so' (the sale's length is staff-set, 1 to 12 months: lib/discount-products.ts, discount-coupon.ts). The sibling sentence in change-plan.md is not digest-pinned, was approved in the same ruling and is pinned by help-discount-sale-copy.test.ts. No figure is typed.
  "5a78d73ffeca2c33",
  "0cf8c55a48de3c86",
  "6aa7487de1b7d501",
  "f8caf2ade16bbe59",
  "3346f44e2631b5f2",
  "63402ce5db94d1d1",
  "d2190ce79f9684a3",
  "f7674113571934df",
  "a2273408e56ca0ec",
  "9f02f03d3e03b9a1",
  // RE-APPROVED 2026-12-22 (P2, who bears Stripe's card fee; owner-confirmed against Stripe's docs): surface 61, the sentence under the fee
  // table, says "Stripe's card processing fee comes out of this platform fee, not your share" for "Stripe's own card processing fee is
  // separate". Read against server/usecases/registrations/checkout.ts (destination charge: transfer_data.destination + application_fee_amount,
  // no on_behalf_of) and server/usecases/stripe-connect.ts (fees_collector "application"). Nothing else on the page moved; no figure is typed.
  // RE-APPROVED 2026-12-22 (owner ruling the same day: the organiser pays Stripe's card fee exactly, after payment): surface 61 now says
  // "You pay Stripe's card processing fee on top of this platform fee, taken from your payout after each payment, exactly as Stripe charges
  // it". Read against server/usecases/registrations/card-fee.ts (reverses the charge's balance-transaction fee off its transfer) and its
  // caller billing-events/checkout.ts. Nothing else on the page moved; no figure is typed.
  "36abe249fa6fd785",
  "c6e999a2c385aede",
];

/**
 * The WHOLE of `content/help/billing/add-ons.md` (v17 gap wave 7, task 7, #299).
 *
 * WHY A BRAND-NEW ARTICLE IS GATED FROM DAY ONE, rather than after it has
 * carried a falsehood the way the two above did. Everything on this page is a
 * statement about money an organiser is charged — what each add-on costs, on
 * what cadence, who may buy it, and what happens when it stops — and it makes
 * the rate claim (`no more than half the base rate`) that this wave has now
 * spent four rounds correcting on other surfaces. The two articles above were
 * pinned only after a lexical rule was measured at 1/12, 0/12, 6/30 and 1/40
 * against sets their own authors had not written; there is no reason to repeat
 * that experiment on a page whose claims are the same shape.
 *
 * ── A GATE PROVES DELIBERATE, NEVER TRUE ─────────────────────────────────────
 * Round 1 of this article was inventory-approved and shipped THREE false money
 * claims, and the `why` notes below named the very files that contradicted
 * them. That is not a defect in the gate; it is the gate's contract. Approving
 * a digest records that somebody chose these words — it cannot record that they
 * checked them. So each bullet below now states WHAT IS ASSERTED, in the words
 * the article uses, next to the code that decides it. Re-approving means
 * reading the file and confirming the assertion still holds, not re-recording
 * a hash.
 *
 * WHAT THE ARTICLE ASSERTS, AND WHAT DECIDES IT:
 *
 *  - (Re-approved 2026-11-23: the page rewritten
 *    for places our team arranges.) Every changed surface re-read against:
 *    no screen sells a place — `app/api/billing/extra-orgs/route.ts`
 *    (`requireSuperadmin`) and the Add-ons page (since folded into Plan &
 *    Billing, PR 6 Task 10: its `contactHref("more-orgs")` link is now
 *    `components/billing-orgs-line.tsx`, drawn under the group panel's list on
 *    `app/o/[orgSlug]/settings/billing/page.tsx`; `addOns.extraOrgs.staffOnly`
 *    went with the page); a place costs the plan's tier-2 rate on
 *    the bill's own cadence — `config/stripe-plans.json` `org_addons`, one per
 *    interval, held to `tiers[up_to=inf]` by `extra-org-price-parity.test.ts`;
 *    the payer's email on every change — `staffSetExtraOrgPlaces` queues
 *    `extra_org_places_changed`; an organisation already on the bill leaves the
 *    plan count in the same update — `staffWrite`'s combined update; a monthly raise goes on the next invoice, a yearly one is charged
 *    at once and refused on a decline (`raiseParams`, `error_if_incomplete`,
 *    409 `card_declined`), and a trial charges nothing (`billing.trialing`, every
 *    write `none`); a lowering takes effect now with no refund (`none`); the
 *    floor is the staff path's 423 from `ridersInUse`; the next organisation
 *    lands free on an unused paid place — `nextAttachOnPaidPlace`. The picture
 *    of the removed stepper (add-ons.webp) was dropped, not re-taken.
 *  - (Follow-up, same day.) Two additions cost nothing on either cycle:
 *    places this period already paid for come back free (`staffWrite`'s
 *    `free = max(previous, paidMark)`, written `none`), and a place covering an
 *    organisation already on the bill nets against the plan credit in the same
 *    update; the payer's email says each
 *    (`lib/email-templates/extra-org-places-changed.ts` `timingKey`:
 *    `timing.none`, `timing.nowNoCharge`). The Community notice is quoted as it
 *    reads after the follow-up ("Upgrade to go past the Community limit").
 *  - (Final fix wave, same branch.) The follow-up's "the payer's email says so"
 *    was true on a yearly bill only: a MONTHLY raise books no invoice at the
 *    click, so `invoiceTotalMinor` is never read and the email fell back to
 *    "charged on your next invoice". `staffWrite` now reads the customer's
 *    pending invoice items around the one update, and the email says
 *    `timing.nextInvoiceNoCharge` when what that update booked nets to nothing or
 *    to a credit. The help sentence is unchanged, so no digest here moved.
 *
 *  - (Re-approved 2026-11-23.) "An
 *    organisation that joins through an extra place is charged once, for the
 *    extra place … every month on a monthly bill, every year on a yearly one …
 *    Not again as an organisation on the bill", and the same in the example.
 *    The rider bills on the plan item's own cycle: `config/stripe-plans.json`
 *    holds one `org_addons` entry per (plan, interval), and staffSetExtraOrgPlaces, the
 *    webhook converge and the interval switch pick it by `itemCadence` of the
 *    plan item. The plan item leaves an organisation on a PAID extra place out
 *    of its count: `lib/billing-group.ts` `billablePlanQuantity` (activeOrgs −
 *    paidRiderPlacesInUse). This replaced "charged twice … every month, even
 *    when your plan is billed yearly" and "costs more than one inside it",
 *    both made false by the one-charge-per-place rule and the cycle-matched price. A minimal edit; the page was rewritten afterwards.
 *
 *  - "the credits themselves never expire", one-time, whole-wallet.
 *    `config/stripe-plans.json` `packs[]` (no `interval`), and
 *    `lib/entitlements.ts` `addonBonusForWallet` keying the sum on
 *    `coalesce(group_subscription_id, org_id)`.
 *
 *  - "raises ONE organisation's member limit by one", monthly, payer-only, and
 *    "added to your next invoice rather than charged on the spot".
 *    `server/usecases/extra-seats.ts` — `requireBillingOwner` (payer gate), a
 *    subscription ITEM on the group's existing subscription (`:79`), and
 *    `proration_behavior: "create_prorations"` on create/raise (`:75`, `:83`)
 *    against `"none"` on removal (`:64`). ROUND 1 SAID "charged pro rata
 *    straight away" AND WAS WRONG: `create_prorations` books the adjustment
 *    onto the NEXT INVOICE rather than charging immediately — stated in
 *    `server/usecases/billing-events/addon-pricing.ts:57-59`, and the product's own UI copy
 *    already had it right (`en/ui.json` `addOns.extraOrg.prorateUp`, removed
 *    with the self-serve control, which
 *    deliberately did not say "now").
 *
 *  - (Withdrawn: the size pack stopped being sold, so no help sentence says "raises ONE competition's
 *    limit by 32" any more. A pack bought before then still lifts its competition, through
 *    `addonBonusForWallet`'s `target_competition_id` predicate: a comp-scoped row cannot match an
 *    org-level cap read.)
 *
 *  - "Pro covers 5 and Pro Plus covers 10" — `plan_entitlements.orgs.max_owned`,
 *    set by V314. Asserted against the LIVE matrix, not restated here.
 *
 *  - "no more than half the base rate" for a slot INSIDE the plan, and "on a
 *    monthly bill it matches that half rate exactly, and on an annual bill it
 *    does not … about a third more over a year".
 *    `lib/org-addons.ts:95-107` names this exact trap: the rider is a MONTHLY
 *    price on every plan, so an annual Pro group pays 900/month (~10800/year)
 *    for a rider against 7900/year for an in-plan slot. Measured from the seed:
 *    Pro $108/yr vs $79/yr (+36.7%), Pro Plus $228/yr vs $163/yr (+39.9%).
 *    ROUND 1 SAID "charged at exactly that same rate" AND WAS WRONG — an
 *    unqualified comparative price claim one clause after the one it had just
 *    qualified.
 *
 *  - "An extra seat stops you adding members, and makes the ones over the
 *    limit read-only … owners never are."
 *    `frozenMemberIds` (`entitlement-freeze.ts:103`) reads
 *    `getLimit(orgId, "members.max")`, which SUMS the add-on bonus, and exempts
 *    owners explicitly. ROUND 2 SAID "re-checked on every write" AND OVERSTATED
 *    IT: `assertMemberNotFrozen` has exactly ONE production call site,
 *    `server/api-v1/auth.ts:213-214`, gated on `via: session` AND
 *    `scope === "write"` AND `role === "admin"` — a bearer token returns from
 *    `apiKeyAuth` first, so API-KEY writes are never freeze-checked. What IS
 *    enforced everywhere is ADMISSION: `lib/invites.ts:63-69` counts the quota
 *    and throws `PaymentRequiredError` inside the same transaction as the
 *    invite grant. Role changes among owner/admin/viewer no longer check seats
 *    (the scorer pool and its promotion gate were retired in #707).
 *
 *    ROUND 3'S REPLACEMENT WAS ALSO WRONG about the surface: it said "enforced
 *    on our public API today", but on that API the normal caller is a bearer
 *    `sc_` key and `server/api-v1/auth.ts:204` (`if (token) return apiKeyAuth(...)`) returns
 *    BEFORE the check — so API-key clients are not checked either. (Cited as
 *    `server/api-v1/auth.ts:210` for two rounds; :210 is a comment.)
 *
 *    AND ROUND 3'S OTHER HALF WAS FALSE OUTRIGHT. It said the freeze reaches
 *    "not the app's own screens". `lib/client-v1.ts:23-27` sends only
 *    `Content-Type` — no `Authorization` — so an in-app component hitting
 *    `/api/v1/orgs/**` takes the SESSION branch of `requireOrgAuth` and IS
 *    freeze-checked. Five screens write through it: `components/api-keys.tsx`
 *    (Settings → API), `components/news/composer.tsx`,
 *    `components/org-sponsors.tsx`, `components/sponsors/package-list.tsx` and
 *    `components/org-payment-instructions.tsx`. An admin over `members.max`
 *    would have read this article, been told the app was exempt, and then hit a
 *    402 in Settings → API and the news composer.
 *
 *    THE GUARD PINNED THAT FALSEHOOD, and the reason generalises: it counted
 *    the 13 `app/api/v1/**` routes reaching `requireOrgAuth` and never asked
 *    WHO CALLS THEM. Counting a surface proves its SIZE, never its REACH. It
 *    now discovers the in-app callers, requires each to be declared with the
 *    surface name the copy uses, requires the copy to name every one, and
 *    asserts no caller sends an `Authorization` header — which is the fact that
 *    makes them session-authenticated and therefore freeze-checked.
 *
 *  - "An extra organisation does not freeze anything … what it loses is the
 *    ability to add another."
 *    `orgs.max_owned` IS NOT A FREEZE AXIS. `entitlement-freeze.ts` freezes
 *    exactly two things — `competitions.max_active` (`:64`) and `members.max`
 *    (`:104`) — and `lib/billing-group.ts:411-414` states the cap is
 *    ADMISSION-ONLY: `assertWithinGroupCap` checks `count + 1 > limit` on the
 *    way IN and "is never re-evaluated against organisations that already
 *    exist". ROUND 1 CLAIMED THE EXCESS FREEZES AND WAS WRONG. The companion
 *    claim — that you cannot cancel your way over the line — is the 423 usage
 *    floor in `server/usecases/extra-orgs.ts:144-166`.
 *
 *  - "nothing is deleted" — `lib/entitlements.ts` `COUNTING_ADDON_STATUSES`:
 *    'canceled' is frozen-not-deleted (V323).
 *
 * NOT PINNED BY THIS INVENTORY, and therefore free to rot: link TARGETS.
 * `claimSurfaces` reduces `[text](/url)` to `text`, so repointing a `mailto:`
 * or a help URL raises zero faults here. (Distinct from the link-TITLE hole,
 * filed as #338.)
 */
export const APPROVED_ADD_ONS_INVENTORY: string[] = [
  // Re-approved by the implementer for the Add-ons tab's fold into Plan & Billing, 2026-12-15 (plan-billing-redesign PR 6, Task 10; owner-approved 2026-12-15): the intro (surface 4), the contact paragraph (surface 7) and the "Who sees what" section (surfaces 23 to 28, one surface more than before) now say that the places and the Contact link live in "Who's on this bill" on Plan & Billing and are seen by the person who pays (`app/o/[orgSlug]/settings/billing/page.tsx`: `isPayer && sub.id` mounts `BillingGroupPanel` with `BillingOrgsLine` as its footer; the panel hides for a solo organisation with nothing to add, `groupView.hidden`); no billing claim moved.
  // APPROVED 2026-12-14 by owner (plan-limits PR 5 E3b): the 'no limit on organisations' bullet (surface 27, add-ons.md line 46; the unlimited sentence is reached only through a staff NULL override, and is now the `unlimited` arm of `orgFacts` in lib/billing-group-view.ts drawn by `components/billing-orgs-line.tsx`, since the Add-ons page (`add-ons/page.tsx`) was folded into Plan & Billing). Read in full.
  // Re-approved by the implementer for the Enterprise removal, 2026-12-14 (plan-limits PR 5 E3b; owner read pending), Enterprise removed from every surface: the 'one subscription already covers several organisations' sentence (surface 6).
  "95758731e8170665",
  "94b108e21eafe2f6",
  "e3cae01efe43902a",
  "a3603b52d63810ae",
  "d5f73bda47875d4e",
  "210c42d9fa0f46bd",
  "88b9da917b9a67d5",
  "03c8991969e0e055",
  "3012d686ceadee92",
  "c4e89769e58b81d5",
  "36f84075443dcc09",
  "4f3fd0287d6085ec",
  "a84a02b69193d6fa",
  "906c22963d6a4e32",
  "eedb10dc74a83f20",
  "9db05860e539f444",
  "15c7df9dfcc5c211",
  "4a5cbc142ba200f0",
  "8401712847974b34",
  "f60b3b7a8d596e7e",
  "9cc3c79497662c18",
  "a4f8a535efd410b9",
  "32b653c8f1ee0204",
  "7ea40b4b7e87614f",
  "6f7a2ec6bc9d9862",
  "d642326b63968b97",
  "15121bcfcb96718b",
  "0a3b725742168c73",
  "43f5dd1ed53b3332",
  "e2582369e969a0ad",
  "902edb76c61603ca",
  "960a7c4066c63744",
  "5579e3868c146d8a",
  "16ff7beb0cc8f08f",
  "fc28ee19aff958ad",
  "b121e1d12d78af05",
  "c862ba5004826fac",
];

/**
 * The WHOLE of `content/help/billing/groups.md` (v17 gap wave 7, task 7, round 3).
 *
 * GATED BECAUSE THE VOCABULARY WAS MEASURED AT 0/24 ON IT. Off-vocabulary false
 * rate claims pasted into this file — "costs 50% of the base rate", "half as
 * much as the first", "half of what the plan costs", plus native es/fr/nl —
 * shipped 119/119 green, as did an entire new help article. The same edit to
 * the gated `add-ons.md` redded immediately.
 *
 * That number also bears on the computed half-rate axis in
 * `help-copy-truth.test.ts`: the axis is computed THROUGH `en.halfClaim`, so
 * membership was being decided by a regex that catches almost nothing. Gating
 * the two articles on the axis is what makes the axis mean something.
 *
 * WHAT THIS ARTICLE ASSERTS, AND WHAT DECIDES IT (re-approved in Task 14b,
 * when the 3,300-word page was split by job; adding, removing and handing over
 * now live in add-an-organisation.md, remove-an-organisation.md and
 * hand-over-a-bill.md, which make NO half-rate claim and so are off the axis;
 * each has its own inventory further down):
 *  - the extra-organisation rate, once ("What it costs"), BOUNDED BY THE PLAN'S
 *    LIMIT — `stripe-plans.json`'s graduated tiers via `riderClaimShape`; only
 *    "no more than half" is true in all twenty plan x interval x currency
 *    combinations. The first re-approval in Task 14b froze the unbounded
 *    sentence; fix round 1 bounded it. No price is typed: the page links
 *    /pricing and says the attach dialog shows the amount (`previewAttachCharge`).
 *    Re-approved 2026-11-23, two blocks: the
 *    attach's timing by cadence — `raiseParams` sent by `syncGroupQuantityTx`,
 *    a decline refused (`error_if_incomplete`); and past the limit our team
 *    adds places (the contact link), each at the tier-2 rate on the bill's
 *    cadence and charged ONCE — `billablePlanQuantity` (lib/billing-group.ts)
 *    takes an organisation on a paid place off the plan item. It replaced
 *    "charged twice", which stopped being true once one charge per extra place became the rule.
 *  - the organisation caps and the fee ladder — `{{plan:…}}` tokens, read from
 *    plan_entitlements at render.
 *  - the fee lock — first-wins stamp in
 *    `registrations/checkout-completion.ts:465`.
 *  - who pays and what the payer can open — `page-auth.ts:199-245`
 *    (`requireBillingPage`), the guest owner's `billing.billedBy.named`
 *    (`o/[orgSlug]/settings/billing/page.tsx:403-410`).
 *  - the every-organisation-suspended answer — `groupOrgLimit`
 *    (`lib/billing-group.ts:183-221`); its two claims are also pinned by
 *    `server/__tests__/help-groups-suspension.test.ts`.
 *  - the payer deleting their account — `app/api/users/me/route.ts:104-121`
 *    moves `owner_user_id` only, so the departing payer's card stays on the
 *    Stripe customer and keeps paying (contrast `finishHandover`,
 *    `billing-groups.ts:1955-1970`).
 *
 *    THE GATE PROVES DELIBERATE, NEVER TRUE. The first Task 14b re-approval
 *    claimed every surface had been re-read and still froze an unbounded rate
 *    claim (review 14b-1, I1). Fix round 1 re-read each surface against the
 *    file named beside it, the rate sentence against the seat count AND the
 *    add-on, before these digests were taken.
 */
// RE-APPROVED 2026-12-10 (plan-limits C5), one surface: the FAQ 'Does an Event Pass count toward the subscription?' is gone with the credit it described
// (a pass no longer counts toward Pro). Read against api/billing/checkout/route.ts and billing-events/subscriptions.ts.
// Re-approved by the implementer 2026-12-15 (plan-billing-redesign PR 6, Task 17 docs sweep; owner-approved 2026-12-15): the groups-panel picture's alt text also names the places left, which the recaptured panel now shows (surface 6).
export const APPROVED_GROUPS_INVENTORY: string[] = [
  // Re-approved by the implementer for the Add-ons tab's fold into Plan & Billing, 2026-12-15 (plan-billing-redesign PR 6, Task 10; owner-approved 2026-12-15): the two surfaces that named the panel's old heading ("Organisations on this bill", now "Who's on this bill", `billing.group.title`) and the Add-ons page the payer could open ("Plan & Billing and Credits" now); no billing claim moved.
  // Re-approved by the implementer for the Enterprise removal, 2026-12-14 (plan-limits PR 5 E3b; owner read pending), Enterprise removed from every surface: the 'Pro has room for' sentence (surface 9) and the fee table's last row removed.
  "70406cfe0fe3385a",
  "fcb8972949352205",
  "82ad58f71300bb0b",
  "79ff0430b6bd8934",
  "b4eb6c67893cc4fb",
  "ff4b4d3ba3a7b3bf",
  "960ffcbe3004ff7a",
  "005cddaa95e0d04e",
  "9449a508df1599fc",
  "32ab7fcccdf14c08",
  "9e428b3ee9865afa",
  "f78e9f343b9dc2e8",
  "d2190ce79f9684a3",
  "27c6b59daf2c3d91",
  "9f02f03d3e03b9a1",
  "bd07c455c52c10a9",
  "ddc8366bdf93737f",
  "c79b2af04f0b802c",
  "28aee6c7e00e1c33",
  "15317f9c60cde9f8",
  "f5599c0a037f5c56",
  "63a4368110cb3fad",
  "3160c0ca4b86cc3e",
  "4b35ab3a3bb36666",
  "5443214e8391453a",
  "2b57b36732a3e9fb",
  "8ed00131d3fa9ba5",
  "09c784bdca897d29",
  "b58acc6ca8ca98b8",
  "12ebb72943dc687d",
  "8e1aace7550e05ab",
  "cf9d1c2ac0db4086",
];

/**
 * The WHOLE of `content/help/getting-started/create-your-organisation.md`
 * (v17 gap wave 7, task 7, round 3).
 *
 * A file nothing in this wave had opened until the review found it stating the
 * extra-organisation rate at `:25`. Small, and gated for the same measured
 * reason as `groups.md`: it is a funnel page, it quotes the fee ladder and the
 * plan org caps, and the vocabulary that was supposedly defending it scored
 * 0/24.
 *
 * WHAT IT ASSERTS (as of Task 15, 2026-11-22): the org caps (`orgs.max_owned`,
 * as tokens) and the extra-organisation rate (`riderClaimShape`). Until then it
 * also carried the fee ladder, the "Who can see my organisation?" surface
 * (re-approved 2026-09-27 and 2026-11-04 for the draft-is-unlisted ruling and
 * the `/shared` to `/live` move) and the Community card-fee line; those claims
 * now live in sharing/visibility, billing/plans and registration/card-payments.
 * Re-approved 2026-11-22 (help rewrite, Task 15): the page was rewritten as a
 * first-run walkthrough, every sentence driven on a fresh Community
 * organisation (the Task 15 claim sheet). It still states the half-rate
 * claim (`More than one organisation`, via `riderClaimShape`), so it stays on
 * the axis; the fee ladder and the "Community can take card entry fees" lines
 * are gone from it (they live in billing/plans and registration/card-payments),
 * and the org caps are `{{plan:orgs.max_owned:<plan>}}` tokens now.
 */
export const APPROVED_CREATE_ORG_INVENTORY: string[] = [
  // Re-approved by the implementer for the Enterprise removal, 2026-12-14 (plan-limits PR 5 E3b; owner read pending), Enterprise removed from every surface: the last surface, the organisation-limits sentence, no longer says Enterprise has no limit; the Community and Pro figures are still plan tokens.
  "5a9aee8c75f74828",
  "d3dcc5ae5e5144b2",
  "01c8b9f70653ba9b",
  "846c6823434c596f",
  "bf7f406496864320",
  "5e7d8f4d27fca829",
  "e45d3bb712ecbeab",
  "17f097713e42ad85",
  "4453b9202a720e5c",
  // Re-approved by the implementer, 2026-12-21 (org-name banner, spec 2026-12-21; owner read pending): two surfaces ADDED at the head of
  // "Rename it", nothing else moved. Read against components/org-name-note.tsx (the en strings, "Save name", "Keep this name"),
  // server/usecases/org-name-note.ts (editors only, while organizations.name_unconfirmed is set), lib/auth.ts ensureActiveOrg and
  // lib/funnel.ts createFromDraft (the two invented names, "{name} organisers" in en) and app/api/orgs/[id]/route.ts (Save, Keep and any
  // rename clear the mark for good). No plan, fee or limit is named.
  "73761f1f60495d4b",
  "f9d6e6c4b3f028f0",
  "12f83290bbb28b7c",
  "558194f7113b1b1b",
  "37024e593784619d",
  "8aba1d2e765244ba",
  "2674f36a611bc43e",
  "d898de463fbff782",
  "52cbbb4e48a82d5a",
  "4a2babaa72369f2e",
  "57618eb0b22ecf4c",
  "4ebd7de2485ce0ae",
  "03954b968d97d2e2",
  "02a009f67c401f8a",
  "3790279f7d19b1d3",
  // Re-approved by the implementer, 2026-12-16 (one time zone, the organisation's; owner read pending): the closing line now says creating an organisation never asks for a timezone and that a note on its home page offers the device's zone or another one; read against components/org-time-zone-note.tsx and the create flow (lib/auth.ts createOrgForUser names no zone). Nothing about plans, fees or limits changed.
  "36e1bf77be5cf4fb",
  "f553103e10e1938a",
  "c330f603bc8296d7",
  "6426f03ec202aa42",
  "cea842d2258fc426",
  "7ad2690b11e9dbdf",
  "9b651647cd419ff3",
  "132a54193ffec46d"
];

/** Every user-visible surface of `content/help/billing/buy-an-event-pass.md`,
 *  split out of event-pass.md in Task 14a (2026-11-22). Who can buy, the
 *  checkout, the refusals and when a competition closes to passes — each read
 *  against app/api/billing/pass-checkout/route.ts and lib/entitlements.ts
 *  and driven on the helpview environment (Task 14a claim sheet). Gated from day
 *  one: it is money copy. */
// RE-APPROVED 2026-12-07 (plan-limits F4): the buying sections sit in one {{#onsale event_pass}} block (with the closing marker and the example's own block),
// and the opening paragraph now points a holder of a pass at the pages that explain it. Read against lib/on-sale.ts: the switch gates new sales only.
// RE-APPROVED 2026-12-07 (plan-limits F4 fix round 1), two surfaces: the description (explains how a pass reaches a competition, no longer invites a payment) and the
// 'Your plan already covers it' bullet (the upgrade-page quote is Enterprise's; Pro is offered a pass where it raises a limit Pro caps). Read against lib/pass-vs-plan.ts.
// RE-APPROVED 2026-12-07 (plan-limits F5), one surface: the description now names only what the page says with the pass on or off sale (starting Pro after a pass, and
// archiving a competition that holds one), since the off-sale body no longer has 'who it is for' or 'what you get afterwards'. Read against the page's own sections.
// RE-APPROVED 2026-12-10 (plan-limits C5), three surfaces: the price of a pass no longer counts toward Pro, so the 'Starting Pro after a pass' section and its
// sentence are gone, the archive-not-delete sentence sits under its own heading, and the description no longer names the Pro step. Read against
// api/billing/checkout/route.ts (Pro's own price, no discount) and billing-events/subscriptions.ts (nothing is put on the customer's balance).
// RE-APPROVED 2026-12-10 (plan-limits C6), one surface moved: the buying-late example sits under 'Buy it', right after the paragraph it illustrates, instead of
// at the foot of the page under the archive-not-delete sentence. Its words are unchanged; it is now inside the buying section's own on-sale block, so it
// has no block of its own. Read against the page.
export const APPROVED_BUY_PASS_INVENTORY: string[] = [
  // Re-digested by the implementer 2026-12-15 (pl-p1 #21; owner approved 2026-12-15): surface 6, step 1 of buying, now says 'choose the Event Pass button, which shows the
  // price' (the button no longer prints "from": one pass rung, pass.entry.buy is 'Event Pass — {price}'). Only the button's label moved.
  // Re-approved by the implementer 2026-12-15 (plan-billing-redesign PR 6, Task 11; owner-approved 2026-12-15): the "Buy it" steps (surface 7) name the button on Plan & Billing as "Add a pass" (it read "Upgrade — from"): each competition the offer lists links to its own upgrade page with that label (components/billing-pass-offer.tsx, dictionary key billing.pitch.cta). Nothing else in the steps moved.
  // Re-approved by the implementer for the Enterprise removal, 2026-12-14 (plan-limits PR 5 E3b; owner read pending), Enterprise removed from every surface: the 'Your plan already covers it' bullet (surface 18) names Pro only; the upgrade page's own line for a plan that already covers everything is not reachable from a plan a customer can hold (lib/pass-vs-plan.ts).
  // REGENERATED 2026-12-08 (plan-limits C2b): the pass's length is read from lib/event-pass-window.ts through the `{{pass:...}}` help tokens, no longer from a
  // lifecycle or an end date. Every changed surface was read against `pass_ends_at` (V582), `starts_pass_clock`, `liveUnpassedCompetition` and the C2 gate table.
  "c73139ddc9789671",
  "e0957b3d737c2189",
  "dea2ec39ded036dd",
  "1fae9072aac938de",
  "da2c0e6e1cdb899a",
  "96ef6868cf0aa234",
  "089401a6d33dc26a",
  "0a6600ce9f63560a",
  "244042365e1e3e62",
  "b7a74fc45ac93040",
  "032eebba1c4b0c2e",
  "d682fb5bdc0fb1f7",
  "d6bb793bdd9153a7",
  "676b8f60a1cf656c",
  "99472764b41be9b0",
  // APPROVED 2026-12-14 by owner (discount switch, Task 7; new wording, approved as is): ONE surface added, after the "paid for twice" bullet: the 'A sale applies on its own' bullet under Paying. Read against lib/discount-checkout.ts withSaleDiscount (a sale coupon replaces allow_promotion_codes, so the checkout has no code box), lib/billing.ts buildPassCheckoutParams and components/pass-upgrade.tsx (the upgrade page draws the struck list price, the price paid and the chip). No figure is typed.
  // APPROVED 2026-12-14 by owner (discount switch, Task 7 fix round 1): this bullet CHANGED in place (same position): it now says 'a checkout that carries the sale has no promotion-code box', not 'the checkout' (a Pro checkout for a group that has had Pro keeps the box, so the broad claim was wrong).
  "670c3761957908ad",
  "ddb02a507c342d14",
  "141f98762fb2f282",
  "bc75fb3ed3edaef2",
  "a75386d8147ad724",
  "83a8e47b6c695587",
  "95247b4cc6e5b740",
  "694df755f6b5b539",
  "797b2fbf88eb759b",
  "e5d08ca88472b094",
  "578eb91da4c59a49",
  "487e95de5aeef702",
];

/** Every user-visible surface of `content/help/billing/event-pass-ends.md`,
 *  split out of event-pass.md in Task 14a (2026-11-22). When the pass stops,
 *  what the reader sees, what changes (the fee lock included) and how to get
 *  it back. Read against lib/entitlements.ts (PASS_END_GRACE_DAYS = 7) and
 *  driven on the helpview environment. */
export const APPROVED_PASS_ENDS_INVENTORY: string[] = [
  // Owner-approved 2026-12-11 (plan-limits C7): the Realtime bullet. The slideshow, court screens and public pages stay open on every plan and refresh on a timer without `realtime` (server/tv/court-view.ts, app/slideshow/*/page.tsx, the public hub), so the sentence no longer says they stop working. Read against the same three files.
  // Owner-approved 2026-12-11, second page (changed after the first approval; plan-limits gate-fix point 5): it names "live scores on the public pages" where it said "the realtime scoreboard", to agree with the new row.
  // C4b (2026-12-10, owner ruling of that day): the Automatic tools bullet no longer says the Discipline tab asks for an upgrade. A division that already has suspension rules switched on or any suspension recorded keeps its list, its decisions, a manual record, the team sheet check, the pad banner and the desk's bans to review; its rules show read-only; a division with neither still asks for an upgrade. Read against server/usecases/discipline-gate.ts (divisionsUsingDiscipline, requireDisciplineAccess) and the `locked` flag of getDisciplineRules.
  // C4 (2026-12-08, owner rulings of that day): three answers about what keeps going when a pass ends. A Save points bullet (a new save point replaces only the oldest, nothing else is deleted), the Sponsors bullet (an invoice already sent can still be paid by card; sending again is refused; a cancelled or replaced one cannot be paid) and the Formats bullet (a ladder you have keeps taking challenges). Read against server/usecases/history/checkpoints.ts (createCheckpoint), server/usecases/sponsor-deals.ts (payInvoice), server/sponsors/invoice-doc.ts (clubTakesCards) and server/usecases/stages/ad-hoc.ts (issueChallenge).
  // C3 (2026-12-08): a Credits bullet under What stops, and the refund paragraph says the credits left go too. Read against server/usecases/event-pass/credits.ts (an ended pass's credits are in no balance) and billing-groups.ts.
  // REGENERATED 2026-12-08 (plan-limits C2b): the pass's length is read from lib/event-pass-window.ts through the `{{pass:...}}` help tokens, no longer from a
  // lifecycle or an end date. Every changed surface was read against `pass_ends_at` (V582), `starts_pass_clock`, `liveUnpassedCompetition` and the C2 gate table.
  "439c53e3060bf1bf",
  "68da3bf902cadccd",
  "6378d548b3285eb4",
  "578063b6c2e7f172",
  "65e347ab5e11ba4f",
  "a61da8899248543d",
  "f69b0b00c188c6a4",
  "71ccaf8ba9d5c5b7",
  "750e028d51860331",
  "26b828af33dc79fb",
  "bf2a705c277eb5f8",
  "3b3c63fd1740cad1",
  "9d817c42dee2225e",
  "c9b645d607162712",
  "cbe48745c41ea139",
  "e808a31b24614b8f",
  "8e5abe303e3a5b04",
  "ab11432b1bfa8fa7",
  "44b6d9660d6ba44a",
  "ece97a2abf3e0956",
  "851529d0bb419d4c",
  "cabe6770286b8cdc",
  "38458c74b1248cd0",
  "5ca863345b71c838",
  "ddcdaacee8ebb65a",
  "6b48de046f310100",
  "c8b251427d39c11e",
  "fa82dac3ebe359bf",
  "e009acf67fbb0932",
  "621645c0524d4c64",
  "712fb82fd8f93763",
  "49b9bd54c16490e0",
  "2b3e59b91a681c15",
  // Re-digested by the implementer 2026-12-23 (player home, Task 11; owner said yes 2026-12-23): the public pages bullet says the competition's public player cards are no longer shown, and that a player's own public profile stays. Read against server/public-site/data.ts (`dashboard.player_profiles` is asked for one competition's player card) and app/p/[slug]/page.tsx (a player's own page asks no plan).
  "38639919551fd8d5",
  "c79ee24a28958616",
  "14f9d57f39b0e563",
  "90839b79155fa06d",
  "4a27610a6001b78e",
  "5f16966f3633c8b3",
  "c47eb382f61d870e",
  "f2801c84b670e320",
  "ed6a09781126a554",
  "5ed7e43f027aa44b",
  "bf350a0418ba9078",
  "42ab7cc6d4bdeeba",
  "e048aa2a0856da86",
];

/** Every user-visible surface of `content/help/billing/add-an-organisation.md`,
 *  split out of groups.md in Task 14b (2026-11-22) and gated in its fix round 1:
 *  the attach-cost copy is where review round 5 once found "adding ALWAYS
 *  CHARGES IMMEDIATELY". Each claim, and the code that decides it:
 *  - payer AND owner, an admin cannot move it — `billing-groups.ts:908-920`.
 *  - the create-org picker, its reasons and its contact link —
 *    `components/create-org-form.tsx` `eligibility`, `fullBillOffers`; the
 *    button's amount and its timing — see the 2026-11-23 notes below.
 *  - prorated, charged by the bill's cadence — see the 2026-11-23 note below.
 *  - a freed seat is free until renewal; no freed seat mid-trial —
 *    `billing-groups.ts:355-374` (`quantity_paid` frozen while trialing).
 *  - a failed invoice moves every organisation to Community after 14 days —
 *    `lib/entitlements.ts:268-272`, `billing-events/invoices.ts:34-36`.
 *  - the refusals — `billing-groups.ts:929`, `:934`, `:956`.
 *  - an extra-place organisation charged once, for the place — see the note
 *    below.
 *  - credits merge only from a bill it had to itself — `billing-groups.ts:1001-1017`.
 *  - the last organisation off ends the subscription — `billing-groups.ts:1351-1363`.
 *
 *  Re-approved 2026-11-23, four
 *  blocks — the button's step, the sentence under the picture, the cost
 *  section's lead and its "A paid bill" bullet — re-read against:
 *  - the button names the amount and WHEN, "charged now" on a yearly bill and
 *    "on your next invoice" on a monthly one, "no extra charge" on a paid extra
 *    place, and cannot be pressed while the price is unchecked —
 *    `create-org-form.tsx` `submitLabel`, `priceBlocksSubmit`, `loadPreview`;
 *  - a yearly attach is charged to the card at the click, a monthly one is
 *    added to the next invoice — `raiseParams` (lib/subscription-items.ts),
 *    sent by `syncGroupQuantityTx`;
 *  - a declined yearly charge refuses and undoes the attach, and the page shows
 *    `billing.cardDeclined` — `attachFailure` / `cardDeclinedError`,
 *    `billing-group-panel.tsx`; the created organisation stays on its own bill
 *    — `app/api/orgs/route.ts` (the create commits before the attach).
 *
 *  Re-approved 2026-11-23, seven blocks, read
 *  against:
 *  - a full Pro bill's contact link and the none-eligible one —
 *    `create-org-form.tsx` `eligibility` (`contactHref("more-orgs")`, plans that
 *    hold places only) and `fullBillOffers`; `orgNew.bill.contactCta`.
 *  - a bill with no card subscription is not listed and takes nothing —
 *    `offerableGroups` reads `accepts_orgs`, which is `groupAcceptsOrgs`
 *    (lib/subscription-status.ts); the server refuses it with
 *    `billing.group.closed`'s sentence (`attachOrgToGroup`), and the panel shows
 *    that key (lib/billing-group-view.ts).
 *  - charged but not added: `attachFailure` (billing-groups.ts) answers
 *    `charged_not_added` / `billed_not_added` only when Stripe accepted the raise
 *    and the paid seat was kept, so the re-add is free; both the panel and the
 *    create form read them through `attachRefusalKey`.
 *  - an unused paid place — `nextAttachOnPaidPlace` (lib/billing-group.ts),
 *    `billing.group.attach.confirmPaidPlace`.
 *  - the bill-full sentence is today's `billing.group.atCapAddOn`, and an
 *    organisation on a paid place is charged once — `billablePlanQuantity`.
 *  Follow-up (same day): the closed-bill sentence is quoted as
 *  `billing.group.closed` reads now, true for a staff comp covering several
 *  organisations (`admin-plan.ts` `group_org_count`), word for word the
 *  server's 409; the picture of the old Create form
 *  (add-organisation-create.webp) was dropped with its file, not re-taken. */
export const APPROVED_ADD_ORG_INVENTORY: string[] = [
  // Re-approved by the implementer for the Add-ons tab's fold into Plan & Billing, 2026-12-15 (plan-billing-redesign PR 6, Task 10; owner-approved 2026-12-15): the "The bill is full" bullet (surface 24) quotes `billing.group.atCapAddOn` as it reads now ("use Contact us below", no page named: the sentence renders on Plan & Billing itself, above the Contact link `BillingOrgsLine` draws), and points at that link or the contact page; nothing it says about money moved.
  // C3 (2026-12-08): the credits of its own Event Passes come with an organisation that joins. Read against server/usecases/event-pass/credits.ts (an ended pass's credits are in no balance) and billing-groups.ts.
  "cb8ef08a4b41fd66",
  "7686eb11001f7a8d",
  "c0b1fe41ed3c50ad",
  "38509a4d316a3901",
  "713512e1ea76588d",
  "786c0a967b9e22ea",
  "362714934d48b837",
  "2114e372ea02035e",
  "421973ba413f701e",
  "796d223bd4ee0917",
  "8adca19202f689f6",
  "c9c7788d5540fd61",
  "960ffcbe3004ff7a",
  "3b5d43e6cf479b82",
  "323a20c3b347b677",
  "c2e9150017c5e014",
  "a626b583c4b6451f",
  "6c8b362f20a04c0b",
  "ef62fb48c4c27a4c",
  "0fcb433221cee9a6",
  "47a5285d7ace2641",
  "ef5d5525587d3c99",
  "fd44da19dd768735",
  "43a119173f3a6753",
  "48efd88d4a7e4d21",
  "00999a97621990f3",
  "c4dee8005d8b8a5c",
  "1a23aefaccc463ae",
  "133789bbfd58be47",
  "830498f5a1804791",
];

/** Every user-visible surface of `content/help/billing/remove-an-organisation.md`,
 *  split out of groups.md in Task 14b and gated in its fix round 1. Each claim,
 *  and the code that decides it:
 *  - only the payer has a control — the panel mounts behind `isPayer`
 *    (`o/[orgSlug]/settings/billing/page.tsx:371`).
 *  - the two modes, and the two no-choice cases (re-approved 2026-11-23): the panel's `detachDialogKind` reads the
 *    server's `ride_out_available`, which is `rideOutAvailable`
 *    (lib/billing-group.ts: a paying bill with no organisation on a PAID extra
 *    place); otherwise Community now, with `confirmBodyPastDue` or
 *    `confirmBodyRiderInUse`. A ride-out bill takes no organisation —
 *    `groupAcceptsOrgs` (lib/subscription-status.ts). Follow-up: the
 *    two no-choice cases are a PAID bill's; a bill with nothing billed
 *    (`immediate`, the paragraph below them) is the third.
 *  - the last organisation off ends the subscription at once, refused if the
 *    payer owns it — `billing-groups.ts:1351-1363`, `:774`, `:1224-1225`.
 *  - no way back for someone else's organisation — `billing-groups.ts:908-920`.
 *  - the trial record carries over — `billing-groups.ts:1259`, `lib/billing.ts:223-235`.
 *  - credits stay with the bill — `billing-groups.ts:1312-1319`.
 *  - who is emailed — `billing-groups.ts:2049-2082`. */
export const APPROVED_REMOVE_ORG_INVENTORY: string[] = [
  // Re-approved by the implementer for the panel's heading rename, 2026-12-15 (plan-billing-redesign PR 6, Task 10; owner-approved 2026-12-15): "Under Who's on this bill" (`billing.group.title`, was "Organisations on this bill"); the steps are unchanged.
  // C3 (2026-12-08): the credits of its own Event Passes go with an organisation that leaves. Read against server/usecases/event-pass/credits.ts (an ended pass's credits are in no balance) and billing-groups.ts.
  "c9c761eadb4f29fe",
  "8a4962e1233e38e5",
  "76513e733834f4df",
  "447dafaa0242ddc6",
  "6c5778377cf1304b",
  "6595b2984fcdc8b4",
  "dcf3d81636473152",
  "dd1916b92b00b115",
  "d58610ce9f1d3542",
  "e0e759d1e6793cb5",
  "51e88cc89c9554ac",
  "cb751305a11ec3b9",
  "eaac665ba083385f",
  // Added 2026-12-15 (billing naive-walk N5): on a free trial the remove dialog words both choices for the trial and its end date (`billing.group.detach.mode.rideOut.bodyTrial` / `.release.bodyTrial`, chosen by `detachModeCopy` in lib/billing-group-view.ts on status "trialing" with a trial_end), because nothing has been paid. Read against that function and the two dictionary sentences; the example quotes the English ride-out sentence with its date as the billing page prints it.
  "046270040fd4e8d0",
  "25c8e89bc23c1797",
  // Added 2026-12-15 (billing naive-walk N6): an organisation taken off with Keep its plan has no card subscription but a comp end date, and its summary card names it with `billing.proUntil` ("{plan} until {date} — then Community") in place of a next charge (lib/billing-summary.ts `summaryModel`, the comped_until branch). Read against that branch and the dictionary sentence.
  "a1232d592c142875",
  "d80b56f645b71db2",
  "027728bde88c43b9",
  "e478f8b06801b1dc",
  "adbba485715c4619",
  "d4ff6e86d4ccfea2",
  "0a84530b58beb457",
  "9d680af0ccffd7cc",
  "a657b2e0fa2a6bc4",
  "fa89b35a411e0bce",
  "88ffa5a89e539bc4",
  "becaf1af0a9a149b",
  "adf648474c4e80f3",
  "f1821eaee77df45a",
  "963a54ec2c19cfd0",
  "b981434fba36477b",
  "8de45fd6f1123c92",
];

/** Every user-visible surface of `content/help/billing/hand-over-a-bill.md`,
 *  split out of groups.md in Task 14b and gated in its fix round 1. Each claim,
 *  and the code that decides it:
 *  - who can receive it — `lib/billing-group-view.ts:162-175`; the
 *    nobody-eligible line — `components/billing-group-panel.tsx:518-519`.
 *  - the offer email, 7 days, one at a time, withdraw —
 *    `billing-groups.ts:1536`, `:1396`, `:1467-1491`, `:1652`.
 *  - the card swap — `billing-groups.ts:1955-1970`; only name and email move to
 *    the new payer (`:1959-1962`), so the billing address and VAT number stay
 *    and are shown to them (`o/[orgSlug]/settings/billing/page.tsx:501-505`;
 *    taxed via `lib/billing.ts:217-218`).
 *  - invoices by tenure — `usecases/billing-manage.ts:87-105`, `:299-303`, `:333-339`. */
export const APPROVED_HANDOVER_INVENTORY: string[] = [
  "5d7678031aedc5ff",
  "e9958d0199ba281d",
  "1536e2332bdde647",
  "c1120b5d7bab5db1",
  "db96ebe57a9a6821",
  "49b0d36583d79741",
  "db32c00dc0971cc9",
  "8497be6ae06f83ce",
  "b12df74b5302f19f",
  "e90ddd41c73a8f95", // step list edited 2026-12-15 (billing naive-walk review minor 6): step 4 adds the take-over refresh and that a Team-tab owner can receive the bill; read against components/incoming-transfer-offers.tsx and lib/billing-group-view.ts (recipients from every owner).
  "e73b618d45a18711",
  "bc292ccfa768fc8b",
  "4113703f47f708d3",
  "f9b0bbfe71ddcdea",
  "f6e144366d2b4912",
  "d3d685af587c01ab",
  "5a31bc0dd92a9d01",
  "36068ba39750a7ff",
  "bcb6bad591d05b21",
  "c03f57fb1e3e1de7",
  "9ebad4974d73fb13",
  "4843523b81761d8f",
  "cf54553c624a1b60",
  "8dd73e6da354fae1",
  "c14a3d8c8ae32ef0",
];
