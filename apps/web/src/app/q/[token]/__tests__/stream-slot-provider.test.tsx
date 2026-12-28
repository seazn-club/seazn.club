// Quick match streaming, Task 3 fix round 1 (review I2): a video provider that never answers cannot hold the quick match page back. The page
// is where a match is scored, and a stream's state is read as it is drawn.
//
// The page is the REAL async server component, over a real quick match with a real stream on air, and the REAL first read. Only the relay is
// a fake, and here it never settles. What the card does with the state is stream-card.test.tsx; what it is handed is stream-slot.test.tsx.
//
// Sport: badminton (`makeQuickMatchWithToken`): nothing here reads it.
import type { ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { sql } from "@/lib/db";
import { __setRateLimitCounterForTests } from "@/lib/rate-limit";
import { setRelayDriversForTest } from "@/server/relay/drivers";
import { HAS_DB, makeQuickMatchWithToken, registerCourtViewRig } from "@/server/tv/__tests__/_court-view-rig";
import { readGuestStream, showGuestStreamCode, startGuestStream } from "@/server/usecases/quick-match-stream";
import { type GuestRelay, guestRelay, guestStreamEnv, matchesOf, phoneScans, takeGuestStreamTurn } from "@/server/usecases/__tests__/_guest-stream-rig";
import QuickMatchHomePage from "../page";

vi.mock("@/lib/resolve-locale", () => ({ resolveLocale: vi.fn(async () => "en") }));
vi.mock("next/dynamic", () => ({ default: () => () => <div data-testid="the-player" /> }));

registerCourtViewRig();
guestStreamEnv();
takeGuestStreamTurn();

let r: GuestRelay;
beforeEach(() => {
  r = guestRelay();
  setRelayDriversForTest(r.deps.drivers);
  __setRateLimitCounterForTests(async () => ({ count: 1, ttlMs: 60_000 }));
});
afterEach(() => {
  setRelayDriversForTest(null);
  __setRateLimitCounterForTests(null);
});

const TOO_LONG = "the page was still waiting";
/** The page's HTML, or `TOO_LONG` after ten seconds: a page that waits for the provider here waits for ever. */
async function pageOf(token: string): Promise<string> {
  let late: ReturnType<typeof setTimeout> | undefined;
  const page = QuickMatchHomePage({ params: Promise.resolve({ token }) }).then((node: ReactNode) => renderToStaticMarkup(<>{node}</>));
  const out = await Promise.race([page, new Promise<string>((done) => { late = setTimeout(() => done(TOO_LONG), 10_000); })]);
  clearTimeout(late);
  return out;
}

describe.skipIf(!HAS_DB)("the quick match page while the video provider hangs", () => {
  it("is drawn at once with its Score button and the live card; the provider is not asked", async () => {
    const { qm, token } = await makeQuickMatchWithToken();
    const [match] = await matchesOf(qm.competitionId);
    await phoneScans((await showGuestStreamCode(qm, match!)).text, { at: r.deps.now() });
    await startGuestStream(qm, match!, () => r.deps);
    r.tick(4_000);
    expect((await readGuestStream(qm, match!, () => r.deps)).active, "PREMISE: on air").toMatchObject({ state: "live" });
    // The window of that read is over by the page's own clock: the next read that asks, asks the provider.
    await sql`update fixture_stream_sessions set ingest_polled_at = now() - interval '1 minute' where fixture_id = ${match!}`;
    const never = () => new Promise<never>(() => {});
    const provider = [vi.spyOn(r.ingest, "inputStatus").mockImplementation(never), vi.spyOn(r.ingest, "outputState").mockImplementation(never)];

    const html = await pageOf(token);
    expect(html).not.toBe(TOO_LONG);
    expect(html).toContain('data-testid="qm-hero"');
    expect(html).toMatch(/Score this match/i);
    expect(html).toMatch(/data-testid="qm-stream"[^>]*data-step="live"/);
    expect(provider.map((p) => p.mock.calls.length)).toEqual([0, 0]);
    void readGuestStream(qm, match!, () => ({ ...r.deps, now: () => new Date() }));
    await vi.waitFor(() => expect(provider[0]!.mock.calls.length, "the witness: a read that ticks does ask it").toBe(1));
  });
});
