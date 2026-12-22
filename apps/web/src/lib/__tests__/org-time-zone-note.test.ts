import { describe, expect, it } from "vitest";
import { exampleShift, offerableBrowserZone } from "@/lib/org-time-zone-note";

describe("the time zone note, pure half", () => {
  it("offers the browser's zone unless it is UTC or unknown", () => {
    expect(offerableBrowserZone("Europe/Madrid")).toBe("Europe/Madrid");
    expect(offerableBrowserZone("Etc/UTC")).toBeNull();
    expect(offerableBrowserZone("UTC")).toBeNull();
    expect(offerableBrowserZone("")).toBeNull();
    expect(offerableBrowserZone(undefined)).toBeNull();
    expect(offerableBrowserZone("Not/AZone")).toBeNull();
  });

  it("09:00 shown in UTC becomes 10:00 for a Madrid organisation in January, with the day it falls on", () => {
    const shift = exampleShift("2027-01-16T09:00:00.000Z", "Europe/Madrid", "en");
    // Day-month in English, never the US "Sat, Jan 16".
    expect(shift).toEqual({ before: "Sat 16 Jan, 09:00", after: "Sat 16 Jan, 10:00" });
    // 23:30 UTC is already the next day in Madrid, and the example says so.
    const late = exampleShift("2027-01-16T23:30:00.000Z", "Europe/Madrid", "en");
    expect(late.before).toContain("16");
    expect(late.after).toContain("17");
    expect(late.after).toContain("00:30");
  });
});
