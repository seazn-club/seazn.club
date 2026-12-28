import { button, linkFallback, panel, paragraph, renderEmail } from "./compose";
import { escapeHtml } from "./shared";
import { t, type Dict, type TKey } from "@/lib/i18n";
import type { Locale } from "@/lib/i18n-constants";
import { formatPublicInstant } from "@/lib/public-date-locale";

/** What every mail about a ladder challenge names. The names are plain text, as this reader may see them. */
export interface LadderMailMatch {
  orgName: string;
  competitionName: string;
  divisionName: string;
  /** Who sent the challenge, and who received it. */
  challenger: string;
  opponent: string;
  /** The club's zone: every date in these mails is a day on its clock. */
  tz: string;
}

/** The result somebody reported, as the sport prints it: the challenger's side first. */
export interface LadderMailResult {
  reporter: string;
  headline: string | null;
  /** Null for a level match. */
  winner: string | null;
}

export type LadderChallengedArgs = LadderMailMatch & { replyDue: string };
export type LadderResultReportedArgs = LadderMailMatch & LadderMailResult & { changed: boolean; hours: number; countsAt: string };
export type LadderResultDisputedArgs = LadderMailMatch & LadderMailResult & { disputer: string; note: string | null };
/** `rival` is the other side from the reader. */
export type LadderDeadlineNearArgs = LadderMailMatch & { due: string } & ({ deadline: "reply" } | { deadline: "play"; rival: string });

type Vars = Record<string, string | number>;
type Rendered = { subject: string; html: string; text: string };

const DAY: Intl.DateTimeFormatOptions = { weekday: "long", day: "numeric", month: "long" };
const MOMENT: Intl.DateTimeFormatOptions = { ...DAY, hour: "2-digit", minute: "2-digit" };

/** One mail: its sentences, the match in a panel, one button. The sentences are the same in the two halves, escaped for the HTML one. */
function mail(
  dict: Dict,
  url: string,
  a: LadderMailMatch,
  m: { subject: string; preheader: string; title: string; sentences: [TKey, Vars][]; panel?: (string | null)[]; button: string; footer: string },
): Rendered {
  const escaped = (vars: Vars): Vars => Object.fromEntries(Object.entries(vars).map(([k, v]) => [k, typeof v === "string" ? escapeHtml(v) : v]));
  const pair = t(dict, "ladderMail.pair", { challenger: a.challenger, opponent: a.opponent });
  const facts = [`${a.competitionName} · ${a.divisionName}`, ...(m.panel ?? [])].filter((line) => line !== null).join("\n");
  return {
    subject: m.subject,
    html: renderEmail({
      subject: m.subject,
      preheader: m.preheader,
      mastheadTag: a.orgName,
      eyebrow: `${a.orgName} · ${a.divisionName}`,
      title: m.title,
      contentHtml:
        m.sentences.map(([key, vars]) => paragraph(t(dict, key, escaped(vars)))).join("") +
        panel(pair, facts) +
        button(m.button, url) +
        linkFallback(url, dict),
      footerNote: m.footer,
    }),
    text: [...m.sentences.map(([key, vars]) => t(dict, key, vars)), `${pair}\n${facts}`, `${m.button}: ${url}`].join("\n\n"),
  };
}

const playerFooter = (dict: Dict, a: LadderMailMatch) => t(dict, "ladderMail.footer", { division: a.divisionName });
const result = (dict: Dict, r: LadderMailResult) => [r.headline, r.winner === null ? null : t(dict, "ladderMail.winner", { name: r.winner })];

