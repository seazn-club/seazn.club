import { describe, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { renderToStaticMarkup } from "react-dom/server";

// Google Play (User Data policy) requires the privacy policy an app links to to say what the app itself accesses,
// collects and shares. The Seazn Sports phone app (com.seazn.capture) uses the camera and the microphone, sends a
// status report while it is paired, and uploads a technical record on the operator's tap; the policy must say so.
//
// WHERE THE EXPECTED VALUES COME FROM. The two retention figures are read from the declarations in
// server/relay/config.ts (the sweep's own constants), never typed here, so moving a constant moves this test with it.
// The page is static English like the rest of /legal: no dictionary is involved.
vi.mock("@/components/marketing-nav", () => ({ MarketingNav: () => null }));
vi.mock("@/components/marketing-footer", () => ({ MarketingFooter: () => null }));

import PrivacyPage from "../privacy/page";

const configSrc = readFileSync(join(__dirname, "../../../server/relay/config.ts"), "utf8");
const declared = (name: string): number => {
  const m = configSrc.match(new RegExp(`export const ${name} = (\\d+);`));
  if (!m) throw new Error(`${name} is no longer declared as a plain number in server/relay/config.ts; read the new declaration here`);
  return Number(m[1]);
};
const BEAT_HOURS = declared("PHONE_BEAT_RETENTION_HOURS");
const RECORD_DAYS = declared("CAPTURE_RECORD_RETENTION_DAYS");

const text = renderToStaticMarkup(<PrivacyPage />).replace(/<[^>]+>/g, " ").replace(/&#x27;|&apos;/g, "'").replace(/\s+/g, " ");
const from = text.indexOf("8. The Seazn Sports phone app");
const section = text.slice(from, text.indexOf("9. Public player profiles"));

describe("privacy policy: the phone app (Google Play User Data policy)", () => {
  it("has its own section, between YouTube and Public player profiles", () => {
    expect(from, "section 8 exists").toBeGreaterThan(text.indexOf("7. YouTube live streaming"));
    expect(section.length, "the section has a body").toBeGreaterThan(400);
  });

  it("names the camera and the microphone and where the picture and sound go", () => {
    const owed = ["camera", "microphone", "YouTube channel", "Go live"];
    const missing = owed.filter((w) => !section.includes(w));
    expect(owed.length).toBe(4);
    expect(missing).toEqual([]);
  });

  it("states both retention periods as the sweep declares them", () => {
    expect(BEAT_HOURS).toBeGreaterThan(0);
    expect(RECORD_DAYS).toBeGreaterThan(0);
    expect(section).toContain(`deleted after ${BEAT_HOURS} hours`);
    expect(section).toContain(`deleted after ${RECORD_DAYS} days`);
  });

  // T8 review I2: the app now sends a sponsor proof picture (capture spec 2026-11-30 §9), and section 8 is what a Play
  // reviewer reads. It names the picture and points to the section-2 entry that says what it holds, who sees it and for how
  // long, by that section's own number.
  it("names the sponsor proof picture the app sends, the score graphics alone, and points to its entry in section 2", () => {
    const html = renderToStaticMarkup(<PrivacyPage />);
    const sections = html.split("<section>");
    const holder = sections.filter((s) => s.includes("Sponsor proof pictures from the Seazn Sports phone app:"));
    expect(holder, "exactly one section holds the phone proof entry").toHaveLength(1);
    const n = /<h2[^>]*>(\d+)\. /.exec(holder[0]!)?.[1];
    expect(n, "that section is numbered").toMatch(/^\d+$/);
    const owed = [
      "Sponsor proof pictures:",
      "the app sends one small picture of the score graphics alone, with nothing from the camera",
      `Section ${n} says what the picture holds, who sees it and how long it is kept.`,
    ];
    expect(owed.filter((w) => !section.includes(w))).toEqual([]);
    expect(owed).toHaveLength(3);
  });

  it("says what the app does not collect, and how to reach us", () => {
    for (const w of ["no account", "location", "contacts", "advertising", "support@seaznsports.com"]) expect(section, w).toContain(w);
  });
});
