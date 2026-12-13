import { atomicReplace, type AtomicWriteWarning, type WriteHooks } from "./atomic.ts";
import { acquireLock } from "./lock.ts";
import { boundedRead } from "./privacy.ts";

export type WriteScope = {
  signal: AbortSignal;
  atomic<Value>(write: () => Promise<Value>): Promise<Value>;
};

export class WriteLifetime implements WriteScope {
  private readonly lifetime = new AbortController();
  private readonly writes = new Set<Promise<unknown>>();

  get signal(): AbortSignal {
    return this.lifetime.signal;
  }

  atomic<Value>(write: () => Promise<Value>): Promise<Value> {
    this.signal.throwIfAborted();
    const promise = write();
    this.writes.add(promise);
    void promise.finally(() => this.writes.delete(promise)).catch(() => {});

    return promise;
  }

  async dispose(): Promise<void> {
    this.lifetime.abort();
    await Promise.allSettled(this.writes);
  }
}

export type PrivateFileUpdate<Value> =
  | { status: "unchanged"; value: Value }
  | { status: "replace"; content: string; value: Value };

type PrivateTransactionResult<Value> = (
  | { status: "committed"; value: Value; warnings: AtomicWriteWarning[] }
  | { status: "unchanged"; value: Value }
  | { status: "failed"; cause: unknown }
) & { cleanupErrors: unknown[] };

export type PrivateTransactionOptions<Value> = {
  path(): Promise<string>;
  scope: WriteScope;
  maxReadBytes: number;
  timeoutMs: number;
  update(raw: Buffer | undefined): PrivateFileUpdate<Value> | Promise<PrivateFileUpdate<Value>>;
  hooks?: WriteHooks;
};

async function transact<Value>(
  options: PrivateTransactionOptions<Value>
): Promise<PrivateTransactionResult<Value>> {
  const { scope } = options;
  const cleanupErrors: unknown[] = [];

  try {
    scope.signal.throwIfAborted();
    const path = await options.path();
    scope.signal.throwIfAborted();
    const lock = await acquireLock(`${path}.lock`, {
      signal: scope.signal,
      timeoutMs: options.timeoutMs
    });
    let released = false;

    const release = async () => {
      if (released) return;
      released = true;

      try {
        await lock.release();
      } catch (error) {
        cleanupErrors.push(error);
      }
    };

    try {
      scope.signal.throwIfAborted();
      const update = await options.update(await boundedRead(path, options.maxReadBytes));
      if (update.status === "unchanged")
        return { status: "unchanged", value: update.value, cleanupErrors };
      scope.signal.throwIfAborted();
      const warnings = await scope.atomic(async () => {
        try {
          return await atomicReplace(path, update.content, options.hooks);
        } finally {
          await release();
        }
      });

      return { status: "committed", value: update.value, warnings, cleanupErrors };
    } finally {
      await release();
    }
  } catch (cause) {
    return { status: "failed", cause, cleanupErrors };
  }
}

export class PrivateFileTransactions {
  private readonly queues = new Map<string, Promise<void>>();

  run<Value>(
    key: string,
    options: PrivateTransactionOptions<Value>
  ): Promise<PrivateTransactionResult<Value>> {
    const result = (this.queues.get(key) ?? Promise.resolve()).then(() => transact(options));
    const tail = result.then(
      () => {},
      () => {}
    );
    this.queues.set(key, tail);
    void tail.then(() => {
      if (this.queues.get(key) === tail) this.queues.delete(key);
    });

    return result;
  }
}
