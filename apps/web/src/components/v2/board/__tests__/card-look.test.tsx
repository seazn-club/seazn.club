// Schedule board Task 3c (owner, 2026-12-15: "in scheduled board, want to have gray out the decided matches?"): a finished
// match reads as finished at a glance and still says who played; a live match keeps its colour and gains a live mark; an
// upcoming one looks as it did. One happy-path test for the whole task.
import { describe, expect, it } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { DictProvider } from "@/components/i18n/dict-provider";
import type { Dict } from "@/lib/i18n-constants";
import en from "@/dictionaries/en/ui.json";
import { FIXTURE_STATUSES } from "@/lib/fixture-status";
import { FixtureBlock } from "../fixture-block";
import { cardLook } from "../card-look";
import type { BoardFixture } from "../types";

const base: BoardFixture = {
  id: "fx-1",
  stage_id: "st-1",
  division_id: "dv-1",
  round_no: 1,
  seq_in_round: 1,
  home_entrant_id: "p1",
  away_entrant_id: "p2",
  scheduled_at: "2026-12-15T11:30:00.000Z",
  court_id: "crt-1",
  court_name: "Court 1",
  status: "scheduled",
  schedule_source: "manual",
  schedule_locked: false,
  outcome: null,
};

const render = (fixture: BoardFixture) =>
  renderToStaticMarkup(
    <DictProvider dict={en as unknown as Dict} locale="en">
      <FixtureBlock
        fixture={fixture}
        divisionName="U16 Singles"
        showDivision={false}
        entrantNames={{ p1: "Hadleigh Hawks", p2: "Canvey Crusaders" }}
        feedLabels={{}}
        fixtureTitles={{}}
        conflicts={[]}
        canEdit
        picked={false}
        onPick={() => {}}
        onTogglePin={() => {}}
        roundCode={undefined}
      />
    </DictProvider>,
  );

describe("board card look", () => {
  it("finished cards are grey and name the winner darker, a live card keeps its colour and shows the live mark, an upcoming card is unchanged", () => {
    // The five that end a match (design spec section 7), the one live status, and the rest, each counted against the
    // product's own list of statuses.
    const finished = ["decided", "finalized", "forfeited", "abandoned", "cancelled"];
    let checked = 0;
    for (const s of FIXTURE_STATUSES) {
      const want = finished.includes(s) ? "finished" : s === "in_play" ? "live" : "plain";
      expect(cardLook(s), s).toBe(want);
      checked++;
    }
    expect(checked, "every status was classified").toBe(FIXTURE_STATUSES.length);
    expect(checked).toBeGreaterThan(0);
    expect(cardLook("not-a-status")).toBe("plain");

    // Decided, the away side won: grey, no division colour, the winner's name is the darker one, the loser's is not.
    const done = render({ ...base, status: "decided", outcome: { kind: "win", winner: "p2", loser: "p1" } });
    expect(done).toContain('data-look="finished"');
    expect(done).toContain("bg-slate-100");
    expect(done).not.toMatch(/background-color/);
    expect(done).not.toContain("opacity-80");
    expect(done).toMatch(/<span class="font-semibold text-slate-800">Canvey Crusaders<\/span>/);
    expect(done).toContain("Hadleigh Hawks");
    expect(done).not.toMatch(/<span class="font-semibold text-slate-800">Hadleigh Hawks/);

    // A level result names nobody: both names read the same grey.
    const level = render({ ...base, status: "decided", outcome: { kind: "draw" } });
    expect(level).toContain('data-look="finished"');
    expect(level).not.toContain("font-semibold text-slate-800");

    // In play: keeps the division tint, carries the live mark.
    const live = render({ ...base, status: "in_play" });
    expect(live).toContain('data-look="live"');
    expect(live).toMatch(/background-color/);
    expect(live).toContain("chip-pulse-dot");

    // Upcoming: as before, tinted, no live mark.
    const next = render(base);
    expect(next).toContain('data-look="plain"');
    expect(next).toMatch(/background-color/);
    expect(next).not.toContain("chip-pulse-dot");
  });
});
