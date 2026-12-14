// F2 (unified progression field): this endpoint's Body schema forwarded
// `qualification: z.unknown().nullable().default(null)` straight into
// previewDivisionFixtures, unvalidated (opaque data — the endpoint never
// interprets the shape itself). Renamed to `progression`, matching every
// other writer this session converts. Not `.strict()` (unlike CreateStage),
// so this is a genuinely silent-drop site if the key name is wrong — the
// only way to catch that is to prove what actually reaches
// previewDivisionFixtures, which is what this test does via a spy.
//
// requireAuth and previewDivisionFixtures are mocked: requireAuth because a
// real session needs a live DB (out of scope here — this route only calls
// requireAuth(req, "read"), no persistence), and previewDivisionFixtures
// because usecases/stages/preview.ts's qualifierCount() currently throws on ANY non-first
// stage (calls an engine export Task 1/2 already removed, pending Task 6 —
// see topic_apps_web_api_v1_index memory) — irrelevant to what THIS test
// verifies, which is the wire shape reaching the call, not the engine draw.
import { describe, expect, it, vi } from "vitest";
import type { PreviewPhase, PreviewStageInput } from "@/server/usecases/stages";

// Explicit signature (not vi.fn(() => [...])'s inferred zero-arg one) —
// otherwise .mock.calls[0] types as the empty tuple `[]` and every
// destructure/cast of it below fails to typecheck.
const previewMock = vi.hoisted(() =>
  vi.fn<(stages: PreviewStageInput[], count: number) => PreviewPhase[]>(() => [
    { title: "t", sections: [] },
  ]),
);
vi.mock("@/server/usecases/stages", () => ({ previewDivisionFixtures: previewMock }));
vi.mock("@/server/api-v1/auth", () => ({
  requireAuth: vi.fn(async () => ({ orgId: "org1", userId: "user1", role: "member" })),
}));

import { POST } from "../route";

