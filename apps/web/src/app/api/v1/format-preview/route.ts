import { z } from "zod";
import { v1, parseBody } from "@/server/api-v1/http";
import { requireAuth } from "@/server/api-v1/auth";
import { previewDivisionFixtures } from "@/server/usecases/stages";
import { START_LINE_BUDGET } from "@/lib/format-max-entrants";
import { previewMaxFor } from "@/lib/division-builder/planner-bound";

// The example takes up to what the FIRST stage can start (`formatMaxEntrants`, the figure Start enforces: the draw it prints is bounded by the
// same line budget), or the largest field any format starts where the stage's draw does not grow with its field (a ladder), and a kind the
// planner never opens a division with is held to a table's field (`previewMaxFor`). It was a typed 64, which cut a pass holder's 128 per
// division short (plan limits PR 4, D8b). The preview is not a door: it never refuses a field the builder's planner allows (`plannerBound`:
// the lower of the plan's limit and this same maximum), and refuses only one no format could start. The config is the caller's and is
// bounded before the search runs (fix 1, I1).
const Body = z
  .object({
    count: z.number().int().min(2).default(8),
    stages: z
      .array(
        z.object({
          kind: z.string().min(1),
          name: z.string().min(1).max(80),
          config: z.record(z.string(), z.unknown()).default({}),
          progression: z.unknown().nullable().default(null),
        })
        // Strict for the same reason CreateStage is (F2): a legacy
        // `qualification`/`seeding` key used to be dropped in silence here, so an
        // old client got a 200 and a preview of a format it had not asked for —
        // the most misleading possible answer, since a preview exists precisely
        // to show an organiser what they are about to commit to.
        .strict(),
      )
      .min(1)
      .max(4),
  })
  .superRefine((body, ctx) => {
    // The config and the count are the caller's, unvalidated, and the checks below run a search over the real generators: bound what they
    // are given BEFORE they run (D8b fix 1: a Swiss with a million stored rounds held a request 5.9 s, a stepladder of 5,001 6.5 s).
    let bounded = true;
    body.stages.forEach((stage, i) => {
      const rounds = stage.config.rounds;
      if (rounds !== undefined && !(typeof rounds === "number" && Number.isInteger(rounds) && rounds >= 1 && rounds <= START_LINE_BUDGET)) {
        ctx.addIssue({ code: "custom", path: ["stages", i, "config", "rounds"], message: `rounds is a whole number from 1 to ${START_LINE_BUDGET}` });
        bounded = false;
      }
    });
    if (!bounded) return;
    const first = body.stages[0]!;
    const max = previewMaxFor({ kind: first.kind, config: first.config });
    if (body.count > max) ctx.addIssue({ code: "custom", path: ["count"], message: `count is at most ${max} for this format` });
  });

/** Example-fixture preview for the division builder — runs the real engine draw
 *  over placeholder entrants (no persistence). Any signed-in member. */
export async function POST(req: Request) {
  return v1(async () => {
    await requireAuth(req, "read");
    const body = await parseBody(req, Body);
    return { phases: previewDivisionFixtures(body.stages, body.count) };
  });
}
