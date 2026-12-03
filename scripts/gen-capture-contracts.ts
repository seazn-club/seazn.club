// Generate docs/contracts/capture-*.json from their zod twins (capture QR v2 spec 2026-10-01 §6.14; PR-1 T1).
//   node --experimental-strip-types scripts/gen-capture-contracts.ts
//
// The JSON files are the cross-repo authority — the capture app vendors them byte for byte — and the zod twins
// (apps/web/src/server/api-v1/capture-schemas.ts, CaptureQrV2 in apps/web/src/lib/capture-qr.ts) mirror them.
// Every STRUCTURAL key comes from z.toJSONSchema; this script adds only `$schema`, `$id`, `title` and `description`.
// The prose lives here, not hand-typed into the JSON, so a re-run for the next v-bump reproduces the files exactly.
//
// A run that changes a file changes its sha256: move the constant in
// apps/web/src/server/api-v1/__tests__/capture-contract.test.ts in the same commit, and tell capture to re-vendor.
// That test is the drift gate (checksums, parity, fixtures, the per-state field matrices); this script is not.
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { z } from "zod";
import {
  CaptureBeat, CaptureBeatAnswer, CaptureDescriptor, CaptureRefusal, CaptureScoringLinkOk, CaptureStartBody, CaptureStartOk,
  CaptureMatchdayDay, CaptureMatchdayRefusal, CaptureMatchdayOpen,
  CaptureMatchdayApprovalReview, CaptureMatchdayApprovalRequest, CaptureMatchdayApprovalOk,
  CaptureMatchdayCandidates, CaptureMatchdayCallRequest, CaptureMatchdayCallPreview, CaptureMatchdayCallOk, CaptureMatchdayUndoOk,
  CaptureMatchdayCallRefusal, CaptureMatchdayRealtime,
  CaptureSponsorProof, CaptureSponsorProofOk, CaptureSponsorProofRefusal, CaptureSponsorProofStatuses, CaptureSponsorProofRetryable,
  CAPTURE_SPONSOR_PROOF_BODY_MAX_BYTES, CAPTURE_SPONSOR_PROOF_IMAGE_MAX_BYTES, CAPTURE_SPONSOR_PROOF_MAX_WIDTH,
  CAPTURE_SPONSOR_PROOF_MAX_HEIGHT, CAPTURE_SPONSOR_PROOF_ON_AIR_MAX_MS,
} from "../apps/web/src/server/api-v1/capture-schemas.ts";
import { CaptureQrV2 } from "../apps/web/src/lib/capture-qr.ts";
import { CaptureOverlayMomentId, CaptureOverlayTiming, CaptureOverlayTitle, OVERLAY_TITLE_HOLD_MS } from "../apps/web/src/lib/overlay-title.ts";

type Json = Record<string, unknown>;

/** One shape inside a contract file: the twin, its prose, per-property prose (dotted paths) and per-`state` branch prose. */
interface Shape {
  twin: z.ZodType;
  description?: string;
  props?: Record<string, string>;
  branches?: Record<string, string>;
}
interface Contract {
  file: string;
  title: string;
  root: Shape;
  defs?: Record<string, Shape>;
}

const PINNED_BY = "Vendored into the capture repo; its sha256, parity with its zod twin and its fixtures are pinned by apps/web/src/server/api-v1/__tests__/capture-contract.test.ts.";
const SPEC = "capture QR v2 spec 2026-10-01";
const MD_SPEC = "capture S4 Match Day design 2026-11-07";
/** One match as the Match Day list shows it: the same prose wherever a row sits. */
const MD_ROW: Record<string, string> = {
  fixture_id: "The match.",
  sport_key: "The match's sport: it decides which pad the phone opens.",
  division_name: "The match's division.",
  round_label: "The round as the web's board codes it (R2, QF, SF, F, …).",
  round_tag: "The match as the web desk and the schedule board tag it: SF·1 and SF·2 for the two semi-finals, F for a round of one match, the round's R{n} code where the board codes no round (a group or Swiss round). Additive to round_label.",
  home: "The first side's name; null while the seat has no entrant.",
  away: "The second side's name; null while the seat has no entrant.",
  home_slot: "What the web desk prints for the first seat while it has no entrant (\"Winner of Group A\", \"Winner of SF·1\"), in English like round_label; null when the seat has an entrant or the web has no label for it.",
  away_slot: "What the web desk prints for the second seat while it has no entrant; null when the seat has an entrant or the web has no label for it.",
  status: "upcoming (not started), in_play, or finished (decided, finalized, held, abandoned, forfeited or cancelled).",
  scheduled_at: "The match's planned start as a UTC instant; null when it has none.",
  summary: "The short score as the Match Day desk shows it in a row: a set sport's sets won, then the games and live points of the set in play (\"1–1 · 14–9\"; tennis \"1–0 · 3–2 · 40–30\", \"TB 3–2\"), the sport's own headline otherwise; the same form once finished (\"2–0\"). Never the full headline with every set's score. null before any.",
  live_seazn: "Seazn-hosted video (Task 17): while the match is playing, on air to Seazn and its public page is readable, {watch_url}; null otherwise (a YouTube or other live, a stream not yet on air or already over, a queued or finished match, a private competition, a server whose origin is not https) and ALWAYS null on a match offered to call (capture-matchday-call.v1). Required: a missing field is a refusal, not \"no link\".",
  "live_seazn.watch_url": "The match's PUBLIC page on the server's https origin, /live/{org}/{competition}/{division}/fixtures/{match id}, with no query and no fragment. Open it in the system browser (\"Watch live\"): the page's own player signs its short-lived address for whoever opens it. It is never a playback address or a token; the phone is not given one.",
};

// ---------------------------------------------------------------------------------------------------------------
// Shared prose. Every description cites the spec section it comes from.
// ---------------------------------------------------------------------------------------------------------------
const END_REASON = "Why the broadcast ended, on the wire (§6.8.4): every DB end or fail reason maps to exactly one value. `failed` is a server-side end that is neither a stop nor a timeout (G0-f), including a completed session with no recorded end reason (R11).";
const REFUSAL = {
  code: "The machine word the phone keys its copy on (§4).",
  message: "A plain English developer string; the phone never shows it (§4).",
  sid: "already_live only: the session that is already live (§6.3.4, ask 4).",
  startedBy: "already_live only: who started it (§6.3.4, ask 4).",
};
const COMMON_PROSE = (scheduledStart: string): Record<string, string> => ({
  label: "\"{side A} v {side B}\", or \"Match {n}\" in the competition's locale while a side is not yet known; at most 200 characters, cut with one \"…\" (§6.4, W25, §17.6).",
  scheduledStart,
  autoAllowed: "Whether the server may start the broadcast on its own; always false in PR-1 (§6.4, §7.1).",
  destinationName: "The pre-picked destination's label, at most 80 characters cut with one \"…\"; null when there is none or it is archived (§6.4, §6.7.3, §17.6).",
  overlayUrl: "The scorebug overlay page, or null when the org lacks streaming.overlay (§6.4.1, W11, W18). With scoreSource \"phone\" it is the page the phone draws into its own video: {origin}/overlay/fixtures/{fixture}?style={theme}&host=phone&key={key}, the key the phone's own (it reads this match's overlay only while the code the phone holds is active; a court code's key reads the match the court streams); null too when the server has no key to give or a court has no match to stream, and the phone then draws nothing. The url is a credential: never log it. With scoreSource \"server\" the compositor draws the score and the phone draws nothing.",
  scoreSource: "Who draws the score into the viewers' picture (Stage A): \"phone\" (the phone draws overlayUrl into its video) or \"server\" (a composed session's compositor does; the phone draws nothing). Required wherever overlayUrl is; a new word is a contract bump.",
  pollSeconds: "How often the phone polls and beats, 5 to 300 seconds (§6.6, §6.9).",
});

/** W28 (2026-10-06): the descriptor's `stage`, on every state. The kinds are the engine's `RoundRole` kinds as of
 *  2026-10-06; capture-contract.test.ts pins this list against the engine's own type. */
