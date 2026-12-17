"use client";

// The contact page's island (owner 2026-11-22; layout: the approved mock's Option B). Four topic
// cards, then the form for the chosen one: beside the cards from `md`, below them on a phone. No topic chosen = no form (a
// `?topic=` link arrives with its card already chosen and the form already open). States: idle, a field error under the field,
// sending (the button disabled), sent (a card in the form's place), and one error banner for any refusal, typed values kept.
//
// The request is validated by the SAME schema the route parses (lib/contact.ts), so the form refuses exactly what the server
// would; the bot check's token rides the request header (`withTurnstile`).
import { useEffect, useRef, useState, type FormEvent } from "react";
import { useT } from "@/components/i18n/dict-provider";
import { TurnstileWidget, useTurnstile } from "@/components/turnstile-widget";
import { api } from "@/lib/client";
import {
  CONTACT_EMAIL,
  CONTACT_MESSAGE_MAX,
  CONTACT_NAME_MAX,
  CONTACT_ORG_MAX,
  CONTACT_EMAIL_MAX,
  CONTACT_TOPICS,
  contactRequestSchema,
  withoutControlChars,
  type ContactTopic,
} from "@/lib/contact";
import type { Locale } from "@/lib/i18n-constants";
import { withTurnstile } from "@/lib/turnstile-client";

export interface ContactPrefill {
  name: string;
  email: string;
  orgName: string;
}

export interface ContactFormProps {
  /** The card chosen on arrival (a valid `?topic=`), or none. */
  initialTopic: ContactTopic | null;
  /** The signed-in account's details, or null signed out. */
  prefill: ContactPrefill | null;
  /** The page's language: the acknowledgement mail is sent in it. */
  lang: Locale;
}

type Field = "name" | "email" | "message";
type Phase = "idle" | "sending" | "sent" | "error";

const FIELD_ERROR_KEY: Record<Field, string> = {
  name: "contact.error.name",
  email: "contact.error.email",
  message: "contact.error.message",
};

