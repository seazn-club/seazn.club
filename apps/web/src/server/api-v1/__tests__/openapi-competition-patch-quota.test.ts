// What the published PATCH /competitions/{id} summary says brings a competition back into the active count (plan C2b).
//
// Until C2 an end date could end an Event Pass's exemption, and the summary said so. Since C2 a pass ends by its own clock (30 days from
// the first match, 90 from the purchase at most) and `patchCompetition` asks the quota for a status reopening alone (competitions.ts: "an
// end date ... decides nothing about an Event Pass"). The summary is read by customers deciding how to call the API, so it states the
// one door the code has.
import { describe, expect, it } from "vitest";
import { buildOpenApiDocument } from "../openapi";

describe("PATCH /competitions/{id}: the 402 the summary promises", () => {
  it("names the status reopening as the way back into the count, and nothing about an end date", () => {
    const doc = buildOpenApiDocument() as unknown as { paths: Record<string, Record<string, { summary?: string }>> };
    const op = doc.paths["/api/v1/competitions/{id}"]?.patch;
    expect(op, "the operation exists").toBeDefined();
    const summary = op!.summary ?? "";
    expect(summary).toContain(
      "402 when the patch brings the competition back into the `competitions.max_active` count from outside it — a status into draft/published/live from archived or completed — while the organisation is at its limit, as a create would be",
    );
  });
});
