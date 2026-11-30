// W6 T14d fix round 1 (M4, I1): the Start refusal's inline Update draw is the stage card's Generate, not a second writer. Read through behaviour, not source:
// the REAL StagesPanel's own `onAct("generate")` (what its Update draw button runs) and the REAL UpdateDrawAction each hit the network (mocked), and the
// two calls are compared. The notice each shows for one answer comes from ONE function (`lib/generate-notice.ts`), which the panel re-exports.
import { describe, expect, it, vi } from "vitest";
import type { ReactElement } from "react";

const calls = vi.hoisted(() => ({ list: [] as { path: string; init: unknown }[] }));
vi.mock("@/lib/client-v1", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  apiV1: (path: string, init?: unknown) => {
    calls.list.push({ path, init });
    return Promise.resolve({ created: 0, existing: 0 });
  },
}));
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn(), push: vi.fn() }) }));
vi.mock("@/components/ui/confirm-provider", () => ({ useConfirm: () => vi.fn(async () => false) }));

import { propsOf, renderIsland } from "@/components/__tests__/_hook-harness";
import { StagesPanel, generateNoticeText as cardNotice, reconcileNotice as cardReconcile } from "@/components/v2/stages-panel";
import { StageRail } from "@/components/v2/desk/stage-rail";
import { UpdateDrawAction } from "@/components/v2/update-draw-action";
import { generateNoticeText, reconcileNotice } from "@/lib/generate-notice";

const flush = () => new Promise((resolve) => setTimeout(resolve, 0));
const ids = ["e1", "e2", "e3", "e4"];
const panelProps = {
  divisionId: "d1", competitionId: "c1", orgSlug: "org", compSlug: "comp", divSlug: "div", tz: "UTC", orgTz: "UTC", canExport: false,
  viewerPlan: "community" as const, entrantNames: Object.fromEntries(ids.map((id) => [id, id])), activeEntrantIds: ids, canEdit: true,
  divisionStatus: "setup", fixtures: [],
};
const stage = { id: "s1", seq: 1, kind: "double_elim", name: "Bracket", config: {}, progression: null, status: "pending" };

describe("W6 the inline Update draw is the stage card's Generate", () => {
  it("W6 the card's own Update draw press and the inline action send the same request", async () => {
    calls.list.length = 0;
    const panel = renderIsland(StagesPanel, { ...panelProps, stages: [stage] } as never);
    const rails = panel.tree().filter((el) => el.type === StageRail);
    expect(rails, "premise: one rail").toHaveLength(1);
    await (propsOf(rails[0]!).onAct as (id: string, action: "generate") => Promise<boolean>)("s1", "generate");
    const fromCard = calls.list.splice(0).filter((c) => c.path.endsWith("/generate"));
    expect(fromCard.length, "premise: the card's press made the Generate request").toBe(1);

    const inline = renderIsland(UpdateDrawAction, { stageId: "s1", onDone: vi.fn() } as never);
    const button = inline.tree().find((n) => propsOf(n)["data-testid"] === "start-refusal-update-draw") as ReactElement;
    await (propsOf(button).onClick as () => Promise<void>)();
    await flush();
    expect(calls.list.filter((c) => c.path.endsWith("/generate")), "the inline press made the identical call").toEqual(fromCard);
  });

  it("W6 one notice authority: the panel re-exports the lib's, so the card and the inline action cannot spell it twice", () => {
    expect(cardNotice).toBe(generateNoticeText);
    expect(cardReconcile).toBe(reconcileNotice);
  });
});