function req(body: unknown) {
  return new Request("http://localhost/api/v1/format-preview", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
}

describe("POST /api/v1/format-preview — Body forwards progression, not qualification", () => {
  it("a stage's progression field reaches previewDivisionFixtures intact", async () => {
    previewMock.mockClear();
    const progression = {
      sources: [{ stage: "previous", take: [{ kind: "rankRange", from: 1, to: 4 }] }],
      placement: "rank_order",
      timing: "on_complete",
    };
    const res = await POST(
      req({
        count: 8,
        stages: [
          { kind: "league", name: "League", config: {}, progression: null },
          { kind: "knockout", name: "Finals", config: {}, progression },
        ],
      }),
    );
    expect(res.status).toBe(200);
    expect(previewMock).toHaveBeenCalledTimes(1);
    const [stagesArg] = previewMock.mock.calls[0]!;
    expect((stagesArg as { progression: unknown }[])[1]!.progression).toEqual(progression);
  });

  it("rejects a legacy qualification key rather than previewing a format nobody asked for", async () => {
    previewMock.mockClear();
    const res = await POST(
      req({
        count: 8,
        stages: [{ kind: "league", name: "League", config: {}, qualification: { topN: 4 } }],
      }),
    );
    // Before F2 made this route strict, the unknown key was dropped in silence
    // and this returned 200 with progression null -- a preview of a DIFFERENT
    // format, which is the most misleading answer a preview can give.
    expect(res.status).toBe(400);
    expect(previewMock).not.toHaveBeenCalled();
  });

  it("names the offending key, so the client learns what to change", async () => {
    previewMock.mockClear();
    const res = await POST(
      req({
        count: 8,
        stages: [{ kind: "league", name: "League", config: {}, seeding: { source: "previous" } }],
      }),
    );
    expect(res.status).toBe(400);
    expect(JSON.stringify(await res.json())).toContain("seeding");
  });
});

// Plan limits PR 4, D8b (walkthrough #290): the route held `count` to a typed 64, and the use case behind it cut the draw to 64 again, so a
// pass holder (128 per division) previewed a field the builder had said it could plan. The preview is not a door: it takes up to the first
// stage's own maximum (`formatMaxEntrants`, the figure Start enforces) and never refuses a field the planner allows (`plannerBound`).
// Expected values: the format maxima come from the engine's generators through `formatMaxEntrants`; the plan figures are plain
// numbers that straddle them (16, 64, 128 and no limit - the rows of the plan table, D8).
import { formatStagesFor } from "@/lib/division-builder/format-choice";
import { openingKnobs } from "@/lib/division-builder/model";
import { plannerBound, plannerCeiling } from "@/lib/division-builder/planner-bound";
import { formatMaxEntrants } from "@/lib/format-max-entrants";
import { STAGE_TEMPLATES } from "@/lib/format-templates";
import { formatKnobs } from "./_planner-drafts";

describe("POST /api/v1/format-preview — the field is held to the format's own maximum, not to 64 (D8b)", () => {
  it("accepts a field above 64 that the first stage can start, and forwards it whole", async () => {
    previewMock.mockClear();
    const league = formatMaxEntrants({ kind: "league" })!;
    expect(league, "premise: a league starts more than 64").toBeGreaterThan(64);
    for (const count of [65, league]) {
      previewMock.mockClear();
      const res = await POST(req({ count, stages: [{ kind: "league", name: "League", config: {}, progression: null }] }));
      expect(res.status, `league at ${count}`).toBe(200);
      expect(previewMock.mock.calls[0]![1], `league at ${count}`).toBe(count);
    }
  });

  it("refuses one past the first stage's maximum, naming the count and the maximum, and draws nothing", async () => {
    previewMock.mockClear();
    const league = formatMaxEntrants({ kind: "league" })!;
    const res = await POST(req({ count: league + 1, stages: [{ kind: "league", name: "League", config: {}, progression: null }] }));
    expect(res.status).toBe(400);
    const body = JSON.stringify(await res.json());
    expect(body).toContain("count");
    expect(body).toContain(String(league));
    expect(previewMock).not.toHaveBeenCalled();
  });

  it("a stage's own knobs move its maximum: two legs start fewer than one", async () => {
    previewMock.mockClear();
    const one = formatMaxEntrants({ kind: "league", config: { legs: 1 } })!;
    const two = formatMaxEntrants({ kind: "league", config: { legs: 2 } })!;
    expect(two, "premise: a second leg lowers the maximum").toBeLessThan(one);
    const stages = (legs: number) => [{ kind: "league", name: "League", config: { legs }, progression: null }];
    expect((await POST(req({ count: two, stages: stages(2) }))).status).toBe(200);
    expect((await POST(req({ count: two + 1, stages: stages(2) }))).status, "one past the two-leg maximum").toBe(400);
    expect((await POST(req({ count: two + 1, stages: stages(1) }))).status, "the same count on one leg is fine").toBe(200);
  });

  it("a format with no maximum (a ladder) takes up to the largest field any format starts", async () => {
    previewMock.mockClear();
    expect(formatMaxEntrants({ kind: "ladder" }), "premise: a ladder has no maximum").toBeNull();
    const ceiling = plannerCeiling();
    const stages = [{ kind: "ladder", name: "Ladder", config: {}, progression: null }];
    expect((await POST(req({ count: ceiling, stages }))).status).toBe(200);
    expect((await POST(req({ count: ceiling + 1, stages }))).status).toBe(400);
  });

  it("keeps its floor: fewer than two, or a fraction, is still refused", async () => {
    previewMock.mockClear();
    const stages = [{ kind: "league", name: "League", config: {}, progression: null }];
    expect((await POST(req({ count: 1, stages }))).status).toBe(400);
    expect((await POST(req({ count: 2.5, stages }))).status).toBe(400);
    expect((await POST(req({ stages }))).status, "an absent count is the default").toBe(200);
    expect(previewMock.mock.calls.at(-1)![1]).toBe(8);
  });

  it("never refuses what the planner allows: every template, at the planner's bound under every plan limit, with the drafts the builder itself sends", async () => {
    // The builder's own producer (`formatStagesFor`) and its own bound (`plannerBound`): a field the box takes is a field this route answers.
    const caps: (number | null)[] = [16, 64, 128, null];
    let checked = 0;
    let beyond64 = 0;
    for (const t of STAGE_TEMPLATES) {
      for (const cap of caps) {
        // As the builder reads a number typed past everything: the format's maximum at the field TYPED (a Swiss's rounds follow it), the
        // bound from that, then the draft the example is sent for - at the field the box reads, the bound held to the typed number.
        const typed = plannerCeiling() + 1;
        const probe = formatStagesFor(t.key, formatKnobs(openingKnobs(typed)), typed);
        const bound = plannerBound(cap, probe[0] === undefined ? null : formatMaxEntrants(probe[0]), false);
        const count = Math.min(typed, bound.max);
        const stages = formatStagesFor(t.key, formatKnobs(openingKnobs(count)), count);
        previewMock.mockClear();
        const res = await POST(req({ count, stages }));
        expect(res.status, `${t.key} at the planner's bound ${count} (cap ${cap})`).toBe(200);
        expect(previewMock.mock.calls[0]![1], `${t.key}`).toBe(count);
        if (count > 64) beyond64++;
        checked++;
      }
    }
    expect(checked, "anti-vacuity: template x limit").toBe(STAGE_TEMPLATES.length * caps.length);
    expect(beyond64, "and many of them past the old 64").toBeGreaterThan(STAGE_TEMPLATES.length);
  });
});

// Plan limits PR 4, D8b fix 1 (review I1): the check above runs on the caller's UNVALIDATED config and count, for any member or read-scope key.
// Two requests held an event loop for seconds: a Swiss whose stored `rounds` is a million (the first-stage maximum walked a million rounds
// of boards) and a stepladder of 5001 (its own maximum is 5001 lines, and its draw grows faster than its lines: 6.5 s). The route answers
// both at once, and still refuses nothing the planner allows (the sweep above).
import { START_LINE_BUDGET } from "@/lib/format-max-entrants";

describe("POST /api/v1/format-preview — a request cannot make the server do unbounded work (D8b fix 1, I1)", () => {
  const timed = async (body: unknown) => {
    const t0 = performance.now();
    const res = await POST(req(body));
    return { res, ms: performance.now() - t0 };
  };

  it("a Swiss with a million or a billion stored rounds is a 400 naming rounds, quickly, and draws nothing", async () => {
    let checked = 0;
    for (const rounds of [START_LINE_BUDGET + 1, 1e6, 1e9]) {
      previewMock.mockClear();
      const { res, ms } = await timed({ count: 8, stages: [{ kind: "swiss", name: "Swiss", config: { rounds }, progression: null }] });
      expect(res.status, `rounds ${rounds}`).toBe(400);
      expect(JSON.stringify(await res.json()), `rounds ${rounds}: names the field`).toContain("rounds");
      // The deterministic guard is `previewMock` never called, below; the clock is only a backstop (the unbounded search took seconds), loose for a loaded machine.
      expect(ms, `rounds ${rounds}: refused, not searched`).toBeLessThan(5000);
      expect(previewMock).not.toHaveBeenCalled();
      checked++;
    }
    expect(checked).toBe(3);
  });

  it("the control: a Swiss with the builder's own rounds is drawn", async () => {
    previewMock.mockClear();
    const res = await POST(req({ count: 8, stages: [{ kind: "swiss", name: "Swiss", config: { rounds: 5 }, progression: null }] }));
    expect(res.status).toBe(200);
    expect(previewMock).toHaveBeenCalledTimes(1);
  });

  it("a stepladder past what the planner can ask is a 400, quickly; the field a round robin opens with is still drawn", async () => {
    const stepladder = (count: number) => ({ count, stages: [{ kind: "stepladder", name: "Stepladder", config: {}, progression: null }] });
    previewMock.mockClear();
    const refused = await timed(stepladder(5001));
    expect(refused.res.status).toBe(400);
    expect(JSON.stringify(await refused.res.json())).toContain("count");
    expect(refused.ms, "a backstop: the draw it refuses took seconds").toBeLessThan(5000);
    expect(previewMock).not.toHaveBeenCalled();
    // The ceiling is what the largest template that opens with a table draws (a league starts 100, two pools 142, four 202): a quadratic draw is held to it.
    const opens = STAGE_TEMPLATES.flatMap((t) => {
      const first = formatStagesFor(t.key, formatKnobs(openingKnobs(16)), 16)[0];
      return first !== undefined && (first.kind === "league" || first.kind === "group") ? [formatMaxEntrants(first)!] : [];
    });
    expect(opens.length, "anti-vacuity: templates that open with a table").toBeGreaterThan(2);
    const ceiling = Math.max(...opens);
    // Pinned beside the derivation, which re-reads the code's own formula: this literal moves when a template that opens with a table, or a
    // table's maximum, changes (the four pools Groups -> Super groups -> Knockout opens a field of 16 with draw 202), and is then changed on
    // purpose, not by the derivation following along.
    expect(ceiling, "the table ceiling a stepladder is held to").toBe(202);
    expect((await POST(req(stepladder(ceiling)))).status, `a stepladder of ${ceiling}`).toBe(200);
    expect((await POST(req(stepladder(ceiling + 1)))).status, `a stepladder of ${ceiling + 1}`).toBe(400);
  });

  it("a kind a template opens with keeps its own maximum: a knockout and a ladder are not held to the round robin's", async () => {
    previewMock.mockClear();
    const knockout = formatMaxEntrants({ kind: "knockout" })!;
    expect(knockout, "premise: a knockout starts more than a round robin").toBeGreaterThan(142);
    expect((await POST(req({ count: knockout, stages: [{ kind: "knockout", name: "K", config: {}, progression: null }] }))).status).toBe(200);
    const ceiling = plannerCeiling();
    expect((await POST(req({ count: ceiling, stages: [{ kind: "ladder", name: "L", config: {}, progression: null }] }))).status).toBe(200);
  });
});
