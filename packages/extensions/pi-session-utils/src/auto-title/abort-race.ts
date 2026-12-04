import { addAbortListener } from "node:events";

export async function raceWithAbortSignal<T>(
  operation: Promise<T>,
  signal: AbortSignal
): Promise<T> {
  void operation.catch(() => undefined);
  signal.throwIfAborted();

  const { promise, reject } = Promise.withResolvers<never>();
  using _listener = addAbortListener(signal, () => {
    reject(signal.reason);
  });

  return await Promise.race([operation, promise]);
}
