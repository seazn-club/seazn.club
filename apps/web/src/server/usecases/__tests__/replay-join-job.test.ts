// Stage A Task 8, fix round 1 (I4): the join job's token (video/join-token.ts) and the route's answer (usecases/replay-join-job.ts).
// A join Machine holds only the token; the route trades it for the download links and the upload ticket. Proved here: a valid
// token gets its manifest (its parts in order, links living no longer than the token, the ticket for its own video); every
// refusal — no bearer, expired, tampered, signed with another key, another seam's token — is the same 401; and no log line carries
// the token, a link or a signature.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/sentry", () => ({ captureError: vi.fn() }));

import { SignJWT } from "jose";
import { log } from "@/server/logger";
import { FakeIngest } from "@/server/relay/fakes";
import { mintRelayToken } from "@/server/relay/tokens";
import { createPlaybackTokenCache } from "@/server/video/cf-playback";
import { mintJoinToken, verifyJoinToken } from "@/server/video/join-token";
import { FakeReplayHost } from "@/server/video/replay-fake";
import { replayJoinJob } from "../replay-join-job";

const SECRET = "test-auth-secret-for-join-tokens-0123456789";
const NOW = new Date("2026-11-30T10:00:00.000Z");
const SID = "11111111-1111-4111-8111-111111111111";
const CLAIMS = { sid: SID, jobKey: `${SID}:j0:v-a,v-b`, videoId: "vid-1", uids: ["v-a", "v-b"], expiresAt: new Date(NOW.getTime() + 7200_000) };
const refused = { status: 401, code: "REPLAY_JOIN_TOKEN_INVALID" };

function deps() {
  const ingest = new FakeIngest({ clock: () => NOW.getTime() });
  const tokens = vi.spyOn(ingest, "playbackToken");
  // The lead row's current job is CLAIMS' own unless a test says otherwise.
  const current = { sid: SID, jobKey: CLAIMS.jobKey };
  const isCurrentJob = vi.fn(async (sid: string, jobKey: string) => sid === current.sid && jobKey === current.jobKey);
  return { d: { ingest, tokenCache: createPlaybackTokenCache(), replay: new FakeReplayHost(), isCurrentJob }, tokens, current, isCurrentJob };
}
const bearer = (t: string) => `Bearer ${t}`;

beforeEach(() => {
  vi.useFakeTimers({ now: NOW, toFake: ["Date"] });
  vi.stubEnv("AUTH_SECRET", SECRET);
  vi.stubEnv("STREAM_PLAYBACK_HOST", "customer-test.cloudflarestream.com");
  vi.stubEnv("RELAY_DRIVERS", "fake");
});
afterEach(() => { vi.useRealTimers(); vi.unstubAllEnvs(); vi.restoreAllMocks(); });

describe("the join token", () => {
  it("round-trips its claims; a missing AUTH_SECRET is our misconfiguration, never a 401", async () => {
    const t = await mintJoinToken(CLAIMS);
    expect(await verifyJoinToken(t)).toEqual({ sid: SID, jobKey: CLAIMS.jobKey, videoId: "vid-1", uids: ["v-a", "v-b"], exp: Math.floor(CLAIMS.expiresAt.getTime() / 1000) });
    vi.stubEnv("AUTH_SECRET", "");
    await expect(verifyJoinToken(t)).rejects.toThrow("AUTH_SECRET is required");
  });
});

