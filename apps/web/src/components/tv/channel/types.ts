// The shapes the hall TV channel draws, all of them the server read's own, re-exported TYPE-ONLY. This is the one file of the
// channel's drawing code that names a server module (`designs/__tests__/import-boundary.test.ts` holds that), so a scene takes
// every type from here and can pull no query, session or transport in behind it.
import type { Slide } from "@/server/slideshow-data";

export type { ResolvedSponsor } from "@/server/usecases/sponsors";
export type { BracketSlideFixture, FixtureSlideItem, Slide } from "@/server/slideshow-data";
export type { ChannelWords } from "@/server/slideshow-labels";
export type { DivisionCrown } from "@/server/tv/channel/crown";
export type { DivisionDeck } from "@/server/tv/channel/deck";
export type { ChannelData } from "@/server/tv/channel/view";
export type { ChannelLive, CourtView } from "@/server/tv/court-view";
export type { TvDesign, TvHealth, TvLabels, TvMatchClock } from "../designs/types";

export type StandingsSlide = Extract<Slide, { kind: "standings" }>;
export type FixturesSlide = Extract<Slide, { kind: "fixtures" }>;
export type BracketSlide = Extract<Slide, { kind: "bracket" }>;
