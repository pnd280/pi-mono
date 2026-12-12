export type Slot = () => void;

type Waiter = {
  resolve: (release: Slot) => void;
  reject: (error: Error) => void;
  dispose: () => void;
};

export class Capacity {
  private used = 0;
  private queue: Waiter[] = [];

  constructor(
    private readonly maxConcurrent: number,
    private readonly maxQueued: number
  ) {}

  acquire(signal?: AbortSignal): Promise<Slot> {
    if (signal?.aborted) return Promise.reject(new Error("Cancelled by turn abort"));
    if (this.used < this.maxConcurrent) return Promise.resolve(this.reserve());
    if (this.queue.length >= this.maxQueued)
      return Promise.reject(
        new Error(
          `launch queue is full (${this.maxQueued} subagents waiting); do the work yourself`
        )
      );

    return new Promise((resolve, reject) => {
      const abort = () => {
        this.queue = this.queue.filter((entry) => entry !== waiter);
        waiter.dispose();
        reject(new Error("Cancelled by turn abort"));
      };

      const waiter: Waiter = {
        resolve,
        reject,
        dispose: () => signal?.removeEventListener("abort", abort)
      };
      this.queue.push(waiter);
      signal?.addEventListener("abort", abort, { once: true });
    });
  }

  shutdown(): void {
    const waiting = this.queue;
    this.queue = [];

    for (const waiter of waiting) {
      waiter.dispose();
      waiter.reject(new Error("Subagent session ended"));
    }
  }

  tryAcquire(): Slot | undefined {
    return this.used < this.maxConcurrent ? this.reserve() : undefined;
  }

  private reserve(): Slot {
    this.used++;

    return () => {
      this.used--;
      const next = this.queue.shift();
      if (!next) return;
      next.dispose();
      next.resolve(this.reserve());
    };
  }
}
