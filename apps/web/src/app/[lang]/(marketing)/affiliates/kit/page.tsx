import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { CurrencySwitcher } from "@/components/currency-switcher";
import { MarketingShell } from "@/components/marketing/marketing-shell";
import { AudiencePicker, AudiencePitch, KIT_WHO_ID, type PitchCopy } from "@/components/marketing/affiliate-kit/audience-picker";
import { ClipPlayer, type ClipCopy } from "@/components/marketing/affiliate-kit/clip-player";
import { EarningsCalculator } from "@/components/marketing/affiliate-kit/earnings-calculator";
import { CrossIcon, DownloadIcon } from "@/components/marketing/affiliate-kit/kit-icons";
import { KitProvider } from "@/components/marketing/affiliate-kit/kit-context";
import { Bold, PlanTicket, fitStyle, shareStyle, shotStyle } from "@/components/marketing/affiliate-kit/kit-static";
import { LinkBox } from "@/components/marketing/affiliate-kit/link-box";
import { PostsSection, type PostsCopy } from "@/components/marketing/affiliate-kit/posts-section";
import { ShareCards, type ShareCopy } from "@/components/marketing/affiliate-kit/share-cards";
import "@/components/marketing/affiliate-kit/affiliate-kit.css";
import { AFFILIATE_PORTAL_URL, AFFILIATE_TERMS } from "@/lib/affiliate-terms";
import { AUDIENCES, KIT_CLIPS, KIT_LOGOS, KIT_SCREENS, KIT_SHARE, buildAudiences, clipFiles, kitPrices, screenImage } from "@/lib/affiliate-kit";
import { commissionMinor } from "@/lib/affiliate-kit-math";
import { contactHref } from "@/lib/contact";
import { activeDiscounts } from "@/lib/discount-read";
import { PASS_SPAN, passSpanFor } from "@/lib/event-pass-dates";
import { formatMinor } from "@/lib/currency";
import { preferredCurrency } from "@/lib/currency-server";
import { getDictionary, t } from "@/lib/i18n";
import { hasLocale } from "@/lib/i18n-constants";
import { onSale } from "@/lib/on-sale";
import { MARKETING_SPAN_KEY } from "@/lib/pricing-cards";
import { marketingMeta } from "@/lib/seo-meta";
import { revshareEnabled } from "@/lib/revshare-shared";

// The affiliate kit: posts to copy, clips, screens, share images and the rules, for people recommending Seazn Club. Linked from
// /affiliates and 404s with it (NEXT_PUBLIC_REVSHARE_ENABLED=1), so stg and local never advertise a programme that is not live. Kept
// out of search results: it is a resource for affiliates, not a landing page.
//
// MONEY IS NEVER TYPED. Prices come from the pricing seed through lib/currency (the readers /pricing uses), in the viewer's currency, and show
// the Event Pass's sale price while a sale is on (`shownPrice`, the function every buyer screen draws a sale from; Pro stays at list, its sale
// being a first-payment discount), with a line that says so while a pass sale is on; the copy-paste posts quote the pass at its list price
// (`passListMinor`), because a pasted post outlives the sale;
// the share, the length and the payout terms from AFFILIATE_TERMS; the Event Pass is shown only while the on-sale registry sells it.
// The page reads the currency cookie, so it renders per request.
export const dynamic = "force-dynamic";

export async function generateMetadata({ params }: { params: Promise<{ lang: string }> }): Promise<Metadata> {
  const { lang } = await params;
  if (!hasLocale(lang) || !revshareEnabled()) return {};
  const d = await getDictionary(lang, "marketing");
  return {
    ...marketingMeta({
      lang,
      path: "/affiliates/kit",
      title: t(d, "affiliateKit.meta.title"),
      description: t(d, "affiliateKit.meta.description"),
    }),
    robots: { index: false, follow: true },
  };
}

const SCREEN_DOWNLOAD_KEY = "affiliateKit.media.downloadWebp";

