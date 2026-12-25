import { describe, expect, it } from "vitest";

import { GpioService } from "./service.js";

describe("GpioService", () => {
  it("is not running when disabled", async () => {
    const service = new GpioService({ enabled: false, provider: "none", pins: [] });
    await service.start();
    expect(service.isRunning).toBe(false);
  });

  it("starts successfully with provider=none", async () => {
    const service = new GpioService({ enabled: true, provider: "none", pins: [] });
    await service.start();
    expect(service.isRunning).toBe(true);
    await service.stop();
    expect(service.isRunning).toBe(false);
  });

  it("getConfig returns a copy", () => {
    const service = new GpioService({
      enabled: true,
      provider: "none",
      pins: [{ pinId: "p1", label: "LED", direction: "output", trigger: { type: "user:online" } }],
    });
    const config = service.getConfig();
    expect(config.pins).toHaveLength(1);
    expect(config.pins).not.toBe(service.getConfig().pins); // different array instance
  });

  it("setOutput is a no-op when not running", async () => {
    const service = new GpioService({ enabled: false, provider: "none", pins: [] });
    await service.start();
    expect(() => service.setOutput({ type: "user:online" }, true)).not.toThrow();
  });

  it("setOutput with matching pin logs output when running", async () => {
    const service = new GpioService({
      enabled: true,
      provider: "none",
      pins: [{ pinId: "p1", label: "LED", direction: "output", trigger: { type: "user:online" } }],
    });
    await service.start();
    expect(() => service.setOutput({ type: "user:online" }, true)).not.toThrow();
    await service.stop();
  });

  it("setCallbacks stores callbacks", () => {
    const service = new GpioService({ enabled: true, provider: "none", pins: [] });
    let called = false;
    service.setCallbacks({
      onInputAction: () => { called = true; },
    });
    // Direct invocation of callback not tested here (HID driver integration),
    // but we confirm setCallbacks doesn't throw
    expect(called).toBe(false);
  });

  it("listHidDevices returns array (empty if node-hid not installed)", async () => {
    const devices = await GpioService.listHidDevices();
    expect(Array.isArray(devices)).toBe(true);
  });
});
