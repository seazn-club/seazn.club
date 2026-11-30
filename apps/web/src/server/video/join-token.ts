import "server-only";
// server/video/join-token.ts — the replay join job's credential (Stage A Task 8, fix round 1, I4). A join job runs on a machine
// whose configuration the hosting provider lists to anyone holding the account's token — destroyed machines included — so the job
// is given NO download link and NO upload signature: only this short-lived token, which it trades at the job route
// (`/api/internal/replay-join/job`) for those, over TLS, once.
//
// The shape is the relay job token's (relay/tokens.ts): HS256 over AUTH_SECRET through jose, an audience of its own so a token of
// another seam (a relay job's, a relay page's) never verifies here, `exp` at the job's own deadline, and ONE refusal for every
// failure (a verifier that says which check failed is an oracle). Stateless: the claims are everything the route needs — the
// session, the job key, the replay-host video to upload into and the recordings, in order. None of them is a secret; the token
// itself is, and is never logged.
import { SignJWT, jwtVerify } from "jose";
import { HttpError } from "@/lib/errors";

const AUDIENCE = "seazn-replay-join";
const ALGORITHM = "HS256";
const SCOPE = "replay-join";

/** What a join job may fetch: its recordings' downloads and its video's upload ticket, until `exp` (unix seconds). */
export interface JoinJobClaims { sid: string; jobKey: string; videoId: string; uids: string[]; exp: number }

function key(): Uint8Array {
  const secret = process.env.AUTH_SECRET;
  // No dev fallback (relay/tokens.ts's reason): a publicly-known key is a forgeable credential for our recordings.
  if (!secret) throw new Error("AUTH_SECRET is required to sign replay join tokens");
  return new TextEncoder().encode(secret);
}

export const refuseJoinToken = (): HttpError => new HttpError(401, "replay join token is not valid", "REPLAY_JOIN_TOKEN_INVALID");

const isText = (v: unknown): v is string => typeof v === "string" && v.length > 0;

export async function mintJoinToken(c: { sid: string; jobKey: string; videoId: string; uids: readonly string[]; expiresAt: Date }): Promise<string> {
  if (!isText(c.sid) || !isText(c.jobKey) || !isText(c.videoId)) throw new Error("mintJoinToken: sid, jobKey and videoId must be non-empty strings");
  if (c.uids.length < 2 || !c.uids.every(isText)) throw new Error("mintJoinToken: a join names two recordings at least");
  if (!(c.expiresAt instanceof Date) || Number.isNaN(c.expiresAt.getTime())) throw new Error("mintJoinToken: expiresAt must be a valid Date");
  return new SignJWT({ sid: c.sid, scope: SCOPE, jk: c.jobKey, vid: c.videoId, uids: [...c.uids] })
    .setProtectedHeader({ alg: ALGORITHM, typ: "JWT" })
    .setIssuedAt()
    .setExpirationTime(Math.floor(c.expiresAt.getTime() / 1000))
    .setAudience(AUDIENCE)
    .sign(key());
}

/** The token's claims, or the one 401. A missing AUTH_SECRET is our misconfiguration and throws as itself, never as a 401. */
export async function verifyJoinToken(token: string): Promise<JoinJobClaims> {
  const secret = key();
  let payload: Record<string, unknown>;
  try {
    ({ payload } = await jwtVerify(token, secret, { audience: AUDIENCE, algorithms: [ALGORITHM] }));
  } catch {
    // Signature, expiry, audience, algorithm and every malformed input. Nothing from the error is kept: it carries the payload.
    throw refuseJoinToken();
  }
  const { sid, scope, jk, vid, uids, exp } = payload;
  if (scope !== SCOPE || !isText(sid) || !isText(jk) || !isText(vid) || typeof exp !== "number") throw refuseJoinToken();
  if (!Array.isArray(uids) || uids.length < 2 || !uids.every(isText)) throw refuseJoinToken();
  return { sid, jobKey: jk, videoId: vid, uids: uids as string[], exp };
}
