// The overlay's ONE token mint (per-sport overlay T2, I-4), the REAL `mintOverlayToken`, driven through 4b's real channel
// connector over 4b's fake realtime client and a fake clock. `fetch` is stubbed: it answers each token request with a
// fresh fake JWT of 3 600 s and records the URL. The expected URL comes from `realtimeTokenPath` — the path builder the
// token route's own `route-hosts.test.ts` feeds through the real route — never from the mint under test.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { OVERLAY_REALTIME_PURPOSE, realtimeTokenPath } from "@/components/public-site/live-score-data";
import { createOverlayChannelConnector, type OverlayLiveTarget } from "../overlay-live-transport";
import { mintOverlayToken } from "../overlay-token-mint";
import { REMINT_AT_LIFE } from "../overlay-token-life";
import { fakeJwt, fakeRealtime } from "./fake-realtime";

const NOW = 1_700_000_000_000;
const LIFE_SEC = 3600;

const TARGETS: Record<OverlayLiveTarget["host"], OverlayLiveTarget> = {
  phone: { fixtureId: "f1", host: "phone", overlayKey: "phone-key" },
  browser: { fixtureId: "f1", host: "browser", overlayKey: "obs-key" },
  compositor: { fixtureId: "f1", host: "compositor", relay: { sid: "s-1", st: "st-1" } },
};
const CREDENTIALS = ["phone-key", "obs-key", "s-1", "st-1"];

let urls: string[] = [];
beforeEach(() => {
  vi.useFakeTimers({ now: NOW });
  urls = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string) => {
      urls.push(url);
      const iat = Math.floor(Date.now() / 1000);
      return new Response(JSON.stringify({ ok: true, data: { token: fakeJwt(iat, iat + LIFE_SEC), channel: "fixture:f1" } }), {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    }),
  );
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

const joinTurns = () => vi.advanceTimersByTimeAsync(10);
const on = () => ({ changed: vi.fn(), heard: vi.fn(), joined: vi.fn(), left: vi.fn() });
const expectedUrl = (t: OverlayLiveTarget) => realtimeTokenPath(t.fixtureId, OVERLAY_REALTIME_PURPOSE, t.overlayKey, t.relay);

describe("mintOverlayToken through the real connector, per host", () => {
  let hosts = 0;
  afterEach(() => {
    hosts += 1;
  });

  for (const host of ["phone", "browser", "compositor"] as const) {
    it(`${host}: the first mint and a re-mint past the keeper's remintAt both ask with that host's credentials`, async () => {
      const t = TARGETS[host];
      const rt = fakeRealtime();
      const connect = createOverlayChannelConnector({ mint: mintOverlayToken, client: async () => rt.client, now: () => Date.now() });
      const close = await connect(t, on());
      await joinTurns();
      expect(urls, "the first mint").toEqual([expectedUrl(t)]);
      await vi.advanceTimersByTimeAsync(LIFE_SEC * 1000 * REMINT_AT_LIFE + 60_000); // past remintAt, before expiry
      expect(urls.length, "re-minted past remintAt").toBeGreaterThanOrEqual(2);
      for (const u of urls) expect(u, "every mint asks with the same credentials").toBe(expectedUrl(t));
      expect(rt.log.closedByServer, "the channel never expired").toBe(0);
      close();
      rt.stop();
    });

    it(`${host}: a replacement after a server close mints with the same credentials`, async () => {
      const t = TARGETS[host];
      const rt = fakeRealtime();
      const connect = createOverlayChannelConnector({ mint: mintOverlayToken, client: async () => rt.client, now: () => Date.now() });
      const close = await connect(t, on());
      await joinTurns();
      await vi.advanceTimersByTimeAsync(LIFE_SEC * 1000 + 1_000); // the token is past due: the replacement must mint
      rt.closeChannel();
      await joinTurns();
      await joinTurns();
      expect(rt.log.subscribes, "a fresh subscription").toBeGreaterThanOrEqual(2);
      expect(urls.length, "minted again").toBeGreaterThanOrEqual(2);
      for (const u of urls) expect(u).toBe(expectedUrl(t));
      close();
      rt.stop();
    });
  }

  it("the compositor's URL carries sid and st; no host's URL carries a credential it was not given", async () => {
    const asked: Record<string, string> = {};
    for (const [host, t] of Object.entries(TARGETS)) {
      urls = [];
      await mintOverlayToken(t);
      asked[host] = urls[0]!;
    }
    const q = (u: string) => new URL(u, "https://x").searchParams;
    expect(q(asked.compositor!).get("sid")).toBe("s-1");
    expect(q(asked.compositor!).get("st")).toBe("st-1");
    expect(q(asked.compositor!).get("purpose")).toBe(OVERLAY_REALTIME_PURPOSE);
    let checked = 0;
    for (const [host, u] of Object.entries(asked)) {
      const given = Object.values(TARGETS[host as OverlayLiveTarget["host"]]).flatMap((v) =>
        typeof v === "object" && v !== null ? Object.values(v) : [v],
      );
      for (const c of CREDENTIALS) {
        checked += 1;
        if (!given.includes(c)) expect(u, `${host} never carries ${c}`).not.toContain(c);
        else expect(u, `${host} carries its own ${c}`).toContain(encodeURIComponent(c));
      }
    }
    expect(checked, "hosts × credentials, counted").toBe(3 * CREDENTIALS.length);
  });

  it("every host was counted", () => {
    expect(hosts, "3 hosts × 2 rows + the credentials row").toBe(7);
  });
});
