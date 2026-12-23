// The pilot landing pages' facts (/<lang>/pilot and /<lang>/pilot/<sport>): which sports have a page, the clip at the top of each page, and the clips its
// player steps through. Isomorphic and free of I/O. The words live in the dictionaries; a clip's `id` and the `faq` ids say which ones.

export type PilotSportKey = "badminton" | "cricket" | "football" | "icehockey" | "tennis" | "tabletennis" | "volleyball";
/** How the picture is framed: a phone screen, or a browser window. */
export type PilotFrame = "phone" | "web";

/** `file` has no extension. A clip is `<file>.mp4` with its poster in `<file>.webp`, both `width` x `height`; a still is the `.webp` alone. */
export interface PilotMedia {
  kind: "clip" | "still";
  file: string;
  width: number;
  height: number;
  frame: PilotFrame;
}

/** One clip of the player, in the order the event runs. */
export interface PilotClipDef {
  id: string;
  media: PilotMedia;
}

/** `live: false` takes a sport's page down, or holds back one that is not built yet (no clips, no files in public/): its slug does not resolve. */
export interface PilotSport {
  key: PilotSportKey;
  slug: string;
  live: boolean;
  hero: PilotMedia;
  clips: PilotClipDef[];
  faq: string[];
}

export const PILOT_OFFER: { proMonths: 6; streamingUntil: "2027-12-31" } = { proMonths: 6, streamingUntil: "2027-12-31" };

/** The offer's last streaming day, written out. English is en-GB: "31 December 2027". UTC, so the day is the same on any server. */
export function pilotStreamingUntil(lang: string): string {
  return new Intl.DateTimeFormat(lang === "en" ? "en-GB" : lang, { dateStyle: "long", timeZone: "UTC" }).format(new Date(PILOT_OFFER.streamingUntil));
}

/** Every link out of a pilot page is tagged alike; the campaign ends in the sport's key (`pilot-badminton`). */
const PILOT_UTM = "utm_source=pilot&utm_medium=landing&utm_campaign=pilot";

export const PILOT_SIGNUP_HREF = `/login?tab=signup&${PILOT_UTM}`;

/** The affiliate kit, in the page's language. */
export function pilotKitHref(lang: string, sport: PilotSportKey): string {
  return `/${lang}/affiliates/kit?${PILOT_UTM}-${sport}`;
}

/** The page's share image, drawn by app/og/pilot/[lang]/[sport]/card.png/route.tsx. Under /og for the reason /media is below. */
export function pilotShareImagePath(lang: string, slug: string): string {
  return `/og/pilot/${lang}/${slug}/card.png`;
}

// Under /media, not /pilot: /pilot/ is a locale-prefixed route, so a file under it would be rewritten to a page.
const PILOT_MEDIA_DIR = "/media/pilot";

const PILOT_FAQ = ["free", "scoring", "phones", "accounts", "entries", "after"];

// The sizes are the files' own and are checked against them (pilot.test.ts), so the width/height attributes that stop the page jumping
// while a picture loads cannot drift from the picture.
const BADMINTON_SCORING: PilotMedia = { kind: "clip", file: "badminton-scoring", width: 720, height: 1438, frame: "phone" };
const CRICKET_SCORING: PilotMedia = { kind: "clip", file: "cricket-scoring", width: 720, height: 1438, frame: "phone" };
const FOOTBALL_SCORING: PilotMedia = { kind: "clip", file: "football-scoring", width: 720, height: 1438, frame: "phone" };
// Recorded in the phone's browser, not in the app: this page's copy claims neither the app nor scoring without a signal.
const ICEHOCKEY_SCORING: PilotMedia = { kind: "clip", file: "icehockey-pad-penalty", width: 780, height: 1688, frame: "phone" };
const TENNIS_SCORING: PilotMedia = { kind: "clip", file: "tennis-scoring", width: 720, height: 1438, frame: "phone" };
const TABLETENNIS_SCORING: PilotMedia = { kind: "clip", file: "tabletennis-scoring", width: 720, height: 1438, frame: "phone" };
const VOLLEYBALL_SCORING: PilotMedia = { kind: "clip", file: "volleyball-scoring", width: 720, height: 1438, frame: "phone" };

/** The seven clips, in the order the event runs. Every sport's are recorded alike, in its own folder; only the scoring clip differs. */
function eventClips(scoring: PilotMedia): PilotClipDef[] {
  return [
    { id: "create", media: { kind: "clip", file: "create", width: 1560, height: 1080, frame: "web" } },
    { id: "draw", media: { kind: "clip", file: "entrants-draw", width: 1560, height: 1080, frame: "web" } },
    { id: "schedule", media: { kind: "clip", file: "schedule", width: 1560, height: 1080, frame: "web" } },
    { id: "score", media: scoring },
    { id: "umpire", media: { kind: "clip", file: "umpire-qr", width: 1560, height: 1080, frame: "web" } },
    { id: "follow", media: { kind: "clip", file: "public-page", width: 780, height: 1688, frame: "phone" } },
    { id: "stream", media: { kind: "clip", file: "stream-score", width: 1560, height: 878, frame: "web" } },
  ];
}

export const PILOT_SPORTS: Record<PilotSportKey, PilotSport> = {
  badminton: {
    key: "badminton",
    slug: "badminton",
    live: true,
    hero: BADMINTON_SCORING,
    clips: eventClips(BADMINTON_SCORING),
    faq: PILOT_FAQ,
  },
  cricket: {
    key: "cricket",
    slug: "cricket",
    live: true,
    hero: CRICKET_SCORING,
    clips: eventClips(CRICKET_SCORING),
    faq: PILOT_FAQ,
  },
  football: {
    key: "football",
    slug: "football",
    live: true,
    hero: FOOTBALL_SCORING,
    clips: eventClips(FOOTBALL_SCORING),
    faq: PILOT_FAQ,
  },
  icehockey: {
    key: "icehockey",
    slug: "ice-hockey",
    live: true,
    hero: ICEHOCKEY_SCORING,
    clips: eventClips(ICEHOCKEY_SCORING),
    faq: PILOT_FAQ,
  },
  tennis: {
    key: "tennis",
    slug: "tennis",
    live: true,
    hero: TENNIS_SCORING,
    clips: eventClips(TENNIS_SCORING),
    faq: PILOT_FAQ,
  },
  tabletennis: {
    key: "tabletennis",
    slug: "table-tennis",
    live: true,
    hero: TABLETENNIS_SCORING,
    clips: eventClips(TABLETENNIS_SCORING),
    faq: PILOT_FAQ,
  },
  volleyball: {
    key: "volleyball",
    slug: "volleyball",
    live: true,
    hero: VOLLEYBALL_SCORING,
    clips: eventClips(VOLLEYBALL_SCORING),
    faq: PILOT_FAQ,
  },
};

/** The sport whose page is at /pilot/<slug>, or undefined: an unknown slug and a sport that is not live are the same 404. */
export function pilotBySlug(slug: string): PilotSport | undefined {
  return Object.values(PILOT_SPORTS).find((s) => s.live && s.slug === slug);
}

export function livePilotSlugs(): string[] {
  return Object.values(PILOT_SPORTS)
    .filter((s) => s.live)
    .map((s) => s.slug);
}

/** The served paths of one picture or clip. `video` is absent for a still. */
export function pilotMediaSrc(sport: PilotSportKey, m: PilotMedia): { video?: string; poster: string } {
  const base = `${PILOT_MEDIA_DIR}/${sport}/${m.file}`;
  return m.kind === "clip" ? { video: `${base}.mp4`, poster: `${base}.webp` } : { poster: `${base}.webp` };
}