export default async function AffiliateKitPage({ params }: { params: Promise<{ lang: string }> }) {
  const { lang } = await params;
  if (!hasLocale(lang) || !revshareEnabled()) notFound();
  const d = await getDictionary(lang, "marketing");

  // ---- the money: the pricing seed, in the viewer's currency ------------------------------------------------------------------------
  const currency = await preferredCurrency(null);
  // What a club pays: the Event Pass at its sale price while a sale is on (`shownPrice`, inside `kitPrices`), everything else at list. Pro's sale is
  // a first-payment discount, so Pro is never quoted from it (see `kitPrices`). Read once, and a read that fails is "no sale", as on /pricing: the
  // kit renders from the list prices rather than not at all.
  const discounts = await activeDiscounts().catch(() => null);
  const passSalePercent = discounts?.event_pass?.percent ?? null;
  const prices = kitPrices(currency, onSale("event_pass"), passSalePercent);
  // The fine-print line says the PASS price is a sale price, so it is drawn only while that is true: a pass sale is on AND the kit names the pass at all.
  // Pro's sale never moves a figure here, so it never earns the line.
  const passSaleNote = prices.passMinor !== null && passSalePercent !== null;
  const money = (minor: number) => formatMinor(minor, currency);
  const { percent, years } = AFFILIATE_TERMS;
  const proMonthly = money(prices.proMonthlyMinor);
  const keepMonthly = money(commissionMinor(prices.proMonthlyMinor, percent));
  const keepYearly = money(commissionMinor(prices.proAnnualMinor, percent));

  // ---- the copy ---------------------------------------------------------------------------------------------------------------------
  const token = t(d, "affiliateKit.token");
  // How long a pass runs from its first match, in this language's plural: the pricing page's own reading of the engine's window.
  const passWindow = passSpanFor(d, lang, PASS_SPAN.window, MARKETING_SPAN_KEY);
  // The copy-paste posts (and the pitch beside them) quote the pass at its LIST price: a post is pasted into an email and read after a sale has
  // ended, so it never carries the sale price the rack shows. Off sale the pass is named nowhere (null), as before.
  const kit = buildAudiences(d, { pro: proMonthly, pass: prices.passListMinor === null ? null : money(prices.passListMinor), window: passWindow, token });

  const chipLabels = Object.fromEntries(AUDIENCES.map((a) => [a, kit[a].title])) as Record<(typeof AUDIENCES)[number], string>;
  const pitches = Object.fromEntries(
    AUDIENCES.map((a): [string, PitchCopy] => [a, { title: kit[a].title, who: kit[a].who, points: kit[a].points, shot: kit[a].shot }]),
  ) as Record<(typeof AUDIENCES)[number], PitchCopy>;
  const posts = Object.fromEntries(
    AUDIENCES.map((a): [string, PostsCopy] => [a, { title: kit[a].title, ...kit[a].posts }]),
  ) as Record<(typeof AUDIENCES)[number], PostsCopy>;
  const shares = Object.fromEntries(
    AUDIENCES.map((a): [string, ShareCopy] => [a, { ...KIT_SHARE[a], alt: kit[a].share.alt, label: kit[a].share.label }]),
  ) as Record<(typeof AUDIENCES)[number], ShareCopy>;
  const clips: ClipCopy[] = KIT_CLIPS.map((c) => ({
    id: c.id,
    width: c.width,
    height: c.height,
    ...clipFiles(c.id),
    title: t(d, `affiliateKit.clip.${c.id}.title`),
    description: t(d, `affiliateKit.clip.${c.id}.desc`),
    alt: t(d, `affiliateKit.clip.${c.id}.alt`),
  }));

  const terms: { k: string; v: string }[] = [
    { k: "commission", v: t(d, "affiliateKit.offer.commission.v", AFFILIATE_TERMS) },
    { k: "years", v: t(d, "affiliateKit.offer.years.v", AFFILIATE_TERMS) },
    { k: "window", v: t(d, "affiliateKit.offer.window.v", AFFILIATE_TERMS) },
    { k: "clears", v: t(d, "affiliateKit.offer.clears.v", AFFILIATE_TERMS) },
    { k: "min", v: t(d, "affiliateKit.offer.min.v", AFFILIATE_TERMS) },
    { k: "method", v: t(d, "affiliateKit.offer.method.v", AFFILIATE_TERMS) },
  ];

  return (
    <MarketingShell lang={lang} hideBackButton>
      <div className="ak">
        <a className="ak-vh ak-skip" href={`#${KIT_WHO_ID}`}>
          {t(d, "affiliateKit.skip")}
        </a>
        <KitProvider>
          <main>
            {/* ══ 1. What Seazn is, and the ticket ═════════════════════════════════════════════════════════════════════ */}
            <section className="ak-hero" id="top">
              <div className="ak-wrap ak-hero-grid">
                <div className="ak-hero-copy">
                  <p className="ak-kicker">{t(d, "affiliateKit.hero.kicker")}</p>
                  <h1 className="ak-h1">{t(d, "affiliateKit.hero.h1", AFFILIATE_TERMS)}</h1>
                  <p className="ak-lede">{t(d, "affiliateKit.hero.lede")}</p>
                  <p className="ak-why">{t(d, "affiliateKit.hero.why")}</p>
                </div>

                {/* The ticket is drawn to scale: its lime stub is exactly the share (--ak-share). The text is the same facts in words. */}
                <figure className="ak-ticket" aria-labelledby="ak-tk-cap" data-testid="kit-ticket">
                  <div className="ak-tk" style={shareStyle(percent)}>
                    <div className="ak-tk-body">
                      <span className="ak-tk-k">{t(d, "affiliateKit.ticket.who")}</span>
                      <span className="ak-tk-v" style={fitStyle(proMonthly)} data-testid="kit-ticket-price">
                        {proMonthly}
                      </span>
                      <span className="ak-tk-s">{t(d, "affiliateKit.ticket.each")}</span>
                    </div>
                    <div className="ak-tk-stub">
                      <span className="ak-tk-k">{t(d, "affiliateKit.ticket.keep", AFFILIATE_TERMS)}</span>
                      <span className="ak-tk-v" style={fitStyle(keepMonthly)} data-testid="kit-ticket-keep">
                        {keepMonthly}
                      </span>
                      <span className="ak-tk-s">{t(d, "affiliateKit.ticket.stub", AFFILIATE_TERMS)}</span>
                    </div>
                  </div>
                  <figcaption id="ak-tk-cap" data-testid="kit-ticket-cap">
                    {t(d, "affiliateKit.ticket.cap", { percent, share: keepMonthly, price: proMonthly })}
                  </figcaption>
                </figure>

                <LinkBox
                  token={token}
                  portalUrl={AFFILIATE_PORTAL_URL}
                  labels={{
                    label: t(d, "affiliateKit.link.label"),
                    placeholder: t(d, "affiliateKit.link.placeholder"),
                    save: t(d, "affiliateKit.link.save"),
                    statusEmpty: t(d, "affiliateKit.link.statusEmpty"),
                    statusSet: t(d, "affiliateKit.link.statusSet"),
                    statusBad: t(d, "affiliateKit.link.statusBad"),
                    local: t(d, "affiliateKit.link.local"),
                    test: t(d, "affiliateKit.link.test"),
                    self: t(d, "affiliateKit.link.self"),
                    clear: t(d, "affiliateKit.link.clear"),
                    get: t(d, "affiliateKit.link.get"),
                  }}
                />
              </div>
            </section>

            {/* ══ 2. Who buys ════════════════════════════════════════════════════════════════════════════════════════ */}
            <section className="ak-band ak-band--warm" id={KIT_WHO_ID}>
              <div className="ak-wrap">
                <h2 className="ak-h2">{t(d, "affiliateKit.who.h2")}</h2>
                <p className="ak-sub">{t(d, "affiliateKit.who.sub")}</p>
                <AudiencePicker legend={t(d, "affiliateKit.who.legend")} chipLabels={chipLabels} liveLabel={t(d, "affiliateKit.who.live")} />
                <AudiencePitch pitches={pitches} />
              </div>
            </section>

            {/* ══ 3. The offer ═══════════════════════════════════════════════════════════════════════════════════════ */}
            <section className="ak-band ak-band--night" id="offer">
              <div className="ak-wrap">
                <h2 className="ak-h2">{t(d, "affiliateKit.offer.h2")}</h2>
                <p className="ak-sub">{t(d, "affiliateKit.offer.sub")}</p>

                <div className="ak-offer-grid">
                  <dl className="ak-terms" data-testid="kit-terms">
                    {terms.map((term) => (
                      <div key={term.k}>
                        <dt>{t(d, `affiliateKit.offer.${term.k}.k`)}</dt>
                        <dd>
                          <Bold text={term.v} />
                        </dd>
                      </div>
                    ))}
                  </dl>

                  <div className="ak-counts">
                    <h3 className="ak-h3">{t(d, "affiliateKit.counts.h3")}</h3>
                    {/* The earnings facts, in the owner's words, written once (affiliates.earn) and read by /affiliates too. */}
                    <p className="ak-counts-lead" data-testid="kit-earn">
                      {t(d, "affiliates.earn", AFFILIATE_TERMS)}
                    </p>
                    <ul>
                      <li className="no">
                        <CrossIcon />
                        <span>{t(d, "affiliateKit.counts.no.0")}</span>
                      </li>
                      <li className="no">
                        <CrossIcon />
                        <span data-testid="kit-earn-none">{t(d, "affiliates.earnNone")}</span>
                      </li>
                    </ul>
                  </div>
                </div>

                <h3 className="ak-h3 ak-prices-head">{t(d, "affiliateKit.prices.h3", { currency: currency.toUpperCase() })}</h3>
                <p className="ak-sub">{t(d, "affiliateKit.prices.sub")}</p>
                <div className="ak-prices-tools">
                  <CurrencySwitcher current={currency} label={t(d, "pricing.currency.label")} />
                </div>

                <ul className="ak-rack" data-testid="kit-rack">
                  <PlanTicket
                    testId="kit-rack-free"
                    name={t(d, "pricing.community.name")}
                    price={t(d, "pricing.community.price")}
                    priceNote={t(d, "pricing.community.note")}
                    keepLabel={t(d, "affiliateKit.rack.keep")}
                    keep={money(0)}
                    keepNote={t(d, "affiliateKit.rack.free.stub")}
                    nil
                    percent={percent}
                  />
                  {prices.passMinor !== null && (
                    <PlanTicket
                      testId="kit-rack-pass"
                      name={t(d, "pricing.pass.name")}
                      price={`${t(d, "pricing.pass.from")} ${money(prices.passMinor)}`}
                      priceNote={t(d, "affiliateKit.rack.pass.note", { upgrade: t(d, "pricing.pass.f1", { window: passWindow }) })}
                      keepLabel={t(d, "affiliateKit.rack.keep")}
                      keep={money(commissionMinor(prices.passMinor, percent))}
                      keepNote={t(d, "affiliateKit.rack.pass.stub")}
                      percent={percent}
                    />
                  )}
                  <PlanTicket
                    testId="kit-rack-monthly"
                    name={t(d, "affiliateKit.rack.monthly.name")}
                    price={proMonthly}
                    priceNote={t(d, "affiliateKit.rack.monthly.note")}
                    keepLabel={t(d, "affiliateKit.rack.keep")}
                    keep={keepMonthly}
                    keepNote={t(d, "affiliateKit.rack.stub.month")}
                    percent={percent}
                  />
                  <PlanTicket
                    testId="kit-rack-yearly"
                    name={t(d, "affiliateKit.rack.yearly.name")}
                    price={money(prices.proAnnualMinor)}
                    priceNote={t(d, "affiliateKit.rack.yearly.note", { perMonth: money(Math.round(prices.proAnnualMinor / 12)) })}
                    keepLabel={t(d, "affiliateKit.rack.keep")}
                    keep={keepYearly}
                    keepNote={t(d, "affiliateKit.rack.stub.year")}
                    percent={percent}
                  />
                </ul>
                {passSaleNote && (
                  <p className="ak-note" data-testid="kit-sale-note">
                    {t(d, "affiliateKit.prices.saleNote")}
                  </p>
                )}
                <p className="ak-note">
                  {t(d, "affiliateKit.offer.note")} <a href={`/${lang}/pricing`}>{t(d, "affiliateKit.offer.note.link")}</a>
                </p>

                <EarningsCalculator
                  currency={currency}
                  proMonthlyMinor={prices.proMonthlyMinor}
                  proAnnualMinor={prices.proAnnualMinor}
                  percent={percent}
                  years={years}
                  labels={{
                    title: t(d, "affiliateKit.calc.title"),
                    clubs: t(d, "affiliateKit.calc.clubs"),
                    pay: t(d, "affiliateKit.calc.pay"),
                    monthly: t(d, "affiliateKit.calc.monthly"),
                    yearly: t(d, "affiliateKit.calc.yearly"),
                    perMonth: t(d, "affiliateKit.calc.perMonth"),
                    perYear: t(d, "affiliateKit.calc.perYear"),
                    across: t(d, "affiliateKit.calc.across"),
                    clubOne: t(d, "affiliateKit.calc.club.one"),
                    clubOther: t(d, "affiliateKit.calc.club.other"),
                    sumMonth: t(d, "affiliateKit.calc.sumMonth"),
                    sumYear: t(d, "affiliateKit.calc.sumYear"),
                    fine: t(d, "affiliateKit.calc.fine"),
                  }}
                />
              </div>
            </section>

            {/* ══ 4. Posts ═══════════════════════════════════════════════════════════════════════════════════════════ */}
            <section className="ak-band ak-band--wash" id="posts">
              <div className="ak-wrap">
                <PostsSection
                  audiences={posts}
                  token={token}
                  lang={lang}
                  labels={{
                    heading: t(d, "affiliateKit.posts.h2"),
                    writtenFor: t(d, "affiliateKit.posts.for"),
                    change: t(d, "affiliateKit.posts.change"),
                    linkSet: t(d, "affiliateKit.posts.linkSet"),
                    linkEmpty: t(d, "affiliateKit.posts.linkEmpty"),
                    setLink: t(d, "affiliateKit.posts.setLink"),
                    blanks: t(d, "affiliateKit.posts.blanks"),
                    titles: {
                      social: t(d, "affiliateKit.posts.title.social"),
                      email: t(d, "affiliateKit.posts.title.email"),
                      blog: t(d, "affiliateKit.posts.title.blog"),
                    },
                    copyButtons: {
                      social: t(d, "affiliateKit.posts.copy.social"),
                      email: t(d, "affiliateKit.posts.copy.email"),
                      blog: t(d, "affiliateKit.posts.copy.blog"),
                    },
                    subject: t(d, "affiliateKit.posts.subject"),
                    mailto: t(d, "affiliateKit.posts.mailto"),
                    mailtoNeedsLink: t(d, "affiliateKit.posts.mailtoNeedsLink"),
                    copied: t(d, "affiliateKit.posts.copied"),
                    liveCopied: t(d, "affiliateKit.posts.liveCopied"),
                    hintWithLink: t(d, "affiliateKit.posts.hintWithLink"),
                    hintNoLink: t(d, "affiliateKit.posts.hintNoLink"),
                    hintFill: t(d, "affiliateKit.posts.hintFill"),
                    hintFailed: t(d, "affiliateKit.posts.hintFailed"),
                  }}
                />
                <aside className="ak-disclose">
                  <div>
                    <h3 className="ak-h3">{t(d, "affiliateKit.disclose.h3")}</h3>
                    <p>{t(d, "affiliateKit.disclose.body")}</p>
                  </div>
                </aside>
              </div>
            </section>

            {/* ══ 5. Clips ═══════════════════════════════════════════════════════════════════════════════════════════ */}
            <section className="ak-band ak-band--night2" id="clips">
              <div className="ak-wrap">
                <h2 className="ak-h2">{t(d, "affiliateKit.clips.h2")}</h2>
                <p className="ak-sub">{t(d, "affiliateKit.clips.sub")}</p>
                <ClipPlayer
                  clips={clips}
                  labels={{
                    still: t(d, "affiliateKit.clips.still"),
                    clip: t(d, "affiliateKit.clips.clip"),
                    pause: t(d, "affiliateKit.clips.pause"),
                    play: t(d, "affiliateKit.clips.play"),
                    download: t(d, "affiliateKit.clips.download"),
                  }}
                />
              </div>
            </section>

            {/* ══ 6. Screens, logo, share images ═════════════════════════════════════════════════════════════════════ */}
            <section className="ak-band ak-band--warm" id="media">
              <div className="ak-wrap">
                <h2 className="ak-h2">{t(d, "affiliateKit.media.h2")}</h2>
                <p className="ak-sub">{t(d, "affiliateKit.media.sub")}</p>

                <div className="ak-shots">
                  {KIT_SCREENS.map((s) => {
                    const img = screenImage(s.id);
                    return (
                      <figure className={img.phone ? "ak-card is-phone" : "ak-card"} key={s.id}>
                        {/* eslint-disable-next-line @next/next/no-img-element -- fixed, pre-sized product captures, downloaded as they are */}
                        <img src={img.src} width={img.width} height={img.height} style={img.phone ? shotStyle(img.width, img.height) : undefined} loading="lazy" decoding="async" alt={t(d, `affiliateKit.media.${s.id}.alt`)} />
                        <figcaption>{t(d, `affiliateKit.media.${s.id}.cap`)}</figcaption>
                        <a className="ak-dl" href={img.src} download>
                          <DownloadIcon />
                          {t(d, SCREEN_DOWNLOAD_KEY)}
                        </a>
                      </figure>
                    );
                  })}
                </div>

                <h3 className="ak-h3 ak-media-head">{t(d, "affiliateKit.logo.h3")}</h3>
                <div className="ak-logos">
                  {(["light", "dark"] as const).map((tone) => (
                    <div className="ak-logo-card" key={tone}>
                      <div className={tone === "dark" ? "ak-logo-swatch is-dark" : "ak-logo-swatch"}>
                        {/* eslint-disable-next-line @next/next/no-img-element -- a fixed transparent PNG, downloaded as it is */}
                        <img src={KIT_LOGOS[tone].src} width={KIT_LOGOS[tone].width} height={KIT_LOGOS[tone].height} loading="lazy" decoding="async" alt={t(d, `affiliateKit.logo.${tone}.alt`)} />
                      </div>
                      <p>{t(d, `affiliateKit.logo.${tone}.cap`)}</p>
                      <a className="ak-dl" href={KIT_LOGOS[tone].src} download>
                        <DownloadIcon />
                        {t(d, "affiliateKit.media.downloadPng")}
                      </a>
                    </div>
                  ))}
                </div>

                <h3 className="ak-h3 ak-media-head">{t(d, "affiliateKit.share.h3")}</h3>
                <p className="ak-sub">{t(d, "affiliateKit.share.sub")}</p>
                <ShareCards cards={shares} matchLabel={t(d, "affiliateKit.share.match")} downloadLabel={t(d, "affiliateKit.media.downloadPng")} />
              </div>
            </section>

            {/* ══ 7. Rules ═══════════════════════════════════════════════════════════════════════════════════════════ */}
            <section className="ak-band ak-band--cream" id="rules">
              <div className="ak-wrap">
                <div className="ak-rules-head">
                  <span className="ak-redcard" aria-hidden="true" />
                  <h2 className="ak-h2">{t(d, "affiliateKit.rules.h2")}</h2>
                </div>
                <ul className="ak-rules">
                  {[0, 1, 2, 3, 4, 5].map((i) => (
                    <li key={i}>
                      <CrossIcon />
                      <span>
                        <Bold text={t(d, `affiliateKit.rules.${i}`)} />
                      </span>
                    </li>
                  ))}
                </ul>
              </div>
            </section>

            {/* ══ 8. Join ════════════════════════════════════════════════════════════════════════════════════════════ */}
            <section className="ak-band ak-band--night ak-join" id="join">
              <div className="ak-wrap ak-join-in">
                <div>
                  <h2 className="ak-h2">{t(d, "affiliateKit.join.h2")}</h2>
                  <p className="ak-sub">{t(d, "affiliateKit.join.sub")}</p>
                  <p style={{ marginTop: 22 }}>
                    <a className="ak-btn ak-btn-lime" href={AFFILIATE_PORTAL_URL} target="_blank" rel="noopener noreferrer" data-testid="kit-join">
                      {t(d, "affiliateKit.join.button")}
                    </a>
                  </p>
                  <p className="ak-join-url" style={{ marginTop: 10 }}>
                    {t(d, "affiliateKit.join.opens", { host: new URL(AFFILIATE_PORTAL_URL).host })}
                  </p>
                  <p className="ak-join-q">
                    {t(d, "affiliateKit.join.q")}{" "}
                    <a href={contactHref("other")} target="_blank" rel="noopener noreferrer" data-testid="kit-contact">
                      {t(d, "affiliateKit.join.q.link")}
                    </a>
                  </p>
                </div>
                <ol>
                  {[0, 1, 2, 3].map((i) => (
                    <li key={i}>
                      <span>{t(d, `affiliateKit.join.step.${i}`)}</span>
                    </li>
                  ))}
                </ol>
              </div>
            </section>
          </main>

          <footer className="ak-foot">
            <div className="ak-wrap">
              <ul>
                <li>
                  {t(d, "affiliateKit.foot.0")} <a href={`/${lang}/pricing`}>{t(d, "affiliateKit.foot.pricing")}</a>
                  {" · "}
                  <a href={`/${lang}/affiliates`}>{t(d, "affiliateKit.foot.terms")}</a>
                </li>
                <li>{t(d, "affiliateKit.foot.1")}</li>
              </ul>
            </div>
          </footer>
        </KitProvider>
      </div>
    </MarketingShell>
  );
}
