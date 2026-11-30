// server/video/replay-join-fake.ts — FakeRecordingJoiner: a deterministic, in-memory RecordingJoiner (Stage A Task 8), beside the
// fake replay host. The joiner of every process not talking to a real one: unit tests, `next dev`, the e2e server. Nothing here
// touches the network.
//
// What it models, because the move leans on it:
//   * One job per `jobKey` (the port's idempotency): a second call with the same key answers that job's state and starts nothing.
//   * A job starts `running` (`inprogress`). By default (`finishOnSecondCall`) the next call for the key finds it done — the
//     joined file "uploaded" into the video the caller gave (which the caller made on the host, `processing` there, and a test
//     advances it as any copy) — so a `next dev` move completes without a hand on it. A test that wants the job held passes
//     `finishOnSecondCall: false` and moves it with `finish` or `fail`.
//   * A failed job answers `failed` for its key for ever; only a new key starts again (the port's contract).
//   * `discard` stops a running job (it then answers failed, `discarded`), and is recorded.
//   * Fewer than two parts is refused, as the port says.
import type { JoinAnswer, JoinPart, RecordingJoiner } from "./replay-ports";

type JobState = { kind: "running" } | { kind: "ready" } | { kind: "failed"; reason: string; final: boolean };
interface Job { parts: JoinPart[]; sessionId: string; videoId: string; state: JobState; calls: number }

export class FakeRecordingJoiner implements RecordingJoiner {
  private readonly jobs = new Map<string, Job>();
  /** Every join call, in order: the key, the video and the parts' uids as given. */
  readonly calls: { jobKey: string; videoId: string; uids: string[] }[] = [];
  /** Every discard call's key, in order. */
  readonly discarded: string[] = [];

  constructor(private readonly o: { finishOnSecondCall?: boolean } = {}) {}

  async join(parts: readonly JoinPart[], o: { jobKey: string; sessionId: string; videoId: string; timeoutMs?: number }): Promise<JoinAnswer> {
    if (parts.length < 2) throw new RangeError(`a join needs two parts at least, got ${parts.length}`);
    this.calls.push({ jobKey: o.jobKey, videoId: o.videoId, uids: parts.map((p) => p.uid) });
    const job = this.jobs.get(o.jobKey);
    if (job === undefined) {
      this.jobs.set(o.jobKey, { parts: [...parts], sessionId: o.sessionId, videoId: o.videoId, state: { kind: "running" }, calls: 1 });
      return { state: "inprogress" };
    }
    job.calls++;
    if (job.state.kind === "running" && (this.o.finishOnSecondCall ?? true)) job.state = { kind: "ready" };
    return this.answer(job);
  }

  async discard(jobKey: string): Promise<void> {
    this.discarded.push(jobKey);
    const job = this.jobs.get(jobKey);
    if (job?.state.kind === "running") job.state = { kind: "failed", reason: "discarded", final: false };
  }

  // ---- the control surface: tests only ------------------------------------------------------------------------------

  /** running -> ready: the job's video holds the joined file. Throws for a key with no running job. Answers the video's id. */
  finish(jobKey: string): string {
    const job = this.running(jobKey);
    job.state = { kind: "ready" };
    return job.videoId;
  }
  /** running -> failed. Throws for a key with no running job. */
  fail(jobKey: string, reason: string, final = false): void {
    this.running(jobKey).state = { kind: "failed", reason, final };
  }
  /** Every key a job was started for, in start order. */
  jobKeys(): string[] { return [...this.jobs.keys()]; }
  /** The parts a job was started with, as given. */
  partsOf(jobKey: string): JoinPart[] | null { return this.jobs.get(jobKey)?.parts ?? null; }
  /** Whether a job still runs. */
  isRunning(jobKey: string): boolean { return this.jobs.get(jobKey)?.state.kind === "running"; }

  private running(jobKey: string): Job {
    const job = this.jobs.get(jobKey);
    if (job === undefined || job.state.kind !== "running") throw new Error(`the fake joiner has no running job ${jobKey}`);
    return job;
  }
  private answer(job: Job): JoinAnswer {
    switch (job.state.kind) {
      case "running": return { state: "inprogress" };
      case "ready": return { state: "ready", source: { kind: "hosted", videoId: job.videoId } };
      case "failed": return { state: "failed", reason: job.state.reason, final: job.state.final };
    }
  }
}
