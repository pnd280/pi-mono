export function listen<T>(listeners: Set<T>, listener: T): () => void {
  listeners.add(listener);

  return () => listeners.delete(listener);
}
