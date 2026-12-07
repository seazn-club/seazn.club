// /api/v1 contracts — hall TV court screens: the organiser's screen links (`seazn.club/tv/{code}`).
// One module of the schemas/ folder; ./index.ts is the map and the public surface. Pure zod (loads bare under
// `node --experimental-strip-types`): relative imports carry an explicit `.ts`, types come in through `import type`.
import { z } from "zod";

// ---------------------------------------------------------------------------
// Hall TV court screens (spec docs/superpowers/specs/2026-12-06-hall-tv-court-screens-and-slideshow-design.md §5.3, §5.4; plan Task 9)
// ---------------------------------------------------------------------------

/** What a screen link is for: one court's board, or the competition's wall of every court. */
export const TvLinkKind = z.enum(["court", "wall"]);
export type TvLinkKind = z.infer<typeof TvLinkKind>;

/** A screen link as the organiser's panel shows it. `code` is the 8 base32 characters of `seazn.club/tv/{code}`: a lookup key, not a
 *  credential (opening it needs no login and scores nothing), but it is the screen's address, so every answer that carries one is
 *  served `private, no-store`. `scoring_qr` is the per-screen switch, READ BACK from the link (off by default for an organiser's court;
 *  a wall never has it on): on, the TV draws a QR that lets anyone who can see the screen score the match now on the court. */
export const TvLink = z.object({
  id: z.uuid(),
  kind: TvLinkKind,
  code: z.string().regex(/^[A-Z2-7]{8}$/),
  court_id: z.uuid().nullable(),
  scoring_qr: z.boolean(),
}).strict();
export type TvLink = z.infer<typeof TvLink>;

/** A court the competition could put a screen on, with its live link or null: GET /competitions/{id}/tv-links. */
export const TvScreenCourt = z.object({
  court_id: z.uuid(),
  court_name: z.string(),
  venue_name: z.string(),
  link: TvLink.nullable(),
}).strict();
export type TvScreenCourt = z.infer<typeof TvScreenCourt>;

/** The Screens panel's read model: the courts (in venue then court order) and the competition's one wall link. */
export const TvScreens = z.object({
  courts: z.array(TvScreenCourt),
  wall: TvLink.nullable(),
}).strict();
export type TvScreens = z.infer<typeof TvScreens>;

/** POST /competitions/{id}/tv-links: a court's screen (`court_id` required) or the competition's wall (no court). The switch is not
 *  a create-time choice: a new screen is OFF, and PATCH turns it on. */
export const CreateTvLink = z
  .object({ kind: TvLinkKind, court_id: z.uuid().optional() })
  .strict()
  .superRefine((v, ctx) => {
    if (v.kind === "court" && v.court_id === undefined) ctx.addIssue({ code: "custom", path: ["court_id"], message: "a court screen needs a court_id" });
    if (v.kind === "wall" && v.court_id !== undefined) ctx.addIssue({ code: "custom", path: ["court_id"], message: "a wall has no court_id" });
  });
export type CreateTvLink = z.infer<typeof CreateTvLink>;

/** PATCH /competitions/{id}/tv-links/{linkId}: the screen's scoring QR switch. */
export const SetTvScoringQr = z.object({ scoring_qr: z.boolean() }).strict();
export type SetTvScoringQr = z.infer<typeof SetTvScoringQr>;
