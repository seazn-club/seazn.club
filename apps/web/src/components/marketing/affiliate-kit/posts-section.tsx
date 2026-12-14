"use client";

// The three copy-ready posts (a social post, an email and a blog paragraph) for the chosen audience. The pasted referral link fills
// the link token in each; any [BRACKET] blank is left for the affiliate, and the Copy buttons say which ones. Copying announces itself
// to screen readers (a polite live region) as well as on the button, and nothing here is sent anywhere.
//
// `ph-no-capture` (PostHog, see link-box.tsx): the link line, every post and the mail anchor carry the affiliate's pasted link as text or
// as an href, so autocapture and session replay are blocked from each of them.
import { useEffect, useMemo, useRef, useState } from "react";
import type { Audience } from "@/lib/affiliate-kit-audience";
import { blanksIn, emailClipboardText, fillLink, mailtoHref } from "@/lib/affiliate-kit-posts";
import { interpolate } from "@/lib/i18n-runtime";
import { CopyIcon } from "./kit-icons";
import { useKit } from "./kit-context";
import { KIT_LINK_INPUT_ID } from "./link-box";
import { KIT_WHO_ID } from "./audience-picker";

type Kind = "social" | "email" | "blog";
const KINDS: readonly Kind[] = ["social", "email", "blog"];

export interface PostsCopy {
  title: string;
  social: string;
  email: { subject: string; text: string };
  blog: string;
}

export interface PostsLabels {
  heading: string;
  writtenFor: string;
  change: string;
  /** Holds `{link}`. */
  linkSet: string;
  /** Holds `{token}`. */
  linkEmpty: string;
  setLink: string;
  blanks: string;
  titles: Record<Kind, string>;
  copyButtons: Record<Kind, string>;
  subject: string;
  mailto: string;
  mailtoNeedsLink: string;
  copied: string;
  liveCopied: string;
  hintWithLink: string;
  /** Holds `{token}`. */
  hintNoLink: string;
  /** Holds `{blanks}`. */
  hintFill: string;
  hintFailed: string;
}

/** How long the "Copied" state stays on a button before it reads "Copy" again. */
const COPIED_MS = 2200;

function legacyCopy(text: string): void {
  const area = document.createElement("textarea");
  area.value = text;
  area.setAttribute("readonly", "");
  Object.assign(area.style, { position: "fixed", top: "0", left: "0", opacity: "0" });
  document.body.appendChild(area);
  area.select();
  area.setSelectionRange(0, text.length);
  let ok = false;
  try {
    ok = document.execCommand("copy");
  } catch {
    ok = false;
  }
  document.body.removeChild(area);
  if (!ok) throw new Error("copy failed");
}

/** The clipboard API where the page is allowed to use it, the old select-and-copy path where it is not. Rejects when neither works. */
async function copyText(text: string): Promise<void> {
  if (typeof navigator !== "undefined" && navigator.clipboard && window.isSecureContext) {
    try {
      await navigator.clipboard.writeText(text);
      return;
    } catch {
      /* fall through to the select-and-copy path */
    }
  }
  legacyCopy(text);
}

const EMPTY_HINTS: Record<Kind, string> = { social: "", email: "", blog: "" };
const EMPTY_DONE: Record<Kind, boolean> = { social: false, email: false, blog: false };

/** What the three buttons last said, and for which link and audience: a new link or audience changes every post, so it expires. */
interface CopyState {
  key: string;
  done: Record<Kind, boolean>;
  hints: Record<Kind, string>;
}

