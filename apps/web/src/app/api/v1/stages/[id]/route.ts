import { parseBody, v1 } from "@/server/api-v1/http";
import { requireResourceAuth } from "@/server/api-v1/auth";
import { PatchStage, type PatchAmericanoStage, type PatchLadderStage } from "@/server/api-v1/schemas";
import { HttpError } from "@/lib/errors";
import { LADDER_SETTING_KEYS } from "@/lib/ladder/settings";
import { deleteStage, getStageWithTableRules, patchAmericanoStage, patchDoubleElimStage, patchKnockoutStage, patchLadderStage } from "@/server/usecases/stages";
import { patchSwissStage } from "@/server/usecases/swiss-rounds-admin";

type Ctx = { params: Promise<{ id: string }> };

/** One stage with its table rules (W2d: the order, the points, where each came from, the pin, the sport's default). */
export async function GET(req: Request, { params }: Ctx) {
  return v1(async () => {
    const { id } = await params;
    const auth = await requireResourceAuth(req, "stage", id, "read");
    return getStageWithTableRules(auth, id);
  });
}

/** Delete a stage — last-in-graph only, refused once fixtures are played. */
export async function DELETE(req: Request, { params }: Ctx) {
  return v1(async () => {
    const { id } = await params;
    const auth = await requireResourceAuth(req, "stage", id, "write");
    return deleteStage(auth, id);
  });
}

/** W3 T12 (SW-M10, #838): a Swiss stage's round count and chess colours, until the stage's first start; W4 B4 T9 (X-TP-6): a
 *  knockout stage's third place (`{ thirdPlace }`), until the stage starts; W6 app PR B T9 (X-DE-9): a double elimination's grand-final
 *  reset (`{ bracketReset }`), until the first grand final has a result. The door opens before the body is read (#376). The body's shape
 *  picks the usecase; each refuses a stage of another kind by name (STAGE_NOT_SWISS / STAGE_NOT_KNOCKOUT / STAGE_NOT_DOUBLE_ELIM /
 *  STAGE_NOT_AMERICANO). W7a app PR A T6 (RB7-B4, T1): an americano or mexicano session's settings (`{ byeCredit?, matchLength?, roundMinutes? }`,
 *  any one of them), until a fixture of the stage starts. W7b (RB7-D21): a ladder's challenge limits, until its first challenge
 *  (STAGE_NOT_LADDER).
 *
 *  An empty body is refused HERE, 400, before any arm is asked (pre-flight F16(b)): the americano arm's keys are all optional, so the schema
 *  alone would take `{}` and fall through to the Swiss usecase. */
export async function PATCH(req: Request, { params }: Ctx) {
  return v1(async () => {
    const { id } = await params;
    const auth = await requireResourceAuth(req, "stage", id, "write");
    const body = await parseBody(req, PatchStage);
    if (Object.keys(body).length === 0) throw new HttpError(400, "empty patch: send at least one setting", "VALIDATION");
    if ("thirdPlace" in body) return patchKnockoutStage(auth, id, body);
    if ("bracketReset" in body) return patchDoubleElimStage(auth, id, body);
    if (isAmericanoPatch(body)) return patchAmericanoStage(auth, id, body);
    if (isLadderPatch(body)) return patchLadderStage(auth, id, body);
    return patchSwissStage(auth, id, body);
  });
}

/** The americano arm: ANY of its session keys in the body picks it (each is optional, so `in` alone would leave the arm in the Swiss
 *  branch's type). An americano's `rounds` (app PR B Task 10) rides beside one of them: alone, `{ rounds }` is the Swiss arm's body. */
function isAmericanoPatch(body: PatchStage): body is PatchAmericanoStage {
  // Fix round 1 (I-3): `courtCount` is a session key too (no other arm takes it).
  return "byeCredit" in body || "matchLength" in body || "roundMinutes" in body || "courtCount" in body;
}

function isLadderPatch(body: PatchStage): body is PatchLadderStage {
  return LADDER_SETTING_KEYS.some((key) => key in body);
}
