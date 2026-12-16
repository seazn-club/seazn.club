// W6 app PR B, Task 10 (X-DE-9): the History panel is UNCHANGED by a grand-final reset flip - the UI half of Task 9's "no ledger row, no Undo of a flip".
//
// Task 9 pinned that `PATCH /stages/{id} { bracketReset }` writes no `division_events` row (so flipping back is the undo, the third-place setting's own rule).
// This is what an organiser would SEE if that ever broke: a line in Recent edits, an Undo that claims the flip. The panel is rendered over the REAL history the
// division serves (`divisionHistory`, read before and after a real flip) - not a fixture on either side - and the two renders must be byte-equal, the Undo
// control included. Needs Postgres (skipped without DATABASE_URL, like the rest of the DB-backed suites):
//   cd <worktree>/apps/web && eval "$(~/.claude/skills/seazn-local-env/scripts/seazn-env.sh env --label <label>)" && \
//   npx vitest run --reporter=json --outputFile=<tmp>.json src/components/v2/__tests__/history-panel-reset-flip.test.tsx
import { afterAll, describe, expect, it, vi } from "vitest";
import type { ReactElement } from "react";
import { propsOf, renderIsland, textOf } from "@/components/__tests__/_hook-harness";

vi.mock("next/cache", () => ({
  unstable_cache: (fn: (...args: unknown[]) => unknown) => fn,
  revalidateTag: vi.fn(),
}));
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn(), push: vi.fn() }) }));
vi.mock("@/components/ui/confirm-provider", () => ({ useConfirm: () => async () => true }));
const apiV1 = vi.hoisted(() => vi.fn());
vi.mock("@/lib/client-v1", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/client-v1")>();
  return { ...actual, apiV1: (...args: unknown[]) => apiV1(...args) };
});

import uiEn from "@/dictionaries/en/ui.json";
import { HistoryPanel } from "@/components/v2/history-panel";
import { divisionHistory } from "@/server/usecases/history";
import { patchDoubleElimStage } from "@/server/usecases/stages";
import { seedBracket } from "@/server/engine-db/__tests__/helpers/seed-bracket";

const HAS_DB = !!process.env.DATABASE_URL;

afterAll(async () => {
  if (!HAS_DB) return;
  const g = globalThis as { _sql?: { end(): Promise<void> } };
  const client = g._sql;
  g._sql = undefined;
  await client?.end();
});

interface PanelProps {
  divisionId: string;
  scheduleLocked: boolean;
  canEdit: boolean;
  viewerPlan: "community";
  tz: string;
}

/** The panel rendered over `history`, settled, as a signature of everything it draws: every element's type, test id, disabled state and text. */
async function panelOver(divisionId: string, history: unknown): Promise<{ signature: string; undo: string }> {
  apiV1.mockReset();
  apiV1.mockImplementation(async (path: string) => (path.endsWith("/history") ? history : []));
  const island = renderIsland<PanelProps>((props: PanelProps) => HistoryPanel(props), { divisionId, scheduleLocked: false, canEdit: true, viewerPlan: "community", tz: "UTC" });
  for (let i = 0; i < 4; i++) await new Promise((r) => setTimeout(r, 0));
  const name = (el: ReactElement) => (typeof el.type === "string" ? el.type : ((el.type as { name?: string }).name ?? "component"));
  const tree = island.tree();
  const undo = tree.find((el) => propsOf(el)["data-testid"] === "history-undo");
  if (!undo) throw new Error("the panel drew no Undo control");
  return {
    signature: tree.map((el) => `${name(el)}|${String(propsOf(el)["data-testid"] ?? "")}|${String(propsOf(el).disabled ?? "")}|${textOf(el)}`).join("\n"),
    undo: textOf(undo),
  };
}

describe("X-DE-9 a reset flip leaves the History panel as it was", () => {
  it.skipIf(!HAS_DB)("the panel over the history read before and after a real flip (off, then on again) is byte-equal, and Undo says the same", async () => {
    const s = await seedBracket({ sport: "badminton", variant: "bwf", stageKind: "double_elim", entrants: 4, stageConfig: { bracketReset: true } });
    const before = await divisionHistory(s.auth, s.divisionId);
    expect(before.events.length, "anti-vacuity: the division has recorded edits (its Start and its draw), so an empty panel cannot pass").toBeGreaterThan(0);
    const a = await panelOver(s.divisionId, before);
    expect(a.undo, "premise: the panel draws the owner-facing Undo label").toBe(`↩ ${(uiEn as Record<string, string>)["history.undo"]}`);

    const off = await patchDoubleElimStage(s.auth, s.stageId, { bracketReset: false });
    expect(off.changed, "premise: the flip wrote (it removed the reset row)").toBe(true);
    const afterOff = await divisionHistory(s.auth, s.divisionId);
    expect(afterOff, "the ledger the panel reads: the same events, the same watermark, the same sequence").toEqual(before);
    const b = await panelOver(s.divisionId, afterOff);
    expect(b.signature, "flip to Single match: byte-equal").toBe(a.signature);
    expect(b.undo).toBe(a.undo);

    const on = await patchDoubleElimStage(s.auth, s.stageId, { bracketReset: true });
    expect(on.changed, "premise: and back").toBe(true);
    const afterOn = await divisionHistory(s.auth, s.divisionId);
    expect(afterOn).toEqual(before);
    const c = await panelOver(s.divisionId, afterOn);
    expect(c.signature, "flip back to Reset if needed: byte-equal").toBe(a.signature);
    expect(c.undo).toBe(a.undo);
  });
});
