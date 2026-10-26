import { useSyncExternalStore } from "react";

let localLevel = 0;
let remoteLevels: Record<string, number> = {};
const listeners = new Set<() => void>();

function emit(): void {
  for (const listener of listeners) {
    listener();
  }
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function setLocalLevel(level: number): void {
  if (level === localLevel) {
    return;
  }
  localLevel = level;
  emit();
}

export function setRemoteLevels(levels: Record<string, number>): void {
  remoteLevels = levels;
  emit();
}

export function resetLevels(): void {
  localLevel = 0;
  remoteLevels = {};
  emit();
}

/** Subscribe only the meter that renders the value, never the whole app. */
export function useLocalLevel(): number {
  return useSyncExternalStore(subscribe, () => localLevel);
}

export function useChannelLevel(channelId: string): number {
  return useSyncExternalStore(subscribe, () => remoteLevels[channelId] ?? 0);
}
