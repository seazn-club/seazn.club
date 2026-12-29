// The address of a court screen is selected whole, however somebody gets to it: with Tab, or with a press. In a browser: e2e/quick-match/tv.spec.ts.
import { afterEach, expect, it, vi } from "vitest";
import { propsOf } from "@/components/__tests__/_hook-harness";
import { TvAddress } from "../tv-address";

afterEach(() => vi.unstubAllGlobals());

const box = { focus: vi.fn() };
const press = { currentTarget: box, preventDefault: vi.fn() };
it.each([
  // A press on words that are selected already ends the selection, unless the browser is told to leave it.
  { how: "with Tab", does: "onFocus", left: 0 },
  { how: "with a press", does: "onMouseDown", left: 1 },
])("$how", ({ does, left }) => {
  vi.clearAllMocks();
  const selectAllChildren = vi.fn();
  vi.stubGlobal("window", { getSelection: () => ({ selectAllChildren }) });
  const field = TvAddress({ id: "a", "data-testid": "a", labelledBy: "l", address: "https://seaznsports.com/tv/K7M2QX", code: "K7M2QX", className: "", codeClassName: "" });
  (propsOf(field)[does] as (event: unknown) => void)(press);
  expect(selectAllChildren.mock.calls).toEqual([[box]]);
  expect(press.preventDefault).toHaveBeenCalledTimes(left);
});
