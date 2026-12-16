// W6 double elimination, app PR B Task 0 Step 6c: the History panel says a double elimination's own refusals in the reader's language.
//
// An Undo, Redo or Restore that would put back a double-elimination line with no `ext_key` is refused by name, `DE_SNAPSHOT_HAS_NO_LANE`
// (`history/restore.ts`); the family's other code, `DE_TOO_FEW_ENTRANTS`, is the generator's and is rendered here only because the panel's
// branch is by family (nothing here proves a history step raises it). Without a branch for the family
// the panel falls through to the server's English sentence. Harness: history-panel-roundrobin-late-entry.test.tsx's (no provider tree, so
// `useMsg` falls back to the English catalogue; every refusal carries a server sentence that DIFFERS from the dictionary's).
import { describe, expect, it, vi } from "vitest";
import type { ReactElement } from "react";
import { propsOf, renderIsland } from "@/components/__tests__/_hook-harness";
import en from "@/dictionaries/en/ui.json";
import es from "@/dictionaries/es/ui.json";
import fr from "@/dictionaries/fr/ui.json";
import nl from "@/dictionaries/nl/ui.json";

vi.mock("next/navigation", () => ({
  useRouter: () => ({ refresh: vi.fn(), push: vi.fn() }),
}));
vi.mock("@/components/ui/confirm-provider", () => ({ useConfirm: () => async () => true }));
const apiV1 = vi.fn();
vi.mock("@/lib/client-v1", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/client-v1")>();
  return { ...actual, apiV1: (...args: unknown[]) => apiV1(...args) };
});

const { ApiV1Error } = await import("@/lib/client-v1");
const { HistoryPanel } = await import("../history-panel");

const EN = en as unknown as Record<string, string>;
const DICTS = { en, es, fr, nl } as unknown as Record<string, Record<string, string>>;

/** The family's codes and the sentences the dictionary says for them - typed here, never read from the panel. */
const CASES = [
  { code: "DE_SNAPSHOT_HAS_NO_LANE", key: "doubleElim.refusal.DE_SNAPSHOT_HAS_NO_LANE", en: "This step can't be undone: the saved copy of this bracket has lines with no place in it. Use Rebuild fixtures to draw the bracket again." },
  { code: "DE_TOO_FEW_ENTRANTS", key: "doubleElim.refusal.DE_TOO_FEW_ENTRANTS", en: "A double elimination needs at least 2 entrants." },
] as const;

const CHECKPOINTS = [{ id: "cp-1", seq: 1, label: "Before the draw", kind: "manual" as const, created_at: "2026-11-23T09:00:00.000Z" }];

interface PanelProps {
  divisionId: string;
  scheduleLocked: boolean;
  canEdit: boolean;
  viewerPlan: "community";
  tz: string;
}

async function mount() {
  apiV1.mockReset();
  apiV1.mockImplementation(async (path: string) => (path.endsWith("/history") ? { watermark: null, seq: 2, events: [] } : CHECKPOINTS));
  const island = renderIsland<PanelProps>((props: PanelProps) => HistoryPanel(props), {
    tz: "UTC",
    divisionId: "d1",
    scheduleLocked: false,
    canEdit: true,
    viewerPlan: "community",
  });
  const settle = async () => {
    await new Promise((r) => setTimeout(r, 0));
    await new Promise((r) => setTimeout(r, 0));
  };
  await settle();
  const byTestid = (id: string): ReactElement[] => island.tree().filter((el: ReactElement) => propsOf(el)["data-testid"] === id);
  return { island, byTestid, settle };
}

async function refuse(code: string, control: "history-undo" | "history-redo" | "checkpoint-restore") {
  const ctx = await mount();
  const SERVER = `server says ${code} in English`;
  apiV1.mockImplementation(async (path: string) => {
    if (/\/(undo|redo|restore)$/.test(path)) throw new ApiV1Error(SERVER, 422, code);
    return path.endsWith("/history") ? { watermark: null, seq: 2, events: [] } : CHECKPOINTS;
  });
  const button = ctx.byTestid(control)[0];
  expect(button, `${control} is on the panel`).toBeDefined();
  await (propsOf(button!).onClick as () => unknown)();
  await ctx.settle();
  const banner = ctx.byTestid("history-error");
  return { shown: banner.length === 0 ? null : String(propsOf(banner[0]!).children), SERVER };
}

describe("HistoryPanel - a double elimination's refusal on Undo, Redo or Restore is said in the reader's language", () => {
  it("W6 each of the three step doors paints the dictionary's sentence for each code of the family, never the server's", async () => {
    let checked = 0;
    for (const c of CASES) {
      expect(EN[c.key], `${c.key} is the sentence this test expects`).toBe(c.en);
      for (const control of ["history-undo", "history-redo", "checkpoint-restore"] as const) {
        const { shown, SERVER } = await refuse(c.code, control);
        expect(shown, `${c.code} on ${control}: said from the dictionary`).toBe(c.en);
        expect(shown, `${c.code} on ${control}: not the server's English`).not.toBe(SERVER);
        checked++;
      }
    }
    expect(checked, "anti-vacuity: codes x step doors").toBe(CASES.length * 3);
  });

  it("W6 the refusal's key exists, translated, in all four dictionaries", () => {
    let checked = 0;
    for (const c of CASES) {
      for (const [locale, dict] of Object.entries(DICTS)) {
        const value = dict[c.key];
        expect(typeof value === "string" && value.trim() !== "", `${locale}/${c.key} is missing`).toBe(true);
        if (locale !== "en") expect(value, `${locale}/${c.key} copies the English`).not.toBe(EN[c.key]);
        checked++;
      }
    }
    expect(checked, "anti-vacuity: (code, locale) pairs").toBe(CASES.length * 4);
  });

  it("W6 a code that is no double-elimination code still falls through to the server's sentence (the negative pair)", async () => {
    const { shown, SERVER } = await refuse("SOME_OTHER_CODE", "history-undo");
    expect(shown, "an unknown code is shown as the server says it").toBe(SERVER);
  });
});
