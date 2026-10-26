import { afterEach, describe, expect, it, vi } from "vitest";

import { getLocalLevel, setLocalLevel, subscribeLocalLevel } from "./level-store.js";

describe("level store", () => {
  afterEach(() => {
    setLocalLevel(0);
  });

  it("publishes level changes to subscribers", () => {
    const listener = vi.fn();
    const unsubscribe = subscribeLocalLevel(listener);

    setLocalLevel(42);
    expect(getLocalLevel()).toBe(42);
    expect(listener).toHaveBeenCalledTimes(1);

    setLocalLevel(42);
    expect(listener).toHaveBeenCalledTimes(1);

    setLocalLevel(0);
    expect(listener).toHaveBeenCalledTimes(2);

    unsubscribe();
    setLocalLevel(55);
    expect(listener).toHaveBeenCalledTimes(2);
  });
});
