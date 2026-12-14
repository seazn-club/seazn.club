// The affiliate kit's facts (/<lang>/affiliates/kit): who the posts are written for, which pictures and clips the page shows, which
// prices it quotes and the copy per audience. Isomorphic and free of I/O: the server page assembles the kit from here, and the tests
// drive it with any dictionary, currency and sale state.
//
// MONEY IS NEVER TYPED. A price comes from the same readers /pricing uses (`proPrice`, `passPrice` over stripe-plans.json), the share
// from `AFFILIATE_TERMS`, and the Event Pass is named only while the on-sale registry sells it. The dictionaries take prices as
// `{pro}` / `{pass}` placeholders, so a string never carries a figure of its own.
import { AUDIENCES, type Audience } from "@/lib/affiliate-kit-audience";
import { PASS_KEYS, passPrice, proPrice, type Currency } from "@/lib/currency";
import { shownPrice } from "@/lib/discount-price";
import type { Dict } from "@/lib/i18n-constants";
import { t } from "@/lib/i18n-runtime";
import { lowestPassRung, lowestPricedRung } from "@/lib/pass-ladder";

// ---- audiences ----------------------------------------------------------------------------------------------------------------------
// Declared in lib/affiliate-kit-audience.ts (client-safe); re-exported so the server code has one import.
export { AUDIENCES, DEFAULT_AUDIENCE, isAudience, type Audience } from "@/lib/affiliate-kit-audience";

// ---- assets -------------------------------------------------------------------------------------------------------------------------
// Files live in public/affiliates/kit. The sizes are the files' own and are checked against them (affiliate-kit-assets.test.ts), so the
// width/height attributes that stop the page jumping while a picture loads cannot drift from the picture.

export const KIT_ASSET_DIR = "/affiliates/kit";

export interface KitImage {
  src: string;
  width: number;
  height: number;
}

/** The six product screens. `phone` ones are shown whole and narrower, never cropped to a landscape box. */
export const KIT_SCREENS = [
  { id: "competition", file: "seazn-public-competition-page.webp", width: 1400, height: 811, phone: false },
  { id: "pad", file: "seazn-phone-scoring-pad.webp", width: 780, height: 1386, phone: true },
  { id: "cricket", file: "seazn-live-cricket-scorecard.webp", width: 1400, height: 839, phone: false },
  { id: "entry", file: "seazn-online-entry-form.webp", width: 780, height: 1386, phone: true },
  { id: "matchday", file: "seazn-match-day-desk.webp", width: 1400, height: 840, phone: false },
  { id: "chess", file: "seazn-chess-result-pad.webp", width: 1004, height: 778, phone: false },
] as const;
export type ScreenId = (typeof KIT_SCREENS)[number]["id"];

export function screenImage(id: ScreenId): KitImage & { phone: boolean } {
  const s = KIT_SCREENS.find((x) => x.id === id)!;
  return { src: `${KIT_ASSET_DIR}/screens/${s.file}`, width: s.width, height: s.height, phone: s.phone };
}

/** The screen each audience's pitch shows beside its three points. */
export const PITCH_SCREEN: Record<Audience, ScreenId> = {
  club: "entry",
  league: "competition",
  tournament: "matchday",
  chess: "chess",
};

/** The share image built for each audience: the 2400 x 1260 PNG that is DOWNLOADED as it is (src), and a small WebP (thumb) that the
 *  page shows, so four half-megabyte pictures are not fetched to draw four cards. */
export interface ShareImage extends KitImage {
  thumb: KitImage;
}
const shareImage = (audience: Audience): ShareImage => ({
  src: `${KIT_ASSET_DIR}/share/seazn-share-${audience}.png`,
  width: 2400,
  height: 1260,
  thumb: { src: `${KIT_ASSET_DIR}/share/seazn-share-${audience}-thumb.webp`, width: 800, height: 420 },
});
export const KIT_SHARE: Record<Audience, ShareImage> = {
  club: shareImage("club"),
  league: shareImage("league"),
  tournament: shareImage("tournament"),
  chess: shareImage("chess"),
};

