"use client";
// Online knockout extra games (owner, 2026-12-22; mockup ktb01 screen 1): "Extra games after a draw", the one rule an online chess knockout
// sets on its stage card. It stands where an over-the-board stage lists its "Tie-break games, in order": online Seazn makes the games itself.
//
// Three rows, one under the other at every width, because the choices are sentences (the two-segment controls beside it, Third place and Grand
// final, are words). House look: their purple edge on the picked one, and the radio itself drawn, so a stack of rows reads as one choice. Once
// the stage's first round is opened the rows stay on screen, off: what was chosen is still information, and the card's own lock line says why.
import { useId } from "react";
import { useMsg } from "@/components/i18n/dict-provider";
import { EXTRA_GAMES_SETTINGS, type ExtraGamesSetting } from "@/lib/extra-games";
import { EXTRA_GAMES_KEYS } from "./stage-row-model";

export function ExtraGamesField({
  value,
  onChange,
  readOnly = false,
  busy = false,
}: {
  value: ExtraGamesSetting;
  onChange: (next: ExtraGamesSetting) => void;
  /** The stage's first round is open, or the reader may not change it. */
  readOnly?: boolean;
  /** A save is on its way. */
  busy?: boolean;
}) {
  const msg = useMsg();
  const name = useId();
  const hintId = `${name}-hint`;
  return (
    <fieldset
      data-testid="stage-rule-field-extraGames"
      data-extra-games={value}
      data-read-only={readOnly ? "" : undefined}
      disabled={readOnly || busy}
      aria-describedby={hintId}
      className="min-w-0 md:max-w-md"
    >
      <legend className="label">{msg("stages.extraGames.label")}</legend>
      <div className="mt-1 grid gap-2">
        {EXTRA_GAMES_SETTINGS.map((setting) => {
          const checked = setting === value;
          return (
            <label
              key={setting}
              data-extra-games-option={setting}
              className={`flex min-h-11 min-w-0 items-center gap-2.5 rounded-lg border px-3 py-2 text-sm leading-snug transition has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-purple-300 ${
                checked ? "border-purple-500 bg-purple-50 font-medium text-purple-800" : "border-slate-200 bg-white text-slate-700"
              } ${readOnly ? "cursor-not-allowed" : "cursor-pointer hover:border-purple-200"} ${readOnly && !checked ? "opacity-60" : ""}`}
            >
              <input
                type="radio"
                name={name}
                value={setting}
                checked={checked}
                disabled={readOnly || busy}
                onChange={() => onChange(setting)}
                // The rules grid lifts every input to 44px; here the row is the tap area, so the dot keeps its own size.
                className="h-4 !min-h-0 w-4 shrink-0 accent-purple-600"
              />
              <span className="min-w-0">{msg(EXTRA_GAMES_KEYS[setting])}</span>
            </label>
          );
        })}
      </div>
      <p id={hintId} className="mt-1.5 text-xs text-slate-600">
        {msg("stages.extraGames.hint")}
      </p>
    </fieldset>
  );
}