const ROLE_KINDS = [
  "round_of", "quarter_final", "semi_final", "final", "winners_final", "losers_round", "losers_final", "grand_final",
  "grand_final_reset", "third_place", "qualifier1", "eliminator", "qualifier2", "rung", "plain_round",
];
/** Court stream (spec 2026-11-14): the descriptor's `court` and the beat answer's `next`, on every state. */
const COURT_PROSE: Record<string, string> = {
  court: "Court codes only (court stream spec 2026-11-14 §6.1): the court this code streams, its display name. Omitted, never null, on a fixture's code.",
  "court.name": "The court's display name, 1 to 80 characters (§6.1).",
};
const NEXT_PROSE: Record<string, string> = {
  next: "Court codes only (§5.3): the court's next streamed match not yet started, so the phone can show \"Next: …\" while waiting or during a live tail. Omitted, never null, when there is none or on a fixture's code.",
  "next.label": "The next match as the phone shows it, \"{side A} v {side B}\" or \"Match {n}\", 1 to 200 characters (§5.3).",
  "next.scheduledStart": "The next match's scheduled start as epoch seconds; null when it has none (§5.3).",
};
const AUTO_REFUSAL_PROSE: Record<string, string> = {
  autoRefusal: "waiting only, court codes only (E2, 2026-11-17): why the server's automatic start of the court's match was refused, the word the Match Day court card shows for the court: no_destination (the destination needs the organiser: reconnect, live not enabled, none picked), no_credit, not_entitled, destination_in_use (another match holds the destination), unavailable (a transient failure; the server retries every 60 s), competition_frozen, or match_stopped (court device check, 2026-11-19: the court's only match in play was stopped by hand — the desk's Stop, this court phone's Stop hold, or a handover — so nothing starts it by itself; the desk's Go live or the phone's own Go live hold starts it again). Omitted, never null, when there is no refusal, once a start succeeds or is in flight, on a session shape, and on a fixture's code. The phone reads an unknown word as no refusal.",
};
/** Realtime push nudges (spec 2026-11-24 §2.1): the beat answer's `realtime`, on the current pairing's four branches. */
const REALTIME_PROSE: Record<string, string> = {
  realtime: "Realtime push nudges (spec 2026-11-24 §2.1): the current pairing's push channel, so the phone beats at once instead of waiting out pollSeconds. Sent for the code's current pairing only, on waiting, go-live, live and over; never on replaced or taken (the caller no longer holds the pairing). Omitted, never null, when there is none, a failed mint included (a failed mint never fails the beat). Join `realtime:{topic}` with private: true and listen for the broadcast event `nudge`, payload {v, reason, at}: v epoch milliseconds, at ISO-8601, reason go-live, stop, replaced, over or next-match; an unknown reason is still a ping. A nudge carries no state: the beat answer stays the only truth and pollSeconds the cadence, and the server shortens no timeout because of a nudge. Each token lives 30 minutes. A new token rides on every current-pairing beat, so a new token is not a refresh signal: keep the joined token and swap it (setAuth) only when it has under 10 minutes left, or on a channel error or refusal. A later waiting, go-live, live or over answer WITHOUT realtime (after a failed mint, say) is no reason to leave: keep a joined channel until its expiresAt, and join nothing new without the object (absent means poll only). On replaced or taken, leave the channel: the pairing is no longer the caller's.",
  "realtime.url": "The Supabase project URL: https, with no userinfo, query or fragment. Derive the websocket (wss) URL from it. Public; the phone bakes in no Supabase config.",
  "realtime.apikey": "The Supabase project's public anon key, sent as the socket's apikey; 1 to 512 characters. Public.",
  "realtime.topic": "The bare topic capture:{pairingId}, the pairing id a lowercase 8-4-4-4-12 uuid; the phone joins realtime:{topic}. A court pairing outlives its matches, so its topic stays the same across them.",
  "realtime.token": "The subscriber JWT for this topic only, 1 to 4096 characters. A secret: never in a record, snapshot, log line or URL.",
  "realtime.expiresAt": "When the token expires, as epoch seconds. The phone times its swap from this, never from a guess of its own clock.",
};
/** Task 46 (owner 2026-11-24): the beat answer's delivery facts. Additive and optional: a phone that does not read it is unchanged. */
const DELIVERY_PROSE: Record<string, string> = {
  delivery: "Delivery facts (Task 46, 2026-11-24), so the phone can tell \"my camera reaches Cloudflare but the programme is down\" from \"all fine\": what the relay and Cloudflare last said about the session's video. On go-live and live only (the two answers that tell the phone to publish; no other answer admits it), to the slot's current phone, for any session with a fact to tell: a composed session's relay and both its inputs, a passthrough session's camera input only (it has no relay and no programme). Each member is omitted, never null, when it is not known; when none is known the object is omitted, never empty and never null. Plain values only: no URL, host, id, key or token. A phone reads an unknown word in any member as not known. Unrelated to the beat REQUEST's own `delivery` (ok, stalled or unknown: what the phone reports of its own picture) and to the `delivery` key a capture-record line may carry (capture-record.v1): the three only share a name.",
  "delivery.relayOutput": "The relay's output to the programme, as the relay's last beat reported it: connecting, connected or backoff (waiting to retry). Omitted when that beat is older than three of the relay's beats, when it was the relay's final beat, or when it reported none.",
  "delivery.programmePhase": "What the programme shows, as the relay's last beat reported it: waiting, live, frozen (the camera's picture stalled), reconnecting or final. Omitted on the same terms as relayOutput.",
  "delivery.fps": "The programme's frames per second, as the relay's last beat reported it, rounded to a whole number. Omitted on the same terms as relayOutput.",
  "delivery.kbps": "The programme's bitrate in kbit/s, as the relay's last beat reported it, rounded to a whole number. Omitted on the same terms as relayOutput.",
  "delivery.cameraIngest": "The phone's camera feed at Cloudflare: connected, disconnected or errored. It follows the latest live-input notification Cloudflare sent for it, EXCEPT that a disconnected is told connected while the relay's own fresh beat, stored after that notification, shows the camera live (a late notification for a dead connection leg must not hide a camera that is on air). Omitted when Cloudflare has sent none.",
  "delivery.programmeIngest": "The programme feed at Cloudflare (a composed session's only), exactly as the latest live-input notification Cloudflare sent for it says: connected, disconnected or errored; never overridden by the relay's beat. Omitted when Cloudflare has sent none.",
};
const STAGE_PROSE: Record<string, string> = {
  stage: "Where the match sits in its stage (W28, added 2026-10-06): the scheduler board's chip, the round's role, the pool and (2026-10-07) the label the phone shows. On the waiting shape and every session state; omitted, never null, when no code can be produced. Recomputed on every read.",
  "stage.code": "Exactly the scheduler board's chip for this match, 1 to 8 characters: a bracket round's short code (QF, SF, F, 3rd, R16, WB2, LB3, GF, Q1, E, E2, …) or R{round} where the board codes no round (a league, a group, a Swiss round). In the language the label uses (the org's locale, W25): a Spanish org reads CF for a quarter-final.",
  "stage.role": "The engine's round role for this match, serialised verbatim: kind, plus n or entrants where the role has one (W28).",
  "stage.role.kind": `The role's kind. An OPEN string: today's values are ${ROLE_KINDS.map((k) => `\`${k}\``).join(", ")}. Consumers show nothing for an unknown kind — a newer server may send one (W28).`,
  "stage.role.n": "The round number the role carries (losers_round, rung, plain_round), from 1 (W28).",
  "stage.role.entrants": "round_of only: how many entrants the round starts with, from 2 (W28).",
  "stage.pool": "The key of the match's pool, one capital letter (A, B, …), present only for a pooled group match. Never the pool's display name (W28).",
  "stage.label": "What the phone shows for the stage, verbatim, 1 to 40 characters, in the org's locale (W28, added 2026-10-07; reshaped 2026-10-08): the division's name, then the pool's word and key for a pooled match, then the round, joined with \" · \" (\"Open · Round 2\", \"Open · QF\", \"Open · Final\", \"Girls U14 · Group A · Round 2\", \"Open · Grupo A · Ronda 1\"). The round is \"Round {n}\" where the board codes no round (n is the number in its R{n} code); the final, the third-place match and the grand final use their long names (\"Final\", \"Third place\", \"Grand final\"); every other round uses its code. Over 40 characters the pool is dropped first, then the division; a round still over 40 omits the label. Omitted, never cut; show nothing then.",
};

/** Sponsor airtime (spec 2026-11-30 §6.3, §7.3; web plan T1, R61): the overlay page's whole title channel. Each rule once. */
const AIRTIME_SPEC = "sponsor airtime proof spec 2026-11-30";
const TITLE_PROSE = [
  `The overlay page's title channel (${AIRTIME_SPEC} §6.3, §7.3; Stage A): the page the phone draws into its own video writes one word at a time into document.title, and the phone reads it. Every title the page writes is one branch of this anyOf: the branch's title is the word and its maxLength the cap (there is no root cap key). The word set is exactly ready, alive, stale, fresh, card-on and card-off. A title is at most 128 characters; a title that matches no branch is no signal.`,
  `Stage A's four health words, unchanged (the page's overlay-health.ts is still their only writer): seazn-overlay:ready when the first score is drawn; seazn-overlay:alive:<n> with n from 1, one more every timing.aliveEveryMs while the page is healthy; seazn-overlay:stale when nothing is heard for timing.staleAfterMs (or the page's realtime adapter reports the silence); seazn-overlay:fresh at the next draw after stale. The count n is any digit run matching [1-9][0-9]* whatever its length, never 0 and never with a leading zero; its value is never read.`,
  `The two card words: seazn-overlay:card-on:<momentId> when a sponsor card goes on air, seazn-overlay:card-off:<momentId> when it comes off. Nothing else enters the title: no card name, no sponsor, no URL. momentId is $defs.momentId, [A-Za-z0-9:._-], 1 to 80 characters (the heartbeat's own bound on a moment id): a break card's <seq>:sponsor.<breakKind> or a carousel showing's scene:<sceneId>:<bucket>.`,
  `The title queue: the title is one value, so the page queues its writes. Health words go first and keep their own order: a pending health word is always written before any pending card word. At most one card word is pending: a newer card word replaces an unsent one. The queue is drained on a timer that holds each written word for timing.titleHoldMs (${OVERLAY_TITLE_HOLD_MS} ms) before the next replaces it, never on requestAnimationFrame and never on the 1 s health tick. A health word never waits behind a pending card word, and at most one titleHoldMs behind a card word already written.`,
  `Card words are not health: a card word resets nothing on the phone (no silence timer, no health state) and makes no stale page fresh; only a health word proves the page alive. While the page's own health is stale it writes no card word (its airing report is unaffected). On fresh, the page writes a card-off for each card that was on before stale and ended while stale, then the card-on of the card then on air, if any, and nothing else: the phone resynchronises by state, not by replay. These resync words go through the same queue as every card word, behind the fresh health word: one queue keeps the order and the drain rule, so a resync card-off still unsent when the resync card-on is queued is replaced by it, which costs nothing (a card-on closes any card still open on the phone).`,
  `A repeat card-on for the same (session, momentId) is the same airing: on the server no second row and started_at unchanged; on the phone no second capture and no restarted times. The resync on fresh relies on it. A card-on closes any card still open on the phone, so a lost card-off costs nothing. A card that ended while the page was stale: on the server (its crediting rule; the phone has no hold_ms), its credit ends at its explicit end (the page's report end), else at started_at + hold_ms; on the phone, it ends at its card-off on fresh, else at the next card-on or the phone's own cap.`,
  `A phone that predates the card words reads one as no signal, so its health is untouched by them. ${PINNED_BY}`,
].join(" ");

