// The two sponsor sinks (sponsor airtime plan T4b, R61), at their own seam: what each does with one tracker event. The
// stage-level rows (`airtime-emitter-phone.test.tsx`) drive a real stage and only ever see ids the engine declares; the
// id guard has to be proved here, where an id outside the contract's encoding can be handed in.
import { afterEach, describe, expect, it, vi } from "vitest";
import { sponsorMomentId } from "@/lib/sponsor-moment-id";
import { OVERLAY_MOMENT_ID_MAX, OVERLAY_MOMENT_ID_RE } from "@/lib/overlay-title";
import type { RelayAiring } from "@/server/api-v1/schemas";
import type { SponsorEndBody, SponsorStartBody } from "@/lib/overlay-compositor";
import { consoleSink, phoneSink } from "../sponsor-airing-sink";

afterEach(() => vi.restoreAllMocks());

const AT = "2026-12-01T10:00:00.000Z";
const startBody = (momentId: string): SponsorStartBody => ({
  momentId, cardId: "card-1", style: "lower_third", source: "rotation", breakKind: "over_end", at: AT,
});
const endBody = (momentId: string): SponsorEndBody => ({ momentId, at: AT, cutShort: false });

function phone() {
  const report = vi.fn<(item: RelayAiring) => void>();
  const titles = { cardOn: vi.fn<(id: string) => void>(), cardOff: vi.fn<(id: string) => void>() };
  return { sink: phoneSink({ report, titles }), report, titles };
}

describe("phoneSink", () => {
  const VALID = sponsorMomentId(43, "over_end");

  it("a start is taken: the card word and the start item, both keyed on the same id", () => {
    const { sink, report, titles } = phone();
    expect(sink.accept({ kind: "start", body: startBody(VALID) })).toBe(true);
    expect(titles.cardOn).toHaveBeenCalledExactlyOnceWith(VALID);
    expect(titles.cardOff).not.toHaveBeenCalled();
    expect(report).toHaveBeenCalledExactlyOnceWith({ kind: "start", ...startBody(VALID) });
  });

  it("an end is taken: the card word and the end item, both keyed on the same id", () => {
    const { sink, report, titles } = phone();
    expect(sink.accept({ kind: "end", body: endBody(VALID) })).toBe(true);
    expect(titles.cardOff).toHaveBeenCalledExactlyOnceWith(VALID);
    expect(titles.cardOn).not.toHaveBeenCalled();
    expect(report).toHaveBeenCalledExactlyOnceWith({ kind: "end", ...endBody(VALID) });
  });

  it("an id outside the title contract's encoding is dropped WHOLE, start or end: no word, no item, answer false (so no end can follow)", () => {
    const outside = ["a b", "a/b", "é", "", "a".repeat(OVERLAY_MOMENT_ID_MAX + 1)];
    let checked = 0;
    for (const id of outside) {
      expect(OVERLAY_MOMENT_ID_RE.test(id), `premise: ${JSON.stringify(id)} is outside the encoding`).toBe(false);
      const { sink, report, titles } = phone();
      expect(sink.accept({ kind: "start", body: startBody(id) }), `start ${JSON.stringify(id)}`).toBe(false);
      expect(sink.accept({ kind: "end", body: endBody(id) }), `end ${JSON.stringify(id)}`).toBe(false);
      expect(titles.cardOn).not.toHaveBeenCalled();
      expect(titles.cardOff).not.toHaveBeenCalled();
      expect(report).not.toHaveBeenCalled();
      checked++;
    }
    expect(checked, "ids tried").toBe(outside.length);
  });
});

describe("consoleSink (the compositor's)", () => {
  it("prints one console line per event, and says true", () => {
    const info = vi.spyOn(console, "info").mockImplementation(() => {});
    const sink = consoleSink();
    const id = sponsorMomentId(43, "over_end");
    expect(sink.accept({ kind: "start", body: startBody(id) })).toBe(true);
    expect(sink.accept({ kind: "end", body: endBody(id) })).toBe(true);
    expect(info.mock.calls.map((c) => String(c[0]).split(" ")[0])).toEqual(["seazn:sponsor:start", "seazn:sponsor:end"]);
  });

  it("a line its builder refuses is dropped: nothing printed, answer false", () => {
    const info = vi.spyOn(console, "info").mockImplementation(() => {});
    const sink = consoleSink(() => null);
    expect(sink.accept({ kind: "start", body: startBody(sponsorMomentId(43, "over_end")) })).toBe(false);
    expect(info).not.toHaveBeenCalled();
  });
});
