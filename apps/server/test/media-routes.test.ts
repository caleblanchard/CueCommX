import { describe, expect, it, vi } from "vitest";

import type { MediaRtpParameters } from "@cuecommx/protocol";

import {
  type MediaRouteGateway,
  type MediaRoutingSession,
  createMediaRouteReconciler,
} from "../src/media/routes.js";

interface FakeConsumer {
  id: string;
  closed: boolean;
}

function session(overrides: Partial<MediaRoutingSession> & { sessionToken: string }): MediaRoutingSession {
  return {
    listenChannelIds: [],
    talkChannelIds: [],
    hasProducer: false,
    hasRecvTransport: true,
    userId: overrides.sessionToken,
    username: overrides.sessionToken,
    ...overrides,
  };
}

const RTP_PARAMETERS: MediaRtpParameters = {
  codecs: [
    { mimeType: "audio/opus", payloadType: 111, clockRate: 48_000, channels: 2, parameters: {}, rtcpFeedback: [] },
  ],
  encodings: [{ ssrc: 1 }],
  headerExtensions: [],
  mid: "0",
};

function createInMemoryGateway() {
  let nextId = 1;
  const created: Array<{ listenerSessionToken: string; producerSessionToken: string }> = [];
  const closed: string[] = [];
  const closeHandlers = new Map<string, () => void>();
  const canConsume = vi.fn((_producerSessionToken: string) => true);

  const gateway: MediaRouteGateway<FakeConsumer> = {
    canConsume,
    createConsumer: async (listenerSessionToken, producerSessionToken) => {
      created.push({ listenerSessionToken, producerSessionToken });
      const consumer: FakeConsumer = { id: `consumer-${nextId++}`, closed: false };
      return {
        consumer,
        onClose: (onClose) => {
          closeHandlers.set(consumer.id, onClose);
        },
        producerId: `producer-${producerSessionToken}`,
        rtpParameters: RTP_PARAMETERS,
      };
    },
    closeConsumer: (consumer) => {
      consumer.closed = true;
      closed.push(consumer.id);
    },
  };

  return { canConsume, closeHandlers, closed, created, gateway };
}

