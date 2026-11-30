// The phone's one read: the door the overlay route opens is `host=phone` + the key (route test: phone-door.test.ts).
import { describe, expect, it } from "vitest";
import { overlayPollPath, realtimeTokenPath } from "@/components/public-site/live-score-data";
import { scrubScoreUrl } from "@/lib/scrub-score-url";

describe("the phone's read path", () => {
  it("carries host=phone and the key, and nothing else", () => {
    expect(overlayPollPath("f1", undefined, { phoneKey: "k 1" })).toBe("/api/v1/public/fixtures/f1/overlay?host=phone&key=k+1");
  });

  it("without a phone key is today's path", () => {
    expect(overlayPollPath("f1")).toBe("/api/v1/public/fixtures/f1/overlay");
  });
});

// The key rides the read's URL like the OBS page's `?key=`: telemetry (Sentry breadcrumbs, PostHog network capture) holds
// a fetch URL, so the SAME scrubber that masks the OBS key must mask the phone's, through the real producers.
describe("the phone key in telemetry", () => {
  it("is masked in the read URL and in the realtime-token URL", () => {
    const read = scrubScoreUrl(`https://seazn.club${overlayPollPath("f1", undefined, { phoneKey: "SECRETKEY" })}`);
    expect(read).toBe("https://seazn.club/api/v1/public/fixtures/f1/overlay?host=phone&key=[key]");
    const token = scrubScoreUrl(`https://seazn.club${realtimeTokenPath("f1", "overlay", "SECRETKEY")}`);
    expect(token).not.toContain("SECRETKEY");
  });
});
