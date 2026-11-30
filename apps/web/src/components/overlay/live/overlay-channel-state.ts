// The overlay channel's life as ONE state (Task 4b, review fix 1). Pure: the transport feeds it the channel's statuses,
// heartbeat replies and a replacement's outcome, and does what each step says.
//
//   joining    opened (first or a replacement), not yet joined
//   joined     joined; `armed` once a heartbeat reply arrived WHILE joined: only then may a close be replaced at once
//   errored    CHANNEL_ERROR / TIMED_OUT: phoenix rejoins it itself (channel.js:61-85)
//   gone       the server closed it (CLOSED): phoenix never rejoins it (channel.js:66-71); a heartbeat reply replaces it
//   replacing  a replacement is being made (its token, then its subscription), one at a time
//
// Why `armed`: a join is not proof of life. A server that closes every channel right after its join would otherwise be
// replaced at round-trip pace, each cycle a subscribe and a read, forever. With `armed` the only immediate replacement
// follows a channel that a heartbeat reply proved alive; every other one waits for a heartbeat reply.
export type ChannelState =
  | { kind: "joining" }
  | { kind: "joined"; armed: boolean }
  | { kind: "errored" }
  | { kind: "gone" }
  | { kind: "replacing" };

export type ChannelInput =
  | { kind: "status"; status: string } // the subscribe callback's status
  | { kind: "beat" } // a heartbeat reply: the socket is alive
  | { kind: "opened" } // the replacement subscribed
  | { kind: "unopened" }; // the replacement could not be made (no token it may join with)

/** What the transport does after a step: tell the hook, and/or make a replacement. */
export type ChannelStep = {
  state: ChannelState;
  joined: boolean;
  left: boolean;
  heard: boolean;
  replace: boolean;
};

const step = (state: ChannelState, does: Partial<Omit<ChannelStep, "state">> = {}): ChannelStep => ({
  state,
  joined: false,
  left: false,
  heard: false,
  replace: false,
  ...does,
});

export const INITIAL_CHANNEL: ChannelState = { kind: "joining" };

export function nextChannel(s: ChannelState, input: ChannelInput): ChannelStep {
  switch (input.kind) {
    case "status":
      return onStatus(s, input.status);
    case "beat":
      if (s.kind === "joined") return step({ kind: "joined", armed: true }, { heard: true });
      if (s.kind === "gone") return step({ kind: "replacing" }, { replace: true });
      return step(s);
    case "opened":
      return step(s.kind === "replacing" ? { kind: "joining" } : s);
    case "unopened":
      return step(s.kind === "replacing" ? { kind: "gone" } : s);
  }
}

function onStatus(s: ChannelState, status: string): ChannelStep {
  if (status === "SUBSCRIBED") return step({ kind: "joined", armed: false }, { joined: true });
  if (status !== "CLOSED") return step({ kind: "errored" }, { left: true });
  const provenAlive = s.kind === "joined" && s.armed;
  return provenAlive ? step({ kind: "replacing" }, { left: true, replace: true }) : step({ kind: "gone" }, { left: true });
}