export const KIT_LOGOS = {
  light: { src: `${KIT_ASSET_DIR}/logo/seazn-club-logo-for-light-backgrounds.png`, width: 4096, height: 1700 },
  dark: { src: `${KIT_ASSET_DIR}/logo/seazn-club-logo-for-dark-backgrounds.png`, width: 4096, height: 1700 },
} as const;

/**
 * The three clips, each an MP4 with a WebP poster of the same size. Screen captures of the product with demo data; none of them shows a
 * scoring or pairing link or a QR code (the remote-scoring capture masks them, frame by frame; see the kit's report).
 */
export const KIT_CLIPS = [
  { id: "set-up", width: 1560, height: 1080 },
  { id: "live-scoring", width: 1560, height: 1080 },
  { id: "remote-scoring", width: 1560, height: 1080 },
] as const;
export type ClipId = (typeof KIT_CLIPS)[number]["id"];

export function clipFiles(id: ClipId): { video: string; poster: string } {
  return { video: `${KIT_ASSET_DIR}/video/${id}.mp4`, poster: `${KIT_ASSET_DIR}/posters/${id}.webp` };
}

// ---- prices -------------------------------------------------------------------------------------------------------------------------

export interface KitPrices {
  currency: Currency;
  /** What a club pays: ALWAYS the list price. Pro's sale is a first-payment discount, so a Pro price quoted from it would understate what an affiliate earns on every renewal. */
  proMonthlyMinor: number;
  proAnnualMinor: number;
  /** The Event Pass price a club would pay on this page (sale price during a sale: it is a one-off, so the sale is the whole price), or null while the pass is off sale: the kit then names no pass at all, as /pricing does. */
  passMinor: number | null;
  /** The same cheapest rung at its LIST price, or null while the pass is off sale. The audience posts quote this one: a post is copied out of the kit and pasted where it is read after the sale has ended, so it never carries a sale price. Equal to `passMinor` when no sale is on. */
  passListMinor: number | null;
}

/**
 * The prices the kit quotes, in the viewer's currency, from the pricing source. The Event Pass is a one-off purchase, so during a sale the
 * kit quotes the sale price (`shownPrice`, the one function every buyer screen draws its sale price from; `passSalePercent` null is the
 * list price, which is also what a failed read of the sale switches draws, like /pricing). Pro stays at the list price in every state
 * (owner, 2026-12-14): its sale takes money off only the first N monthly payments (or a yearly payer's first year), and an affiliate is paid on
 * every renewal at the full price, so the tickets, the earnings example and the posts must not quote the sale figure as if it were every
 * month's.
 *
 * The pass is the cheapest rung on offer (the same rung /pricing quotes), and absent while the on-sale registry has it switched off. The
 * commission figures and the earnings example are worked out from these same numbers, so they are a share of what is quoted.
 *
 * `passListMinor` is that rung at its list price, for the copy-paste posts: a sale ends, a post pasted into an email does not, so a post
 * never quotes `passMinor` (owner, 2026-12-14).
 */
export function kitPrices(currency: Currency, passOnSale: boolean, passSalePercent: number | null = null): KitPrices {
  // The sale is applied to each rung before the cheapest is picked: a half-up discount never reorders two prices, so it is the rung /pricing quotes.
  const rung = lowestPricedRung(PASS_KEYS.map((key) => ({ key, amountMinor: shownPrice(passPrice(currency, key), passSalePercent).payMinor })));
  // price-site: list a post is copied out of the kit and read after the sale has ended, so the posts quote the list price; the page's own price is `passMinor`
  const listRung = lowestPassRung(currency);
  return {
    currency,
    // price-site: list Pro's sale is first-payment only and the kit's figures are a share of what a club pays on every renewal, so a sale never lowers them
    proMonthlyMinor: proPrice("monthly", currency),
    // price-site: list Pro's sale is first-payment only and the kit's figures are a share of what a club pays on every renewal, so a sale never lowers them
    proAnnualMinor: proPrice("annual", currency),
    passMinor: passOnSale ? rung.amountMinor : null,
    passListMinor: passOnSale ? listRung.amountMinor : null,
  };
}

