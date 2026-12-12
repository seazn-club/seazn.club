// The channel's pure timing facts (hall TV slideshow, Task 6): the plan's cadences, the read deadline against what a channel read
// does on the server, and the wall clock's text (the old board's own `slideshow-clock` value cases, ported with the function).
// Sport: N/A (no sport rules).
import { describe, expect, it } from "vitest";
import { LOCALES } from "@/lib/i18n-constants";
import { channelWords } from "@/server/slideshow-labels";
import { DECK_BUILD_LIMIT_MS } from "@/server/tv/channel/deck-queue";
import { LIVE_POLL_MS, POLL_MS, READ_DEADLINE_MS } from "../../core/use-tv-live";
import {
  CHANNEL_READ_DEADLINE_MS,
  MIN_READ_GAP_MS,
  PAGE_IDLE_MS,
  PAGE_LIVE_MS,
  PUBLIC_REFRESH_MS,
  SAFETY_READ_MS,
  clockText,
} from "../channel-clock";

describe("the channel's cadences", () => {
  it("are the plan's: a safety read a minute, no two reads closer than 2 s, the public screen's 45 s", () => {
    expect([PUBLIC_REFRESH_MS, SAFETY_READ_MS, MIN_READ_GAP_MS]).toEqual([45_000, 60_000, 2_000]);
  });

  it("a signed-in screen without push reads at the court screens' own pace: 5 s while a match is in play, 10 s otherwise", () => {
    expect([PAGE_LIVE_MS, PAGE_IDLE_MS]).toEqual([LIVE_POLL_MS, POLL_MS]);
    expect([PAGE_LIVE_MS, PAGE_IDLE_MS]).toEqual([5_000, 10_000]);
  });

  it("the read deadline is well above the court screens' 8 s and above what the server allows a deck to take", () => {
    expect(READ_DEADLINE_MS, "premise: the court screens' own").toBe(8_000);
    expect(CHANNEL_READ_DEADLINE_MS).toBeGreaterThan(DECK_BUILD_LIMIT_MS);
    expect(CHANNEL_READ_DEADLINE_MS).toBeGreaterThanOrEqual(3 * READ_DEADLINE_MS);
  });
});

/** 13:00Z on 5 September 2026: 14:00 in London (BST). */
const AT = new Date("2026-09-05T13:00:00.000Z");
const TZ = "Europe/London";

describe("clockText: the wall clock in the screen's own language", () => {
  it("an English screen reads the 24-hour clock, never the US 12-hour one", () => {
    expect(clockText(AT, channelWords("en").clockLocale, TZ)).toBe("14:00");
    // The differential: bare "en" to Intl IS the 12-hour clock.
    expect(AT.toLocaleTimeString("en-US", { hour: "2-digit", minute: "2-digit", timeZone: TZ })).not.toBe("14:00");
  });

  for (const locale of LOCALES.filter((l) => l !== "en")) {
    it(`a ${locale} screen reads that locale's own clock`, () => {
      const own = new Intl.DateTimeFormat(locale, { hour: "2-digit", minute: "2-digit", timeZone: TZ }).format(AT);
      expect(clockText(AT, channelWords(locale).clockLocale, TZ)).toBe(own);
    });
  }
});
