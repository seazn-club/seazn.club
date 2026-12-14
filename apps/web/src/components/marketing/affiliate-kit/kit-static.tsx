// Small server-rendered pieces of the affiliate kit page that more than one section uses.
import type { CSSProperties, ReactNode } from "react";

/** A dictionary string that marks one phrase bold the way the product pages mark an accent: `*like this*`. The translator chooses which
 *  words carry it; an odd number of asterisks cannot make the markup invalid, the last phrase is simply bold. */
export function Bold({ text }: { text: string }) {
  return (
    <>
      {text.split("*").map((part, i) => (i % 2 ? <b key={i}>{part}</b> : part))}
    </>
  );
}

/** The ticket's custom property: the stub's width, as the percentage the affiliate keeps. Set inline so a change to the share redraws it. */
export function shareStyle(percent: number): CSSProperties {
  return { "--ak-share": `${percent}%` } as CSSProperties;
}

/** One plan ticket in the rack: what a customer pays on the cream body, what the affiliate keeps on the lime stub. */
export function PlanTicket({
  testId,
  name,
  price,
  priceNote,
  keepLabel,
  keep,
  keepNote,
  nil = false,
  percent,
}: {
  testId: string;
  name: ReactNode;
  price: string;
  priceNote: string;
  keepLabel: string;
  keep: string;
  keepNote: string;
  /** The plan earns the affiliate nothing: the stub is grey instead of lime. */
  nil?: boolean;
  percent: number;
}) {
  return (
    <li className="ak-tk" style={shareStyle(percent)} data-testid={testId}>
      <div className="ak-tk-body">
        <span className="ak-tk-name">{name}</span>
        <span className="ak-tk-v">{price}</span>
        <span className="ak-tk-s">{priceNote}</span>
      </div>
      <div className={nil ? "ak-tk-stub is-nil" : "ak-tk-stub"}>
        <span className="ak-tk-k">{keepLabel}</span>
        <span className="ak-tk-v" data-testid={`${testId}-keep`}>
          {keep}
        </span>
        <span className="ak-tk-s">{keepNote}</span>
      </div>
    </li>
  );
}
