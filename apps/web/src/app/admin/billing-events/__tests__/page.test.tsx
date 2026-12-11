// /admin/billing-events, rendered: a PARKED hand-over tidy-up beside an ordinary stuck Stripe event (plan-limits C6 fix round 1, I2).
//
// The parked tidy-up is an internal ledger row, not a Stripe event: "Process now" re-fetches an event from Stripe by id, so offering it
// there would 400 at best. The page must list the row (staff otherwise never see a parked one), name the group and the Stripe customer, and
// leave the button off it, while the Stripe event beside it keeps its button. Rendered through react-dom/server (vitest runs
// `environment: "node"`); only the data seams are mocked, and the button is a marker so the markup says which rows offer it. This is the
// one happy-path test the staff-only page owes (desktop only, no width sweep). Another sport: N/A.
import { describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";

const GROUP = "11111111-2222-4333-8444-555555555555";
const TIDY = "handover_tidy:aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee";
const EVT = "evt_page_stuck_1";
const CUSTOMER = "cus_page_parked_1";
const CARDS = ["pm_page_old_1", "pm_page_old_2"];

vi.mock("@/lib/admin", () => ({ requireStaff: async () => ({ id: "staff-1" }), logStaffAction: async () => undefined }));
vi.mock("@/lib/db", () => ({ sql: () => Promise.resolve([]) }));
// One live event that is already processed: Stripe is "reachable", so the stuck rows show once, under "Older stuck ledger events".
vi.mock("@/lib/stripe", () => ({
  getStripe: () => ({ events: { list: async () => ({ data: [{ id: "evt_live_done", type: "invoice.paid", created: 1764590000, data: { object: {} } }] }) } }),
}));
vi.mock("@/components/admin-process-event", () => ({ ProcessEventButton: ({ eventId }: { eventId: string }) => <i data-stub={`process:${eventId}`} /> }));
vi.mock("@/components/admin-tidy-done", () => ({ MarkTidyDoneButton: ({ id }: { id: string }) => <i data-stub={`done:${id}`} /> }));
vi.mock("../group-labels", () => ({ groupLabelsByIds: async (ids: string[]) => new Map(ids.map((id) => [id, "2 organisations · Pat Payer"])) }));
vi.mock("@/server/usecases/billing-events", () => ({
  HANDLED_EVENT_TYPES: [],
  eventStatus: () => "processed",
  ledgerByIds: async () => new Map(),
  stuckLedgerEvents: async () => [
    { id: EVT, type: "invoice.paid", org_id: null, org_name: "Stuck Org", subscription_id: null, received_at: "2026-12-01T10:00:00.000Z", processed_at: null },
    {
      id: TIDY,
      type: "internal.group_handover_tidy",
      org_id: null,
      org_name: null,
      subscription_id: GROUP,
      customer_id: CUSTOMER,
      retire: CARDS,
      received_at: "2026-12-01T09:00:00.000Z",
      processed_at: null,
    },
  ],
}));

import AdminBillingEventsPage from "../page";

describe("/admin/billing-events with a parked hand-over tidy-up", () => {
  it("lists the row with its group and customer and no Process now, and keeps the button on the Stripe event", async () => {
    process.env.STRIPE_SECRET_KEY = "sk_test_page";
    const html = renderToStaticMarkup(await AdminBillingEventsPage());
    expect(html, "premise: both rows are listed").toContain(TIDY);
    expect(html).toContain(EVT);

    // The note and its button share one block (a div); read from the note to the block's end.
    const note = html.match(/data-testid="tidy-note"[\s\S]*?<\/div>/)?.[0] ?? "";
    expect(note, "the tidy-up row carries a note").not.toBe("");
    expect(note).toContain(CUSTOMER);
    expect(note).toContain(GROUP);
    // The cards staff detach in Stripe are named in the note, each by its id (anti-vacuity: both of them, not just the first).
    for (const pm of CARDS) expect(note, `the note names ${pm}`).toContain(pm);
    expect(html, "the group is named by its payer and size").toContain("2 organisations · Pat Payer");

    const buttons = [...html.matchAll(/data-stub="process:([^"]+)"/g)].map((m) => m[1]);
    expect(buttons, "exactly one Process now, and it is the Stripe event's").toEqual([EVT]);
    expect(html.match(/data-testid="tidy-note"/g), "one tidy-up note").toHaveLength(1);
    // "Mark done" sits on the tidy-up row alone: the Stripe event keeps its Process now and has no way to be marked done.
    expect([...html.matchAll(/data-stub="done:([^"]+)"/g)].map((m) => m[1]), "exactly one Mark done, on the tidy-up").toEqual([TIDY]);
  });
});
