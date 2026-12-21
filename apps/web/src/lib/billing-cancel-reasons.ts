/** The reasons the cancel dialog offers, and the only ones `POST /api/billing/cancel` takes: a reason is sent on to
 *  analytics as written, so free text is refused. No imports, so the dialog, the route and the e2e spec all read it. */
export const CANCEL_REASONS = [
  "Season finished",
  "Too expensive",
  "Missing a feature",
  "Switching tools",
  "Other",
] as const;
