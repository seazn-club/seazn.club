// `captureBearer` (server/api-v1/capture-http.ts): the one reader of a phone-facing Bearer. The capture routes take its default
// refusal (`code_ended`, A17: one sentence for every refusal of a code); the overlay page's airing route
// (sponsor airtime T4) is a different contract, `overlay-airing.v1`, whose word for "no usable Bearer" is `unauthorized`, so it
// passes its own refusal and keeps ONE reader. The route-tree sweep (server/__tests__/turnstile-gate.test.ts) recognises the
// door by this name, so the airing route reading its Bearer here is what keeps it a detected door and not an exempt entry.
// Expected codes are the two contracts' words, typed here, never read back from the code under test. No sport: a header reader.
import { describe, expect, it } from "vitest";
import { CaptureRefusalError, captureBearer } from "../capture-http";

const req = (authorization?: string) => new Request("https://x.test/api/any", { method: "POST", headers: authorization === undefined ? {} : { authorization } });

/** Every shape that is NOT one well-formed `Bearer <token>`: the header absent, another scheme, no token, extra parts, a
 *  lower-case scheme (the reader is exact), and an empty header. */
const UNUSABLE: [string, string | undefined][] = [
  ["no header", undefined],
  ["empty header", ""],
  ["scheme only", "Bearer"],
  ["scheme and a space", "Bearer "],
  ["another scheme", "Basic dXNlcjpwYXNz"],
  ["extra parts", "Bearer a b"],
  ["lower-case scheme", "bearer abc"],
];

function refusalOf(fn: () => unknown): CaptureRefusalError {
  try {
    fn();
  } catch (e) {
    expect(e).toBeInstanceOf(CaptureRefusalError);
    return e as CaptureRefusalError;
  }
  throw new Error("expected captureBearer to refuse, it returned");
}

describe("captureBearer", () => {
  it("a well-formed Bearer returns its token, with the default refusal and with a custom one (the positive pair)", () => {
    expect(captureBearer(req("Bearer abc.DEF-123_x"))).toBe("abc.DEF-123_x");
    const custom = () => new CaptureRefusalError(401, "unauthorized", "x");
    expect(captureBearer(req("Bearer abc.DEF-123_x"), custom)).toBe("abc.DEF-123_x");
  });

  it("the default refusal is the capture routes' `code_ended` 401 for every unusable form (7, counted)", () => {
    let checked = 0;
    for (const [label, header] of UNUSABLE) {
      const e = refusalOf(() => captureBearer(req(header)));
      expect([label, e.status, e.code]).toEqual([label, 401, "code_ended"]);
      checked++;
    }
    expect(checked).toBe(UNUSABLE.length);
    expect(checked).toBe(7);
  });

  it("a custom refusal is what every unusable form throws, and the default's `code_ended` is not (7, counted)", () => {
    let checked = 0;
    for (const [label, header] of UNUSABLE) {
      const e = refusalOf(() => captureBearer(req(header), () => new CaptureRefusalError(401, "unauthorized", "this key reads nothing of the fixture")));
      expect([label, e.status, e.code, e.message]).toEqual([label, 401, "unauthorized", "this key reads nothing of the fixture"]);
      checked++;
    }
    expect(checked).toBe(7);
  });
});
