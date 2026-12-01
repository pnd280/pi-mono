import { clearTimeout, setTimeout } from "node:timers";
import { Worker, type ResourceLimits } from "node:worker_threads";

const IDLE_MS = 30000;

/** The worker access of one queued job. */
export type WorkerSlot = {
  /** The queue's worker, started on first use and referenced until the job settles. */
  acquire(): Promise<Worker>;
  /** Terminate the acquired worker; the next job starts a new one. */
  retire(): Promise<void>;
};

type SerialWorkerQueueOptions = {
  resourceLimits?: ResourceLimits;
  /** Wait until a new worker can take requests; a rejection retires it and rejects `acquire`. */
  start?: (worker: Worker) => Promise<void>;
};

/** Runs jobs one at a time on one lazy worker; an idle worker neither keeps the process alive nor outlives 30 seconds. */
export class SerialWorkerQueue {
  private worker: Worker | undefined;
  private idle: ReturnType<typeof setTimeout> | undefined;
  private tail: Promise<void> = Promise.resolve();

  constructor(
    private readonly url: URL,
    private readonly options: SerialWorkerQueueOptions = {}
  ) {}

  /** Run `use` after every earlier job has settled, whatever their outcome. */
  run<T>(use: (slot: WorkerSlot) => Promise<T>): Promise<T> {
    const result = this.tail.then(() => this.execute(use));
    this.tail = result.then(
      () => {},
      () => {}
    );

    return result;
  }

  private async execute<T>(use: (slot: WorkerSlot) => Promise<T>): Promise<T> {
    let worker: Worker | undefined;

    try {
      return await use({
        acquire: async () => (worker = await this.acquire()),
        retire: async () => {
          if (worker) await this.stop(worker);
        }
      });
    } finally {
      const acquired = worker;

      if (acquired && this.worker === acquired) {
        acquired.unref();
        this.idle = setTimeout(() => void this.stop(acquired), IDLE_MS).unref();
      }
    }
  }

  private async acquire(): Promise<Worker> {
    clearTimeout(this.idle);
    const worker = this.worker ?? (await this.launch());
    worker.ref();

    return worker;
  }

  private async launch(): Promise<Worker> {
    const created = new Worker(this.url, {
      execArgv: ["--experimental-strip-types", "--disable-warning=ExperimentalWarning"],
      resourceLimits: this.options.resourceLimits
    });
    this.worker = created;
    created.on("error", () => void this.stop(created));
    created.once("exit", () => {
      if (this.worker === created) this.worker = undefined;
    });

    try {
      await this.options.start?.(created);
    } catch (error) {
      await this.stop(created);
      throw error;
    }

    return created;
  }

  /** Terminate a worker, and release ownership only if a replacement has not taken it. */
  private async stop(worker: Worker): Promise<void> {
    if (this.worker === worker) {
      this.worker = undefined;
      clearTimeout(this.idle);
    }

    await worker.terminate();
  }
}
