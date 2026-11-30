// server/video/replay-join-fake.ts — FakeRecordingJoiner: a deterministic, in-memory RecordingJoiner (Stage A Task 8), beside the
// fake replay host whose library it uploads into. The joiner of every process not talking to a real one: unit tests, `next dev`,
// the e2e server. Nothing here touches the network.
//
// What it models, because the move leans on it:
//   * One job per `jobKey` (the port's idempotency): a second call with the same key answers that job's state and starts nothing.
//   * A job starts `running` (`inprogress`). By default (`finishOnSecondCall`) the next call for the key finds it done — the
//     joined video made on the fake host (`createUpload`, so it reads `processing` there and a test advances it as any copy) —
//     so a `next dev` move completes without a hand on it. A test that wants the job held passes `finishOnSecondCall: false` and
//     moves it with `finish` or `fail`.
//   * A failed job answers `failed` for its key for ever; only a new key starts again (the port's contract).
//   * Fewer than two parts is refused, as the port says.
import type { JoinAnswer, JoinPart, RecordingJoiner, ReplayHost } from "./replay-ports";

type JobState = { kind: "running" } | { kind: "ready"; videoId: string } | { kind: "failed"; reason: string };
interface Job { parts: JoinPart[]; into: { collectionId: string; title: string }; state: JobState; calls: number }

export class FakeRecordingJoiner implements RecordingJoiner {
  private readonly jobs = new Map<string, Job>();
  /** Every call, in order: the key and the parts' uids as given. */
  readonly calls: { jobKey: string; uids: string[] }[] = [];

  /** `host`: the replay host the joined videos are made on (the fake's, in every test). */
  constructor(private readonly host: Pick<ReplayHost, "createUpload">, private readonly o: { finishOnSecondCall?: boolean } = {}) {}

  async join(parts: readonly JoinPart[], o: { jobKey: string; into: { collectionId: string; title: string }; timeoutMs?: number }): Promise<JoinAnswer> {
    if (parts.length < 2) throw new RangeError(`a join needs two parts at least, got ${parts.length}`);
    this.calls.push({ jobKey: o.jobKey, uids: parts.map((p) => p.uid) });
    const job = this.jobs.get(o.jobKey);
    if (job === undefined) {
      this.jobs.set(o.jobKey, { parts: [...parts], into: { ...o.into }, state: { kind: "running" }, calls: 1 });
      return { state: "inprogress" };
    }
    job.calls++;
    if (job.state.kind === "running" && (this.o.finishOnSecondCall ?? true)) await this.finish(o.jobKey);
    return this.answer(job);
  }

  // ---- the control surface: tests only ------------------------------------------------------------------------------

  /** running -> ready: the joined video is made on the host (processing there). Throws for a key with no running job. */
  async finish(jobKey: string): Promise<string> {
    const job = this.running(jobKey);
    const up = await this.host.createUpload({ ...job.into, expiresAt: new Date(8.64e15) });
    job.state = { kind: "ready", videoId: up.videoId };
    return up.videoId;
  }
  /** running -> failed. Throws for a key with no running job. */
  fail(jobKey: string, reason: string): void {
    this.running(jobKey).state = { kind: "failed", reason };
  }
  /** Every key a job was started for, in start order. */
  jobKeys(): string[] { return [...this.jobs.keys()]; }
  /** The parts a job was started with, as given. */
  partsOf(jobKey: string): JoinPart[] | null { return this.jobs.get(jobKey)?.parts ?? null; }

  private running(jobKey: string): Job {
    const job = this.jobs.get(jobKey);
    if (job === undefined || job.state.kind !== "running") throw new Error(`the fake joiner has no running job ${jobKey}`);
    return job;
  }
  private answer(job: Job): JoinAnswer {
    switch (job.state.kind) {
      case "running": return { state: "inprogress" };
      case "ready": return { state: "ready", source: { kind: "hosted", videoId: job.state.videoId } };
      case "failed": return { state: "failed", reason: job.state.reason };
    }
  }
}