/** To the player challenged: who challenged them, the last day to accept, and what happens if they do not. */
export function ladderChallengedTemplate(args: LadderChallengedArgs & { url: string }, dict: Dict, locale: Locale): Rendered {
  const { challenger, divisionName: division } = args;
  const date = formatPublicInstant(locale, args.tz, args.replyDue, DAY)!;
  return mail(dict, args.url, args, {
    subject: t(dict, "ladderChallenged.subject", { challenger }),
    preheader: t(dict, "ladderChallenged.preheader", { date }),
    title: t(dict, "ladderChallenged.title"),
    sentences: [
      ["ladderChallenged.body", { challenger, division, date }],
      ["ladderMail.walkover", { challenger }],
    ],
    button: t(dict, "ladderMail.answer"),
    footer: playerFooter(dict, args),
  });
}

/** To the side that did not report it: the result, and when it counts without them. `changed`: it replaces one they may have read already. */
export function ladderResultReportedTemplate(args: LadderResultReportedArgs & { url: string }, dict: Dict, locale: Locale): Rendered {
  const { challenger, opponent, reporter, divisionName: division, hours, changed } = args;
  return mail(dict, args.url, args, {
    subject: t(dict, changed ? "ladderResultReported.changed.subject" : "ladderResultReported.subject", { challenger, opponent }),
    preheader: t(dict, changed ? "ladderResultReported.changed.preheader" : "ladderResultReported.preheader", { reporter }),
    title: t(dict, "ladderResultReported.title"),
    sentences: [
      [changed ? "ladderResultReported.changed.body" : "ladderResultReported.body", { reporter, division }],
      ["ladderResultReported.byItself", { hours, when: formatPublicInstant(locale, args.tz, args.countsAt, MOMENT)! }],
    ],
    panel: result(dict, args),
    button: t(dict, "ladderResultReported.button"),
    footer: playerFooter(dict, args),
  });
}

/** To the organiser: a result the two sides do not agree on. */
export function ladderResultDisputedTemplate(args: LadderResultDisputedArgs & { url: string }, dict: Dict): Rendered {
  const { challenger, opponent, reporter, disputer, note, divisionName: division } = args;
  return mail(dict, args.url, args, {
    subject: t(dict, "ladderResultDisputed.subject", { challenger, opponent }),
    preheader: t(dict, "ladderResultDisputed.preheader", { disputer }),
    title: t(dict, "ladderResultDisputed.title"),
    sentences: [
      ["ladderResultDisputed.body", { reporter, disputer, division }],
      ["ladderResultDisputed.decide", {}],
    ],
    panel: [...result(dict, args), note === null ? null : t(dict, "ladderResultDisputed.note", { note })],
    button: t(dict, "ladderResultDisputed.button"),
    footer: t(dict, "ladderResultDisputed.footer", { org: args.orgName }),
  });
}

/** The one reminder before a date: to the player challenged, before the reply is due; to either side, before the match must be played. */
export function ladderDeadlineNearTemplate(args: LadderDeadlineNearArgs & { url: string }, dict: Dict, locale: Locale): Rendered {
  const { challenger, divisionName: division } = args;
  const date = formatPublicInstant(locale, args.tz, args.due, DAY)!;
  const footer = playerFooter(dict, args);
  if (args.deadline === "reply") {
    return mail(dict, args.url, args, {
      subject: t(dict, "ladderDeadlineNear.reply.subject", { challenger }),
      preheader: t(dict, "ladderDeadlineNear.reply.preheader", { date }),
      title: t(dict, "ladderDeadlineNear.reply.title"),
      sentences: [
        ["ladderDeadlineNear.reply.body", { challenger, division, date }],
        ["ladderMail.walkover", { challenger }],
      ],
      button: t(dict, "ladderMail.answer"),
      footer,
    });
  }
  const { rival } = args;
  return mail(dict, args.url, args, {
    subject: t(dict, "ladderDeadlineNear.play.subject", { rival, date }),
    preheader: t(dict, "ladderDeadlineNear.play.preheader"),
    title: t(dict, "ladderDeadlineNear.play.title"),
    sentences: [["ladderDeadlineNear.play.body", { rival, division, date }]],
    button: t(dict, "ladderDeadlineNear.play.button"),
    footer,
  });
}
