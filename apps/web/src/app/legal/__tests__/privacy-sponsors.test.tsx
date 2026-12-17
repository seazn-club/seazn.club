import { describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";

// R4 sponsors on stream, final review 2 m10: the privacy page says what the sponsor features keep, as they behave TODAY.
//   - Proof-of-play stills (S9): one still of the composed stream a moment after a sponsor card airs; it can show players.
//     Kept in the private `sponsor-frames` bucket with the showing's record (sponsor_airing_frames, keyed by the session),
//     shown through the sponsor report link (S13/S14: created and revoked by the org) and, since airtime T7, to the org's
//     members who manage its sponsors in the hub (below; R71), each as a signed url (REPORT_FRAME_TTL_SEC). Deleting the sponsor cascades its LINKS (V492)
//     but sets the airing's sponsor null and leaves the airing and its frame: the hub withholds it (R66), so nothing shows it
//     again, and it is not deleted then. It goes with the organisation (V492:
//     org cascade, the tombstone drain removes the object) - but no product path deletes an organisation (staff soft-delete
//     cascades nothing; account deletion removes memberships), so the page says "kept until the organisation is deleted"
//     and how to ask sooner (T8 review I1), and a frame no airing row names is purged by the first daily
//     relay sweep that finds its session ended more than ORPHAN_FRAME_GRACE_MS ago (purgeOrphanFrames, step 7d): so
//     WITHIN the grace plus one sweep period (fix batch 3, B2 - the page used to say "one day after", the grace alone).
//   - Short links (S10): `/s/` keeps sha256(ip) in a window - CLICK_DEDUPE_WINDOW_SECONDS to count a repeat tap once, and
//     SPONSOR_LINK_MISS_LIMIT's window for a miss (the 429 budget). The raw IP is in no row and no key.
// Sponsor airtime web plan T8 (owner ruling R66, "B", 2026-11-30): two writers now make a showing's picture, and both are
// seen in two places.
//   - The writers: the compositor's still of the composed stream (above; it alone runs when OUR servers add the overlay,
//     `scoreSourceOf` "server") and the phone's proof picture (capture spec 2026-11-30 §9: a 320 x 180 copy of the overlay
//     texture alone - the score page's graphics, names as the stream shows them, never a camera pixel). Its own entry.
//   - Who sees them: the sponsor, through the report link (`sponsorReport`, signed for REPORT_FRAME_TTL_SEC), and the
//     organisation's members who MANAGE its sponsors in the Sponsors hub's Showings panel (`sponsorShowings`, T7), signed for
//     the same TTL. Owner ruling R71 (2026-12-02): every member reaches the panel (R19), but a frame is signed only for a
//     member who can manage sponsors (the sponsor write routes' editor roles); a viewer is handed none
//     (server/sponsors/__tests__/report-showings.test.ts "R71"). R70 approved the T9 drafts with this one amendment. A DELETED sponsor's links cascade (V492) and its showings are withheld in the hub
//     (R66, `presentShowings(..., "withhold")`), so "no longer shown to anyone" holds for both writers.
//   - Retention: the same rows, triggers and sweep for both kinds (`purgeOrphanFrames` reads no kind). A phone proof may
//     land up to PROOF_LATE_MS after the stream ends, so its bound is the later of that and the grace, plus a sweep period
//     (the DB half is pinned in sponsors/__tests__/phone-proofs.test.ts, "privacy (T8)").
// The page is static English like the rest of /legal (the sibling tests pin its sentences the same way): no dictionary.
// Every duration is read from its DECLARATION and spoken through the table below, never typed beside the sentence, so
// moving a constant reds here until the page says the new value.
vi.mock("@/components/marketing-nav", () => ({ MarketingNav: () => null }));
vi.mock("@/components/marketing-footer", () => ({ MarketingFooter: () => null }));

import PrivacyPage from "../privacy/page";
import { CLICK_DEDUPE_WINDOW_SECONDS } from "@/server/sponsors/clicks";
import { ORPHAN_FRAME_GRACE_MS } from "@/server/sponsors/airings";
import { REPORT_FRAME_TTL_SEC } from "@/server/sponsors/report";
import { PROOF_LATE_MS } from "@/server/sponsors/phone-proofs";
import { SPONSOR_LINK_MISS_LIMIT } from "@/lib/rate-limit";

// The relay sweep's cadence is declared in apps/cron-worker, outside the Fly image's build context, so it is imported with
// a computed specifier tsc never resolves (the email-outbox route test's pattern); vitest loads the REAL schedule.
const cronSrc = (file: string) => new URL(`../../../../../cron-worker/src/${file}`, import.meta.url).href;
const { JOBS } = (await import(/* @vite-ignore */ cronSrc("schedule.ts"))) as { JOBS: readonly { id: string; due: { kind: string } }[] };
const SWEEP = JOBS.find((j) => j.id === "relay-sweep");
/** The sweep's period, in seconds, from its `due` (a kind not listed here is a red that names it). */
const SWEEP_PERIOD_SECONDS: number = (() => {
  const period = ({ daily: 86_400, weekly: 7 * 86_400 } as Record<string, number>)[SWEEP?.due.kind ?? "missing"];
  if (period === undefined) throw new Error(`relay-sweep's due is ${JSON.stringify(SWEEP?.due)}: the page and this test owe its period`);
  return period;
})();

const text = (html: string) => html.replace(/<[^>]+>/g, "").replace(/&#x27;|&apos;/g, "'").replace(/&hellip;|&#8230;/g, "…").replace(/\s+/g, " ");
const html = renderToStaticMarkup(<PrivacyPage />);
const page = text(html);

/** The page's own Contact section: its number and the address it gives, read from the page, so the retention sentence's
 *  pointer cannot name a section or an address the page does not have. Missing, it is a red that names it. */
const CONTACT: { section: string; address: string } = (() => {
  const heading = [...html.matchAll(/<h2[^>]*>(\d+)\. Contact<\/h2>/g)];
  if (heading.length !== 1) throw new Error(`the privacy page has ${heading.length} "N. Contact" headings: want exactly 1`);
  const address = /mailto:([^"]+)"/.exec(html.slice(heading[0]!.index))?.[1];
  if (address === undefined) throw new Error("the privacy page's Contact section gives no mailto address");
  return { section: heading[0]![1]!, address };
})();
/** T8 review I1: no product path deletes an organisation (staff soft-delete only; account deletion removes memberships), so
 *  the pictures are kept until the organisation IS deleted, and the sentence says how to ask sooner, both entries alike. */
const KEPT_UNTIL = `They are kept until the organisation is deleted; to have them removed sooner, contact us at ${CONTACT.address} (section ${CONTACT.section}).`;

/** How the page speaks a duration, in seconds. A constant moved to a value not listed here is a red that names it. */
const SPOKEN: Record<number, string> = { 60: "one minute", 3600: "an hour", 86_400: "one day", 172_800: "two days" };
const spoken = (seconds: number): string => {
  const words = SPOKEN[seconds];
  if (words === undefined) throw new Error(`no words for ${seconds} s: the page and this table both owe the new value`);
  return words;
};

/** The text from one label to the next ("" when either is missing), so a sentence elsewhere on the page cannot satisfy it. */
function between(from: string, to: string): string {
  const at = page.indexOf(from);
  const end = page.indexOf(to, at + from.length);
  return at < 0 || end < 0 ? "" : page.slice(at, end);
}

/** The sponsor entries' labels, in the page's order, then the heading after them. */
const STILLS = "Sponsor proof-of-play stills:";
const PHONE = "Sponsor proof pictures from the Seazn Sports phone app:";
const LINKS = "Sponsor short links:";
const NEXT_SECTION = "3. Legal basis";

/** One entry: from its label to the nearest OTHER label after it ("" when it is missing), so one entry's sentence can never
 *  satisfy another's check, and a missing neighbour does not hide this one. */
function entry(label: string): string {
  const at = page.indexOf(label);
  if (at < 0) return "";
  const ends = [STILLS, PHONE, LINKS, NEXT_SECTION].map((l) => page.indexOf(l, at + label.length)).filter((i) => i > at);
  return ends.length === 0 ? "" : page.slice(at, Math.min(...ends));
}

/** Seen by whom, the same for both writers (R66): the sponsor through its link, and in the hub only the organisation's members
 *  who manage its sponsors (R71; the owner's own words, R70), defined inline as its owners and admins - there is no separate
 *  sponsor-manager role, the sponsor write routes' editor roles are owner and admin (owner instruction, 2026-12-02). */
const SEEN_BY = "shown to that sponsor through a private report link that the organisation creates and can revoke, and to the organisation's members who manage its sponsors (its owners and admins), in its Sponsors hub";

describe("privacy - the sponsor features (final review 2, m10)", () => {
  it("proof-of-play stills (the compositor's): captured when OUR servers add the overlay, can show players, private, seen by the sponsor through its link and by the organisation's members who manage its sponsors in the hub, by no one once the sponsor is deleted, with when they are deleted", () => {
    const stills = entry(STILLS);
    expect(stills.length, "anti-vacuity: the entry was found").toBeGreaterThan(200);
    const owed = [
      "streams a match with the score overlay added by our servers and one of its sponsors' cards appears on air, we capture one still picture of the stream",
      "The still can show players.",
      "kept in private storage with the record of that showing",
      SEEN_BY,
      `each view uses a web address that expires within ${spoken(REPORT_FRAME_TTL_SEC)}`,
      "Deleting the sponsor ends its report links and the hub stops showing its stills, so they are no longer shown to anyone, but they stay with the organisation's records of its showings.",
      KEPT_UNTIL,
      // The upper bound: the grace, then up to one sweep period until the sweep that finds it past the grace.
      `A still whose showing was never recorded is deleted within ${spoken(ORPHAN_FRAME_GRACE_MS / 1000 + SWEEP_PERIOD_SECONDS)} after the stream ends`,
    ];
    expect(owed.filter((s) => !stills.includes(s))).toEqual([]);
    expect(owed).toHaveLength(8);
  });

  it("phone proof pictures: the score graphics alone, nothing from the camera or the phone, private, seen by the sponsor and the organisation's members who manage its sponsors, by no one once the sponsor is deleted, with when they are deleted", () => {
    const pictures = entry(PHONE);
    expect(pictures.length, "anti-vacuity: the entry was found").toBeGreaterThan(200);
    // A proof may land up to PROOF_LATE_MS after the stream ends and is an orphan from then; it is purged by the first
    // sweep past the LATER of that and the grace. Today the grace is the later (PROOF_LATE_MS 30 min), so it reads as the
    // stills' bound - but from the declarations, not by copying the stills' sentence.
    const lastSweepSeconds = Math.max(ORPHAN_FRAME_GRACE_MS, PROOF_LATE_MS) / 1000 + SWEEP_PERIOD_SECONDS;
    const owed = [
      "when a match is streamed from the phone app and a sponsor's card appears on air, the app makes one small picture of the score graphics alone: the score, the sponsor's card, and the team and player names as the stream shows them.",
      "Nothing from the camera is in it, so no one at the match and no place can be seen,",
      "and nothing else from the phone is in it: not its screen, notifications, other apps or the app's own controls.",
      "kept in private storage with the record of that showing",
      SEEN_BY,
      `each view uses a web address that expires within ${spoken(REPORT_FRAME_TTL_SEC)}`,
      "Deleting the sponsor ends its report links and the hub stops showing its pictures, so they are no longer shown to anyone, but they stay with the organisation's records of its showings.",
      KEPT_UNTIL,
      `A picture whose showing was never recorded is deleted within ${spoken(lastSweepSeconds)} after the stream ends`,
    ];
    expect(owed.filter((s) => !pictures.includes(s))).toEqual([]);
    expect(owed).toHaveLength(9);
  });

  it("the two picture entries sit together, the stills first, before the short links", () => {
    const at = [STILLS, PHONE, LINKS].map((l) => page.indexOf(l));
    expect(at.every((i) => i >= 0), JSON.stringify(at)).toBe(true);
    expect([...at].sort((a, b) => a - b)).toEqual(at);
  });

  it("short links: a one-way SHA-256 hash of the IP, held for the dedupe window (and the miss window), the IP itself never stored", () => {
    const links = between(LINKS, NEXT_SECTION);
    expect(links.length, "anti-vacuity: the entry was found").toBeGreaterThan(100);
    for (const sentence of [
      "when someone follows a sponsor's short link (seaznsports.com/s/…), we count the click.",
      `we keep a one-way SHA-256 hash of the visitor's IP address for ${CLICK_DEDUPE_WINDOW_SECONDS} seconds`,
      `for a link that does not exist, we keep the hash for ${spoken(SPONSOR_LINK_MISS_LIMIT.windowSeconds)}`,
      "The IP address itself is never stored.",
    ]) {
      expect(links, sentence).toContain(sentence);
    }
  });
});
