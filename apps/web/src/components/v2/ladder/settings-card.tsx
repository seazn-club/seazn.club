"use client";

// The ladder's six numbers (W7b T6; rulebook-W7 RB7-D14 to D18, D21). Open until the first challenge, then read-only, with the reason. A save sends
// only what changed: a value the organiser did not touch is not theirs to write again. A reply that is late loses the
// challenge by walkover, a match that is late waits for the organiser (W7b PR 2), and the two numbers' own lines say so.
import { Minus, Plus } from "lucide-react";
import { useState } from "react";
import { useMsgPlural } from "@/components/i18n/dict-provider";
import type { Dict } from "@/lib/i18n-constants";
import { publicRulesLine } from "@/lib/ladder/rules-line";
import { LADDER_SETTINGS, LADDER_SETTING_KEYS, type LadderSettingKey, type LadderSettings } from "@/lib/ladder/settings";
import { NumberStepper } from "./number-stepper";
import { wholeNumber, type Speech } from "./words";

const GROUPS: { title: "ladder.settings.group.challenges" | "ladder.settings.group.dates"; keys: LadderSettingKey[] }[] = [
  { title: "ladder.settings.group.challenges", keys: ["challengeRange", "maxOpenSent", "maxOpenReceived"] },
  { title: "ladder.settings.group.dates", keys: ["replyDays", "playDays", "rematchCooldownDays"] },
];

/** The ladder's rules in one line, for the panel's head. */
export function useRulesLine(settings: LadderSettings, { msg }: Speech): string {
  const plurals = useMsgPlural();
  const { challengeRange, maxOpenSent, maxOpenReceived, rematchCooldownDays } = settings;
  return [
    plurals("ladder.sum.range", challengeRange),
    msg("ladder.sum.limits", { sent: maxOpenSent, received: maxOpenReceived }),
    rematchCooldownDays === 0 ? msg("ladder.sum.noWait") : plurals("ladder.sum.rematch", rematchCooldownDays),
  ].join(" ");
}

export function SettingsCard({
  id: cardId,
  settings,
  locked,
  busy,
  publicWords,
  draws,
  speech,
  onSave,
}: {
  id: string;
  settings: LadderSettings;
  locked: boolean;
  busy: boolean;
  /** The public dictionary's `ladder.how.*`. */
  publicWords: Dict;
  /** A match of this ladder can end level. */
  draws: boolean;
  speech: Speech;
  /** Null when it went through, otherwise why not, in words. */
  onSave: (changed: Partial<LadderSettings>) => Promise<string | null>;
}) {
  const { msg, locale } = speech;
  // Only the boxes the organiser typed in: the rest follow the stored values.
  const [draft, setDraft] = useState<Partial<Record<LadderSettingKey, string>>>({});
  const [result, setResult] = useState<{ ok: boolean; text: string } | null>(null);
  // After a save the boxes keep what was typed until the ladder is read again: the stored values are the old ones till then.
  const [savedOver, setSavedOver] = useState<LadderSettings | null>(null);
  if (savedOver !== null && savedOver !== settings) {
    setSavedOver(null);
    setDraft({});
  }
  const typed = LADDER_SETTING_KEYS.flatMap((key) => {
    const text = draft[key];
    const value = text === undefined ? settings[key] : wholeNumber(text, LADDER_SETTINGS[key]);
    return value === settings[key] ? [] : [{ key, value }];
  });
  const wrong = typed.filter((t) => t.value === null).map((t) => t.key);
  const changed = Object.fromEntries(typed.flatMap(({ key, value }) => (value === null ? [] : [[key, value]]))) as Partial<LadderSettings>;
  const next = { ...settings, ...changed };

  async function save() {
    setResult(null);
    const refused = await onSave(changed);
    if (refused === null) setSavedOver(settings);
    setResult(refused === null ? { ok: true, text: msg("ladder.settings.saved") } : { ok: false, text: refused });
  }

  return (
    <section id={cardId} aria-label={msg("ladder.settings.title")} data-testid="ladder-settings" data-locked={locked ? "" : undefined} className="card min-w-0 space-y-5 p-4 sm:p-5">
      <div>
        <h3 className="text-sm font-semibold text-slate-900">{msg("ladder.settings.title")}</h3>
        <p className="mt-1 max-w-prose text-sm text-slate-600">{msg(locked ? "ladder.settings.locked" : "ladder.settings.open")}</p>
      </div>
      <div className="grid gap-x-10 gap-y-5 lg:grid-cols-2">
        {GROUPS.map(({ title, keys }) => (
          <div key={title} className="min-w-0">
            <h4 className="mb-1 text-xs font-medium text-purple-700">{msg(title)}</h4>
            <ul role="list" className="divide-y divide-purple-50">
              {keys.map((key) => {
                const id = `${cardId}-${key}`;
                const testId = `ladder-setting-${key}`;
                const label = msg(`ladder.settings.${key}`);
                return (
                  <li key={key} className="flex min-w-0 flex-wrap items-center justify-between gap-x-4 gap-y-2 py-3">
                    <div className="min-w-0 flex-1 basis-40">
                      {locked ? (
                        <p className="text-sm font-medium text-slate-900">{label}</p>
                      ) : (
                        <label htmlFor={id} className="block text-sm font-medium text-slate-900">
                          {label}
                        </label>
                      )}
                      <p id={`${id}-hint`} className="text-xs text-slate-600">
                        {msg(`ladder.settings.${key}.hint`)}
                      </p>
                      {wrong.includes(key) && <p className="text-xs font-medium text-red-700">{msg("ladder.whole", LADDER_SETTINGS[key])}</p>}
                    </div>
                    {locked ? (
                      <span data-testid={testId} className="min-w-11 text-right font-display text-lg font-semibold tabular-nums text-slate-900">
                        {settings[key]}
                      </span>
                    ) : (
                      <NumberStepper
                        id={id}
                        testId={testId}
                        text={draft[key] ?? String(settings[key])}
                        fallback={settings[key]}
                        bounds={LADDER_SETTINGS[key]}
                        less={{ label: msg("ladder.settings.less", { label }), icon: Minus }}
                        more={{ label: msg("ladder.settings.more", { label }), icon: Plus }}
                        describedBy={`${id}-hint`}
                        onText={(text) => {
                          setResult(null);
                          setSavedOver(null);
                          setDraft((d) => ({ ...d, [key]: text }));
                        }}
                      />
                    )}
                  </li>
                );
              })}
            </ul>
          </div>
        ))}
      </div>
      <div className="rounded-lg bg-slate-50 px-3 py-2.5 text-sm text-slate-700" data-testid="ladder-settings-public">
        <p className="text-xs font-medium text-slate-600">{msg("ladder.settings.public")}</p>
        <p className="mt-0.5 max-w-prose">
          {publicRulesLine(publicWords, locale, next, draws)}
        </p>
      </div>
      {!locked && (
        <div className="flex flex-wrap items-center gap-3">
          <button type="button" data-testid="ladder-settings-save" className="btn btn-primary min-h-11" disabled={busy || typed.length === 0 || wrong.length > 0} onClick={() => void save()}>
            {busy ? msg("ladder.saving") : msg("ladder.settings.save")}
          </button>
        </div>
      )}
      {result !== null && (
        <p role={result.ok ? "status" : "alert"} className={`text-sm ${result.ok ? "text-emerald-700" : "text-red-700"}`}>
          {result.text}
        </p>
      )}
    </section>
  );
}
