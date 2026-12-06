// The contact page's one module of shared facts (lib/contact.ts): the path, the four topics, the ?topic= parser and the request
// schema both the form and POST /api/contact read. Pure, no database.
//
// Expected values are typed from the brief (Task 6b, owner 2026-11-22): the four keys, the path "/contact", the field bounds
// (name 1..120, email <= 120, organisation <= 120, message 1..5000), never read back from the module under test.
//
// Sport: not applicable (a contact form is sport-agnostic).
import { describe, expect, it } from "vitest";
import {
  CONTACT_PATH,
  CONTACT_TOPICS,
  contactHref,
  contactRequestSchema,
  parseContactTopic,
  withoutControlChars,
} from "@/lib/contact";

/** The owner's four topics, in the brief's order. */
const BRIEF_TOPICS = ["more-orgs", "billing", "help", "other"];

const VALID = { topic: "billing", name: "Maria Okafor", email: "maria@harbourvale.club", message: "We were charged twice." };

describe("topics and the path", () => {
  it("the topics are the brief's four, in its order, and the path is /contact", () => {
    expect([...CONTACT_TOPICS]).toEqual(BRIEF_TOPICS);
    expect(CONTACT_PATH).toBe("/contact");
  });

  it("parseContactTopic maps every key to itself", () => {
    let checked = 0;
    for (const key of BRIEF_TOPICS) {
      expect(parseContactTopic(key), key).toBe(key);
      checked++;
    }
    expect(checked, "anti-vacuity: every topic was parsed").toBe(4);
  });

  it("parseContactTopic: unknown, empty, array and undefined -> null", () => {
    let checked = 0;
    for (const raw of ["enterprise", "", ["billing", "help"], undefined, "Billing", " billing"] as const) {
      expect(parseContactTopic(raw as string | string[] | undefined), JSON.stringify(raw)).toBeNull();
      checked++;
    }
    expect(checked).toBe(6);
  });

  it('contactHref("more-orgs") is "/contact?topic=more-orgs", and every topic round-trips through the parser', () => {
    expect(contactHref("more-orgs")).toBe("/contact?topic=more-orgs");
    let checked = 0;
    for (const key of CONTACT_TOPICS) {
      const url = new URL(contactHref(key), "https://seazn.club");
      expect(url.pathname).toBe("/contact");
      expect(parseContactTopic(url.searchParams.get("topic") ?? undefined)).toBe(key);
      checked++;
    }
    expect(checked).toBe(4);
  });
});

describe("the request schema", () => {
  it("accepts a valid body and trims its text", () => {
    const parsed = contactRequestSchema.parse({ ...VALID, name: "  Maria Okafor ", message: "  We were charged twice.  " });
    expect(parsed).toEqual(VALID);
  });

  it("refuses an empty or whitespace message and a bad email", () => {
    let checked = 0;
    for (const message of ["", "   ", "\n\t"]) {
      const r = contactRequestSchema.safeParse({ ...VALID, message });
      expect(r.success, JSON.stringify(message)).toBe(false);
      expect(r.error?.issues.map((i) => i.path.join("."))).toEqual(["message"]);
      checked++;
    }
    for (const email of ["", "maria@harbourvale", "not an email", "a@b"]) {
      const r = contactRequestSchema.safeParse({ ...VALID, email });
      expect(r.success, email).toBe(false);
      expect(r.error?.issues.map((i) => i.path.join("."))).toEqual(["email"]);
      checked++;
    }
    expect(checked).toBe(7);
  });

  it("drops an empty or blank orgName, and keeps a real one trimmed", () => {
    expect(contactRequestSchema.parse({ ...VALID, orgName: "" }).orgName).toBeUndefined();
    expect(contactRequestSchema.parse({ ...VALID, orgName: "   " }).orgName).toBeUndefined();
    expect(contactRequestSchema.parse({ ...VALID, orgName: " Harbour Vale SC " }).orgName).toBe("Harbour Vale SC");
  });

  it("refuses an unknown key (.strict): a body cannot name the account or org it is from", () => {
    let checked = 0;
    for (const extra of [{ user_id: "00000000-0000-4000-8000-000000000001" }, { org_id: "x" }, { userId: "x" }]) {
      const r = contactRequestSchema.safeParse({ ...VALID, ...extra });
      expect(r.success, Object.keys(extra)[0]).toBe(false);
      checked++;
    }
    expect(checked).toBe(3);
  });

  it("refuses an unknown topic and a missing name", () => {
    expect(contactRequestSchema.safeParse({ ...VALID, topic: "enterprise" }).success).toBe(false);
    expect(contactRequestSchema.safeParse({ ...VALID, name: "  " }).success).toBe(false);
  });

  it("the bounds: name and email 120, organisation 120, message 5000 (the next character is refused)", () => {
    const at = (n: number) => "x".repeat(n);
    const email120 = `${at(120 - "@club.com".length)}@club.com`;
    expect(email120).toHaveLength(120);
    expect(contactRequestSchema.safeParse({ ...VALID, name: at(120), email: email120, orgName: at(120), message: at(5000) }).success).toBe(true);
    let checked = 0;
    for (const [field, value] of [
      ["name", at(121)],
      ["email", `x${email120}`],
      ["orgName", at(121)],
      ["message", at(5001)],
    ] as const) {
      expect(contactRequestSchema.safeParse({ ...VALID, [field]: value }).success, field).toBe(false);
      checked++;
    }
    expect(checked).toBe(4);
  });

  it("a locale that names no shipped language is dropped, never a refusal (the funnel route's rule)", () => {
    expect(contactRequestSchema.parse({ ...VALID, locale: "fr" }).locale).toBe("fr");
    const dropped = contactRequestSchema.parse({ ...VALID, locale: "de" });
    expect(dropped.locale).toBeUndefined();
  });
});

