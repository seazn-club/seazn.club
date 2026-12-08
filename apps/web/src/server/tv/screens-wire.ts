import "server-only";
// Hall TV court screens, plan Task 9: the wire shape of a screen link and of the Screens panel's read model (api-v1/schemas/tv.ts),
// from the service's own types. The three link routes and the GET share it, so no door answers a link in a different shape.
import type { TvLink as TvLinkWire, TvScreens as TvScreensWire, TvSlideshow as TvSlideshowWire } from "@/server/api-v1/schemas";
import type { TvLink } from "./links";
import type { TvScreens } from "./screens";

export const tvLinkWire = (l: TvLink): TvLinkWire => ({ id: l.id, kind: l.kind, code: l.code, court_id: l.courtId, scoring_qr: l.scoringQr });

export const tvSlideshowWire = (s: NonNullable<TvScreens["slideshow"]>): TvSlideshowWire => ({ link: tvLinkWire(s.link), division_ids: s.divisionIds });

export const tvScreensWire = (s: TvScreens): TvScreensWire => ({
  courts: s.courts.map((c) => ({ court_id: c.courtId, court_name: c.courtName, venue_name: c.venueName, link: c.link === null ? null : tvLinkWire(c.link) })),
  wall: s.wall === null ? null : tvLinkWire(s.wall),
  slideshow: s.slideshow === null ? null : tvSlideshowWire(s.slideshow),
  divisions: s.divisions.map((d) => ({ id: d.id, name: d.name })),
});
