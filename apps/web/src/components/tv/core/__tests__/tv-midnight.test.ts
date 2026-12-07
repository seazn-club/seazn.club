// Hall TV court screens, plan Task 6a: the delay of the one timeout that re-reads a screen at its venue's local midnight. Pure, so the
// rules are a table. The expected waits are worked from the rule written in the module header (the SERVER's remaining time, less the
// time since the answer, plus the slack, floored), with the instants spelled out here, never read back from the function.
import { describe, expect, it } from "vitest";
import { MAX_TIMEOUT_MS, MIDNIGHT_SLACK_MS, MIN_MIDNIGHT_GAP_MS, midnightDelayMs } from "../tv-midnight";

const HOUR = 3_600_000;
const SERVER = "2026-12-07T10:00:00.000Z";
const at = (ms: number) => new Date(Date.parse(SERVER) + ms).toISOString();

describe("midnightDelayMs", () => {
  it("is the server's remaining time plus the slack, however wrong the device's clock is (the device only measures a duration)", () => {
    // Named instant 3 h after the server's clock; the answer arrived at device time 1_000_000 (a date nowhere near the server's).
    const basis = { nextRefreshAt: at(3 * HOUR), serverTime: SERVER, receivedAt: 1_000_000 };
    expect(midnightDelayMs(basis, 1_000_000), "at arrival: 3 h and the slack").toBe(3 * HOUR + MIDNIGHT_SLACK_MS);
    expect(midnightDelayMs({ ...basis, receivedAt: 9_999_999_999_999 }, 9_999_999_999_999), "a TV in another century: the same wait").toBe(3 * HOUR + MIDNIGHT_SLACK_MS);
  });

  it("counts the time since the answer: two hours later, one hour (and the slack) is left", () => {
    const basis = { nextRefreshAt: at(3 * HOUR), serverTime: SERVER, receivedAt: 5_000 };
    expect(midnightDelayMs(basis, 5_000 + 2 * HOUR)).toBe(HOUR + MIDNIGHT_SLACK_MS);
    expect(midnightDelayMs(basis, 5_000 + 3 * HOUR - 30_000), "30 s before the instant").toBe(30_000 + MIDNIGHT_SLACK_MS);
  });

  it("never waits less than the floor: an instant already past, or about to pass, is read at the floor, not in a tight loop", () => {
    const behind = { nextRefreshAt: at(-HOUR), serverTime: SERVER, receivedAt: 0 };
    expect(midnightDelayMs(behind, 0)).toBe(MIN_MIDNIGHT_GAP_MS);
    const nearly = { nextRefreshAt: at(500), serverTime: SERVER, receivedAt: 0 };
    expect(midnightDelayMs(nearly, 0), "0.5 s + slack is below the floor").toBe(MIN_MIDNIGHT_GAP_MS);
    const late = { nextRefreshAt: at(HOUR), serverTime: SERVER, receivedAt: 0 };
    expect(midnightDelayMs(late, 5 * HOUR), "a device clock that ran on past it").toBe(MIN_MIDNIGHT_GAP_MS);
    expect(MIDNIGHT_SLACK_MS, "premise: the slack is below the floor, so the floor test above is not the slack's").toBeLessThan(MIN_MIDNIGHT_GAP_MS);
  });

  it("never exceeds the longest timeout a browser keeps (a longer one would fire at once)", () => {
    const far = { nextRefreshAt: at(400 * 24 * HOUR), serverTime: SERVER, receivedAt: 0 };
    expect(midnightDelayMs(far, 0)).toBe(MAX_TIMEOUT_MS);
    expect(MAX_TIMEOUT_MS).toBe(2_147_483_647);
  });

  it("names nothing to wait for when no instant is named or the instant is not a date (and a server time that is not one)", () => {
    expect(midnightDelayMs({ nextRefreshAt: null, serverTime: SERVER, receivedAt: 0 }, 0)).toBeNull();
    expect(midnightDelayMs({ nextRefreshAt: "tomorrow", serverTime: SERVER, receivedAt: 0 }, 0)).toBeNull();
    expect(midnightDelayMs({ nextRefreshAt: at(HOUR), serverTime: "now", receivedAt: 0 }, 0)).toBeNull();
    // positive pair: the same basis with real dates waits
    expect(midnightDelayMs({ nextRefreshAt: at(HOUR), serverTime: SERVER, receivedAt: 0 }, 0)).toBe(HOUR + MIDNIGHT_SLACK_MS);
  });
});
