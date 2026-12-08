// Hand-built channel data for the draw-only channel tests: only the fields the playlist and the frame read are meaningful.
// The rows a SCENE draws are never built here: the scene tests take them from the real slide builder.
import type { ChannelData, ChannelLive, DivisionDeck, Slide } from "../types";

export const table = (stage: string, page = 1, of = 1): Slide => ({
  kind: "standings",
  key: `table:${stage}:-:${page}`,
  division: "x",
  caption: stage,
  columns: [],
  rows: [],
  level: false,
  ...(of > 1 ? { page: { n: page, of } } : {}),
});
export const list = (scene: "results" | "upnext"): Slide => ({ kind: "fixtures", key: scene, scene, division: "x", title: scene, items: [] });
/** The deck's own cached "in play" slide: as old as the deck, so the channel never rotates it. */
export const staleLive = (): Slide => ({ kind: "fixtures", key: "live:1", scene: "live", division: "x", title: "In play", items: [] });
/** A knockout of two: one final, so one turn under the slide's own key. A slide with no match is no turn at all. */
export const bracket = (stage: string): Slide => ({
  kind: "bracket",
  key: `bracket:${stage}`,
  division: "x",
  title: stage,
  fixtures: [
    { id: `${stage}-final`, round_no: 1, seq_in_round: 1, home: "A", away: "B", home_slot_label: null, away_slot_label: null, score: null, status: "scheduled" },
  ],
});

export const deck = (divisionId: string, slides: Slide[], over: Partial<DivisionDeck> = {}): DivisionDeck => ({
  divisionId,
  divisionName: `Division ${divisionId}`,
  sportKey: "badminton",
  timeZone: "UTC",
  started: true,
  firstStartsAt: null,
  slides,
  crown: null,
  ...over,
});

export const onCourt = (fixtureId: string, divisionId: string, over: Partial<ChannelLive> = {}): ChannelLive => ({
  match: {
    fixtureId,
    divisionId,
    sides: [
      { name: "A", colour: null },
      { name: "B", colour: null },
    ],
    serving: null,
    levels: null,
    lines: null,
    status: "in_play",
    elapsed: null,
    clock: null,
  },
  sportKey: "badminton",
  courtName: "Court 1",
  divisionName: `Division ${divisionId}`,
  ...over,
});

export const channel = (divisions: DivisionDeck[], live: ChannelLive[] = [], over: Partial<ChannelData> = {}): ChannelData => ({
  state: "on_air",
  locale: "en",
  competitionId: "c1",
  competitionName: "Spring Open",
  crestUrl: null,
  themeStyle: null,
  sponsors: [],
  divisions,
  live,
  generatedAt: "2026-12-08T10:00:00.000Z",
  nextRefreshAt: null,
  ...over,
});
