// lib/overlay-title.ts — the overlay page's title channel as one contract, capture-overlay-title.v1 (sponsor airtime proof
// spec 2026-11-30 §6.3, §7.3; web plan T1, R61). Client-safe (zod and the import-free moment-id authority): the overlay page that will write the card words
// (overlay plan T4b) imports these constants, so this module never imports the server's capture-schemas.ts.
//
// The page writes one word into `document.title` and the phone reads it. Stage A's four health words (ready, alive:<n>,
// stale, fresh) are written by components/overlay/live/overlay-health.ts alone, unchanged: this module DESCRIBES them, it
// does not write them. The two card words (card-on:<momentId>, card-off:<momentId>) are T4b's.
//
// Its JSON contract is docs/contracts/capture-overlay-title.v1.json, generated from these twins by
// scripts/gen-capture-contracts.ts (the prose lives there) and vendored by the phone. capture-contract.test.ts pins the
// file's checksum, its parity with these twins and its fixtures; capture-overlay-title-contract.test.ts holds it to the spec,
// including that overlay-health.ts's STALE_AFTER_MS / ALIVE_EVERY_MS equal the timing twin's literals below (this module
// imports only zod and the client-safe, import-free moment-id authority, so it cannot read them).
//
// The examples' moment ids are built through lib/sponsor-moment-id.ts, the ONE authority on the two id shapes (its test
// refuses any other production file that spells them). Its `.ts` specifier lets the generator load this file under
// `node --experimental-strip-types`.
import { z } from "zod";
import { sceneMomentId, sponsorMomentId } from "./sponsor-moment-id.ts";

export const OVERLAY_TITLE_PREFIX = "seazn-overlay:";
/** The cap on a whole title (§7.3, `MAX_LENGTH` 128). The longest card word is `seazn-overlay:card-off:` + 80 = 103. */
export const OVERLAY_TITLE_MAX_LENGTH = 128;
/** A moment id's bound: `RelayAiring.momentId`'s (api-v1/schemas/streaming.ts, the heartbeat's start and end items). */
export const OVERLAY_MOMENT_ID_MAX = 80;
/** §6.3: "a moment id with anything outside `[A-Za-z0-9:._-]` is no signal". One spelling, shared by $defs.momentId and the
 *  two card words' tail. */
const MOMENT_ID_BODY = `[A-Za-z0-9:._-]{1,${OVERLAY_MOMENT_ID_MAX}}`;
export const OVERLAY_MOMENT_ID_RE = new RegExp(`^${MOMENT_ID_BODY}$`);
/** D1 (web plan): how long each written word holds before the next replaces it — about fifteen 60 Hz frames, far above one
 *  frame and far below a card's shortest hold (8 s). A change is a contract bump. */
export const OVERLAY_TITLE_HOLD_MS = 250;
/** The whole vocabulary, Stage A's four in their order, then the card words. Each is one branch of the contract's root. */
export const OVERLAY_TITLE_WORDS = ["ready", "alive", "stale", "fresh", "card-on", "card-off"] as const;
export type OverlayTitleWord = (typeof OVERLAY_TITLE_WORDS)[number];

const P = OVERLAY_TITLE_PREFIX;
/** A cricket over's break card (a kind the engine declares) and a starting-scene carousel showing (2026-11-30 18:00 UTC). */
const EXAMPLE_IDS = [sponsorMomentId(43, "over_end"), sceneMomentId("starting", 179_606_160)];
/** Per word: what follows `seazn-overlay:<word>` (the pattern's tail) and the branch's published examples. `alive:` takes
 *  any digit run with no leading zero, whatever its length: the count's value is never read. */
const BRANCHES: Record<OverlayTitleWord, { tail: string; examples: string[] }> = {
  ready: { tail: "", examples: [`${P}ready`] },
  alive: { tail: ":[1-9][0-9]*", examples: [`${P}alive:1`, `${P}alive:4242`] },
  stale: { tail: "", examples: [`${P}stale`] },
  fresh: { tail: "", examples: [`${P}fresh`] },
  "card-on": { tail: `:${MOMENT_ID_BODY}`, examples: EXAMPLE_IDS.map((id) => `${P}card-on:${id}`) },
  "card-off": { tail: `:${MOMENT_ID_BODY}`, examples: EXAMPLE_IDS.map((id) => `${P}card-off:${id}`) },
};

const branch = (word: OverlayTitleWord) =>
  z
    .string()
    .max(OVERLAY_TITLE_MAX_LENGTH)
    .regex(new RegExp(`^${P}${word}${BRANCHES[word].tail}$`))
    .meta({ title: word, examples: BRANCHES[word].examples });

/** One title the page may write: exactly one branch per word (the branch's `title` is the word, its `maxLength` the cap). */
export const CaptureOverlayTitle = z.union(OVERLAY_TITLE_WORDS.map(branch));
export type CaptureOverlayTitle = z.infer<typeof CaptureOverlayTitle>;

/** A card word's moment id: a break card's `<seq>:sponsor.<breakKind>` or a carousel showing's `scene:<sceneId>:<bucket>`
 *  (lib/sponsor-moment-id.ts), within the channel's charset and the heartbeat's bound. */
export const CaptureOverlayMomentId = z.string().regex(OVERLAY_MOMENT_ID_RE);

/** The channel's three durations: D1's hold, and Stage A's two (overlay-health.ts, unchanged). */
export const CaptureOverlayTiming = z.strictObject({
  titleHoldMs: z.literal(OVERLAY_TITLE_HOLD_MS),
  staleAfterMs: z.literal(20_000),
  aliveEveryMs: z.literal(10_000),
});
export type CaptureOverlayTiming = z.infer<typeof CaptureOverlayTiming>;
