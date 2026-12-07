// W7a app PR B Task 5 (RB7-S1, S6, R4; R24 pick 1 "A", owner 332): the americano panel opens the SPORT'S OWN scorer. A court row is a link to the
// fixture's page by its number, with a "Score" chip ("Open" once settled); the panel posts no event and shows no score input. Class-free render
// (renderToStaticMarkup, and the hook harness for the mounted panel). Expected sentences come from the dictionary the screen reads, never typed.
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { renderIsland } from "@/components/__tests__/_hook-harness";
import en from "@/dictionaries/en/ui.json";
import es from "@/dictionaries/es/ui.json";
import fr from "@/dictionaries/fr/ui.json";
import nl from "@/dictionaries/nl/ui.json";
import { ApiV1Error } from "@/lib/client-v1";

const h = vi.hoisted(() => ({ calls: [] as { url: string; method?: string }[], throws: null as unknown, view: null as unknown }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: () => {} }) }));
vi.mock("@/lib/client-v1", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/client-v1")>();
  return {
    ...actual,
    apiV1: async (url: string, options?: { method?: string }) => {
      h.calls.push({ url, method: options?.method });
      if (h.throws !== null) throw h.throws;
      return h.view;
    },
  };
});

import { AmericanoPanel, MatchRow } from "../americano-panel";

const UI = en as Record<string, string>;
const flush = () => new Promise((r) => setTimeout(r, 5));
const side = (id: string, label: string, score: number | null = null) => ({ entrant_id: id, label, score, players: [{ person_id: id + "a", name: label }] });
const court = (over: Record<string, unknown> = {}) => ({
  fixture_id: "fx1", fixture_no: 14, href: "/o/club/c/night/d/main/f/14", expunged: false, court: 2, status: "scheduled",
  team1: side("e1", "Ana / Bo"), team2: side("e2", "Cy / Di"), ...over,
});
const row = (match: ReturnType<typeof court>, canEdit = true) =>
  renderToStaticMarkup(<MatchRow match={match as never} canEdit={canEdit} onRecorded={async () => {}} />);

describe("RB7-S6 the americano panel scores nothing itself", () => {
  it("RB7-S6 the panel posts no generic.result and shows no score inputs", async () => {
    h.calls.length = 0;
    h.throws = null;
    h.view = {
      stage_id: "s1", mode: "americano", settings: { byeCredit: "average", matchLength: "game_out", roundMinutes: null }, leaderboard: [],
      rounds: [{ round_no: 1, matches: [court(), court({ fixture_id: "fx2", fixture_no: 15, court: 1, status: "in_play" })] }],
    };
    const island = renderIsland(AmericanoPanel, { stageId: "s1", canEdit: true, revision: "r" });
    await flush();
    const rendered = renderToStaticMarkup(<MatchRow match={court() as never} canEdit onRecorded={async () => {}} />);
    expect(rendered).not.toContain('type="number"');
    expect(rendered).not.toContain("<input");
    expect(rendered, "no Save score button").not.toMatch(/<button[^>]*>[^<]*Save score/);
    expect(h.calls.filter((c) => c.method === "POST"), "mounting posts nothing").toEqual([]);
    island.unmount?.();
  });
});

