import { createHash } from "node:crypto";

import { VERSION } from "@earendil-works/pi-coding-agent";

const provenanceKey = Symbol.for("@pi-mono/libs/owned-hooks.provenance");

const registry = globalThis as typeof globalThis & {
  [provenanceKey]?: WeakMap<object, unknown>;
};
const predecessors = (registry[provenanceKey] ??= new WeakMap<object, unknown>());

export function unwrapHook(value: unknown): unknown {
  const seen = new Set<unknown>();

  while (typeof value === "function" && predecessors.has(value)) {
    if (seen.has(value)) return undefined;
    seen.add(value);
    value = predecessors.get(value);
  }

  return value;
}

const sourceHashes = new WeakMap<object, string>();

function sourceHash(method: object): string {
  let hash = sourceHashes.get(method);

  if (hash === undefined) {
    hash = createHash("sha256").update(Function.prototype.toString.call(method)).digest("hex");
    sourceHashes.set(method, hash);
  }

  return hash;
}

export function inspectedSource(method: unknown, hashes: ReadonlySet<string>): boolean {
  return typeof method === "function" && hashes.has(sourceHash(method));
}

export function hookCompatible(
  value: unknown,
  hashes: ReadonlySet<string>,
  inspectedPiVersion: string
): boolean {
  const method = unwrapHook(value);

  return (
    typeof method === "function" &&
    (inspectedSource(method, hashes) || VERSION === inspectedPiVersion)
  );
}

export class OwnedHooks {
  private restorations: (() => void)[] = [];

  replace<T extends object, K extends keyof T>(target: T, key: K, value: T[K]): void {
    const previous = Object.getOwnPropertyDescriptor(target, key);
    if (previous && (!("value" in previous) || !previous.writable))
      throw new TypeError("Owned hooks require writable data properties.");

    let descriptor = previous;

    if (typeof value === "function") {
      let owner: object | null = target;

      while (!descriptor && owner) {
        owner = Reflect.getPrototypeOf(owner);
        if (owner) descriptor = Object.getOwnPropertyDescriptor(owner, key);
      }
    }

    const predecessor: unknown = descriptor && "value" in descriptor ? descriptor.value : undefined;

    Object.defineProperty(target, key, {
      ...(previous ?? { configurable: true, enumerable: true, writable: true }),
      value
    });

    if (typeof value === "function" && value !== predecessor) {
      if (predecessors.has(value) && predecessors.get(value) !== predecessor)
        predecessors.set(value, undefined);
      else predecessors.set(value, predecessor);
    }

    this.restorations.push(() => {
      const current = Object.getOwnPropertyDescriptor(target, key);
      if (!current || !("value" in current) || current.value !== value) return;
      if (previous) Object.defineProperty(target, key, previous);
      else Reflect.deleteProperty(target, key);
    });
  }

  restore(): void {
    for (const restore of this.restorations.splice(0).reverse()) restore();
  }
}