// ---- copy per audience --------------------------------------------------------------------------------------------------------------

/** The dictionary strings that quote the Event Pass, each with a `.noPass` twin that says the same thing without it. */
export const NO_PASS_VARIANTS: ReadonlySet<string> = new Set([
  "affiliateKit.pitch.tournament.point.2",
  "affiliateKit.post.tournament.social",
  "affiliateKit.post.tournament.email.3",
  "affiliateKit.post.tournament.blog",
]);

/** The three posts of one audience, each ready to copy: the link token still in it, the disclosure line already added. */
export interface AudiencePosts {
  social: string;
  email: { subject: string; text: string };
  blog: string;
}

export interface AudienceCopy {
  /** The chip's label and the pitch heading. */
  title: string;
  who: string;
  points: string[];
  shot: { src: string; width: number; height: number; phone: boolean; alt: string; caption: string };
  posts: AudiencePosts;
  /** The share image's label ("For club secretaries.") and alt. */
  share: { label: string; alt: string };
}

/** Number of points every pitch makes (the dictionary holds `point.0 .. point.<n-1>`). */
export const PITCH_POINTS = 3;
/** Number of paragraphs in every email (`email.0 .. email.<n-1>`). */
export const EMAIL_PARAGRAPHS = 4;

/**
 * The copy for every audience, from a dictionary already in hand. `vars.pro` is the Pro monthly price as text; `vars.pass` is the Event
 * Pass price as text, or null while the pass is off sale (the `.noPass` twins are then read, and no pass price is named anywhere).
 * `vars.window` is how long a pass runs from its first match, as text in the language's own plural (the pricing page's own words for
 * it). `vars.token` is the localized "[YOUR LINK]" placeholder the posts carry until the affiliate pastes a link.
 */
export function buildAudiences(
  d: Dict,
  vars: { pro: string; pass: string | null; window: string; token: string },
): Record<Audience, AudienceCopy> {
  const passOnSale = vars.pass !== null;
  const text = (base: string): string => {
    const key = !passOnSale && NO_PASS_VARIANTS.has(base) ? `${base}.noPass` : base;
    return t(d, key, { pro: vars.pro, pass: vars.pass ?? "", window: vars.window, link: vars.token });
  };
  const disclosure = {
    social: t(d, "affiliateKit.post.disclose.social"),
    email: t(d, "affiliateKit.post.disclose.email"),
    blog: t(d, "affiliateKit.post.disclose.blog"),
  };
  const out = {} as Record<Audience, AudienceCopy>;
  for (const aud of AUDIENCES) {
    const screen = screenImage(PITCH_SCREEN[aud]);
    const paragraphs = Array.from({ length: EMAIL_PARAGRAPHS }, (_, i) => text(`affiliateKit.post.${aud}.email.${i}`));
    out[aud] = {
      title: t(d, `affiliateKit.aud.${aud}`),
      who: t(d, `affiliateKit.pitch.${aud}.who`),
      points: Array.from({ length: PITCH_POINTS }, (_, i) => text(`affiliateKit.pitch.${aud}.point.${i}`)),
      shot: {
        ...screen,
        alt: t(d, `affiliateKit.pitch.${aud}.alt`),
        caption: t(d, `affiliateKit.pitch.${aud}.cap`),
      },
      posts: {
        social: `${text(`affiliateKit.post.${aud}.social`)}\n\n${disclosure.social}`,
        email: {
          subject: t(d, `affiliateKit.post.${aud}.subject`),
          text: `${paragraphs.join("\n\n")}\n\n${disclosure.email}`,
        },
        blog: `${text(`affiliateKit.post.${aud}.blog`)}\n\n${disclosure.blog}`,
      },
      share: { label: t(d, `affiliateKit.share.${aud}.for`), alt: t(d, `affiliateKit.share.${aud}.alt`) },
    };
  }
  return out;
}
