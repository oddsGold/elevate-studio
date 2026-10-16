import { DurableObject } from "cloudflare:workers";
import type { BenchJob } from "./bench.ts";
import { failJobs } from "./platform.ts";

export type Env = {
  MEDIA_JOBS: DurableObjectNamespace<MediaJob>;
  BENCH_STANDARD_1?: DurableObjectNamespace<BenchJob>;
  BENCH_STANDARD_2?: DurableObjectNamespace<BenchJob>;
  BENCH_STANDARD_4?: DurableObjectNamespace<BenchJob>;
  PLATFORM_URL: string;
  CONTAINER_PLATFORM_URL?: string;
  PROCESSING_HMAC_SECRET: string;
  JOB_TIMEOUT_SECONDS?: string;
};

export const MAX_ATTEMPTS = 3;
export const CHECK_INTERVAL_MS = 60_000;
export const REPORT_RETRY_MS = 60_000;
export const MAX_REPORT_TRIES = 60;
export const DEFAULT_TIMEOUT_SECONDS = 1800;

type Run = { id: string; jobIds: string[]; attempt: number; deadline: number };
type Report = { jobIds: string[]; error: string; tries: number; nextAt: number };

class TimeoutError extends Error {}

function failureText(err: unknown) {
  if (err instanceof TimeoutError) return err.message;
  const exitCode = (err as { exitCode?: unknown } | null)?.exitCode;
  if (typeof exitCode === "number") return `Media worker exited with code ${exitCode}`;
  return err instanceof Error && err.message ? err.message : "Media worker failed";
}

export class MediaJob extends DurableObject<Env> {
  private watching?: string;
  private queue: Promise<unknown> = Promise.resolve();

  private serial<T>(task: () => Promise<T>) {
    const result = this.queue.then(task, task);
    this.queue = result.catch(() => undefined);
    return result;
  }

  private get container() {
    const container = this.ctx.container;
    if (!container) throw new Error("Container is not configured");
    return container;
  }

  private timeoutMs() {
    const seconds = Number(this.env.JOB_TIMEOUT_SECONDS);
    return (Number.isFinite(seconds) && seconds > 0 ? seconds : DEFAULT_TIMEOUT_SECONDS) * 1000;
  }

  enqueue(jobIds: string[]) {
    return this.serial(() => this.add(jobIds));
  }

  alarm() {
    return this.serial(() => this.check());
  }

  private async add(jobIds: string[]) {
    const run = await this.ctx.storage.get<Run>("run");
    if (!run) {
      await this.start([...new Set(jobIds)], 1);
      return { started: true };
    }
    const pending = (await this.ctx.storage.get<string[]>("pending")) ?? [];
    const added = jobIds.filter((id) => !run.jobIds.includes(id) && !pending.includes(id));
    await this.ctx.storage.put("pending", [...pending, ...new Set(added)]);
    return { started: false };
  }

  private async check() {
    const run = await this.ctx.storage.get<Run>("run");
    if (run) {
      if (Date.now() >= run.deadline) {
        await this.timeout(run);
      } else if (this.container.running) {
        this.watch(run.id);
      } else if (this.watching !== run.id) {
        await this.finish(run.id, new Error("Media worker stopped unexpectedly"));
      }
    }
    await this.report();
    await this.schedule();
  }

  private async start(jobIds: string[], attempt: number) {
    const run: Run = {
      id: crypto.randomUUID(),
      jobIds,
      attempt,
      deadline: Date.now() + this.timeoutMs(),
    };
    await this.ctx.storage.put("run", run);
    try {
      this.container.start({
        enableInternet: true,
        env: {
          JOB_IDS: jobIds.join(","),
          PLATFORM_URL: this.env.CONTAINER_PLATFORM_URL || this.env.PLATFORM_URL,
          PROCESSING_HMAC_SECRET: this.env.PROCESSING_HMAC_SECRET,
        },
      });
    } catch (err) {
      await this.finish(run.id, err);
      return;
    }
    this.watch(run.id);
    await this.schedule();
  }

  private watch(runId: string) {
    if (this.watching === runId) return;
    this.watching = runId;
    this.ctx.waitUntil(
      this.container.monitor().then(
        () => this.serial(() => this.finish(runId)),
        (err: unknown) => this.serial(() => this.finish(runId, err)),
      ),
    );
  }

  private async timeout(run: Run) {
    const error = new TimeoutError(
      `Media worker timed out after ${Math.round(this.timeoutMs() / 1000)} s`,
    );
    if (this.container.running) {
      try {
        await this.container.destroy(error);
      } catch (err) {
        console.error("Container could not be stopped", err);
      }
    }
    await this.finish(run.id, error);
  }

  private async finish(runId: string, error?: unknown) {
    const run = await this.ctx.storage.get<Run>("run");
    if (!run || run.id !== runId) return;
    if (this.watching === runId) this.watching = undefined;

    if (error !== undefined) {
      console.error(`Run ${run.attempt}/${MAX_ATTEMPTS} failed`, run.jobIds, failureText(error));
      if (!(error instanceof TimeoutError) && run.attempt < MAX_ATTEMPTS) {
        await this.start(run.jobIds, run.attempt + 1);
        return;
      }
      const reports = (await this.ctx.storage.get<Report[]>("reports")) ?? [];
      reports.push({ jobIds: run.jobIds, error: failureText(error), tries: 0, nextAt: 0 });
      await this.ctx.storage.put("reports", reports);
    }
    await this.ctx.storage.delete("run");

    const pending = (await this.ctx.storage.get<string[]>("pending")) ?? [];
    if (pending.length > 0) {
      await this.ctx.storage.delete("pending");
      await this.start(pending, 1);
    }
    await this.report();
    await this.schedule();
  }

  private async report() {
    const reports = (await this.ctx.storage.get<Report[]>("reports")) ?? [];
    if (reports.length === 0) return;
    const now = Date.now();
    const left: Report[] = [];
    for (const report of reports) {
      if (report.nextAt > now) {
        left.push(report);
        continue;
      }
      const jobIds = await failJobs(
        this.env.PLATFORM_URL,
        this.env.PROCESSING_HMAC_SECRET,
        report.jobIds,
        report.error,
      );
      if (jobIds.length === 0) continue;
      if (report.tries + 1 >= MAX_REPORT_TRIES) {
        console.error("Job failure could not be reported", jobIds, report.error);
        continue;
      }
      left.push({ ...report, jobIds, tries: report.tries + 1, nextAt: now + REPORT_RETRY_MS });
    }
    if (left.length > 0) await this.ctx.storage.put("reports", left);
    else await this.ctx.storage.delete("reports");
  }

  private async schedule() {
    const run = await this.ctx.storage.get<Run>("run");
    const reports = (await this.ctx.storage.get<Report[]>("reports")) ?? [];
    const times = reports.map((report) => report.nextAt);
    if (run) times.push(Math.min(run.deadline, Date.now() + CHECK_INTERVAL_MS));
    if (times.length > 0) await this.ctx.storage.setAlarm(Math.min(...times));
    else await this.ctx.storage.deleteAlarm();
  }
}
