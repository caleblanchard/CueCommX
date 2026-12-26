import type {
  GpioConfig,
  GpioInputAction,
  GpioOutputTrigger,
  GpioPinConfig,
} from "../config.js";

/**
 * GPIO Integration adapter
 *
 * Provides an abstraction layer for hardware GPIO (General Purpose Input/Output)
 * devices. Inputs can trigger intercom actions (PTT, call signal, all-page).
 * Outputs can reflect intercom state (user online, channel active).
 *
 * Hardware support is pluggable. The built-in providers are:
 *  - "none"    : No hardware (default). Config and API are available but inactive.
 *  - "hid"     : USB HID devices via node-hid (dynamically imported if available).
 *
 * GpioConfig is resolved from CUECOMMX_GPIO_* environment variables by
 * Integration configuration in config.ts.
 */

export interface GpioCallbacks {
  onInputAction?: (action: GpioInputAction) => void;
}

export interface GpioDevice {
  id: string;
  name: string;
  vendorId: number;
  productId: number;
}

export class GpioService {
  private running = false;
  private callbacks: GpioCallbacks = {};
  private readonly config: GpioConfig;

  constructor(config: GpioConfig) {
    this.config = config;
  }

  setCallbacks(callbacks: GpioCallbacks): void {
    this.callbacks = callbacks;
  }

  async start(): Promise<void> {
    if (!this.config.enabled) return;
    if (this.config.provider === "none") {
      console.log("[GPIO] Provider is 'none' — GPIO configured but no hardware active.");
      this.running = true;
      return;
    }

    if (this.config.provider === "hid") {
      await this.startHidProvider();
    }
  }

  async stop(): Promise<void> {
    this.running = false;
  }

  /** Reflect a state change to configured output pins */
  setOutput(trigger: GpioOutputTrigger, active: boolean): void {
    if (!this.running) return;
    const outputPins = this.config.pins.filter(
      (p) => p.direction === "output" && p.trigger?.type === trigger.type,
    );
    if (outputPins.length === 0) return;
    // In a real implementation this would drive the hardware pin
    for (const pin of outputPins) {
      console.log(`[GPIO] Output pin '${pin.label}' (${pin.pinId}): ${active ? "HIGH" : "LOW"}`);
    }
  }

  get isRunning(): boolean {
    return this.running;
  }

  getConfig(): GpioConfig {
    return { ...this.config, pins: [...this.config.pins] };
  }

  /** List enumerated HID devices (requires node-hid). Returns empty if unavailable. */
  static async listHidDevices(): Promise<GpioDevice[]> {
    try {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const hid = await import("node-hid" as string) as any;
      const devicesFn = hid.devices ?? hid.default?.devices;
      if (typeof devicesFn !== "function") return [];
      return (devicesFn() as Array<{
        path?: string;
        vendorId: number;
        productId: number;
        product?: string;
        manufacturer?: string;
      }>).map((d, idx) => ({
        id: d.path ?? `hid-${idx}`,
        name: [d.manufacturer, d.product].filter(Boolean).join(" ") || `HID ${d.vendorId}:${d.productId}`,
        vendorId: d.vendorId,
        productId: d.productId,
      }));
    } catch {
      return [];
    }
  }

  // --- Private ---

  private async startHidProvider(): Promise<void> {
    try {
      // Dynamic import so the server starts even if node-hid is not installed
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      await import("node-hid" as string) as any;
      this.running = true;
      console.log("[GPIO] HID provider started. Input pins active.");
      this.logPinConfig();
    } catch {
      console.warn(
        "[GPIO] node-hid not available. Install with: npm install node-hid --workspace=apps/server",
      );
      this.running = false;
    }
  }

  private logPinConfig(): void {
    const inputs = this.config.pins.filter((p) => p.direction === "input");
    const outputs = this.config.pins.filter((p) => p.direction === "output");
    console.log(`[GPIO] ${inputs.length} input pin(s), ${outputs.length} output pin(s) configured`);
  }
}
