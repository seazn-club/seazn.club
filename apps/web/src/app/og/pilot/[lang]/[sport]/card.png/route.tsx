// The share card of one pilot page (og:image + twitter:image of /<lang>/pilot/<sport>), in the page's language: the logo, the page's label and
// headline, and the offer. The words are the page's own dictionary strings and the months come from PILOT_OFFER, so the card cannot promise
// anything the page does not. The frame is the site-wide card's (app/opengraph-image.tsx): the 1200x630 night slab, cream type, lime accent.
//
// A route handler with a fixed URL, like app/og/chess.png, and not an `opengraph-image.tsx` file: `marketingMeta` names its image explicitly,
// and an explicit image wins over the file convention. Drawn once per page at build time; any other address is a 404.
import { ImageResponse } from "next/og";
import { LOGO_DATA_URI } from "@/lib/app-fallback-assets";
import { getDictionary, t } from "@/lib/i18n";
import { LOCALES, hasLocale } from "@/lib/i18n-constants";
import { PILOT_OFFER, livePilotSlugs, pilotBySlug } from "@/lib/pilot";
import { SEAZN_LOGO_NIGHT } from "@/lib/seazn-logo";
import { OG_SIZE } from "@/server/og/card";
import { POSTER_FONT_HEADING, posterImageInit } from "@/server/og/match-poster";

export const dynamic = "force-static";
export const dynamicParams = false;

export function generateStaticParams() {
  return LOCALES.flatMap((lang) => livePilotSlugs().map((sport) => ({ lang, sport })));
}

const NIGHT = "#150b36";
const NIGHT2 = "#1d1145";
const CREAM = "#f5f0e8";
const LIME = "#a3e635";

const LOGO_HEIGHT = 58;

export async function GET(_req: Request, { params }: { params: Promise<{ lang: string; sport: string }> }) {
  const { lang, sport: slug } = await params;
  const sport = pilotBySlug(slug);
  if (!hasLocale(lang) || !sport) return new Response("not found", { status: 404 });
  const d = await getDictionary(lang, "marketing");
  // A soft hyphen is a line-break hint for a narrow screen. Here the word has room, and the drawing face has no picture for the character.
  const headline = t(d, `pilot.${sport.key}.h1`).replaceAll("\u00ad", "");
  // `Your next badminton event, *on us.*`: the odd parts are the accent. Each part is its own block, so the accent has a line to itself.
  const parts = headline.split("*").map((text, i) => ({ text: text.trim(), lit: i % 2 === 1 }));

  return new ImageResponse(
    (
      <div
        style={{
          width: "100%",
          height: "100%",
          display: "flex",
          flexDirection: "column",
          justifyContent: "space-between",
          padding: "56px 72px 52px",
          color: CREAM,
          fontFamily: POSTER_FONT_HEADING,
          backgroundColor: NIGHT,
          backgroundImage: `radial-gradient(720px 420px at 10% -10%, rgba(163,230,53,0.14), transparent 60%), radial-gradient(780px 460px at 90% -10%, rgba(124,58,237,0.30), transparent 62%), linear-gradient(180deg, ${NIGHT2}, ${NIGHT})`,
        }}
      >
        <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between" }}>
          {/* eslint-disable-next-line @next/next/no-img-element -- satori */}
          <img src={LOGO_DATA_URI} alt="" width={Math.round((LOGO_HEIGHT * SEAZN_LOGO_NIGHT.width) / SEAZN_LOGO_NIGHT.height)} height={LOGO_HEIGHT} />
          <div style={{ display: "flex", padding: "7px 18px 9px", borderRadius: 6, background: LIME, color: NIGHT, fontWeight: 600, fontSize: 36, lineHeight: 1.1 }}>
            {t(d, `pilot.${sport.key}.eyebrow`)}
          </div>
        </div>

        <div style={{ display: "flex", flexDirection: "column", fontWeight: 700, fontSize: 108, lineHeight: 0.98, textTransform: "uppercase" }}>
          {parts.map((p, i) =>
            p.text ? (
              <div key={i} style={{ display: "flex", color: p.lit ? LIME : CREAM, textWrap: "balance" }}>
                {p.text}
              </div>
            ) : null,
          )}
        </div>

        <div style={{ display: "flex", fontWeight: 600, fontSize: 48, lineHeight: 1.1 }}>
          {t(d, "pilot.shared.deal.get.pro.line", { months: PILOT_OFFER.proMonths })}
        </div>
      </div>
    ),
    await posterImageInit(OG_SIZE),
  );
}