export function PostsSection({
  audiences,
  labels,
  token,
  lang,
}: {
  audiences: Record<Audience, PostsCopy>;
  labels: PostsLabels;
  token: string;
  lang: string;
}) {
  const { link, audience } = useKit();
  const posts = audiences[audience];
  const key = `${audience}\n${link}`;
  const [copy, setCopy] = useState<CopyState>({ key, done: EMPTY_DONE, hints: EMPTY_HINTS });
  // What a button said about the last copy holds only for the link and audience it was made with.
  const { done, hints } = copy.key === key ? copy : { done: EMPTY_DONE, hints: EMPTY_HINTS };
  const [live, setLive] = useState("");
  const timers = useRef<number[]>([]);
  useEffect(() => () => timers.current.forEach((id) => window.clearTimeout(id)), []);

  const patch = (change: (current: CopyState) => Partial<CopyState>) =>
    setCopy((prev) => {
      const current = prev.key === key ? prev : { key, done: EMPTY_DONE, hints: EMPTY_HINTS };
      return { ...current, ...change(current), key };
    });

  // Each post as the affiliate sees and copies it: the link token filled once a link is saved.
  const shown = useMemo(
    () => ({
      social: fillLink(posts.social, token, link),
      email: fillLink(posts.email.text, token, link),
      blog: fillLink(posts.blog, token, link),
    }),
    [posts, token, link],
  );
  // The blanks come from the template, so a pasted link that happens to hold brackets is never reported as one.
  const templates: Record<Kind, string> = { social: posts.social, email: posts.email.text, blog: posts.blog };

  const later = (fn: () => void, ms: number) => {
    timers.current.push(window.setTimeout(fn, ms));
  };

  const onCopy = async (kind: Kind) => {
    const text = kind === "email" ? emailClipboardText(labels.subject, posts.email.subject, shown.email) : shown[kind];
    try {
      await copyText(text);
    } catch {
      patch((c) => ({ hints: { ...c.hints, [kind]: labels.hintFailed } }));
      // Leave the text selected so the affiliate can copy it by hand.
      const node = document.getElementById(`ak-post-${kind}`);
      const selection = window.getSelection();
      if (node && selection) {
        const range = document.createRange();
        range.selectNodeContents(node);
        selection.removeAllRanges();
        selection.addRange(range);
      }
      return;
    }
    const blanks = blanksIn(templates[kind], token);
    const filled = blanks.length
      ? ` ${interpolate(labels.hintFill, { blanks: new Intl.ListFormat(lang, { style: "long", type: "conjunction" }).format(blanks) })}`
      : "";
    const head = link ? labels.hintWithLink : interpolate(labels.hintNoLink, { token });
    patch((c) => ({ done: { ...c.done, [kind]: true }, hints: { ...c.hints, [kind]: `${head}${filled}` } }));
    // Clear first, so a second copy announces again.
    setLive("");
    later(() => setLive(labels.liveCopied), 30);
    later(() => patch((c) => ({ done: { ...c.done, [kind]: false } })), COPIED_MS);
  };

  const goToLink = () => {
    const input = document.getElementById(KIT_LINK_INPUT_ID);
    if (!input) return;
    input.scrollIntoView({ block: "center" });
    input.focus({ preventScroll: true });
  };
  const goToChips = () => {
    const band = document.getElementById(KIT_WHO_ID);
    band?.scrollIntoView({ block: "start" });
    const chosen = document.querySelector<HTMLInputElement>('input[name="ak-audience"]:checked');
    later(() => chosen?.focus({ preventScroll: true }), 250);
  };

  const mailto = link ? mailtoHref(posts.email.subject, shown.email) : "#posts";

  return (
    <>
      <div className="ak-posts-head">
        <h2 className="ak-h2">{labels.heading}</h2>
        <p className="ak-for">
          {labels.writtenFor} <b data-testid="kit-posts-audience">{posts.title}</b>{" "}
          <button type="button" className="ak-textbtn" onClick={goToChips} data-testid="kit-posts-change">
            {labels.change}
          </button>
        </p>
      </div>
      <p className={link ? "ak-linkstate is-set ph-no-capture" : "ak-linkstate ph-no-capture"} data-testid="kit-posts-linkstate">
        {link ? (
          interpolate(labels.linkSet, { link })
        ) : (
          <>
            {interpolate(labels.linkEmpty, { token })}{" "}
            <button type="button" className="ak-textbtn" onClick={goToLink} data-testid="kit-posts-set-link">
              {labels.setLink}
            </button>
          </>
        )}
      </p>
      <p className="ak-blanks">{labels.blanks}</p>

      <div className="ak-posts-grid">
        {KINDS.map((kind) => (
          <article className="ak-post ph-no-capture" key={kind} data-testid={`kit-post-${kind}`}>
            <h3 className="ak-h3">{labels.titles[kind]}</h3>
            {kind === "email" ? (
              <p className="ak-post-subject">
                <span>{labels.subject}</span>
                <span data-testid="kit-post-subject">{posts.email.subject}</span>
              </p>
            ) : null}
            <p className="ak-post-text" id={`ak-post-${kind}`} data-testid={`kit-post-text-${kind}`}>
              {shown[kind]}
            </p>
            <div className="ak-post-actions">
              <button
                type="button"
                className={done[kind] ? "ak-btn ak-btn-night is-done" : "ak-btn ak-btn-night"}
                data-testid={`kit-copy-${kind}`}
                onClick={() => void onCopy(kind)}
              >
                <CopyIcon />
                <span>{done[kind] ? labels.copied : labels.copyButtons[kind]}</span>
              </button>
              {kind === "email" ? (
                <a
                  className="ak-btn ak-btn-line ph-no-capture"
                  href={mailto}
                  aria-disabled={link ? "false" : "true"}
                  tabIndex={link ? undefined : -1}
                  data-testid="kit-mailto"
                  onClick={(e) => {
                    if (!link) e.preventDefault();
                  }}
                >
                  {labels.mailto}
                </a>
              ) : null}
            </div>
            <p className="ak-post-hint" data-testid={`kit-hint-${kind}`}>
              {hints[kind] || (kind === "email" && !link ? labels.mailtoNeedsLink : "")}
            </p>
          </article>
        ))}
      </div>
      <p className="ak-vh" aria-live="polite" data-testid="kit-live">
        {live}
      </p>
    </>
  );
}
