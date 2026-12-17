// The /sports/chess share card (og:image + twitter:image of that one page; owner, 2026-12-15). Every other
// page keeps the site-wide card in `app/opengraph-image.tsx`, and this file mirrors its frame: the same 1200x630
// night slab and gradients, the SEAZN SPORTS wordmark, cream type on lime, the lime line with the red ball. The
// board is plain divs: the default next/og face (Geist Regular, like the root card) has no chess glyphs, and a
// glyph the face lacks makes satori fetch one from a CDN, server-side, on a public route.
//
// A route handler with a fixed URL, not an `opengraph-image.tsx` file: that convention belongs to a segment and
// would reach every `[sport]` page. English only, like the root card (the picture carries no per-locale copy).
// Static: it reads nothing from the request, so it is rendered once at build time.
import { ImageResponse } from "next/og";
import { OG_SIZE } from "@/server/og/card";
import { siteConfig } from "@/lib/site-config";

export const dynamic = "force-static";

const NIGHT = "#150b36";
const NIGHT2 = "#1d1145";
const CREAM = "#f5f0e8";
const LIME = "#a3e635";
const LIVE = "#ef4444";
const SQUARE_LIGHT = "#efe7f9";
const SQUARE_DARK = "#5b34b8";

const FILES = 8;
const SQUARE = 42;
/** Two squares lit lime, the way a board shows the last move: e2 and e4 (rank 1 is the bottom row). */
const LIT = new Set(["4,1", "4,3"]);

const RANKS = Array.from({ length: FILES }, (_, i) => FILES - 1 - i);
const COLS = Array.from({ length: FILES }, (_, i) => i);

function Board() {
  return (
    <div
      style={{
        display: "flex",
        flexDirection: "column",
        width: SQUARE * FILES,
        height: SQUARE * FILES,
        borderRadius: 12,
        overflow: "hidden",
        boxShadow: "0 18px 50px rgba(0,0,0,0.45)",
        border: `4px solid ${LIME}`,
      }}
    >
      {RANKS.map((rank) => (
        <div key={rank} style={{ display: "flex" }}>
          {COLS.map((file) => {
            const dark = (file + rank) % 2 === 0;
            const lit = LIT.has(`${file},${rank}`);
            return (
              <div
                key={file}
                style={{
                  display: "flex",
                  width: SQUARE,
                  height: SQUARE,
                  background: lit ? LIME : dark ? SQUARE_DARK : SQUARE_LIGHT,
                }}
              />
            );
          })}
        </div>
      ))}
    </div>
  );
}

export function GET() {
  return new ImageResponse(
    (
      <div
        style={{
          width: "100%",
          height: "100%",
          display: "flex",
          flexDirection: "column",
          justifyContent: "space-between",
          padding: "56px 72px",
          color: CREAM,
          fontFamily: "sans-serif",
          backgroundColor: NIGHT,
          backgroundImage: `radial-gradient(720px 420px at 10% -10%, rgba(163,230,53,0.14), transparent 60%), radial-gradient(780px 460px at 90% -10%, rgba(124,58,237,0.30), transparent 62%), linear-gradient(180deg, ${NIGHT2}, ${NIGHT})`,
        }}
      >
        <div
          style={{
            display: "flex",
            alignItems: "center",
            gap: 14,
            fontSize: 30,
            fontWeight: 700,
            letterSpacing: 6,
          }}
        >
          <span style={{ display: "flex" }}>SEAZN</span>
          <span style={{ display: "flex", color: LIME }}>SPORTS</span>
        </div>

        <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between" }}>
          <div style={{ display: "flex", flexDirection: "column", width: 680 }}>
            <div style={{ display: "flex", fontSize: 60, fontWeight: 800, lineHeight: 1.06 }}>
              Chess tournaments,
            </div>
            <div style={{ display: "flex", fontSize: 60, fontWeight: 800, lineHeight: 1.06 }}>
              online or over the board
            </div>
            {/* the mark: lime line, red ball resting at its end */}
            <div style={{ display: "flex", alignItems: "flex-end", marginTop: 30 }}>
              <div style={{ display: "flex", width: 300, height: 10, borderRadius: 5, background: LIME }} />
              <div
                style={{
                  display: "flex",
                  width: 34,
                  height: 34,
                  borderRadius: 17,
                  background: LIVE,
                  marginLeft: -17,
                  marginBottom: 8,
                }}
              />
            </div>
            <div style={{ display: "flex", marginTop: 26, fontSize: 28, color: "rgba(245,240,232,0.78)" }}>
              Swiss pairings · live standings · results on a phone
            </div>
          </div>
          <Board />
        </div>

        <div style={{ display: "flex", fontSize: 26, color: "rgba(245,240,232,0.66)" }}>{siteConfig().host}</div>
      </div>
    ),
    OG_SIZE,
  );
}
