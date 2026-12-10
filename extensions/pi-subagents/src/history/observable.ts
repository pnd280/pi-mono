import { listen } from "../listen.ts";

export class Observable {
  protected listeners = new Set<() => void>();

  subscribe(listener: () => void): () => void {
    return listen(this.listeners, listener);
  }

  protected changed(): void {
    for (const listener of this.listeners) listener();
  }
}