/** Sponsor airtime (spec 2026-11-30 §6.2, §6.4, §7.2; web plan T2, D8, D11, D15, P14): the phone's proof. Each refusal word's
 *  cause, once: the refusal's description lists them as `<status> <word> (<cause>)`, the status read off the twin, and each
 *  word's `$defs.statuses` property carries its cause. */
const PROOF_CAUSES: Record<keyof typeof CaptureSponsorProofStatuses.shape, string> = {
  code_ended: "a missing, malformed or wrong Bearer, an unknown code, or a code that no longer serves a proof: as for a record, an active or finishing code serves one, an ended one while the broadcast it opened before the end is still open, and for 24 h after; one sentence, no oracle",
  not_a_stream_code: "a malformed code",
  invalid_moment: "momentId fits this schema but is no moment the server mints: neither a break card's <seq>:sponsor.<breakKind> for a break kind the engine declares nor a carousel showing's scene:<sceneId>:<bucket>",
  invalid_item: "the body breaks a rule this schema cannot state: inVideoMs greater than onAirMs",
  no_session: "sid is not a broadcast paired through this code (another code's sid answers the same, so nothing is learned), or it is a composed session (scoreSource \"server\": the compositor proves its own showings, and the phone makes no proof)",
  too_late: "the broadcast ended more than 30 minutes ago (the phone drops a held proof at the same mark)",
  too_large: `the body is over ${CAPTURE_SPONSOR_PROOF_BODY_MAX_BYTES} bytes, or the image decodes to more than ${CAPTURE_SPONSOR_PROOF_IMAGE_MAX_BYTES} bytes (64 KiB); the server stops reading at the cap, before it parses anything, so an over-cap body is 413 whatever it holds`,
  not_jpeg: "the image is not one the server reads as a JPEG: one that starts with the JPEG start-of-image marker FF D8 and carries a frame header (SOF) with its height and width. A frame header is any T.81 SOFn marker, FF C0-C3, C5-C7, C9-CB or CD-CF, so baseline SOF0 and progressive SOF2 alike; FF C4 (DHT), C8 and CC are not frame headers. An image that ends before its frame header's width is read is not_jpeg too",
  invalid: `the body is not JSON or fails this schema (an extra key, a value off its bound, a malformed field), capturedAt is more than 10 minutes ahead of the server's clock (behind is accepted), or the JPEG's frame header says it is wider than ${CAPTURE_SPONSOR_PROOF_MAX_WIDTH} or taller than ${CAPTURE_SPONSOR_PROOF_MAX_HEIGHT} (${CAPTURE_SPONSOR_PROOF_MAX_WIDTH} × ${CAPTURE_SPONSOR_PROOF_MAX_HEIGHT}), or 0 wide or 0 tall`,
  rate_limited: "more than 240 proofs an hour for this code, a bucket of its own; with Retry-After",
  unavailable: "a fault on the server (its database or its picture store); retry",
};
const PROOF_WORDS = Object.keys(PROOF_CAUSES) as (keyof typeof PROOF_CAUSES)[];
const PROOF_ANSWERS = PROOF_WORDS.map((w) => `${CaptureSponsorProofStatuses.shape[w].value} ${w} (${PROOF_CAUSES[w]})`).join("; ");
const PROOF_PROSE = [
  `The phone's proof that a sponsor card was in its video (${AIRTIME_SPEC} §6.2, §6.4, §7.2): POST /api/v1/capture/codes/{code}/sponsor-proofs with Authorization: Bearer <tok> (the pairing's tok, only ever in that header: never in the body, a URL or a log line), Content-Type: application/json, and ONE proof per request: the body is this schema, strict (any other key is refused).`,
  `The phone posts one proof for each sponsor card the overlay page announced (capture-overlay-title.v1's card-on and card-off) while it held the broadcast sid and drew the score into its own video (scoreSource "phone").`,
  `Answers ($defs.ok): 201 stored, the proof is stored (its times, and its picture when image is not null); 200 resent, a proof for this (sid, momentId) is already stored: the first proof stands, this one is stored nowhere, and the phone treats it as done, so a re-send after a lost answer is harmless and a second phone cannot replace the first.`,
  `Refusals ($defs.refusal, the capture envelope {code, message}) carry a word from $defs.statuses, which gives each word its HTTP status; $defs.retryable lists the words worth retrying. A proof whose inVideoMs is greater than its onAirMs breaks a rule JSON Schema cannot state (it cannot compare two fields): this file admits it, and the server refuses it 400 invalid_item.`,
  `The retry rule: every 4xx except 429 is final (drop the proof, never retry it); 429 carries Retry-After (wait at least that long); a 5xx, or no answer, may be retried.`,
  `Every answer is sent Cache-Control: private, no-store. The image is the score layer alone, the overlay page's own picture over a flat ground: never a camera pixel, the screen, the status bar, a notification, another app or this app's UI. The server never logs the tok or the image. ${PINNED_BY}`,
].join(" ");

