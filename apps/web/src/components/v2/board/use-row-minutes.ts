"use client";
// The grid's row size, remembered on this device (exact times, Task 6). The saved size is read the way the board's density is: through
// `useSyncExternalStore`, whose server snapshot is "nothing saved", so the server and the hydrating render both draw 15-minute rows and the
// saved size lands on the render after hydration (no mismatch). The pick is also held in state, because this tab's own write does not
// notify and because a browser that refuses storage (Safari private mode) must still switch.
import { useCallback, useState } from "react";
import { useLocalStorageItem, writeLocalStorageItem } from "@/lib/use-client-snapshot";
import { ROW_STORAGE_KEY, readRowMinutes, type RowMinutes } from "./minute-layout";

export function useRowMinutes(): [RowMinutes, (r: RowMinutes) => void] {
  const saved = useLocalStorageItem(ROW_STORAGE_KEY);
  const [picked, setPicked] = useState<RowMinutes | null>(null);
  const pick = useCallback((r: RowMinutes) => {
    setPicked(r);
    writeLocalStorageItem(ROW_STORAGE_KEY, String(r));
  }, []);
  return [picked ?? readRowMinutes(saved), pick];
}
