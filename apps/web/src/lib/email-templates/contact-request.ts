import { panel, paragraph, renderEmail } from "./compose";
import { escapeHtml } from "./shared";
import { t, type Dict } from "@/lib/i18n";
import type { ContactTopic } from "@/lib/contact";

// The contact page's two mails (owner 2026-11-22).
//
//  - The message, to the contact inbox: everything the visitor typed, and who they are when signed in. Rendered in English (the
//    inbox's language, whatever the page's), queued with the sender's address as its Reply-To, so answering is replying.
//  - The acknowledgement, to the address the visitor typed, in the page's language. It carries NO text the visitor typed (not the
//    name, not the organisation, not the message): the form takes any address, so an ack that quoted the message would let a
//    stranger send their own words to someone else's inbox under our name. Fixed sentences and the topic's own label only.

/** Who the sender is, when they were signed in: the account (its id and its address) and, when one was active, the organisation
 *  (its id, name and the plan it resolves to). Resolved by the usecase from the SESSION, never from the form. */
export interface ContactSenderAccount {
  userId: string;
  email: string;
  org: { id: string; name: string; planKey: string } | null;
}

export interface ContactRequestEmailArgs {
  requestId: string;
  topic: ContactTopic;
  name: string;
  /** The address the visitor typed (the Reply-To); not the account's, which may differ. */
  email: string;
  orgName: string | null;
  message: string;
  account: ContactSenderAccount | null;
}

export interface ContactRequestAckArgs {
  topic: ContactTopic;
}

type Rendered = { subject: string; html: string; text: string };

const topicLabel = (dict: Dict, topic: ContactTopic): string => t(dict, `contactTopic.${topic}`);

/** The line that says who sent it: the account and its organisation and plan, the account alone, or "signed out". */
function senderLine(dict: Dict, account: ContactSenderAccount | null): string {
  if (account === null) return t(dict, "contactRequest.signedOut");
  if (account.org === null) return t(dict, "contactRequest.fromAccountNoOrg", { userId: account.userId, accountEmail: account.email });
  return t(dict, "contactRequest.fromAccount", {
    userId: account.userId,
    accountEmail: account.email,
    orgName: account.org.name,
    orgId: account.org.id,
    planKey: account.org.planKey,
  });
}

/** The message to the contact inbox. `dict` = the `emails` namespace in English. Every typed value is escaped by the blocks it
 *  goes into (`panel` escapes its title and body; `renderEmail` its subject and title), never placed in an HTML block raw. */
export function contactRequestTemplate(args: ContactRequestEmailArgs, dict: Dict): Rendered {
  const topic = topicLabel(dict, args.topic);
  const subject = t(dict, "contactRequest.subject", { topic, name: args.name });
  const details = [
    `${t(dict, "contactRequest.fieldTopic")}: ${topic}`,
    `${t(dict, "contactRequest.fieldName")}: ${args.name}`,
    `${t(dict, "contactRequest.fieldEmail")}: ${args.email}`,
    `${t(dict, "contactRequest.fieldOrg")}: ${args.orgName ?? t(dict, "contactRequest.orgNone")}`,
  ].join("\n");
  const sender = senderLine(dict, args.account);
  const footer = t(dict, "contactRequest.footer", { id: args.requestId });
  return {
    subject,
    html: renderEmail({
      subject,
      preheader: t(dict, "contactRequest.preheader", { email: args.email }),
      eyebrow: t(dict, "contactRequest.eyebrow"),
      title: topic,
      contentHtml:
        panel(t(dict, "contactRequest.fieldMessage"), args.message) +
        panel(t(dict, "contactRequest.detailsTitle"), details) +
        paragraph(escapeHtml(sender)),
      footerNote: footer,
    }),
    text: [subject, "", args.message, "", details, sender, "", footer].join("\n"),
  };
}

/** The acknowledgement to the sender. `dict` = the `emails` namespace in the page's language. */
export function contactRequestAckTemplate(args: ContactRequestAckArgs, dict: Dict): Rendered {
  const subject = t(dict, "contactRequestAck.subject");
  const body = t(dict, "contactRequestAck.body", { topic: topicLabel(dict, args.topic) });
  const footer = t(dict, "contactRequestAck.footer");
  return {
    subject,
    html: renderEmail({
      subject,
      preheader: t(dict, "contactRequestAck.preheader"),
      eyebrow: t(dict, "contactRequestAck.eyebrow"),
      title: t(dict, "contactRequestAck.title"),
      contentHtml: paragraph(escapeHtml(body)),
      footerNote: footer,
    }),
    text: [subject, "", body, "", footer].join("\n"),
  };
}
