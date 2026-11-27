/**
 * Defer a dynamic import until its first use. Every call returns the first call's promise, including a rejected one, because under Pi's jiti loader a concurrent import can return a partly evaluated module.
 */
export function lazyImport<T>(load: () => Promise<T>): () => Promise<T> {
  let loaded: Promise<T> | undefined;

  return () => (loaded ??= load());
}
