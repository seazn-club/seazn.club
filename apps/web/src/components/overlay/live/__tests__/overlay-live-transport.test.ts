// The phone's one read: the door the overlay route opens is `host=phone` + the key (route test: phone-door.test.ts).
import { describe, expect, it } from "vitest";
import { overlayPollPath } from "@/components/public-site/live-score-data";

describe("the phone's read path", () => {
  it("carries host=phone and the key, and nothing else", () => {
    expect(overlayPollPath("f1", undefined, { phoneKey: "k 1" })).toBe("/api/v1/public/fixtures/f1/overlay?host=phone&key=k+1");
  });

  it("without a phone key is today's path", () => {
    expect(overlayPollPath("f1")).toBe("/api/v1/public/fixtures/f1/overlay");
  });
});
