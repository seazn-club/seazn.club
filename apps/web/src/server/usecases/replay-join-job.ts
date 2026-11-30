import "server-only";
// server/usecases/replay-join-job.ts — what a replay join job fetches at start (Stage A Task 8, fix round 1, I4): its recordings'
// signed download links and its video's upload ticket, traded for the job's token (video/join-token.ts) at
// GET /api/internal/replay-join/job. Nothing of either ever rides in the job machine's configuration, which the hosting provider
// lists to anyone with the account's token.
//
// The token's claims name everything the answer needs. One read (final review M8): the token's job must still be the session's
// current one, so a token of a replaced or given-up job is dead before its expiry. The answer is plain text, one item a line, so
// a POSIX shell reads it with no JSON tool:
//     part <download url>          one per recording, in the order the token names them (start order)
//     endpoint <upload url>
//     header <Name>: <value>       one per header of the upload ticket
// The links live until the token does, no longer. The answer is a secret: never logged, never cached. A refusal is ONE 401,
// whatever failed: no bearer, a forged, tampered, expired or foreign token, or a job that is no longer current.
import { log } from "@/server/logger";
import type { IngestProvider } from "@/server/relay/ports";
import { type PlaybackTokenCache, signDownload } from "@/server/video/cf-playback";
import { refuseJoinToken, verifyJoinToken } from "@/server/video/join-token";
import type { ReplayHost } from "@/server/video/replay-ports";

export interface ReplayJoinJobDeps {
  ingest: Pick<IngestProvider, "playbackToken">;
  tokenCache: PlaybackTokenCache;
  replay: Pick<ReplayHost, "uploadTicket">;
  /** Is `jobKey` still the session's current join job (seazn-replay-join.ts `isCurrentJoinKey`)? */
  isCurrentJob: (sessionId: string, jobKey: string) => Promise<boolean>;
  timeoutMs?: number;
}

const BEARER = /^bearer\s+(\S+)$/i;

/** The job's manifest for the bearer of `authorization`, or the one 401. */
export async function replayJoinJob(authorization: string | null, deps: ReplayJoinJobDeps, now: Date): Promise<string> {
  const token = BEARER.exec(authorization?.trim() ?? "")?.[1];
  if (token === undefined) throw refuseJoinToken();
  const claims = await verifyJoinToken(token);
  const ttlSeconds = claims.exp - Math.floor(now.getTime() / 1000);
  if (ttlSeconds < 1) throw refuseJoinToken();
  if (!(await deps.isCurrentJob(claims.sid, claims.jobKey))) throw refuseJoinToken();
  const timed = deps.timeoutMs === undefined ? {} : { timeoutMs: deps.timeoutMs };
  const lines: string[] = [];
  for (const uid of claims.uids) lines.push(`part ${await signDownload({ ingest: deps.ingest, tokenCache: deps.tokenCache }, uid, now, ttlSeconds, timed)}`);
  const ticket = deps.replay.uploadTicket(claims.videoId, new Date(claims.exp * 1000));
  lines.push(`endpoint ${ticket.endpoint}`);
  for (const [name, value] of Object.entries(ticket.headers)) lines.push(`header ${name}: ${value}`);
  // Ids only: the links and the ticket are the job's alone.
  log.info({ sessionId: claims.sid, videoId: claims.videoId, parts: claims.uids.length }, "replay join: a job fetched its links");
  return `${lines.join("\n")}\n`;
}