const contracts: Contract[] = [
  {
    file: "capture-qr.v2.json",
    title: "Seazn capture QR payload, v2",
    root: {
      twin: CaptureQrV2,
      description: `What the organiser's panel encodes in the stream QR, and the paste code's exact text (${SPEC} §6.2, W3). The panel sends four keys, in the order v, code, slot, tok, and a court code adds exp as a fifth, after tok (court stream spec 2026-11-14 §5.1, O4); exp is capture's optional field (A1, §1.2). No other key is admitted. The QR never carries credentials: the phone fetches them with the tok (§6.3.1). Supersedes capture-qr.v1.json, removed (W4, §6.13). ${PINNED_BY}`,
      props: {
        v: "The payload version (§6.2). A phone that reads any other value says \"update the app\", never \"bad QR\".",
        code: "A fixture's or a court's stable stream code: 12 characters of lowercase Crockford base32 (§6.1, W1). An identifier, not a secret, and the only path segment of the phone API (§6.3, §10.1).",
        slot: "The camera slot, 0 in PR-1. The phone sends it back as ?slot= and in every beat (§6.3.1).",
        tok: "The bearer secret: 16 random bytes as base64url, 22 characters (§6.1). It authorises pairing and POST start, and travels only as `Authorization: Bearer`, never in a body, a URL or a log (§10.1).",
        exp: "Optional: when the QR expires, in epoch SECONDS (v1's unit), an integer of at least 0 (capture's A1, §1.2). Absent means the server decides. This server sends it only on a court code: the end of the court's day (court stream §5.1, O4). A fixture's code never carries it, so a phone must accept a QR without it; null is not admitted.",
      },
    },
  },
  {
    file: "capture-descriptor.v1.json",
    title: "Seazn capture descriptor, v1: GET /api/v1/capture/codes/{code}",
    root: {
      twin: CaptureDescriptor,
      description: `The 200 answer to GET /api/v1/capture/codes/{code}?slot=&phone= (${SPEC} §6.3.1, §6.4; amended §17.5, R5 final, agreed with capture 2026-10-01): a union on \`state\`. \`waiting\` is the waiting shape; warming, live, ending, completed and failed are the session shape. Each state admits only its own fields, and a field from another state is refused, never ignored. A field that is not required is omitted when it does not apply, never sent as null (§4). There is no hint field: a session shape without cred is the hint to claim (§6.3.1). $defs.refusal is the body of every refusal (§4). This route never sends 410 (ask 8). ${PINNED_BY}`,
      branches: {
        waiting: "No session for the slot, a session still requested or provisioning (then pollSeconds is 5), a session that ended before warming, or a caller without ?phone= (§6.3.1).",
        warming: "An open session warming up; cred only to the slot's current phone (§6.3.1, §5.3).",
        live: "An open live session; cred only to the slot's current phone (§6.3.1).",
        ending: "An open session that is ending, with its endReason; cred only to the slot's current phone (§6.3.1, §17.5).",
        completed: "An ended session with its endReason, served until a newer session is created; no cred (§6.3.1).",
        failed: "A failed session with its endReason, served until a newer session is created; no cred (§6.3.1).",
      },
      props: {
        code: "The stream code (§6.1).",
        venueTimezone: "IANA zone: the division's override, then the org's timezone, then UTC (§6.4).",
        ...COMMON_PROSE("fixtures.scheduled_at as epoch seconds; omitted, never null, when the fixture has none (§6.4, §4)."),
        heartbeatUrl: "Where the phone POSTs its beats: {origin}/api/v1/capture/codes/{code}/beats (§6.4, §6.3.2).",
        startUrl: "Where the phone POSTs Go live: {origin}/api/v1/capture/codes/{code}/start (§6.4, §6.3.4).",
        sid: "The broadcast session (§6.3.1).",
        preferred: "The transport to publish on. It never names a null shape: \"rtmps\" whenever cred.srt is null (§6.4, A18).",
        playbackUrl: "The bare HLS manifest, with no query (§6.4, W14).",
        holdWindowSeconds: "Per transport, how long the ingest holds a dropped publish before the broadcast ends; each at most 999 (§6.4).",
        maxDurationMinutes: "The session's own duration cap (§6.4).",
        warmingDeadline: "warming_at + WARMING_TIMEOUT_MINUTES, as epoch seconds (§6.4, §5.3).",
        scoreUpdates: "\"realtime\" when overlayUrl carries a key or scoreSource is \"phone\", \"polled\" otherwise (§6.4).",
        cred: "present only to the slot's current phone; absent = claim first (G0-d). Only in warming, live and ending (§6.3.1, §10.2, §17.5).",
        "cred.srt": "SRT publish settings. null is A18's RTMPS-only safety net (STREAM_SRT_ENABLED off), and preferred is then \"rtmps\" (§6.4, W21).",
        "cred.srt.url": "srt://live.cloudflare.com:778, exactly as Cloudflare issues it, in every environment; there is no custom ingest host. null cred.srt means the RTMPS-only safety net (A18). The server never rewrites it (§6.4, W21, W26).",
        "cred.srt.latencyMs": "SRT_LATENCY_MS, 2000 (§6.4).",
        "cred.rtmps.url": "rtmps://live.cloudflare.com:443/live/, exactly as Cloudflare issues it, in every environment; there is no custom ingest host (§6.4, W26, superseding W15).",
        endReason: END_REASON,
        ...STAGE_PROSE,
        ...COURT_PROSE,
        ...AUTO_REFUSAL_PROSE,
      },
    },
    defs: {
      refusal: {
        twin: CaptureRefusal,
        description: "Every refusal: `code` is the machine word the phone keys its copy on; `message` is a developer string, never shown (§4). This route answers 401 code_ended for an unknown code, a wrong tok or an ended code, and 404 not_a_stream_code for a malformed code; 422, 429 (with Retry-After) and 503 count as no evidence (§6.3.1, §10.1).",
        props: REFUSAL,
      },
    },
  },
  {
    file: "capture-beat.v1.json",
    title: "Seazn capture beat, v1: POST /api/v1/capture/codes/{code}/beats",
    root: {
      twin: CaptureBeat,
      description: `The phone's heartbeat body (${SPEC} §6.3.2; \`at\` amended §17.5, R5 final, agreed with capture 2026-10-01). Strict: anything malformed is 422, which the phone counts as a failed beat. $defs.answer is the 200 answer (§6.3.3) and $defs.refusal every refusal body. A beat never answers 410 (ask 8). ${PINNED_BY}`,
      props: {
        code: "The stream code (§6.1).",
        slot: "The camera slot, 0 in PR-1 (§6.3.1).",
        phone: "The phone's own install id (§6.3.2, §6.5).",
        claim: "\"new\" or \"resume\" on a claim beat, otherwise null (§6.5, ask 2). A claim rides only until the pairing's first 2xx, so it is never together with cause \"rejoin\" (a rejoin follows a 2xx live); the server refuses that pair with 422 (D16).",
        device: "{model} on a claim beat, Build.MODEL only, otherwise null; read only on a claim (G0-e, §6.3.2).",
        sid: "The session this phone holds, or null (§6.3.2).",
        at: "When the phone took the beat: ISO-8601 with any offset; a value with no zone is refused. The server normalises it to UTC before storing it; the phone sends Z (§17.5, R5).",
        state: "The phone's own state, in kebab-case (§6.3.2, §4).",
        cause: "Why the broadcast this phone holds was started (§6.3.2). Non-null only while sid is non-null (a broadcast is held), otherwise null; never \"rejoin\" on a claim beat. The server refuses either breach with 422 (D16, capture's field-by-field check 2026-10-01).",
        stopped: "A session this phone stopped; only while sid is null (§6.3.2, capture RR3, §6.8.2).",
        mode: "\"automatic\" or \"operator\" (§6.3.2, §4).",
        appVersion: "The capture app's version (§6.3.2).",
        endReason: "Only \"operator-stopped\", and only with state \"ended\" (§6.3.2, §6.8.2).",
      },
    },
    defs: {
      answer: {
        twin: CaptureBeatAnswer,
        description: "The 200 answer to a beat (§6.3.3; amended §17.5, R5 final): a union on `state`. The first precedence row that applies wins: taken, replaced, over, waiting, go-live, live. The common fields (label, scheduledStart, autoAllowed, destinationName, overlayUrl, scoreSource, pollSeconds) are required on waiting, go-live, live and over, and optional on replaced and taken; PR-1's server still sends them on every 2xx (ask 1). sid, startedBy and endReason are omitted where they do not apply, never null.",
        branches: {
          taken: "The beat's new claim was refused (§6.3.3 row 1, G0-g).",
          replaced: "The caller is not the slot's current phone (§6.3.3 row 2, ask 2, G0-g).",
          over: "The beat named an ended sid, by its sid or its stopped: show the line for endReason (§6.3.3 row 3, ask 8).",
          waiting: "The slot is empty, paired or starting; while starting, pollSeconds is 5 (§6.3.3 rows 4 and 5).",
          "go-live": "The slot is armed: publish to sid; startedBy says who asked (§6.3.3 row 6).",
          live: "The slot is live, with or without video: keep publishing to sid. No startedBy (§6.3.3 row 7, §17.5).",
        },
        props: {
          sid: "The broadcast session (§6.3.3).",
          startedBy: "go-live only: who asked for the broadcast (§6.3.3, §17.5).",
          endReason: END_REASON,
          ...NEXT_PROSE,
          ...AUTO_REFUSAL_PROSE,
          ...REALTIME_PROSE,
          ...DELIVERY_PROSE,
          device: "replaced and taken only: the current phone's model, for the organiser panel's takeover notice. The phone ignores it, and PR-1 never sends it (G0-e, §7.5, §17.5).",
          ...COMMON_PROSE("fixtures.scheduled_at as epoch seconds, or null when the fixture has none (§6.4, §4)."),
        },
      },
      refusal: {
        twin: CaptureRefusal,
        description: "Every refusal: `code` is the machine word the phone keys its copy on; `message` is a developer string, never shown (§4). 401 code_ended (an unknown code, a wrong tok or an ended code), 404 not_a_stream_code (a malformed code), 426 app_outdated (court codes only, court device check 2026-11-19: a claim beat — claim \"new\" or \"resume\" — from a build older than the server's court minimum; it is never paired, and every later claim from that build gets the same answer until the app is updated), 409 court_streamed (a FIXTURE code only, owner ruling 2026-12-04: a claim \"new\" while the match's court phone streams the match — its Stream switch is on and its court is linked — so the match's own code cannot be paired; a resume or a plain beat is never refused by it, the claim is answered again once the switch goes off or the court's link ends, and a code minted or printed earlier is refused the same way), 422 invalid, 429 rate_limited (with Retry-After) and 503 unavailable (also a court claim while the server has no court minimum configured). 422, 429 and 503 count as a failed beat (§6.3.2, §10.1).",
        props: REFUSAL,
      },
    },
  },
  {
    file: "capture-start.v1.json",
    title: "Seazn capture start, v1: POST /api/v1/capture/codes/{code}/start",
    root: {
      twin: CaptureStartBody,
      description: `Go live from the phone (${SPEC} §6.3.4, §6.7): the request body. $defs.ok is the 200 answer and $defs.refusal every refusal body. Not idempotent by design: a retry after a lost 200 meets 409 already_live naming the same sid, and the phone treats that as success. ${PINNED_BY}`,
      props: {
        phone: "The phone's own install id. A phone that is not the slot's current phone gets 409 replaced (§6.3.4, ask 9).",
      },
    },
    defs: {
      ok: {
        twin: CaptureStartOk,
        description: "200: the broadcast was started (§6.3.4). The bare shape, never an {ok, data} envelope (§4).",
        props: { sid: "The broadcast session (§6.3.4)." },
      },
      refusal: {
        twin: CaptureRefusal,
        description: "Every refusal: `code` is the machine word the phone keys its copy on; `message` is a developer string, never shown (§4). 409 already_live (with sid and startedBy), 409 replaced, 409 no_destination, 409 no_match (a court code with no streamed match in play), 402 no_credit, 403 not_entitled, 503 unavailable (with Retry-After when it is the phone's own session still ending, 1–20 s), 401 code_ended; 422 invalid and 429 rate_limited (with Retry-After) (§6.3.4, §6.7.2).",
        props: REFUSAL,
      },
    },
  },
  {
    file: "capture-scoring-link.v1.json",
    title: "Seazn capture scoring link, v1: POST /api/v1/capture/codes/{code}/scoring-link",
    root: {
      twin: CaptureStartBody,
      description: `The match's Remote scoring link, for the slot's current phone (${SPEC} §6.3.5, W27, added 2026-10-06): the request body, the start's own. $defs.ok is the 200 answer and $defs.refusal every refusal body. The server never removes or replaces an existing link: it returns the match's live link, or creates one. A repeat call returns the same url. ${PINNED_BY}`,
      props: {
        phone: "The phone's own install id. A phone that is not the slot's current phone gets 409 replaced (§6.3.5).",
      },
    },
    defs: {
      ok: {
        twin: CaptureScoringLinkOk,
        description: "200: the match's Remote scoring link (§6.3.5, W27). The bare shape, never an {ok, data} envelope (§4).",
        props: {
          url: "The scoring pad's address: the server's https origin, /score/, and the link's secret (dl_ and 43 base64url characters). It is a credential: open it, show it as a QR, never log it.",
          label: "The match the link scores, \"{side A} v {side B}\" or \"Match {n}\" (court stream §5.6). On a court code it is the match in play on the court first (several in play: the oldest kick-off, then the lower match id), else the next called match not yet started (the first unstarted match in queue order: a match with both entrants known ahead of one with a TBD slot, then a held call first), else none (409 no_match); only a match that holds the court counts, so one a running video outlived its slot or archive for is nobody's scoring match; streamed or not (O10, amended 2026-12-01), so it may differ from the beat's `label` and `next`; the phone shows it on the panel. A phone drops an answer when its held sid, waiting label or `next` changed between the request and the answer.",
        },
      },
      refusal: {
        twin: CaptureRefusal,
        description: "Every refusal: `code` is the machine word the phone keys its copy on; `message` is a developer string, never shown (§4). 409 replaced (not the slot's current phone), 409 match_finished (a fixture code whose match is finalized or cancelled), 409 no_match (a court code with no match in play and none upcoming on the court, or whose match finished between the read and the lock), 402 not_entitled (the plan has no scoring links), 503 unavailable, 401 code_ended, 404 not_a_stream_code; 422 invalid and 429 rate_limited (with Retry-After) (§6.3.5, W27).",
        props: REFUSAL,
      },
    },
  },
  {
    file: "capture-matchday-day.v1.json",
    title: "Seazn Match Day code day read, v1: GET /api/v1/match-day-code",
    root: {
      twin: CaptureMatchdayDay,
      description: `What a phone holding a Match Day code lists (${MD_SPEC} §5, §9.3; MD-1 Task 3), authenticated by Authorization: Bearer md_… only. The answer is \`data\` in the v1 envelope {ok: true, data, requestId}; $defs.refusal is \`error\` in {ok: false, error, requestId}. It never carries the code's token or any scoring link. ${PINNED_BY}`,
      props: {
        competition: "The competition the code was minted for: its id and name.",
        scope: "The code's scope: kind competition (every court, and the matches with no court), venue (that venue's courts) or courts (exactly those courts). label is what the header shows: the competition's name, the venue's name, or the courts' names joined with \", \" in the board's order.",
        day: "The day the code is good for, YYYY-MM-DD, in tz.",
        tz: "The IANA zone the day is in: the competition's organisation's zone (one zone per code).",
        opens_at: "00:00 of day in tz, as a UTC instant. Before it the code answers 403 MD_NOT_OPEN.",
        expires_at: "24:00 of day in tz, as a UTC instant. From it the code answers 410 MD_ENDED.",
        can_approve: "Whether the code was minted with \"can approve draws\": without it the phone shows an approval's banner with no button.",
        can_call: "Whether the code was minted with \"Call matches to courts\" (added 2026-11-13, Task 8e): with it the phone may call a match onto a court and Undo the call (capture-matchday-call.v1); without it the call and its Undo answer MD_NO_CALL, and the candidates still read.",
        courts: "One card per court in scope, in the order the web gives (the organisation's venue order, then its court order): the board's courts — every live division's candidate courts and every court holding one of the competition's matches today.",
        "courts.court_name": "The court's name as the web's board names it.",
        "courts.venue_name": "The court's venue's name.",
        "courts.state": "playing (one of the competition's matches is in play on it), called (one is called onto it), free, or in_use_elsewhere (another competition holds it).",
        "courts.now": "The match playing or called on the court, if it is the competition's and in the code's scope; null otherwise. A match called onto the court and not started is its now whatever the date of the call.",
        "courts.next": "The court's queue: the competition's matches planned on it today, not started and not called, in planned order.",
        "courts.finished": "The competition's matches finished on the court today (not cancelled), newest first.",
        no_court: "A whole-competition code only (empty otherwise): the matches in play on no court, then the ready matches with no court planned no later than today, in the desk's order.",
        online: "Online chess boards, read-only. Always empty until the web's all-in-one read model lists them.",
        approvals: "The approvals waiting in the code's scope, listed whether or not can_approve: a knockout whose draw (the seed proposal) is owed, or a Swiss stage whose previous round is complete and whose next round is unpaired. A narrowed code lists a stage only when one of its matches today is on its courts. A division whose schedule is locked lists none: the web desk's.",
        "approvals.kind": "draw (the seed proposal from groups into a knockout) or swiss (the next Swiss round).",
        "approvals.stage_id": "The stage to review and approve.",
        "approvals.label": "The stage's name.",
        "approvals.round": "swiss only: the round awaiting pairing (the phone's \"Round 4 pairings are ready\"); null for a draw.",
        "approvals.waiting": "stage_complete: a draw whose source stages are every one decided but not yet completed on the web desk. Listed so the phone can say \"complete the stage on the web desk\"; it has no button, and the approval routes still refuse it (MD_STALE). null for a ready draw and for a Swiss approval.",
        ...Object.fromEntries(
          ["courts.now", "courts.next", "courts.finished", "no_court", "online"].flatMap((at) =>
            Object.entries(MD_ROW).map(([field, text]) => [`${at}.${field}`, text]),
          ),
        ),
      },
    },
    defs: {
      refusal: {
        twin: CaptureMatchdayRefusal,
        description: "Every refusal, the envelope's error: 401 MD_UNKNOWN (no such code, or no md_ bearer), 410 MD_WITHDRAWN, 410 MD_ENDED, 403 MD_NOT_OPEN (with opens_at). The open and the approvals answer MD_OUT_OF_SCOPE, MD_NO_APPROVE, MD_STALE, MD_ALREADY and MD_TIES too. A 429 RATE_LIMITED (with Retry-After) is the v1 envelope's own answer, outside this shape.",
        props: {
          code: "The machine word the phone keys its copy on: one of the plan's MD_ words, a closed list. The v1 envelope's own answers (429 RATE_LIMITED, 404 NOT_FOUND, 500 INTERNAL) are not md_ refusals and are outside this shape; the phone reads them by status.",
          message: "A plain English developer string; the phone never shows it.",
          opens_at: "MD_NOT_OPEN only: when the code's day starts, as a UTC instant.",
        },
      },
    },
  },
  {
    file: "capture-matchday-open.v1.json",
    title: "Seazn Match Day code open, v1: POST /api/v1/match-day-code/fixtures/{id}/scoring-link",
    root: {
      twin: CaptureMatchdayOpen,
      description: `What a phone holding a Match Day code gets when it opens a match (${MD_SPEC} §6, §9.4; MD-1 Task 4), authenticated by Authorization: Bearer md_… only, with no body. The answer is \`data\` in the v1 envelope {ok: true, data, requestId}; $defs.refusal is \`error\` in {ok: false, error, requestId}. ${PINNED_BY}`,
      props: {
        kind: "link (the match's scoring link) or finished (the match is finalized or cancelled: there is nothing to score, and nothing was written).",
        url: "link only: the match's own Remote scoring link, https://{host}/score/dl_{43 base64url}, the printed QR's when the match has one. Re-shown on every open, never a second link beside a live one, and nothing is revoked. A credential: the phone hands it to its scoring pad and stores it as a scan of that QR would be.",
        sport_key: "link only: the match's sport: it decides which pad the phone opens.",
      },
    },
    defs: {
      refusal: {
        twin: CaptureMatchdayRefusal,
        description: "Every refusal, the envelope's error: 401 MD_UNKNOWN (no such code, or no md_ bearer), 410 MD_WITHDRAWN, 410 MD_ENDED, 403 MD_NOT_OPEN (with opens_at), 403 MD_OUT_OF_SCOPE (the match is not in the code's competition, venue or courts, or not on its day, or its division is archived, at the moment of asking). A 404 NOT_FOUND (no such match) and a 429 RATE_LIMITED (with Retry-After) are the v1 envelope's own answers, outside this shape.",
        props: {
          code: "The machine word the phone keys its copy on: one of the plan's MD_ words, a closed list. The v1 envelope's own answers (429 RATE_LIMITED, 404 NOT_FOUND, 500 INTERNAL) are not md_ refusals and are outside this shape; the phone reads them by status.",
          message: "A plain English developer string; the phone never shows it.",
          opens_at: "MD_NOT_OPEN only: when the code's day starts, as a UTC instant.",
        },
      },
    },
  },
  {
    file: "capture-matchday-approval.v1.json",
    title: "Seazn Match Day code approval, v1: GET|POST /api/v1/match-day-code/approvals/{kind}/{stageId}",
    root: {
      twin: CaptureMatchdayApprovalReview,
      description: `An approval as a phone holding a Match Day code reviews it (${MD_SPEC} §7, §9.5; MD-1 Task 6): GET /api/v1/match-day-code/approvals/{kind}/{stageId}, kind swiss or draw, authenticated by Authorization: Bearer md_… only, and only for a code minted with "can approve draws". The root is the review, \`data\` in the v1 envelope {ok: true, data, requestId}. POST to the same path with $defs.request approves it and answers $defs.ok; $defs.refusal is \`error\` in {ok: false, error, requestId}. Nothing in it is a credential. ${PINNED_BY}`,
      props: {
        kind: "swiss (the next round of a Swiss stage) or draw (the seed proposal from groups into a knockout).",
        stage_id: "The stage the approval acts on: the day read's approvals.stage_id.",
        division_name: "The stage's division.",
        round: "swiss: the round awaiting pairing, the day read's approvals.round; the approve hands it back. draw: null.",
        rows: "What the server computed, read-only, in order: swiss, one row per board of the round, the bye last with away null; draw, one row per knockout match a qualifier is drawn into, in round then match order. To change a slot, the organiser uses the web desk.",
        "rows.label": "The row's place: the round as the web's board codes it (R4, QF, SF, F, …), then its number in the round when the round holds more than one (R4 1, QF 2).",
        "rows.home": "The first side's name.",
        "rows.away": "The second side's name; null on a bye, or in a knockout match whose other seat is fed from elsewhere.",
        hash: "What the approve hands back, unchanged: swiss, a hash of the round's inputs (results, field, stage settings and lots); draw, the proposal's id. An approve whose hash is no longer the server's is refused MD_STALE.",
        ties: "draw only (swiss: false): the draw has a tie only the web desk can resolve. The phone shows it and does not approve it; an approve is refused MD_TIES.",
      },
    },
    defs: {
      request: {
        twin: CaptureMatchdayApprovalRequest,
        description: "The approve's body, POST /api/v1/match-day-code/approvals/{kind}/{stageId}: the review's hash, and for swiss its round.",
        props: {
          hash: "The review's hash, unchanged.",
          round: "swiss: the review's round (required: an approve without it is a 422). draw: omitted, or null.",
        },
      },
      ok: {
        twin: CaptureMatchdayApprovalOk,
        description: "The approve's 200: this request approved it. The new matches are on the server at once; the phone refreshes its day read. A second phone's approve is the refusal MD_ALREADY, never this.",
        props: {
          ok: "Always true.",
        },
      },
      refusal: {
        twin: CaptureMatchdayRefusal,
        description: "Every refusal, the envelope's error: 401 MD_UNKNOWN (no such code, or no md_ bearer), 410 MD_WITHDRAWN, 410 MD_ENDED, 403 MD_NOT_OPEN (with opens_at), 403 MD_NO_APPROVE (the code was minted without \"can approve draws\", or the division's schedule is locked — the desk's, and the day read lists none of its approvals: the review AND the approve), 403 MD_OUT_OF_SCOPE (the stage is not in the code's competition, or for a venue or courts code none of its matches is on those courts on the code's day), 409 MD_STALE (the hash is no longer the server's — a result, the field, a seat or the proposal changed — or the approval is not ready: the round before is still in play, the groups are not complete, or nobody is left to seed; review again; or a Swiss round 1, which only the web desk pairs), 409 MD_ALREADY (approved already: another phone or the desk was first), 409 MD_TIES (draw: a tie the web desk must resolve). Every 409 is one of these words. A 404 NOT_FOUND (no such stage, kind or proposal), a 422 (a swiss approve without a whole round, or a kind the stage has not: a swiss approval of a stage that is not a Swiss, a draw of a Swiss stage), any other 4xx refusal (by its status, with no word of its own), a 429 RATE_LIMITED (with Retry-After) and a 500 INTERNAL (a fault on the server) are the v1 envelope's own answers, outside this shape.",
        props: {
          code: "The machine word the phone keys its copy on: one of the plan's MD_ words, a closed list. The v1 envelope's own answers (429 RATE_LIMITED, 404 NOT_FOUND, 422, 500 INTERNAL) are not md_ refusals and are outside this shape; the phone reads them by status.",
          message: "A plain English developer string; the phone never shows it.",
          opens_at: "MD_NOT_OPEN only: when the code's day starts, as a UTC instant.",
        },
      },
    },
  },
  {
    file: "capture-matchday-call.v1.json",
    title: "Seazn Match Day code call, v1: GET /api/v1/match-day-code/courts/{courtId}/candidates, POST|DELETE /api/v1/match-day-code/fixtures/{fixtureId}/call",
    root: {
      twin: CaptureMatchdayCandidates,
      description: `A phone holding a Match Day code calls a match onto a court (added 2026-11-13, Task 8e: the owner reversed ${MD_SPEC} §1/§3's "a code never calls a match to a court" for a code minted with "Call matches to courts"). Authenticated by Authorization: Bearer md_… only. The root is GET /api/v1/match-day-code/courts/{courtId}/candidates: the matches that could start on that court now, as the web desk's free-court panel offers them, limited to the code's scope; it needs no tick. POST /api/v1/match-day-code/fixtures/{fixtureId}/call with $defs.request previews the call ($defs.preview, nothing written) or makes it ($defs.call); DELETE on the same path undoes it ($defs.undo). The preview, the call and the Undo need a code minted with "Call matches to courts" (the day read's can_call). Every answer is \`data\` in the v1 envelope {ok: true, data, requestId}; $defs.refusal is \`error\` in {ok: false, error, requestId}. Nothing in it is a credential. ${PINNED_BY}`,
      props: {
        court_id: "The court asked about: one in the code's scope (a venue code's venue's courts, a courts code's courts; a whole-competition code any of the organisation's courts).",
        court_name: "The court's name.",
        candidates: "The matches that could start on the court now, best first, as the web desk ranks them: unblocked before blocked, then the court's own next match, then other courts' next matches (the furthest behind first) and matches called onto another court and not started, then the ready matches with no court. Only matches the code's day read could list (a venue or courts code never offers a match from a court it does not cover; the no-court matches are a whole-competition code's only), whose division may play on this court or that are already planned on it, with both sides known. Empty when there is none.",
        "candidates.match": "The match as the day read lists it (capture-matchday-day.v1's row).",
        ...Object.fromEntries(Object.entries(MD_ROW).map(([field, text]) => [`candidates.match.${field}`, text])),
        "candidates.source": "this_court (the court's own next match), other_court (another court's next match, or a match called onto another court and not started), or no_court (a ready match with no court).",
        "candidates.from_court_name": "other_court: the court it waits on, or is called onto. null otherwise.",
        "candidates.called": "true for an other_court candidate whose match is called onto that court and not started; false otherwise (a queued next match, a this_court or no_court candidate). A reader without it treats the candidate as not called.",
        "candidates.first_in_queue": "true when the match is the first match queued on from_court_name's court, that court's very next; false for a later match of its queue, for a this_court or no_court candidate and for a called match. A court's very next match counts even if a side of it is still to be decided: the first ready match behind it is false. The field is required; an older server omits it, and a reader treats its absence as true (it keeps \"Next on\").",
        "candidates.planned_at": "The match's planned start as a UTC instant: where it waits, or a no-court match's own. null when it has none, and for a match called elsewhere (the call replaced its plan).",
        "candidates.waiting_minutes": "Whole minutes from now until its estimated start where it waits; 0 for a called or no-court match.",
        "candidates.behind_minutes": "Whole minutes its estimated start is past its planned time; for a no-court match, how long its planned time has passed.",
        "candidates.blocked": "A hard stop, or null: a player of the match (a doubles partner counts; for a side with no roster, the side itself) is in a match playing, or called, elsewhere. The call would be refused MD_CALL_REFUSED player_busy.",
        "candidates.blocked.person_name": "The busy player's name (or the side's, for a side with no roster).",
        "candidates.blocked.court_name": "The court that match is on; null when it has none.",
      },
    },
    defs: {
      request: {
        twin: CaptureMatchdayCallRequest,
        description: "The call's body, POST /api/v1/match-day-code/fixtures/{fixtureId}/call: the court to call the match onto, and whether this is the preview.",
        props: {
          court_id: "The court: a free one in the code's scope, usually from the candidates.",
          preview: "true: answer $defs.preview and write nothing. false: call the match now and answer $defs.call.",
        },
      },
      preview: {
        twin: CaptureMatchdayCallPreview,
        description: "The preview's 200 (preview true): what calling the match onto the court now would do to the court's day, exactly as the web desk previews it. Nothing is written. A call that would be refused is refused here too, with the same refusal.",
        props: {
          shifts: "The court's unstarted matches today, in planned order, whose estimated start the call moves past their planned time. Planned times are never written: a call changes only the called match.",
          "shifts.fixture_id": "The match pushed later.",
          "shifts.label": "\"{home} v {away}\", with — for a side not yet known.",
          "shifts.round_label": "Its round as the web's board codes it (R2, QF, SF, F, …), in English.",
          "shifts.planned_at": "Its planned start, a UTC instant.",
          "shifts.estimated_at": "Its estimated start after the call, a UTC instant.",
          warnings: "What the operator confirms past (none refuses the call): pushes_later {count} — how many matches shift; rest_gap {person_name, minutes, min_rest} — a player's rest is under the division's minimum; past_day_end {court_name, until} — the court's queue runs past its last closing time today; crosses_closure {court_name, from, until} — the called match runs into a break in the court's hours; court_closed {court_name, until, since} — the court is closed now (until: when it reopens, null when not today; since: when its hours last ended, null when it has not opened today).",
        },
      },
      call: {
        twin: CaptureMatchdayCallOk,
        description: "The call's 200 (preview false): the match is called onto the court now, logged against the code. The phone refreshes its day read: the court shows called.",
        props: {
          fixture_id: "The match called.",
          court_id: "The court it is called onto.",
          called_at: "When, a UTC instant: also its new scheduled time.",
        },
      },
      undo: {
        twin: CaptureMatchdayUndoOk,
        description: "The Undo call's 200, DELETE /api/v1/match-day-code/fixtures/{fixtureId}/call: the match is back on the court and at the time it had before it was called, logged against the code. A code undoes only a call a Match Day code made (any code's), never the web desk's (MD_CALL_REFUSED not_code_call); the match must be in the code's scope where it is now, on the called court. The slot it goes back to is not judged against the code's scope: Undo puts back the organiser's plan, even on a court the code does not cover.",
        props: {
          fixture_id: "The match.",
          court_id: "The court it is back on; null when it had none.",
          scheduled_at: "The time it is back at, a UTC instant; null when it had none.",
        },
      },
      refusal: {
        twin: CaptureMatchdayCallRefusal,
        description: "Every refusal, the envelope's error: 401 MD_UNKNOWN (no such code, or no md_ bearer), 410 MD_WITHDRAWN, 410 MD_ENDED, 403 MD_NOT_OPEN (with opens_at), 403 MD_NO_CALL (the code was minted without \"Call matches to courts\": the preview, the call and the Undo; the candidates still read), 403 MD_OUT_OF_SCOPE (the court, or the match where it is now, is not in the code's scope), 409 MD_CALL_REFUSED (the web desk's own refusal, with reason). A 404 NOT_FOUND (no such court or match), a 422 (a bad body), a 429 RATE_LIMITED (with Retry-After) and a 500 INTERNAL are the v1 envelope's own answers, outside this shape.",
        props: {
          code: "The machine word the phone keys its copy on: a closed list.",
          message: "A plain English developer string; the phone never shows it.",
          opens_at: "MD_NOT_OPEN only: when the code's day starts, as a UTC instant.",
          reason: "MD_CALL_REFUSED only: not_candidate_court (the court is not one the match's division plays on), player_busy (a player is playing, or called, on another court), court_busy (the court has a match playing or called, from any competition), started (the match has started or is over; for an Undo, it has started), not_ready (a side is still to be decided), not_called (Undo: the match is not called, or the web board has moved it since), frozen (the competition is read-only on its organisation's plan), not_code_call (Undo: the match was called on the web desk, not by a Match Day code; undo it there).",
          person_name: "player_busy only: the busy player's name (or the side's, for a side with no roster).",
          court_name: "player_busy: the court the busy player is on (null when that match has no court); court_busy and not_candidate_court: the court asked for. Absent otherwise.",
        },
      },
    },
  },
  {
    file: "capture-matchday-realtime.v1.json",
    title: "Seazn Match Day code realtime token, v1: GET /api/v1/match-day-code/realtime-token",
    root: {
      twin: CaptureMatchdayRealtime,
      description: `The subscriber token a phone holding a Match Day code joins its push channel with (realtime push nudges, spec 2026-11-24 §3; plan Task 9), authenticated by Authorization: Bearer md_… only (never a query string), with no body. The answer is \`data\` in the v1 envelope {ok: true, data, requestId}, sent \`cache-control: private, no-store\`; $defs.refusal is \`error\` in {ok: false, error, requestId}. Join \`realtime:{topic}\` with private: true and listen for the broadcast event \`nudge\`, payload {v, reason, at}: v epoch milliseconds, at ISO-8601, reason score, schedule or call; an unknown reason is still a ping. A nudge carries no state: the day read stays the only truth and its 15 s poll the liveness, and the server shortens no timeout because of a nudge. Each token lives up to 60 minutes: min(60 minutes, the code's own expiry), so a code whose day ends within the hour gets a token that ends with it. Ask again at 80% of the token's life (from expiresAt, never from a guess of the phone's own clock), or when the channel errors or refuses it, and swap the new token in (setAuth). Every call mints a new token and stores nothing; a withdrawn code is refused (410 MD_WITHDRAWN) and cannot mint again, though a token already minted lives until its own expiresAt. A 429 (RATE_LIMITED, with Retry-After), a 503 (REALTIME_UNAVAILABLE: this server cannot serve a token) or any other failure means no subscription: poll the day read as before, never fall back to a public channel. ${PINNED_BY}`,
      props: {
        url: "The Supabase project URL: https, with no userinfo, query or fragment. Derive the websocket (wss) URL from it. Public; the app bakes in no Supabase config.",
        apikey: "The Supabase project's public anon key, sent as the socket's apikey; 1 to 512 characters. Public.",
        topic: "The bare topic match-day:{codeId}, the code's id a lowercase 8-4-4-4-12 uuid; the phone joins realtime:{topic}. It is the code's own: no other code's token reads it.",
        token: "The subscriber JWT for this topic only, 1 to 4096 characters. A secret: never in a record, snapshot, log line or URL.",
        expiresAt: "When the token expires, as epoch seconds: the lesser of an hour from this call and the code's own expiry. The phone times its refresh from this.",
      },
    },
    defs: {
      refusal: {
        twin: CaptureMatchdayRefusal,
        description: "Every refusal the code itself earns, the envelope's error: 401 MD_UNKNOWN (no such code, no md_ bearer, or a credential sent anywhere but the Authorization header), 410 MD_WITHDRAWN, 410 MD_ENDED, 403 MD_NOT_OPEN (with opens_at). A 429 RATE_LIMITED (with Retry-After) and a 503 REALTIME_UNAVAILABLE are the v1 envelope's own answers, outside this shape: the phone reads them by status and polls. 410 is final: the phone stops and never retries.",
        props: {
          code: "The machine word the phone keys its copy on: one of the plan's MD_ words, a closed list. The v1 envelope's own answers (429 RATE_LIMITED, 503 REALTIME_UNAVAILABLE, 500 INTERNAL) are not md_ refusals and are outside this shape; the phone reads them by status.",
          message: "A plain English developer string; the phone never shows it.",
          opens_at: "MD_NOT_OPEN only: when the code's day starts, as a UTC instant.",
        },
      },
    },
  },
  {
    file: "capture-overlay-title.v1.json",
    title: "Seazn overlay title channel, v1: the overlay page's document.title, as the phone reads it",
    root: {
      twin: CaptureOverlayTitle,
      description: TITLE_PROSE,
    },
    defs: {
      momentId: {
        twin: CaptureOverlayMomentId,
        description: "A card word's moment id (§6.3, §7.3): [A-Za-z0-9:._-], 1 to 80 characters, the heartbeat's own bound. The server mints two shapes, a break card's <seq>:sponsor.<breakKind> and a carousel showing's scene:<sceneId>:<bucket>; the phone keys a card on the id as a whole and reads nothing inside it. A card word whose id has any other character, or none, is no signal.",
      },
      timing: {
        twin: CaptureOverlayTiming,
        description: "The channel's three durations, in milliseconds. Each is a constant of this version: a change is a contract bump.",
        props: {
          titleHoldMs: "How long each written word holds before the queue writes the next (web plan D1): about fifteen 60 Hz frames, far above one frame and far below a card's shortest hold (8 s). A health word waits at most this long behind a card word already written.",
          staleAfterMs: "Stage A: nothing heard by the page for this long and it writes stale (overlay-health.ts STALE_AFTER_MS, unchanged).",
          aliveEveryMs: "Stage A: while healthy, the page writes the next alive count this often (overlay-health.ts ALIVE_EVERY_MS, unchanged).",
        },
      },
    },
  },
  {
    file: "capture-sponsor-proof.v1.json",
    title: "Seazn capture sponsor proof, v1: POST /api/v1/capture/codes/{code}/sponsor-proofs",
    root: {
      twin: CaptureSponsorProof,
      description: PROOF_PROSE,
      props: {
        sid: "The broadcast session the phone held when the card was on air (the beat's sid). It must be a broadcast paired through this code (404 no_session otherwise).",
        momentId: "The card's moment, exactly as the title word carried it: capture-overlay-title.v1's $defs.momentId, [A-Za-z0-9:._-], 1 to 80 characters. An id outside that charset or bound fails this schema (422 invalid); one inside it that is no moment the server mints is 400 invalid_moment.",
        capturedAt: "The phone's wall clock at the captured frame (or at the moment it tried to capture one): an RFC 3339 date-time with seconds, any offset (the beat's `at`); the server normalises it to UTC. Forensic only: it never enters the credit. More than 10 minutes AHEAD of the server's clock is 422 invalid; behind is accepted, since a proof may be held offline and sent up to 30 minutes after its broadcast ends.",
        inVideoAtCapture: "Whether the captured frame's score layer went into a streaming encoder output (the viewers' picture) at the moment of capture.",
        onAirMs: `How long the card was on air on the phone: card-on to card-off (or to the phone's own cap) on its monotonic clock, whole milliseconds, 0 to ${CAPTURE_SPONSOR_PROOF_ON_AIR_MAX_MS}.`,
        inVideoMs: `Of onAirMs, how long the score layer was in the streaming encoder's output, whole milliseconds, 0 to ${CAPTURE_SPONSOR_PROOF_ON_AIR_MAX_MS}, and never more than onAirMs. A proof whose inVideoMs is greater than its onAirMs breaks a rule this schema cannot state (JSON Schema cannot compare two fields), so the file admits it and the server refuses it 400 invalid_item, final. 0 means the card was never in the video: the airing credits nothing, picture or not.`,
        image: `The score layer alone as a JPEG (the overlay page's own picture over a flat ground: never a camera pixel, the screen, the status bar, another app or this app's UI), in standard base64 (RFC 4648 §4: A-Z, a-z, 0-9, + and /, padded with =, no line breaks): at most ${CAPTURE_SPONSOR_PROOF_IMAGE_MAX_BYTES} bytes decoded (413 too_large), starting with FF D8 and carrying a frame header, baseline SOF0 or progressive SOF2 alike (415 not_jpeg), at most ${CAPTURE_SPONSOR_PROOF_MAX_WIDTH} × ${CAPTURE_SPONSOR_PROOF_MAX_HEIGHT} and not 0 either way by that header (422 invalid). An image that passes this schema is checked in that order and the first check to fail answers: 413, then 415, then 422. The server reads the markers only as far as the first frame header and never decodes the picture. An empty string is refused by this schema (422 invalid), never read as a zero-byte picture. null when the capture failed: the proof still carries its times, so "not in video" is never lost to a failed capture.`,
      },
    },
    defs: {
      ok: {
        twin: CaptureSponsorProofOk,
        description: "The proof's answer, the bare shape (never an {ok, data} envelope): 201 {\"result\":\"stored\"} or 200 {\"result\":\"resent\"}. A 2xx with any other body is not an answer of this route: retry it as no answer.",
        props: {
          result: "stored (201): this proof was stored. resent (200): a proof for this (sid, momentId) was already stored and stands; this one was stored nowhere. Either way the phone is done with it.",
        },
      },
      refusal: {
        twin: CaptureSponsorProofRefusal,
        description: `Every refusal, the capture envelope {code, message}: ${PROOF_ANSWERS}. A word the phone does not know is read by its status alone. The proof's own words, as the record has its own: the shared capture refusal words are not this route's.`,
        props: {
          code: "The machine word the phone keys on: one of $defs.statuses' words, a closed list.",
          message: "A plain English developer string; the phone never shows it. It never quotes the image or the tok.",
        },
      },
      statuses: {
        twin: CaptureSponsorProofStatuses,
        description: "Each refusal word's HTTP status, as a schema of constants: read $defs.statuses.properties.<word>.const. Exactly these eleven words; the server answers each with this status and no other.",
        props: PROOF_CAUSES,
      },
      retryable: {
        twin: CaptureSponsorProofRetryable,
        description: "The refusal words worth retrying, exactly two: rate_limited (429, after its Retry-After) and unavailable (503). Read $defs.retryable.prefixItems[*].const. 429 is the only retryable 4xx: every other 4xx is final, and the phone drops the proof. A 5xx with no word (a proxy's), or no answer at all, is retried too.",
      },
    },
  },
];

