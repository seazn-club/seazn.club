import "server-only";
// server/sponsors/phone-proofs.ts — sponsor airtime (capture spec 2026-11-30 §6.2, §7.2; web plan T5): the phone's proof that
// a sponsor card was in its video, `POST /api/v1/capture/codes/{code}/sponsor-proofs` (capture-sponsor-proof.v1). ONE
// proof per request; the first proof for a (session, moment) stands. Stored through the compositor's own frame store
// (`writeAiringFrame`, kind phone): same bucket, same key, same tombstones and sweep. Credit is never computed here — the
// credited view (V566) reads the stored facts.
//
// The checks, in order, nothing stored before the last; each refusal's status is the contract's `$defs.statuses` (D15):
//   401 code_ended         the tok is not current for the code — the RECORD rule (D5: `resolveAnyStreamCode(…, "record")`,
//                          so a proof sent within the 24 h tail of an ended code is still served); 404 a malformed code
//   413 too_large          the body past CAPTURE_SPONSOR_PROOF_BODY_MAX_BYTES, read with a counting cap BEFORE any parse
//   422 invalid            not JSON, or not the schema
//   400 invalid_item       inVideoMs over onAirMs (the body is the item; JSON Schema cannot compare two fields)
//   422 invalid            capturedAt more than AIRING_CLOCK_SKEW_MS AHEAD of the server (D8: behind is accepted — a
//                          proof is held offline and sent late; capturedAt is forensic, never in the credit), or before
//                          the Unix epoch (T5 review m2: the pattern admits year 0000, which no device clock reads and the
//                          database cannot store — it was a retryable 503)
//   404 no_session         sid is no session paired through THIS code (another code's answers the same), or one whose
//                          phone does not draw the overlay (D4: a composed one's showings are the compositor's to prove,
//                          logged `reason: composed`; any other score source too, as the airing route: T5 review m4)
//   410 too_late           the session ended more than PROOF_LATE_MS ago (or is terminal with no end on record)
//   400 invalid_moment     the id names no airing (`isFrameMomentId`)
//   413 too_large          the picture decodes past CAPTURE_SPONSOR_PROOF_IMAGE_MAX_BYTES
//   415 not_jpeg           no SOI, or no frame header the reader can read (`jpegSize`)
//   422 invalid            the frame header says over 640 × 360, or 0 wide or tall
// Then the write: 201 stored, 200 resent; a storage failure is 503 unavailable, reported once by the frame core.
// The tok and the picture are never logged; nothing here logs the body.
import { sql } from "@/lib/db";
import { scoreSourceOf } from "@/lib/stream-settings";
import { CaptureRefusalError } from "@/server/api-v1/capture-http";
import {
  CAPTURE_SPONSOR_PROOF_BODY_MAX_BYTES, CAPTURE_SPONSOR_PROOF_IMAGE_MAX_BYTES, CAPTURE_SPONSOR_PROOF_MAX_HEIGHT, CAPTURE_SPONSOR_PROOF_MAX_WIDTH,
  CaptureSponsorProofShape, proofTimesAgree, type CaptureSponsorProofOk, type CaptureSponsorProofRefusalCode,
} from "@/server/api-v1/capture-schemas";
import { log } from "@/server/logger";
import { readCapped } from "@/server/relay/record-body";
import { isTerminal, type Mode, type SessionState } from "@/server/relay/domain/session";
import { resolveAnyStreamCode } from "@/server/usecases/stream-codes";
import { AIRING_CLOCK_SKEW_MS, FrameStorageFailed, isFrameMomentId, writeAiringFrame } from "./airings";
import { jpegSize } from "./jpeg-size";

/** §6.2.2: a proof is accepted up to 30 minutes after its session's `ended_at` (the phone drops a held proof at the same
 *  mark), inclusive. */
export const PROOF_LATE_MS = 1_800_000;

/** A refusal in the proof's own words (capture-sponsor-proof.v1 `$defs.statuses`). */
const refuse = (status: number, code: CaptureSponsorProofRefusalCode, message: string) =>
  new CaptureRefusalError(status, code, message);

/** The body: read under its cap before a byte is parsed (a declared length past it is refused unread), then JSON. */
async function bodyOf(req: Request): Promise<unknown> {
  const declared = Number(req.headers.get("content-length") ?? "");
  const tooLarge = () => refuse(413, "too_large", `the body is over ${CAPTURE_SPONSOR_PROOF_BODY_MAX_BYTES} bytes`);
  if (Number.isFinite(declared) && declared > CAPTURE_SPONSOR_PROOF_BODY_MAX_BYTES) throw tooLarge();
  let raw: Buffer | null;
  try {
    raw = await readCapped(req.body, CAPTURE_SPONSOR_PROOF_BODY_MAX_BYTES);
  } catch {
    throw refuse(422, "invalid", "the body could not be read to its end");
  }
  if (raw === null) throw tooLarge();
  try {
    return JSON.parse(raw.toString("utf8"));
  } catch {
    throw refuse(422, "invalid", "the body is not JSON");
  }
}

