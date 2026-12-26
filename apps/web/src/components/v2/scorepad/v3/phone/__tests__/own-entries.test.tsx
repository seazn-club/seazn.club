// Undo takes back only what this scorer recorded, and the pad forgets that on a reload: the pipeline's own set starts empty. So the
// ids are remembered on the device. Drives the hook over a stubbed `localStorage`, a remount being a new island over the same store.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { propsOf, renderIsland } from "@/components/__tests__/_hook-harness";
import { OWN_ENTRIES_MAX, ownEntriesKey, useOwnEntries, useRememberedEntries } from "../own-entries";

let store: Map<string, string>;
let throws = false;
beforeEach(() => {
  store = new Map();
  throws = false;
  vi.stubGlobal("window", {
    get localStorage() {
      if (throws) throw new Error("SecurityError");
      return { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => void store.set(k, v) };
    },
    addEventListener: () => {},
    removeEventListener: () => {},
  });
});
afterEach(() => vi.unstubAllGlobals());

const LINK = { recordedBy: null, deviceLinkId: "dl-1" };
interface ProbeProps {
  storageKey: string | null;
  ledger: readonly string[];
  own: ReadonlySet<string>;
}
function Probe({ storageKey, ledger, own }: ProbeProps) {
  const ids = useOwnEntries(storageKey, ledger.map((id) => ({ id })), own);
  return <i data-ids={ids} />;
}
function mount(props: ProbeProps) {
  const island = renderIsland(Probe, props, undefined, { clientMount: true });
  const ids = () => [...(propsOf(island.tree().find((e) => e.type === "i")!)["data-ids"] as ReadonlySet<string>)].sort();
  return { ids, rerender: island.rerender, unmount: island.unmount };
}
const NONE: ReadonlySet<string> = new Set();
const key = ownEntriesKey("fx-1", LINK);

describe("own entries, remembered on the device", () => {
  it("are still this scorer's after a remount, and an entry somebody else made never is", () => {
    const first = mount({ storageKey: key, ledger: ["other", "a", "b"], own: new Set(["a", "b"]) });
    expect(first.ids()).toEqual(["a", "b"]);
    first.unmount();
    expect(mount({ storageKey: key, ledger: ["other", "a", "b"], own: NONE }).ids()).toEqual(["a", "b"]);
  });

  it("the page around the pad reads the same memory, and only its own", () => {
    mount({ storageKey: key, ledger: ["other", "a", "b"], own: new Set(["a", "b"]) }).unmount();
    const Page = ({ of }: { of: string | null }) => <i data-ids={useRememberedEntries(of)} />;
    const read = (of: string | null) => propsOf(renderIsland(Page, { of }, undefined, { clientMount: true }).tree()[0]!)["data-ids"];
    expect(read(key)).toEqual(["a", "b"]);
    expect(read(ownEntriesKey("fx-2", LINK))).toEqual([]);
    expect(read(null)).toEqual([]);
  });

  it("are not shared with another match, another link or a signed-in user", () => {
    mount({ storageKey: key, ledger: ["a"], own: new Set(["a"]) }).unmount();
    const others = [
      ownEntriesKey("fx-2", LINK),
      ownEntriesKey("fx-1", { recordedBy: null, deviceLinkId: "dl-2" }),
      ownEntriesKey("fx-1", { recordedBy: "dl-1", deviceLinkId: null }),
    ];
    for (const other of others) expect(mount({ storageKey: other, ledger: ["a"], own: NONE }).ids(), String(other)).toEqual([]);
    expect(new Set([key, ...others]).size).toBe(4);
  });

  it("nobody to remember them for: no key, nothing stored, and the pad's own set comes back as it is", () => {
    expect(ownEntriesKey("fx-1", { recordedBy: null, deviceLinkId: null })).toBeNull();
    expect(mount({ storageKey: null, ledger: ["a"], own: new Set(["a"]) }).ids()).toEqual(["a"]);
    expect(store.size).toBe(0);
  });

  it("follow a queued entry to the id the server gives it", () => {
    const pad = mount({ storageKey: key, ledger: ["queue-key"], own: new Set(["queue-key"]) });
    pad.rerender({ storageKey: key, ledger: ["server-id"], own: new Set(["queue-key", "server-id"]) });
    pad.unmount();
    expect(mount({ storageKey: key, ledger: ["server-id"], own: NONE }).ids()).toEqual(["server-id"]);
  });

  it("a remembered entry the ledger has not loaded yet is kept", () => {
    mount({ storageKey: key, ledger: ["a"], own: new Set(["a"]) }).unmount();
    mount({ storageKey: key, ledger: [], own: NONE }).unmount();
    expect(mount({ storageKey: key, ledger: ["a"], own: NONE }).ids()).toEqual(["a"]);
  });

  it("corrupt storage, or storage that throws, is an empty memory and the pad goes on", () => {
    for (const junk of ["{", "7", '"a"', '{"a":1}', "[1,null]"]) {
      store.set(key!, junk);
      expect(mount({ storageKey: key, ledger: [], own: NONE }).ids(), junk).toEqual([]);
    }
    throws = true;
    expect(mount({ storageKey: key, ledger: ["a"], own: new Set(["a"]) }).ids()).toEqual(["a"]);
  });

  it("keeps the newest only", () => {
    const ledger = Array.from({ length: OWN_ENTRIES_MAX + 20 }, (_, i) => `e-${i}`);
    mount({ storageKey: key, ledger, own: new Set(ledger) }).unmount();
    const kept = JSON.parse(store.get(key!)!) as string[];
    expect(kept).toHaveLength(OWN_ENTRIES_MAX);
    expect(kept.at(-1)).toBe(ledger.at(-1));
  });
});
