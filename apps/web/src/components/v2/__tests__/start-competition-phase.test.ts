// Start competition's dialog, the sequence a person can race: Escape or the backdrop pressed while the start is in flight
// keeps the dialog open (the answer lands on it), and a late answer never reopens a dialog that is closed.
import { describe, expect, it } from "vitest";
import { closeAsked, startAnswered, startFailed, type Phase, type Preview, type Result } from "@/components/v2/start-competition-phase";

const preview: Preview = { publishes: false, ready: 1, divisions: [{ division_id: "d1", name: "Open", slug: "open", outcome: "ready" }] };
const result: Result = { started: 1, competition_status: "live", publish: { outcome: "unchanged" }, divisions: [{ division_id: "d1", name: "Open", slug: "open", outcome: "started" }] };

describe("Start competition dialog phases", () => {
  it("Escape mid-start keeps the dialog, and the answer then lands on it as the result", () => {
    const starting: Phase = { kind: "preview", preview, starting: true, error: false };
    expect(closeAsked(starting)).toBe(starting);
    expect(startAnswered(closeAsked(starting), result)).toEqual({ kind: "done", result });
    expect(startFailed(starting)).toEqual({ kind: "preview", preview, starting: false, error: true });
  });

  it("closes when nothing is in flight, and a late answer does not reopen a closed dialog", () => {
    const idle: Phase = { kind: "preview", preview, starting: false, error: false };
    const closed = closeAsked(idle);
    expect(closed).toEqual({ kind: "closed" });
    expect(closeAsked({ kind: "done", result })).toEqual({ kind: "closed" });
    expect(closeAsked({ kind: "loading" })).toEqual({ kind: "closed" });
    expect(startAnswered(closed, result)).toBe(closed);
    expect(startFailed(closed)).toBe(closed);
    // An answer to a start nobody is waiting on (the preview is idle) changes nothing either.
    expect(startAnswered(idle, result)).toBe(idle);
  });
});