/** The picture's own checks (§6.2.2), in the contract's order: 413, then 415, then 422. */
function pictureOf(image: string): Uint8Array {
  const bytes = new Uint8Array(Buffer.from(image, "base64"));
  if (bytes.byteLength > CAPTURE_SPONSOR_PROOF_IMAGE_MAX_BYTES) {
    throw refuse(413, "too_large", `the picture is over ${CAPTURE_SPONSOR_PROOF_IMAGE_MAX_BYTES} bytes`);
  }
  const size = jpegSize(bytes);
  if (size === null) throw refuse(415, "not_jpeg", "the picture is not a JPEG with a frame header");
  if (size.width === 0 || size.height === 0 || size.width > CAPTURE_SPONSOR_PROOF_MAX_WIDTH || size.height > CAPTURE_SPONSOR_PROOF_MAX_HEIGHT) {
    throw refuse(422, "invalid", `the picture is at most ${CAPTURE_SPONSOR_PROOF_MAX_WIDTH} × ${CAPTURE_SPONSOR_PROOF_MAX_HEIGHT}, and not empty`);
  }
  return bytes;
}

/** Stores one phone proof, or throws the contract's refusal (see the header for the order). `now` is the server's clock. */
export async function postSponsorProof(rawCode: string, tok: string, req: Request, now: Date): Promise<{ status: 201 | 200; body: CaptureSponsorProofOk }> {
  const code = await resolveAnyStreamCode(rawCode, tok, "record", null, now);
  const parsed = CaptureSponsorProofShape.safeParse(await bodyOf(req));
  if (!parsed.success) throw refuse(422, "invalid", "the body is not a sponsor proof (capture-sponsor-proof.v1)");
  const p = parsed.data;
  if (!proofTimesAgree(p)) throw refuse(400, "invalid_item", "inVideoMs is never more than onAirMs");
  const capturedAt = new Date(p.capturedAt);
  if (capturedAt.getTime() - now.getTime() > AIRING_CLOCK_SKEW_MS) {
    throw refuse(422, "invalid", `capturedAt is more than ${AIRING_CLOCK_SKEW_MS / 60_000} minutes ahead of the server's clock`);
  }
  if (!(capturedAt.getTime() >= 0)) throw refuse(422, "invalid", "capturedAt is before 1970: no device clock reads it");

  // §6.2.2: the session must be one a pairing of THIS code joined (capture-record.ts's join): another code's sid is the
  // same 404, so nothing is learned. The frame row takes the SESSION's org, as the compositor's does.
  const [s] = await sql<{ id: string; org_id: string; state: SessionState; mode: Mode; ended_at: Date | null }[]>`
    select s.id, s.org_id, s.state, s.mode, s.ended_at
      from fixture_stream_sessions s join fixture_stream_pairings p on p.id = s.pairing_id
     where p.code_id = ${code.codeId} and s.id = ${p.sid}`;
  const noSession = () => refuse(404, "no_session", "no broadcast of this code has that sid");
  if (s === undefined) throw noSession();
  const scoreSource = scoreSourceOf(s.mode);
  if (scoreSource !== "phone") {
    log.info(
      { codeId: code.codeId, sid: s.id, reason: scoreSource === "server" ? "composed" : "not_phone", scoreSource },
      "sponsor proof: only a session whose phone draws the overlay is the phone's to prove — refused no_session",
    );
    throw noSession();
  }
  if (isTerminal(s.state)) {
    // A terminal session always has its end on record (the relay's one transition writer stamps it). One that does not is
    // refused by name, never stored as if it ran on.
    if (s.ended_at === null) {
      log.error({ sid: s.id, state: s.state }, "sponsor proof: a terminal session with no ended_at — refused too_late");
      throw refuse(410, "too_late", "the broadcast has ended");
    }
    if (now.getTime() - s.ended_at.getTime() > PROOF_LATE_MS) throw refuse(410, "too_late", "the broadcast ended too long ago");
  }
  if (!isFrameMomentId(p.momentId)) throw refuse(400, "invalid_moment", "the moment id names no sponsor airing");
  const bytes = p.image === null ? null : pictureOf(p.image);

  let result: "stored" | "resent";
  try {
    result = await writeAiringFrame({
      kind: "phone", sessionId: s.id, orgId: s.org_id, momentId: p.momentId, bytes,
      capturedAt, inVideoAtCapture: p.inVideoAtCapture, onAirMs: p.onAirMs, inVideoMs: p.inVideoMs,
    });
  } catch (e) {
    // Already reported, once, by the frame core: answered here so the route's catch-all does not report it again.
    if (e instanceof FrameStorageFailed) throw refuse(503, "unavailable", "the proof could not be stored; try again");
    throw e;
  }
  return result === "stored" ? { status: 201, body: { result } } : { status: 200, body: { result } };
}
