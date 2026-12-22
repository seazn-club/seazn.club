import type { ReactNode } from "react";
import { Accent } from "@/components/marketing/product/parts";
import "./pilot.css";

/**
 * The parts of a pilot landing page (/<lang>/pilot/<sport>), in the order the page uses them: hero, the clip player (pilot-clips.tsx) in a
 * band, the deal, the steps. They sit inside the product pages' `.mkp` main and use its wrap, headline and button classes. All server
 * components, and all copy arrives already translated.
 */

export function PilotHero({
  eyebrow,
  title,
  lede,
  cta,
  watch,
  note,
  facts,
  children,
}: {
  eyebrow: string;
  /** Carries one lime phrase, marked `like *this*` (Accent). */
  title: string;
  lede: string;
  cta: ReactNode;
  watch: { href: string; label: string };
  note: ReactNode;
  facts: { big: string; small: string }[];
  /** The hero clip. */
  children: ReactNode;
}) {
  return (
    <section className="mkp-hero plt-hero" data-testid="pilot-hero">
      {/* NavScrollFlip (nav-scroll.tsx) keeps the nav in its night colours while this is on screen. */}
      <div id="mk-hero-sentinel" aria-hidden />
      <div className="mkp-wrap plt-hero-grid">
        <div className="plt-hero-text">
          <p className="plt-eyebrow">{eyebrow}</p>
          <h1 className="mkp-d mk-display">
            <Accent text={title} />
          </h1>
          <p className="mkp-lede">{lede}</p>
          <div className="mkp-btns">
            {cta}
            <a className="mkp-btn mkp-btn-g" href={watch.href}>
              {watch.label}
            </a>
          </div>
          {note ? <p className="plt-note">{note}</p> : null}
          <ul className="plt-facts">
            {facts.map((f) => (
              <li key={f.big}>
                <b>{f.big}</b>
                <span>{f.small}</span>
              </li>
            ))}
          </ul>
        </div>
        {children}
      </div>
    </section>
  );
}

/** A titled band of the page. `night` is the closing one: its text and its button are centred. */
export function PilotBand({
  id,
  tone = "plain",
  title,
  sub,
  children,
}: {
  id?: string;
  tone?: "plain" | "cream" | "wash" | "night";
  title: string;
  sub?: string;
  children: ReactNode;
}) {
  return (
    <section className={`plt-band plt-band-${tone}`} id={id}>
      <div className="mkp-wrap">
        <h2 className="mkp-d mk-display">{title}</h2>
        {sub ? <p className="plt-sub">{sub}</p> : null}
        {children}
      </div>
    </section>
  );
}

type DealSide = { title: string; items: { line: string; note: string }[] };

/** Both sides of the offer as one ticket, torn down the middle: what the organiser gets, and what we ask for it. */
export function PilotDeal({ get, ask }: { get: DealSide; ask: DealSide }) {
  return (
    <div className="plt-deal" data-testid="pilot-deal">
      <DealHalf className="plt-deal-get" side={get} />
      <DealHalf className="plt-deal-ask" side={ask} />
    </div>
  );
}

function DealHalf({ className, side }: { className: string; side: DealSide }) {
  return (
    <div className={className}>
      <h3 className="mkp-d mk-display">{side.title}</h3>
      <ul>
        {side.items.map((it) => (
          <li key={it.line}>
            <b>{it.line}</b>
            <span>{it.note}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}

export function PilotSteps({ steps }: { steps: { title: string; body: string }[] }) {
  return (
    <ol className="plt-steps" data-testid="pilot-steps">
      {steps.map((s) => (
        <li key={s.title}>
          <h3 className="mkp-d">{s.title}</h3>
          <p>{s.body}</p>
        </li>
      ))}
    </ol>
  );
}
