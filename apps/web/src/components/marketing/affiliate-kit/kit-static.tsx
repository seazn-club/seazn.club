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

/** The ticket's custom properties: the stub's width as the percentage the affiliate keeps (--ak-share, for the columns) and the same number
 *  bare (--ak-share-n, for the size an amount may be). Set inline so a change to the share redraws the ticket. */
export function shareStyle(percent: number): CSSProperties {
  return { "--ak-share": `${percent}%`, "--ak-share-n": percent } as CSSProperties;
}

/** A phone screen's declared shape, as the custom properties the stylesheet draws its box from (`.is-phone img`): the same width and height
 *  the markup carries as attributes. A box that waited for the file to say how big it is would be empty until a lazy image arrives. */
export function shotStyle(width: number, height: number): CSSProperties {
  return { "--ak-w": width, "--ak-h": height } as CSSProperties;
}

/** How many characters wide an amount is for the ticket's sizing: its longest word, since "from <amount>" may break after "from" but a
 *  number may not break at all. The ticket sizes the amount so that many characters fit the box (affiliate-kit.css, `.ak-tk-v`). */
export function fitChars(text: string): number {
  return Math.max(1, ...text.split(/\s+/).map((word) => [...word].length));
}
/** The inline custom property that carries `fitChars` to the stylesheet. */
export function fitStyle(text: string): CSSProperties {
  return { "--ak-chars": fitChars(text) } as CSSProperties;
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
        <span className="ak-tk-v" style={fitStyle(price)}>
          {price}
        </span>
        <span className="ak-tk-s">{priceNote}</span>
      </div>
      <div className={nil ? "ak-tk-stub is-nil" : "ak-tk-stub"}>
        <span className="ak-tk-k">{keepLabel}</span>
        <span className="ak-tk-v" style={fitStyle(keep)} data-testid={`${testId}-keep`}>
          {keep}
        </span>
        <span className="ak-tk-s">{keepNote}</span>
      </div>
    </li>
  );
}