// ---------------------------------------------------------------------------------------------------------------
// Generation.
// ---------------------------------------------------------------------------------------------------------------
/** Puts `description` first on the node, in place (a parent keeps its reference). */
function setDescription(node: Json, text: string): void {
  const rest = Object.entries(node).filter(([k]) => k !== "description");
  for (const k of Object.keys(node)) delete node[k];
  node.description = text;
  for (const [k, v] of rest) node[k] = v;
}

/** Every node at a dotted property path, through properties / anyOf / oneOf. */
function nodesAt(node: unknown, path: string[]): Json[] {
  if (node === null || typeof node !== "object") return [];
  const n = node as Json;
  if (path.length === 0) return [n];
  const viaUnions = [...((n.anyOf as Json[] | undefined) ?? []), ...((n.oneOf as Json[] | undefined) ?? [])].flatMap((b) => nodesAt(b, path));
  // An array's members (MD-1, the Match Day lists): a path walks through `items` as through a union branch.
  const viaItems = n.items === undefined ? [] : nodesAt(n.items, path);
  const next = (n.properties as Json | undefined)?.[path[0]];
  return [...viaUnions, ...viaItems, ...(next === undefined ? [] : nodesAt(next, path.slice(1)))];
}

function render(shape: Shape, where: string): Json {
  // The round trip unshares nodes: a zod instance reused by two fields (Url, EpochS) may come back as ONE object,
  // and a description set on one field would then land on the other.
  const json = JSON.parse(JSON.stringify(z.toJSONSchema(shape.twin, { target: "draft-2020-12" }))) as Json;
  delete json.$schema;
  for (const [path, text] of Object.entries(shape.props ?? {})) {
    const nodes = nodesAt(json, path.split("."));
    // Prose must never fall off silently: a path that matches nothing is a renamed or deleted field.
    if (nodes.length === 0) throw new Error(`${where}: no property at "${path}"`);
    for (const node of nodes) setDescription(node, text);
  }
  for (const [state, text] of Object.entries(shape.branches ?? {})) {
    const branch = ((json.oneOf as Json[] | undefined) ?? []).find(
      (b) => (b.properties as Record<string, Json> | undefined)?.state?.const === state,
    );
    if (!branch) throw new Error(`${where}: no oneOf branch for state "${state}"`);
    setDescription(branch, text);
  }
  if (shape.description) setDescription(json, shape.description);
  return json;
}

const root = dirname(dirname(fileURLToPath(import.meta.url)));
mkdirSync(join(root, "docs", "contracts"), { recursive: true });
for (const c of contracts) {
  const body = render(c.root, c.file);
  const { description, ...structure } = body;
  const doc: Json = {
    $schema: "https://json-schema.org/draft/2020-12/schema",
    $id: `https://seazn.club/contracts/${c.file}`,
    title: c.title,
    description,
    ...structure,
  };
  if (c.defs) doc.$defs = Object.fromEntries(Object.entries(c.defs).map(([name, shape]) => [name, render(shape, `${c.file}#/$defs/${name}`)]));
  const out = join(root, "docs", "contracts", c.file);
  writeFileSync(out, JSON.stringify(doc, null, 2) + "\n");
  console.log(`wrote ${out}`);
}