describe("MediaRouteReconciler", () => {
  it("creates listener-to-speaker routes for intersecting talk/listen channels", async () => {
    const { canConsume, gateway } = createInMemoryGateway();
    const reconciler = createMediaRouteReconciler(gateway);

    const notifications = await reconciler.reconcile([
      session({
        sessionToken: "sess-listener",
        userId: "usr-listener",
        listenChannelIds: ["ch-audio", "ch-production"],
      }),
      session({
        sessionToken: "sess-speaker",
        userId: "usr-speaker",
        talkChannelIds: ["ch-production", "ch-video"],
        hasProducer: true,
      }),
    ]);

    expect(canConsume).toHaveBeenCalledWith("sess-speaker");
    expect(notifications).toEqual([
      {
        sessionToken: "sess-listener",
        message: {
          type: "media:consumer:available",
          payload: {
            consumerId: "consumer-1",
            producerId: "producer-sess-speaker",
            producerUserId: "usr-speaker",
            producerUsername: "sess-speaker",
            kind: "audio",
            activeChannelIds: ["ch-production"],
            rtpParameters: RTP_PARAMETERS,
          },
        },
      },
    ]);
  });

  it("skips self-monitor routes for the same user across sessions", async () => {
    const { created, gateway } = createInMemoryGateway();
    const reconciler = createMediaRouteReconciler(gateway);

    const notifications = await reconciler.reconcile([
      session({ sessionToken: "sess-1", userId: "usr-1", listenChannelIds: ["ch-production"] }),
      session({ sessionToken: "sess-2", userId: "usr-1", talkChannelIds: ["ch-production"], hasProducer: true }),
    ]);

    expect(notifications).toEqual([]);
    expect(created).toEqual([]);
  });

  it("requires both a listener recv transport and a remote producer", async () => {
    const { created, gateway } = createInMemoryGateway();
    const reconciler = createMediaRouteReconciler(gateway);

    const notifications = await reconciler.reconcile([
      session({ sessionToken: "sess-listener", listenChannelIds: ["ch-production"], hasRecvTransport: false }),
      session({ sessionToken: "sess-speaker", talkChannelIds: ["ch-production"], hasProducer: false }),
    ]);

    expect(notifications).toEqual([]);
    expect(created).toEqual([]);
  });

  it("reconciles in deterministic listener and producer token order", async () => {
    const { created, gateway } = createInMemoryGateway();
    const reconciler = createMediaRouteReconciler(gateway);

    const notifications = await reconciler.reconcile([
      session({ sessionToken: "sess-c", listenChannelIds: ["ch-production"] }),
      session({ sessionToken: "sess-a", talkChannelIds: ["ch-production"], hasProducer: true }),
      session({ sessionToken: "sess-b", listenChannelIds: ["ch-production"] }),
    ]);

    expect(created).toEqual([
      { listenerSessionToken: "sess-b", producerSessionToken: "sess-a" },
      { listenerSessionToken: "sess-c", producerSessionToken: "sess-a" },
    ]);
    expect(notifications.map((n) => n.sessionToken)).toEqual(["sess-b", "sess-c"]);
  });

  it("closes stale consumers and emits media:consumer:closed when the desired route disappears", async () => {
    const { closed, gateway } = createInMemoryGateway();
    const reconciler = createMediaRouteReconciler(gateway);

    const speaker = session({ sessionToken: "sess-speaker", talkChannelIds: ["ch-production"], hasProducer: true });
    const listener = session({ sessionToken: "sess-listener", listenChannelIds: ["ch-production"] });

    await reconciler.reconcile([listener, speaker]);
    const notifications = await reconciler.reconcile([
      session({ ...listener, listenChannelIds: [] }),
      speaker,
    ]);

    expect(closed).toEqual(["consumer-1"]);
    expect(notifications).toEqual([
      {
        sessionToken: "sess-listener",
        message: { type: "media:consumer:closed", payload: { consumerId: "consumer-1" } },
      },
    ]);
  });

  it("emits media:consumer:state when active channels or producer username change", async () => {
    const { created, gateway } = createInMemoryGateway();
    const reconciler = createMediaRouteReconciler(gateway);

    await reconciler.reconcile([
      session({ sessionToken: "sess-listener", listenChannelIds: ["ch-production"] }),
      session({ sessionToken: "sess-speaker", userId: "usr-speaker", username: "Old", talkChannelIds: ["ch-production"], hasProducer: true }),
    ]);

    const unchanged = await reconciler.reconcile([
      session({ sessionToken: "sess-listener", listenChannelIds: ["ch-production"] }),
      session({ sessionToken: "sess-speaker", userId: "usr-speaker", username: "Old", talkChannelIds: ["ch-production"], hasProducer: true }),
    ]);
    expect(unchanged).toEqual([]);

    const changed = await reconciler.reconcile([
      session({ sessionToken: "sess-listener", listenChannelIds: ["ch-production", "ch-audio"] }),
      session({ sessionToken: "sess-speaker", userId: "usr-speaker", username: "New", talkChannelIds: ["ch-production", "ch-audio"], hasProducer: true }),
    ]);

    expect(created).toHaveLength(1);
    expect(changed).toEqual([
      {
        sessionToken: "sess-listener",
        message: {
          type: "media:consumer:state",
          payload: {
            consumerId: "consumer-1",
            producerUserId: "usr-speaker",
            producerUsername: "New",
            activeChannelIds: ["ch-audio", "ch-production"],
          },
        },
      },
    ]);
  });

  it("releases consumer records on transport/producer close without duplicating gateway close", async () => {
    const { closeHandlers, closed, created, gateway } = createInMemoryGateway();
    const reconciler = createMediaRouteReconciler(gateway);
    const sessions = [
      session({ sessionToken: "sess-listener", listenChannelIds: ["ch-production"] }),
      session({ sessionToken: "sess-speaker", talkChannelIds: ["ch-production"], hasProducer: true }),
    ];

    await reconciler.reconcile(sessions);
    expect(reconciler.findConsumer("sess-listener", "consumer-1")?.id).toBe("consumer-1");
    expect(reconciler.findConsumer("sess-speaker", "consumer-1")).toBeUndefined();

    closeHandlers.get("consumer-1")?.();
    expect(reconciler.findConsumer("sess-listener", "consumer-1")).toBeUndefined();
    expect(closed).toEqual([]);

    const notifications = await reconciler.reconcile(sessions);
    expect(created).toHaveLength(2);
    expect(notifications).toHaveLength(1);
  });

  it("closes every consumer for a listener on closeSession", async () => {
    const { closed, gateway } = createInMemoryGateway();
    const reconciler = createMediaRouteReconciler(gateway);

    await reconciler.reconcile([
      session({ sessionToken: "sess-listener-1", listenChannelIds: ["ch-production"] }),
      session({ sessionToken: "sess-listener-2", listenChannelIds: ["ch-production"] }),
      session({ sessionToken: "sess-speaker", talkChannelIds: ["ch-production"], hasProducer: true }),
    ]);

    reconciler.closeSession("sess-listener-1");
    expect(closed).toEqual(["consumer-1"]);
    expect(reconciler.findConsumer("sess-listener-1", "consumer-1")).toBeUndefined();
    expect(reconciler.findConsumer("sess-listener-2", "consumer-2")?.id).toBe("consumer-2");
  });

  it("does not create a consumer when the gateway refuses it", async () => {
    const { created, gateway } = createInMemoryGateway();
    gateway.canConsume = () => false;
    const reconciler = createMediaRouteReconciler(gateway);

    const notifications = await reconciler.reconcile([
      session({ sessionToken: "sess-listener", listenChannelIds: ["ch-production"] }),
      session({ sessionToken: "sess-speaker", talkChannelIds: ["ch-production"], hasProducer: true }),
    ]);

    expect(notifications).toEqual([]);
    expect(created).toEqual([]);
  });

  it("creates direct-call and IFB routes alongside channel routes", async () => {
    const { created, gateway } = createInMemoryGateway();
    const reconciler = createMediaRouteReconciler(gateway);

    const notifications = await reconciler.reconcile([
      session({
        sessionToken: "sess-listener",
        listenChannelIds: ["ch-production"],
        directCallPeerSessionToken: "sess-dc",
        ifbPeerSessionToken: "sess-ifb",
      }),
      session({ sessionToken: "sess-dc", talkChannelIds: [], hasProducer: true }),
      session({ sessionToken: "sess-ifb", talkChannelIds: [], hasProducer: true }),
    ]);

    const available = notifications.map((n) => n.message).filter((m) => m.type === "media:consumer:available");
    expect(created).toHaveLength(2);
    expect(available.map((m) => m.payload.activeChannelIds.slice().sort())).toEqual([
      ["__direct_call__"],
      ["__ifb__"],
    ]);
  });

  it("merges direct-call and IFB channels into an existing route without duplicating the consumer", async () => {
    const { created, gateway } = createInMemoryGateway();
    const reconciler = createMediaRouteReconciler(gateway);
    const listener = session({
      sessionToken: "sess-listener",
      listenChannelIds: ["ch-production"],
      directCallPeerSessionToken: "sess-speaker",
      ifbPeerSessionToken: "sess-speaker",
    });
    const talkingSpeaker = session({
      sessionToken: "sess-speaker",
      talkChannelIds: ["ch-production"],
      hasProducer: true,
    });

    await reconciler.reconcile([
      session({
        sessionToken: "sess-listener",
        listenChannelIds: ["ch-production"],
      }),
      talkingSpeaker,
    ]);

    const merged = await reconciler.reconcile([listener, talkingSpeaker]);

    expect(created).toHaveLength(1);
    expect(merged).toHaveLength(1);
    const message = merged[0].message;
    expect(message.type).toBe("media:consumer:state");
    if (message.type === "media:consumer:state") {
      expect(message.payload.activeChannelIds.slice().sort()).toEqual([
        "__direct_call__",
        "__ifb__",
        "ch-production",
      ]);
    }

    const shrunk = await reconciler.reconcile([
      listener,
      session({ sessionToken: "sess-speaker", talkChannelIds: [], hasProducer: true }),
    ]);
    expect(shrunk).toHaveLength(1);
    expect(shrunk[0].message.type).toBe("media:consumer:state");
    if (shrunk[0].message.type === "media:consumer:state") {
      expect(shrunk[0].message.payload.activeChannelIds.slice().sort()).toEqual([
        "__direct_call__",
        "__ifb__",
      ]);
    }
  });
});
