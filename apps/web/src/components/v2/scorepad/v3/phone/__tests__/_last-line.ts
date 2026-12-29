// The words of the last tap, measured in the letters the page has and in the room its markup leaves beside the buttons. A helper, not a suite.
import { join } from "node:path";
import { expect } from "vitest";
import { minContentWidth, openFace, textWidth } from "@/components/public-site/__tests__/font-advance";
import type { TFn } from "../../context-strip";
import { classes } from "./_pad-rig";

const FACES = join(process.cwd(), "assets/fonts");
export const GEIST = openFace(join(FACES, "Geist-Regular.ttf"), "Geist");
export const BARLOW = openFace(join(FACES, "BarlowCondensed-SemiBold.ttf"), "Barlow Condensed");

/** The px of one class on a screen this wide, where the class for a narrow screen wins. */
export const px = (tag: string, name: string, width: number): number => {
  // A colour is no size. Of two sizes the stylesheet has the larger one last, as the markup does.
  const value = (prefix: string) => classes(tag).flatMap((part) => (part.startsWith(`${prefix}${name}-`) ? [part.slice(prefix.length + name.length + 1)] : [])).filter((size) => /^(sm|\[\d+px\]|[\d.]+)$/.test(size)).at(-1);
  const found = (width < 360 ? value("[@media(max-width:359px)]:") : undefined) ?? value("");
  expect(found, `${name} in ${tag}`).toBeDefined();
  return found === "sm" ? 14 : found!.startsWith("[") ? Number(found!.slice(1, -3)) : 4 * Number(found);
};

export const lineOf = (html: string) => {
  const row = html.slice(html.indexOf('<div data-role="phone-last"'));
  const tag = (pattern: RegExp) => row.match(pattern)?.[0] ?? null;
  return {
    row: tag(/^<div[^>]*>/)!, words: tag(/<p aria-live[^>]*>/)!, undo: tag(/<button[^>]*data-key="undo"[^>]*>/)!,
    detail: tag(/<button[^>]*data-role="phone-(?:add-detail|follow-up-skip)"[^>]*>/), beside: row.match(/data-role="phone-(?:add-detail|follow-up-skip)"[^>]*>([^<]*)</)?.[1] ?? "", back: tag(/<button[^>]*data-role="phone-result-back"[^>]*>/),
  };
};

/** The text line by line, as many as it needs. Without kerning, which only makes it narrower. */
const broken = (html: string, text: string, width: number, t: TFn): string[] => {
  const { row, words, detail, beside, back, undo } = lineOf(html);
  const gap = px(row, "gap", width);
  const size = px(`class="${[...classes(words), ...classes(row)].join(" ")}"`, "text", width);
  // The rig's host has English words of its own, and the measure is of this language's.
  const add = beside === "Add detail" ? t("pad.phone.addDetail") : beside.replace("&#x27;", "'");
  const besideDetail = detail === null ? 0 : gap + Math.max(minContentWidth(BARLOW, add, 16), Math.min(textWidth(BARLOW, add, 16), px(detail, "max-w", width))) + 2 * px(detail, "px", width);
  // The key's border is 1.5 px, and its letters are 18.
  const besideBack = back === null ? 0 : gap + textWidth(BARLOW, t("pad.sheet.back"), 18) + 2 * px(back, "px", width) + 3;
  const room = width - 2 * px(row, "px", width) - gap - px(undo, "w", width) - besideDetail - besideBack;
  const lines = [""];
  for (const word of text.split(" ")) {
    const longer = lines.at(-1) === "" ? word : `${lines.at(-1)} ${word}`;
    if (textWidth(GEIST, longer, size) <= room) lines[lines.length - 1] = longer;
    else if (lines.at(-1) === "") lines[0] = word;
    else lines.push(word);
  }
  // A word wider than the room would be broken somewhere in it.
  return lines.every((line) => textWidth(GEIST, line, size) <= room) ? lines : [...lines, "(a word has no room)"];
};
export const linesOf = (html: string, text: string, width: number, t: TFn): number => broken(html, text, width, t).length;
/** What is still there of it once the rest is cut off. */
export const seenOf = (html: string, text: string, width: number, t: TFn): string => broken(html, text, width, t).slice(0, px(lineOf(html).words, "line-clamp", width) / 4).join(" ");