describe("replayJoinJob — the route's answer", () => {
  it("a valid token gets its manifest: the parts in order, links living until the token does, the ticket for its own video; logs ids only", async () => {
    const lines: string[] = [];
    for (const level of ["info", "warn", "error"] as const) vi.spyOn(log, level).mockImplementation(((...a: unknown[]) => { lines.push(JSON.stringify(a)); }) as never);
    const { d, tokens } = deps();
    const t = await mintJoinToken(CLAIMS);
    const body = await replayJoinJob(bearer(t), d, NOW);
    const rows = body.trimEnd().split("\n");
    expect(rows[0]).toMatch(/^part https:\/\/customer-test\.cloudflarestream\.com\/\S+\/downloads\/default\.mp4$/);
    expect(rows[1]).toMatch(/^part https:\/\/customer-test\.cloudflarestream\.com\/\S+\/downloads\/default\.mp4$/);
    expect(tokens.mock.calls.map((c) => c[0]), "each part, in the token's order").toEqual(["v-a", "v-b"]);
    for (const c of tokens.mock.calls) expect(c[1].downloadable).toBe(true);
    for (const c of tokens.mock.calls) expect(c[1].expiresAt.getTime(), "no longer than the token").toBeLessThanOrEqual(CLAIMS.expiresAt.getTime() + 3600_000);
    expect(rows.slice(2)).toEqual([
      "endpoint https://upload.fake.invalid/tus",
      `header X-Fake-Signature: fake-sig.vid-1.${Math.floor(CLAIMS.expiresAt.getTime() / 1000)}`,
      "header X-Fake-Video: vid-1",
    ]);
    expect(lines.length, "PREMISE: it logged").toBeGreaterThan(0);
    for (const l of lines) for (const secret of [t, "downloads/default.mp4", "fake-sig", "cloudflarestream"]) expect(l, "a log line").not.toContain(secret);
  });

  it("refuses with ONE 401 — no bearer, not a bearer, expired, tampered, another key, another seam's token, the wrong scope — and signs nothing", async () => {
    const { d, tokens } = deps();
    const good = await mintJoinToken(CLAIMS);
    const [h, p, s] = good.split(".") as [string, string, string];
    const payload = JSON.parse(Buffer.from(p, "base64url").toString()) as Record<string, unknown>;
    const tampered = `${h}.${Buffer.from(JSON.stringify({ ...payload, uids: ["v-a", "v-other"] })).toString("base64url")}.${s}`;
    const expired = await mintJoinToken({ ...CLAIMS, expiresAt: new Date(NOW.getTime() - 1000) });
    const otherKey = await new SignJWT({ ...payload }).setProtectedHeader({ alg: "HS256" }).sign(new TextEncoder().encode("another-secret-0123456789-0123456789"));
    const relay = await mintRelayToken({ sid: SID, scope: "relay-job", expiresAt: CLAIMS.expiresAt });
    const wrongScope = await new SignJWT({ ...payload, scope: "relay-job" }).setProtectedHeader({ alg: "HS256" }).sign(new TextEncoder().encode(SECRET));
    const oneUid = await new SignJWT({ ...payload, uids: ["v-a"] }).setProtectedHeader({ alg: "HS256" }).sign(new TextEncoder().encode(SECRET));
    const otherAudience = await new SignJWT({ ...payload, aud: "seazn-relay" }).setProtectedHeader({ alg: "HS256" }).sign(new TextEncoder().encode(SECRET));
    const cases: [string, string | null][] = [
      ["no header", null], ["empty", ""], ["not a bearer", `Basic ${good}`], ["bare token", good], ["expired", bearer(expired)],
      ["tampered", bearer(tampered)], ["another key", bearer(otherKey)], ["a relay job's token", bearer(relay)],
      ["the wrong scope", bearer(wrongScope)], ["another audience, every other claim right", bearer(otherAudience)], ["one recording", bearer(oneUid)], ["garbage", bearer("x.y.z")],
    ];
    for (const [name, auth] of cases) await expect(replayJoinJob(auth, d, NOW), name).rejects.toMatchObject(refused);
    expect(tokens, "nothing signed for a refused token").not.toHaveBeenCalled();
    expect(await replayJoinJob(bearer(good), d, NOW), "PREMISE: the good token passes").toContain("endpoint ");
  });

  it("final review M8: a token of a job that is no longer the lead row's current one gets the one 401, signing nothing", async () => {
    const { d, tokens, current, isCurrentJob } = deps();
    const t = await mintJoinToken(CLAIMS);
    current.jobKey = `${SID}:j1:v-a,v-b`;   // a later attempt replaced the job (or the join was given up and its key cleared)
    await expect(replayJoinJob(bearer(t), d, NOW)).rejects.toMatchObject(refused);
    expect(isCurrentJob).toHaveBeenCalledWith(SID, CLAIMS.jobKey);
    expect(tokens, "nothing signed for a replaced job").not.toHaveBeenCalled();
    current.jobKey = CLAIMS.jobKey;
    expect(await replayJoinJob(bearer(t), d, NOW), "PREMISE: the current job's token passes").toContain("endpoint ");
  });

  it("the answer's own clock judges the links' life: a token with under a second left at `now` is refused, signing nothing", async () => {
    const { d, tokens } = deps();
    const t = await mintJoinToken({ ...CLAIMS, expiresAt: new Date(NOW.getTime() + 60_000) });
    // The verifier's clock (NOW) still finds the token live; the answer's `now`, at its expiry, leaves no time for a link.
    await expect(replayJoinJob(bearer(t), d, new Date(NOW.getTime() + 60_000))).rejects.toMatchObject(refused);
    expect(tokens).not.toHaveBeenCalled();
    expect(await replayJoinJob(bearer(t), d, new Date(NOW.getTime() + 59_000)), "one second left: answered").toContain("endpoint ");
  });
});