describe("RB7-S1 a court row opens that fixture's scorer", () => {
  it("RB7-S1 a court row opens that fixture's scorer at its fixture number", () => {
    const out = row(court());
    expect(out).toContain('data-testid="americano-score-fx1"');
    expect(out, "the link is the fixture's own address, by its number").toMatch(/<a[^>]*href="\/o\/club\/c\/night\/d\/main\/f\/14"/);
    expect(out).toContain(`>${UI["americano.score"]}<`);
    // A second court has its own number: the link follows the row, not the first court.
    expect(row(court({ fixture_id: "fx9", fixture_no: 21, href: "/o/club/c/night/d/main/f/21" }))).toContain('href="/o/club/c/night/d/main/f/21"');
  });

  it("RB7-S1 the chip says Score on a court still to play and Open once it is settled, a forfeit, or for a reader who cannot edit", () => {
    let checked = 0;
    for (const [status, canEdit, chip] of [
      ["scheduled", true, "americano.score"], ["in_play", true, "americano.score"],
      ["decided", true, "americano.open"], ["finalized", true, "americano.open"], ["forfeited", true, "americano.open"], ["abandoned", true, "americano.open"],
      ["scheduled", false, "americano.open"], ["in_play", false, "americano.open"],
    ] as const) {
      const out = row(court({ status }), canEdit);
      expect(out, `${status} editor=${canEdit}`).toContain(`>${UI[chip]}<`);
      expect(out, `${status}: the other word is not on the row`).not.toContain(`>${UI[chip === "americano.score" ? "americano.open" : "americano.score"]}<`);
      expect(out).toContain('href="/o/club/c/night/d/main/f/14"');
      checked++;
    }
    expect(checked).toBe(8);
  });

  it("R27 a cancelled or expunged court has no door; the court's points show", () => {
    for (const over of [{ status: "cancelled" }, { expunged: true, status: "abandoned" }]) {
      const out = row(court(over));
      expect(out, JSON.stringify(over)).not.toContain("americano-score-");
      expect(out).not.toContain("<a ");
      expect(out).not.toContain("no-show");
    }
    const decided = row(court({ status: "decided", team1: side("e1", "Ana / Bo", 21), team2: side("e2", "Cy / Di", 15) }));
    expect(decided).toMatch(/>21</);
    expect(decided).toMatch(/>15</);
    expect(decided).toContain(UI["americano.scored"]!);
  });

  it("the link's accessible name carries its visible chip word and the result, in every row state (WCAG 2.5.3)", () => {
    const states: { status: string; canEdit: boolean; chip: "americano.score" | "americano.open"; result: boolean }[] = [
      { status: "scheduled", canEdit: true, chip: "americano.score", result: false },
      { status: "in_play", canEdit: true, chip: "americano.score", result: false },
      { status: "decided", canEdit: true, chip: "americano.open", result: true },
      { status: "forfeited", canEdit: true, chip: "americano.open", result: false },
      { status: "abandoned", canEdit: true, chip: "americano.open", result: false },
      { status: "scheduled", canEdit: false, chip: "americano.open", result: false },
    ];
    let checked = 0;
    for (const st of states) {
      const over = { status: st.status, ...(st.result ? { team1: side("e1", "Ana / Bo", 21), team2: side("e2", "Cy / Di", 15) } : {}) };
      const out = row(court(over), st.canEdit);
      const name = /<a[^>]*aria-label="([^"]*)"/.exec(out)?.[1];
      expect(name, `${st.status} editor=${st.canEdit}: the link has a name`).toBeDefined();
      const decoded = name!.replace(/&#x27;/g, "'").replace(/&amp;/g, "&");
      expect(out, `${st.status}: the chip the name must contain is the one on screen`).toContain(`>${UI[st.chip]}<`);
      expect(decoded.toLowerCase(), `${st.status} editor=${st.canEdit}: the name contains the visible chip "${UI[st.chip]}"`).toContain(UI[st.chip]!.toLowerCase());
      for (const piece of ["2", "Ana / Bo", "Cy / Di"]) expect(decoded, `${st.status}: names ${piece}`).toContain(piece);
      if (st.result) for (const n of ["21", "15"]) expect(decoded, `${st.status}: reads the result ${n}`).toContain(n);
      checked++;
    }
    expect(checked, "6 row states").toBe(6);
  });

  it("every locale's link names open with their chip word, and the result one carries the result", () => {
    let checked = 0;
    for (const [locale, d] of [["en", en], ["es", es], ["fr", fr], ["nl", nl]] as const) {
      const dict = d as Record<string, string>;
      for (const [key, chip] of [["americano.scoreLinkAria", "americano.score"], ["americano.openLinkAria", "americano.open"], ["americano.openLinkResultAria", "americano.open"]] as const) {
        const t = dict[key]!;
        expect(t.toLowerCase(), `${locale} ${key} contains its chip "${dict[chip]}"`).toContain(dict[chip]!.toLowerCase());
        for (const v of ["{n}", "{home}", "{away}"]) expect(t, `${locale} ${key} has ${v}`).toContain(v);
        if (key === "americano.openLinkResultAria") for (const v of ["{a}", "{b}"]) expect(t, `${locale} ${key} has ${v}`).toContain(v);
        checked++;
      }
    }
    expect(checked, "3 names x 4 locales").toBe(12);
  });
});

describe("RB7-R4 a failed load says its sentence in the reader's language", () => {
  beforeEach(() => {
    h.calls.length = 0;
    h.view = null;
  });
  it("RB7-R4 a failed load shows the localised sentence", async () => {
    const serverEnglish = "stage boom";
    h.throws = new ApiV1Error(serverEnglish, 409, "NO_SHOW_ALREADY_SETTLED", {});
    const island = renderIsland(AmericanoPanel, { stageId: "s1", canEdit: true, revision: "r" });
    await flush();
    expect(island.text()).toContain(UI["americano.err.NO_SHOW_ALREADY_SETTLED"]!);
    expect(island.text()).not.toContain(serverEnglish);
    // An uncoded failure with no message of its own says the fallback.
    h.throws = "nope";
    island.rerender?.({ stageId: "s1", canEdit: true, revision: "r2" });
    await flush();
    expect(island.text()).toContain(UI["americano.failedLoad"]!);
    h.throws = null;
  });
});

// B4 batch-fix (B4 I-2): a court the table could not read is named on ITS row, in the reader's words - the door stays (open it to check),
// and a court read whole says nothing of it.
describe("B4 I-2 an unreadable court is named on its own row", () => {
  it("names the court the view marks AMERICANO_COURT_UNREADABLE, keeps its door, and says nothing on a readable court", () => {
    const bad = row(court({ status: "decided", unreadable: "AMERICANO_COURT_UNREADABLE" }));
    expect(bad).toContain('data-testid="americano-unreadable-fx1"');
    expect(bad).toContain(UI["americano.courtUnreadable"]!.replace(/'/g, "&#x27;"));
    expect(bad, "the door stays, to check the score").toContain('data-testid="americano-score-fx1"');
    for (const ok of [court({ status: "decided", unreadable: null }), court({ status: "decided" })]) expect(row(ok)).not.toContain("americano-unreadable-");
  });
  it("the sentence exists in all four locales", () => {
    let checked = 0;
    for (const d of [en, es, fr, nl] as Record<string, string>[]) {
      expect(d["americano.courtUnreadable"]?.length ?? 0).toBeGreaterThan(20);
      checked++;
    }
    expect(checked).toBe(4);
  });
});
