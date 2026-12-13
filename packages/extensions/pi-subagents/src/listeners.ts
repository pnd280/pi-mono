export class Listeners<T = void> {
  private listeners = new Set<(value: T) => void>();

  get size(): number {
    return this.listeners.size;
  }

  subscribe(listener: (value: T) => void): () => void {
    this.listeners.add(listener);

    return () => this.listeners.delete(listener);
  }

  emit(value: T): void {
    for (const listener of this.listeners) listener(value);
  }

  clear(): void {
    this.listeners.clear();
  }
}