// A control character never reaches the database. Postgres cannot store NUL in a text
// column at all, so before this a NUL in the name or message was an insert that threw (a 500); and a control in a name lands in the
// inbox mail. The set is Unicode's general category Cc, typed from its definition (C0 U+0000-U+001F, DEL U+007F, C1 U+0080-U+009F),
// never read from the module. A message keeps its line breaks and tabs: those are text there, nowhere else.
const range = (from: number, to: number) => Array.from({ length: to - from + 1 }, (_, i) => String.fromCodePoint(from + i));
const CC = [...range(0x00, 0x1f), ...range(0x7f, 0x9f)];
const MESSAGE_TEXT_CONTROLS = ["\t", "\n", "\r"];
const hex = (ch: string) => `U+${ch.codePointAt(0)!.toString(16).padStart(4, "0")}`;

describe("control characters (fix round 1)", () => {
  it("the set is the 65 code points of Cc (anti-vacuity: the sweeps below cover all of them)", () => {
    expect(CC).toHaveLength(65);
    expect(CC).toContain("\u0000");
  });

  it("a control character anywhere in the name or the organisation is refused on that field; checked: every Cc code point", () => {
    let checked = 0;
    for (const field of ["name", "orgName"] as const) {
      for (const ch of CC) {
        const r = contactRequestSchema.safeParse({ ...VALID, [field]: `Har${ch}bour` });
        expect(r.success, `${field} ${hex(ch)}`).toBe(false);
        expect(r.error?.issues.map((i) => i.path.join(".")), `${field} ${hex(ch)}`).toEqual([field]);
        checked++;
      }
    }
    expect(checked).toBe(2 * 65);
  });

  it("the message refuses every control character but a tab, a line feed and a carriage return, which it keeps; checked: every Cc code point", () => {
    let refused = 0;
    let kept = 0;
    for (const ch of CC) {
      const message = `We were charged${ch}twice.`;
      const r = contactRequestSchema.safeParse({ ...VALID, message });
      if (MESSAGE_TEXT_CONTROLS.includes(ch)) {
        expect(r.success, hex(ch)).toBe(true);
        expect(r.data?.message, hex(ch)).toBe(message);
        kept++;
      } else {
        expect(r.success, hex(ch)).toBe(false);
        expect(r.error?.issues.map((i) => i.path.join(".")), hex(ch)).toEqual(["message"]);
        refused++;
      }
    }
    expect([refused, kept]).toEqual([62, 3]);
  });

  it("a NUL on its own is refused, not trimmed into a valid value (trim does not take it)", () => {
    for (const field of ["name", "message"] as const) {
      expect(contactRequestSchema.safeParse({ ...VALID, [field]: "\u0000" }).success, field).toBe(false);
    }
  });

  it("withoutControlChars takes every Cc code point out of a one-line value, and all but tab, LF and CR out of a message", () => {
    const all = CC.join("");
    expect(withoutControlChars(`Har${all}bour`)).toBe("Harbour");
    expect(withoutControlChars(`We${all}paid`, { lines: true })).toBe("We\t\n\rpaid");
    // The cleaned values pass the schema the route applies (the form sends them).
    expect(
      contactRequestSchema.safeParse({
        ...VALID,
        name: withoutControlChars(`Ma\u0000ria${all}`),
        orgName: withoutControlChars(`Club\u0007`),
        message: withoutControlChars(`Hi${all}there`, { lines: true }),
      }).success,
    ).toBe(true);
    expect(withoutControlChars("plain"), "nothing to take: the same string").toBe("plain");
  });
});
