// /admin/audit, rendered: the detail column is one line cut short, so the whole detail has to be readable in its `title`. The row that
// needs it is a quick match deleted for its stream: "the stream may still run" comes after the competition's id, past the cut.
//
// The one happy-path test this staff-only page owes. Rendered through react-dom/server; only the database is mocked. Sports: N/A.
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

const DETAIL = { competition_id: "11111111-2222-4333-8444-555555555555", stream_left_running: true };
const row = (id: string, detail: unknown) => ({
  id, actor_email: "staff@example.test", action: "quick_match_delete", target_type: "quick_match", target_id: "99999999-2222-4333-8444-555555555555",
  detail, created_at: "2026-12-28T10:00:00.000Z",
});
vi.mock("@/lib/db", () => ({
  sql: Object.assign(async () => [{ broken: null }], { unsafe: async () => [row("1", DETAIL), row("2", null)] }),
}));

import AdminAuditPage from "../page";

describe("/admin/audit", () => {
  it("the whole detail is in the title of its cut-off line, and a row with none has no title", async () => {
    const html = renderToStaticMarkup(await AdminAuditPage());
    const cells = [...html.matchAll(/<td([^>]*\btruncate\b[^>]*)>([^<]*)<\/td>/g)].map(([, attrs, text]) => ({
      title: /title="([^"]*)"/.exec(attrs!)?.[1]?.replaceAll("&quot;", '"') ?? null, text,
    }));
    expect(cells, "premise: both rows' details").toHaveLength(2);
    expect(JSON.parse(cells[0]!.title ?? "null")).toEqual(DETAIL);
    expect(cells[1]).toEqual({ title: null, text: "—" });
  });
});
