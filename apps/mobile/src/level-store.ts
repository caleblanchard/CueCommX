import { useSyncExternalStore } from "react";

let localLevel = 0;
const listeners = new Set<() => void>();

export function setLocalLevel(level: number): void {
  if (level === localLevel) {
    return;
  }
  localLevel = level;
  for (const listener of listeners) {
    listener();
  }
}

export function getLocalLevel(): number {
  return localLevel;
}

export function subscribeLocalLevel(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** Only the meter that renders the value re-renders, never the whole app. */
export function useLocalLevel(): number {
  return useSyncExternalStore(subscribeLocalLevel, getLocalLevel);
}
