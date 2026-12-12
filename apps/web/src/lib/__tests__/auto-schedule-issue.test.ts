// BUG 8: a court refusal from the auto-scheduler is said in the reader's language, with what is missing and what to
// press. The refusals are NOT typed in here: each one is thrown by the server's own guard (court-candidates.ts) and its
// `extra` is folded through the reader, so a guard that changes what it sends moves this test with it.
import { describe, expect, it } from "vitest";
import {
  guardNoMatchingCourt,
  guardNoMatchingCourtPerFixture,
  guardNoUsableCourtWindows,
} from "@/server/usecases/court-candidates";
import { HttpError } from "@/lib/errors";
import { msgFor } from "@/lib/messages-i18n";
import { LOCALES, type Locale } from "@/lib/i18n-constants";
import { venueNounOf, venueWords } from "@/lib/venue";
import { NO_MATCHING_COURT_CODE, autoIssueText, courtRefusalIssue, type AutoIssue } from "@/lib/auto-schedule-issue";

function thrownBy(run: () => void): HttpError {
  try {
    run();
  } catch (e) {
    if (e instanceof HttpError) return e;
    throw e;
  }
  throw new Error("the guard did not refuse, so there is nothing to read");
}

const noCourts = () => thrownBy(() => guardNoMatchingCourt([], { requiredTags: [], divisionId: "d1" }));
const wrongTags = () => thrownBy(() => guardNoMatchingCourt([], { requiredTags: ["clay", "lit"], divisionId: "d1" }));
const roundTags = () =>
  thrownBy(() =>
    guardNoMatchingCourtPerFixture([{ id: "f1", allowedCourts: [] }], { requiredTags: [], divisionId: "d1" }),
  );
const closed = () =>
  thrownBy(() =>
    guardNoUsableCourtWindows(
      ["c1"],
      [{ courtId: "c1", hours: [], exceptions: [{ date: "2030-08-01", closed: true }] }],
      { from: "2030-08-01", to: "2030-08-01" },
      { tz: "UTC" },
      { divisionId: "d1" },
    ),
  );

const CASES: [string, () => HttpError, AutoIssue["kind"], "add" | "manage"][] = [
  ["no court at all", noCourts, "noCourts", "add"],
  ["tags no court carries", wrongTags, "courtTags", "manage"],
  ["one round's tags no court carries", roundTags, "roundCourtTags", "manage"],
  ["courts closed for the whole run", closed, "courtsClosed", "manage"],
];

const words = (locale: Locale, cap: string) => venueWords((k, v) => msgFor(locale, k, v), venueNounOf(cap));

describe("court refusals become copy that says what is missing", () => {
  it("the client reads the same code the server throws", () => {
    for (const [name, thrower] of CASES) expect(thrower().code, name).toBe(NO_MATCHING_COURT_CODE);
  });

  it.each(CASES)("%s", (_name, thrower, kind, link) => {
    const issue = courtRefusalIssue((thrower().extra ?? {}) as Record<string, unknown>);
    expect(issue.kind).toBe(kind);
    const said = autoIssueText(issue, (k, v) => msgFor("en", k, v), words("en", "Court"));
    expect(said.courtsLink).toBe(link);
    expect(said.text).toContain("Auto-schedule");
    expect(said.text).not.toMatch(/[{}]/);
    expect(said.text).not.toContain("required tags match"); // the server's own English sentence never shows
  });

  it("names the tags that are missing", () => {
    const said = autoIssueText(courtRefusalIssue(wrongTags().extra as Record<string, unknown>), (k, v) => msgFor("en", k, v), words("en", "Court"));
    expect(said.text).toContain("clay, lit");
  });

  it("uses the sport's own word for the playing area, in every language", () => {
    let checked = 0;
    for (const locale of LOCALES) {
      for (const [name, thrower] of CASES) {
        const issue = courtRefusalIssue(thrower().extra as Record<string, unknown>);
        const noun = words(locale, "Pitch");
        const said = autoIssueText(issue, (k, v) => msgFor(locale, k, v), noun);
        expect(said.text, `${locale} ${name}`).toContain(noun.plural);
        expect(said.text, `${locale} ${name}`).not.toMatch(/[{}]/);
        expect(said.linkLabel, `${locale} ${name}`).toContain(noun.plural);
        checked++;
      }
    }
    expect(checked).toBe(LOCALES.length * CASES.length);
    expect(checked).toBeGreaterThan(0);
  });

  it("an empty proposal keeps the sentence it was given and offers no court link", () => {
    const said = autoIssueText({ kind: "empty", text: "2 matches were left out." }, (k, v) => msgFor("en", k, v), words("en", "Court"));
    expect(said).toEqual({ text: "2 matches were left out.", courtsLink: null, linkLabel: null });
  });

  it("an extra carrying none of the tell-tale fields reads as 'no court', never a blank", () => {
    const said = autoIssueText(courtRefusalIssue({}), (k, v) => msgFor("en", k, v), words("en", "Court"));
    expect(said.text.length).toBeGreaterThan(0);
    expect(said.courtsLink).toBe("add");
  });
});
