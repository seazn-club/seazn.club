// How a player's record reads in one line. Sport: not applicable.
import { afterEach, describe, expect, it, vi } from "vitest";
import { birthDate, recordLine } from "@/lib/person-words";

afterEach(() => vi.restoreAllMocks());

describe("a date of birth", () => {
  it("is written in the reader's language, and is the same day wherever the reader is", () => {
    // A reader's machine eight hours behind UTC: a date that names no zone is read there.
    const Real = Intl.DateTimeFormat;
    vi.spyOn(Intl, "DateTimeFormat").mockImplementation(function (locale, opts) {
      return new Real(locale, { ...opts, timeZone: opts?.timeZone ?? "America/Los_Angeles" });
    } as typeof Intl.DateTimeFormat);
    expect(new Intl.DateTimeFormat("en-GB").format(new Date("2001-02-04")), "the machine really is there").toBe("03/02/2001");
    expect(["en", "es", "fr", "nl"].map((locale) => birthDate("2001-02-04", locale))).toEqual(["4 Feb 2001", "4 feb 2001", "4 févr. 2001", "4 feb 2001"]);
    expect(birthDate(null, "en")).toBe("");
  });

  it("stands first in the line that tells two players of one name apart", () => {
    const say = (key: string) => key;
    expect(recordLine({ dob: "2001-02-04", gender: null, external_ref: "REF-1" }, "en", say)).toBe("4 Feb 2001 · REF-1");
    expect(recordLine({ dob: null, gender: null, external_ref: null }, "en", say)).toBe("");
  });
});
