"use client";

// The "paste your referral link once" field in the kit's hero. Saving fills every copy-ready post below. The form has no `action` and
// its handler only keeps the link in the browser (kit-context.tsx): the link is never sent anywhere.
//
// `ph-no-capture` (PostHog): the page runs analytics after consent, and autocapture records the href and text of what is clicked while
// session replay records the DOM. The affiliate's referral link is theirs, so the whole form (the field, the status line that prints the
// link) and the "Test your link" anchor are blocked from both; the same class sits on the posts that carry the link (posts-section.tsx).
import { useState, type FormEvent } from "react";
import { interpolate } from "@/lib/i18n-runtime";
import { useKit } from "./kit-context";

export interface LinkBoxLabels {
  label: string;
  placeholder: string;
  save: string;
  /** Holds `{token}`. */
  statusEmpty: string;
  /** Holds `{link}`. */
  statusSet: string;
  statusBad: string;
  local: string;
  test: string;
  /** One line beside "Test your link": buying through your own link does not count (no self-referral). */
  self: string;
  clear: string;
  get: string;
}

/** The id of the field, so the posts below can send the affiliate back to it. */
export const KIT_LINK_INPUT_ID = "ak-link-input";

export function LinkBox({ labels, token, portalUrl }: { labels: LinkBoxLabels; token: string; portalUrl: string }) {
  const { link, saveLink } = useKit();
  // What the affiliate has typed or pasted and not yet saved; null while the field simply shows the saved link. The saved link arrives
  // after hydration (and goes when it is cleared), so it is shown from the context rather than copied into state.
  const [draft, setDraft] = useState<string | null>(null);
  const [invalid, setInvalid] = useState(false);
  const value = draft ?? link;

  const submit = (raw: string) => {
    const saved = saveLink(raw);
    setInvalid(saved === null);
    // Saved: the field goes back to showing the address as saved, so a bare "club.example/x" reads back as the https:// link the posts carry.
    if (saved !== null) setDraft(null);
  };

  const onSubmit = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    submit(value);
  };

  const status = invalid
    ? { text: labels.statusBad, cls: "is-bad" }
    : link
      ? { text: interpolate(labels.statusSet, { link }), cls: "is-set" }
      : { text: interpolate(labels.statusEmpty, { token }), cls: "" };

  return (
    <form className="ak-linkbox ph-no-capture" onSubmit={onSubmit} noValidate data-testid="kit-link-form">
      <label htmlFor={KIT_LINK_INPUT_ID}>{labels.label}</label>
      <div className="ak-linkbox-row">
        <input
          id={KIT_LINK_INPUT_ID}
          data-testid="kit-link-input"
          type="url"
          inputMode="url"
          autoComplete="off"
          autoCapitalize="off"
          spellCheck={false}
          placeholder={labels.placeholder}
          value={value}
          aria-invalid={invalid ? "true" : "false"}
          aria-describedby="ak-link-status"
          onChange={(e) => {
            setDraft(e.target.value);
            setInvalid(false);
          }}
          // A paste saves at once: the affiliate pastes and moves on. Read after the browser has put the text in the field.
          onPaste={(e) => {
            const field = e.currentTarget;
            window.setTimeout(() => submit(field.value), 0);
          }}
        />
        <button type="submit" className="ak-btn ak-btn-lime" data-testid="kit-link-save">
          {labels.save}
        </button>
      </div>
      <p id="ak-link-status" className={`ak-linkbox-status ${status.cls}`} role="status" data-testid="kit-link-status">
        {status.text}
      </p>
      <p className="ak-linkbox-foot">
        <span>{labels.local}</span>
        {link ? (
          <>
            <a href={link} target="_blank" rel="noopener noreferrer" className="ph-no-capture" data-testid="kit-link-test">
              {labels.test}
            </a>
            <button
              type="button"
              className="ak-textbtn"
              data-testid="kit-link-clear"
              onClick={() => {
                saveLink("");
                setDraft(null);
                setInvalid(false);
              }}
            >
              {labels.clear}
            </button>
            <span className="ak-linkbox-self" data-testid="kit-link-self">
              {labels.self}
            </span>
          </>
        ) : (
          <a href={portalUrl} target="_blank" rel="noopener noreferrer" data-testid="kit-link-get">
            {labels.get}
          </a>
        )}
      </p>
    </form>
  );
}
