// /api/v1 contracts — hall TV court screens: the organiser's screen links (`<host>/tv/{code}`).
// One module of the schemas/ folder; ./index.ts is the map and the public surface. Pure zod (loads bare under
// `node --experimental-strip-types`): relative imports carry an explicit `.ts`, types come in through `import type`.
import { z } from "zod";
import { unionArm } from "../../../lib/union-arm.ts";

// ---------------------------------------------------------------------------
// Hall TV court screens (spec docs/superpowers/specs/2026-12-06-hall-tv-court-screens-and-slideshow-design.md §5.3, §5.4; plan Task 9)
// ---------------------------------------------------------------------------

/** What a screen link is for: one court's board, the competition's wall of every court, or its slideshow. */
export const TvLinkKind = z.enum(["court", "wall", "slideshow"]);
export type TvLinkKind = z.infer<typeof TvLinkKind>;

/** A screen link as the organiser's panel shows it. `code` is the 8 base32 characters of `<host>/tv/{code}`: a lookup key, not a
 *  credential (opening it needs no login and scores nothing), but it is the screen's address, so every answer that carries one is
 *  served `private, no-store`. `scoring_qr` is the per-screen switch, READ BACK from the link (off by default for an organiser's court;
 *  a wall or a slideshow never has it on): on, the TV draws a QR that lets anyone who can see the screen score the match now on the court. */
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

/** The competition's slideshow screen: its link, and the divisions it shows. `division_ids` null is every division, including one
 *  added later; a list is the stored choice, which may still name a division archived or deleted since (send back only ids of
 *  `divisions`). */
export const TvSlideshow = z.object({
  link: TvLink,
  division_ids: z.array(z.uuid()).nullable(),
}).strict();
export type TvSlideshow = z.infer<typeof TvSlideshow>;

/** A division a slideshow can show. */
export const TvDivision = z.object({ id: z.uuid(), name: z.string() }).strict();
export type TvDivision = z.infer<typeof TvDivision>;

/** The Screens panel's read model: the courts (in venue then court order), the competition's one wall link, its one slideshow with
 *  its ticks, and the divisions the ticks choose from (not archived, oldest first). */
export const TvScreens = z.object({
  courts: z.array(TvScreenCourt),
  wall: TvLink.nullable(),
  slideshow: TvSlideshow.nullable(),
  divisions: z.array(TvDivision),
}).strict();
export type TvScreens = z.infer<typeof TvScreens>;

/** POST /competitions/{id}/tv-links: a court's screen (`court_id` required), the competition's wall or its slideshow (no court). The
 *  switch is not a create-time choice: a new screen is OFF, and PATCH turns it on. A new slideshow shows every division. */
export const CreateTvLink = z
  .object({ kind: TvLinkKind, court_id: z.uuid().optional() })
  .strict()
  .superRefine((v, ctx) => {
    if (v.kind === "court" && v.court_id === undefined) ctx.addIssue({ code: "custom", path: ["court_id"], message: "a court screen needs a court_id" });
    if (v.kind !== "court" && v.court_id !== undefined) ctx.addIssue({ code: "custom", path: ["court_id"], message: `a ${v.kind} has no court_id` });
  });
export type CreateTvLink = z.infer<typeof CreateTvLink>;

/** PATCH /competitions/{id}/tv-links/{linkId}: the screen's scoring QR switch. */
export const SetTvScoringQr = z.object({ scoring_qr: z.boolean() }).strict();
export type SetTvScoringQr = z.infer<typeof SetTvScoringQr>;

/** PATCH /competitions/{id}/tv-links/{linkId} of a slideshow: the divisions it shows; null is all of them. */
export const SetTvDivisions = z.object({ division_ids: z.array(z.uuid()).min(1).max(200).nullable() }).strict();
export type SetTvDivisions = z.infer<typeof SetTvDivisions>;

/** The PATCH body: one change at a time, the switch or the ticks. Both keys at once, or neither, match no branch (400). */
export const PatchTvLink = z.union([unionArm(SetTvScoringQr), unionArm(SetTvDivisions)]);
export type PatchTvLink = z.infer<typeof PatchTvLink>;

/** The PATCH answer, by what was changed: the link after the switch, or the slideshow with its ticks as stored. */
export const PatchedTvLink = z.union([TvLink, TvSlideshow]);
export type PatchedTvLink = z.infer<typeof PatchedTvLink>;