export function ContactForm({ initialTopic, prefill, lang }: ContactFormProps) {
  const t = useT();
  const turnstile = useTurnstile("contact");
  const [topic, setTopic] = useState<ContactTopic | null>(initialTopic);
  const [name, setName] = useState(prefill?.name ?? "");
  const [email, setEmail] = useState(prefill?.email ?? "");
  const [orgName, setOrgName] = useState(prefill?.orgName ?? "");
  const [message, setMessage] = useState("");
  const [errors, setErrors] = useState<Partial<Record<Field, true>>>({});
  const [phase, setPhase] = useState<Phase>("idle");
  const [sentTo, setSentTo] = useState("");
  // A second press while the first is in flight sends nothing (state is read through a closure a fast double tap can beat).
  const inFlight = useRef(false);
  // The thank-you replaces a long form: on a phone the page is still scrolled to where the button was, so the card's heading would
  // sit above the fold. Focus moves to the card, which scrolls it into view and reads it out.
  const successRef = useRef<HTMLElement>(null);
  useEffect(() => {
    if (phase === "sent") successRef.current?.focus();
  }, [phase]);
  // A card press moves the visitor to the form. On a phone the form is stacked BELOW the four cards, so a press would otherwise
  // change nothing on screen: the form's start is scrolled into view when its top edge is off screen (from md it sits beside the
  // cards, on screen, and the page stays still), and the first field takes focus. A page opened on ?topic= moves nothing: focus is
  // the visitor's to move, and `presses` is 0 until they press.
  const formRef = useRef<HTMLFormElement>(null);
  const nameRef = useRef<HTMLInputElement>(null);
  const [presses, setPresses] = useState(0);
  useEffect(() => {
    if (presses === 0) return;
    const form = formRef.current;
    if (!form) return;
    const { top } = form.getBoundingClientRect();
    const offScreen = top < 0 || top >= window.innerHeight;
    if (offScreen) form.scrollIntoView({ block: "start" });
    nameRef.current?.focus({ preventScroll: offScreen });
  }, [presses]);

  function choose(next: ContactTopic) {
    setTopic(next);
    setPresses((n) => n + 1);
    // A card pressed after a sent message starts a new one.
    if (phase === "sent") {
      setMessage("");
      setPhase("idle");
    } else if (phase === "error") setPhase("idle"); // the refusal was about the last send
  }

  async function send(e?: FormEvent) {
    e?.preventDefault();
    if (topic === null || inFlight.current) return;
    // A pasted control character is taken out first: the schema refuses one, and the organisation has no error line to say so.
    const parsed = contactRequestSchema.safeParse({
      topic,
      name: withoutControlChars(name),
      email: withoutControlChars(email),
      orgName: withoutControlChars(orgName),
      message: withoutControlChars(message, { lines: true }),
      locale: lang,
    });
    if (!parsed.success) {
      const next: Partial<Record<Field, true>> = {};
      for (const issue of parsed.error.issues) {
        const field = issue.path[0];
        if (field === "name" || field === "email" || field === "message") next[field] = true;
      }
      setErrors(next);
      return;
    }
    setErrors({});
    inFlight.current = true;
    setPhase("sending");
    try {
      await withTurnstile(turnstile, (headers) => api("/api/contact", { method: "POST", json: parsed.data, headers }));
      setSentTo(parsed.data.email);
      setPhase("sent");
    } catch {
      // One sentence for every refusal (the limits' 429, the bot check's 403, a fault): the typed values stay.
      setPhase("error");
    } finally {
      inFlight.current = false;
    }
  }

  const sending = phase === "sending";
  const fieldError = (field: Field) =>
    errors[field] ? (
      <p id={`contact-${field}-error`} className="mt-1 text-sm text-red-700" data-testid={`contact-${field}-error`}>
        {t(FIELD_ERROR_KEY[field])}
      </p>
    ) : null;
  const describedBy = (field: Field, extra?: string) =>
    [errors[field] ? `contact-${field}-error` : null, extra ?? null].filter(Boolean).join(" ") || undefined;
  // ONE line, in one place at a time: under the cards while no topic is picked (there is no form yet, and on a phone the cards are
  // all there is), beside Send once one is.
  const preferEmail = (className: string) => (
    <p className={className} data-testid="contact-prefer-email">
      {t("contact.preferEmail")}{" "}
      <a href={`mailto:${CONTACT_EMAIL}`} className="font-medium text-purple-700 underline underline-offset-2" data-testid="contact-mailto">
        {CONTACT_EMAIL}
      </a>
    </p>
  );

  return (
    <div className="mt-8 grid min-w-0 gap-6 md:grid-cols-[minmax(0,5fr)_minmax(0,7fr)] md:items-start md:gap-8">
      <section aria-labelledby="contact-topics-heading" className="min-w-0">
        <h2 id="contact-topics-heading" className="text-lg font-semibold text-purple-950">
          {t("contact.topicsHeading")}
        </h2>
        <ul className="mt-3 grid gap-3" data-testid="contact-topics">
          {CONTACT_TOPICS.map((key) => {
            const chosen = topic === key;
            return (
              <li key={key} className="min-w-0">
                <button
                  type="button"
                  aria-pressed={chosen}
                  data-testid={`contact-topic-${key}`}
                  onClick={() => choose(key)}
                  className={`flex w-full min-w-0 items-start gap-3 rounded-xl border bg-white px-4 py-3 text-left transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-purple-400 ${
                    chosen ? "border-purple-600 ring-2 ring-purple-200" : "border-purple-100 hover:border-purple-300"
                  }`}
                >
                  <span
                    aria-hidden
                    className={`mt-1 size-3.5 shrink-0 rounded-full border-2 ${chosen ? "border-purple-600 bg-purple-600" : "border-purple-300 bg-white"}`}
                  />
                  <span className="min-w-0">
                    <span className="block font-semibold text-slate-900">{t(`contact.topic.${key}.label`)}</span>
                    <span className="mt-0.5 block text-sm text-slate-600">{t(`contact.topic.${key}.expect`)}</span>
                  </span>
                </button>
              </li>
            );
          })}
        </ul>
        {topic === null ? preferEmail("mt-4 text-sm text-slate-600") : null}
      </section>

      {phase === "sent" ? (
        <section
          ref={successRef}
          tabIndex={-1}
          className="card min-w-0 scroll-mt-24 p-6 focus:outline-none"
          role="status"
          data-testid="contact-success"
          aria-labelledby="contact-success-heading"
        >
          <h2 id="contact-success-heading" className="text-xl font-semibold text-purple-950">
            {t("contact.success.title")}
          </h2>
          {/* A space between the two, so the card's text reads as the brief's one sentence (copy, selection, a text match). */}{" "}
          <p className="mt-2 break-words text-slate-700">{t("contact.success.reply", { email: sentTo })}</p>
          <a href={`/${lang}`} className="btn btn-ghost mt-5">
            {t("contact.success.back")}
          </a>
        </section>
      ) : topic === null ? (
        <p className="hidden min-w-0 rounded-xl border border-dashed border-purple-200 px-6 py-10 text-center text-slate-500 md:block" data-testid="contact-pick-topic">
          {t("contact.pickTopic")}
        </p>
      ) : (
        <form
          ref={formRef}
          noValidate
          onSubmit={send}
          className="card min-w-0 scroll-mt-24 p-5 sm:p-6"
          data-testid="contact-form"
          aria-labelledby="contact-form-heading"
        >
          <h2 id="contact-form-heading" className="flex min-w-0 items-center gap-2 text-lg font-semibold text-purple-950">
            <span aria-hidden className="size-2.5 shrink-0 rounded-full bg-purple-600" />
            <span className="min-w-0">{t("contact.formHeading", { topic: t(`contact.topic.${topic}.label`) })}</span>
          </h2>
          {prefill ? (
            <p className="mt-1 text-sm text-slate-600" data-testid="contact-signed-in">
              {t("contact.signedIn")}
            </p>
          ) : null}

          <div className="mt-4 grid gap-4 sm:grid-cols-2">
            <div className="min-w-0">
              <label htmlFor="contact-name" className="label">{t("contact.field.name")}</label>
              <input
                ref={nameRef}
                id="contact-name"
                name="name"
                className="input"
                autoComplete="name"
                maxLength={CONTACT_NAME_MAX}
                placeholder={t("contact.field.namePlaceholder")}
                value={name}
                aria-invalid={errors.name ? true : undefined}
                aria-describedby={describedBy("name")}
                onChange={(e) => setName(e.target.value)}
              />
              {fieldError("name")}
            </div>
            <div className="min-w-0">
              <label htmlFor="contact-email" className="label">{t("contact.field.email")}</label>
              <input
                id="contact-email"
                name="email"
                type="email"
                className="input"
                autoComplete="email"
                maxLength={CONTACT_EMAIL_MAX}
                placeholder={t("contact.field.emailPlaceholder")}
                value={email}
                aria-invalid={errors.email ? true : undefined}
                aria-describedby={describedBy("email")}
                onChange={(e) => setEmail(e.target.value)}
              />
              {fieldError("email")}
            </div>
          </div>

          <div className="mt-4 min-w-0">
            <label htmlFor="contact-org" className="label">{t("contact.field.org")}</label>
            <input
              id="contact-org"
              name="organisation"
              className="input"
              autoComplete="organization"
              maxLength={CONTACT_ORG_MAX}
              placeholder={t("contact.field.orgPlaceholder")}
              value={orgName}
              onChange={(e) => setOrgName(e.target.value)}
            />
          </div>

          <div className="mt-4 min-w-0">
            <label htmlFor="contact-message" className="label">{t("contact.field.message")}</label>
            <textarea
              id="contact-message"
              name="message"
              className="textarea min-h-36"
              rows={6}
              maxLength={CONTACT_MESSAGE_MAX}
              placeholder={t("contact.field.messagePlaceholder")}
              value={message}
              aria-invalid={errors.message ? true : undefined}
              aria-describedby={describedBy("message", topic === "more-orgs" ? "contact-message-helper" : undefined)}
              onChange={(e) => setMessage(e.target.value)}
            />
            {fieldError("message")}
            {topic === "more-orgs" ? (
              <p id="contact-message-helper" className="mt-1 text-sm text-slate-600" data-testid="contact-more-orgs-helper">
                {t("contact.topic.more-orgs.helper")}
              </p>
            ) : null}
          </div>

          <TurnstileWidget controller={turnstile} className="mt-4" />

          {/* Beside the button, not at the top of the form: on a 568px phone the visitor is at Send, and a banner above the fold
              would read as nothing happening. */}
          {phase === "error" ? (
            <p role="alert" className="mt-4 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700" data-testid="contact-error">
              {t("contact.sendError", { supportEmail: CONTACT_EMAIL })}
            </p>
          ) : null}

          <div className="mt-5 flex flex-wrap items-center gap-x-4 gap-y-2">
            <button type="submit" className="btn btn-primary px-5" disabled={sending} data-testid="contact-send">
              {sending ? t("contact.sending") : t("contact.send")}
            </button>
            {preferEmail("text-sm text-slate-600")}
          </div>
        </form>
      )}
    </div>
  );
}
