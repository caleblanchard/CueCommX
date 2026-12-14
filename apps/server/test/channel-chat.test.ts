import { describe, expect, it } from "vitest";

import {
  ChannelChatModule,
  type ChannelChatSession,
} from "../src/realtime/channel-chat.js";
import type {
  OperatorSessionCoordinationResult,
  OperatorSessionCoordinationStep,
} from "../src/realtime/types.js";

function buildSession(
  sessionToken: string,
  channelIds: string[],
  userId: string = `user-${sessionToken}`,
  username: string = sessionToken,
): ChannelChatSession {
  return { channelIds, sessionToken, userId, username };
}

function transportMessages(
  result: OperatorSessionCoordinationResult,
  type: string,
): Array<{ payload?: unknown; sessionToken: string; type: string }> {
  return result.steps
    .filter((step): step is Extract<OperatorSessionCoordinationStep, { adapter: "transport"; kind: "send" }> =>
      step.adapter === "transport" && step.kind === "send" && step.message.type === type
    )
    .map((step) => ({
      payload: step.message.payload,
      sessionToken: step.sessionToken,
      type: step.message.type,
    }));
}

describe("ChannelChatModule", () => {
  it("broadcasts chat messages to sessions with channel access and records an audit step", () => {
    const chat = new ChannelChatModule();
    const sessions = [
      buildSession("sess-1", ["ch-production"], "user-1", "Director"),
      buildSession("sess-2", ["ch-production", "ch-audio"], "user-2", "Camera 1"),
      buildSession("sess-3", ["ch-stage"], "user-3", "Lights"),
    ];

    const result = chat.command({
      actor: sessions[0]!,
      at: 1234,
      channelId: "ch-production",
      recipients: sessions,
      text: "Stand by.",
    });

    expect(result.decision).toBe("accepted");
    expect(transportMessages(result, "chat:message")).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          sessionToken: "sess-1",
          payload: expect.objectContaining({
            channelId: "ch-production",
            text: "Stand by.",
            timestamp: 1234,
            userId: "user-1",
            username: "Director",
          }),
        }),
        expect.objectContaining({
          sessionToken: "sess-2",
          payload: expect.objectContaining({
            channelId: "ch-production",
            text: "Stand by.",
            userId: "user-1",
          }),
        }),
      ]),
    );
    expect(transportMessages(result, "chat:message")).toHaveLength(2);
    expect(result.steps).toEqual(
      expect.arrayContaining([
        {
          adapter: "audit",
          channelId: "ch-production",
          eventType: "chat:message",
          userId: "user-1",
          username: "Director",
        },
      ]),
    );
  });

  it("returns chat history only for channels assigned to the session", () => {
    const chat = new ChannelChatModule();
    const sessions = [
      buildSession("sess-1", ["ch-production"], "user-1", "Director"),
      buildSession("sess-2", ["ch-production", "ch-stage"], "user-2", "Camera 1"),
    ];

    chat.command({
      actor: sessions[0]!,
      at: 100,
      channelId: "ch-production",
      recipients: sessions,
      text: "Ready.",
    });
    chat.command({
      actor: sessions[1]!,
      at: 200,
      channelId: "ch-stage",
      recipients: sessions,
      text: "On deck.",
    });

    expect(chat.bootstrap(sessions[0]!)).toEqual([
      {
        adapter: "transport",
        kind: "send",
        sessionToken: "sess-1",
        message: {
          type: "chat:history",
          payload: {
            channelId: "ch-production",
            messages: [
              expect.objectContaining({
                channelId: "ch-production",
                text: "Ready.",
              }),
            ],
          },
        },
      },
    ]);
    expect(chat.bootstrap(sessions[1]!)).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          sessionToken: "sess-2",
          message: expect.objectContaining({
            type: "chat:history",
            payload: expect.objectContaining({ channelId: "ch-production" }),
          }),
        }),
        expect.objectContaining({
          sessionToken: "sess-2",
          message: expect.objectContaining({
            type: "chat:history",
            payload: expect.objectContaining({ channelId: "ch-stage" }),
          }),
        }),
      ]),
    );
  });

  it("rejects unauthorized channel chat and prunes old history", () => {
    const chat = new ChannelChatModule({ maxMessagesPerChannel: 2 });
    const actor = buildSession("sess-1", ["ch-production"], "user-1", "Director");

    const forbidden = chat.command({
      actor,
      at: 100,
      channelId: "ch-stage",
      recipients: [actor],
      text: "No access.",
    });

    expect(forbidden).toMatchObject({
      decision: "rejected",
      rejection: {
        code: "forbidden",
      },
    });
    expect(transportMessages(forbidden, "signal:error")).toEqual([
      {
        sessionToken: "sess-1",
        type: "signal:error",
        payload: {
          code: "forbidden",
          message: "You do not have access to this channel.",
        },
      },
    ]);

    chat.command({ actor, at: 101, channelId: "ch-production", recipients: [actor], text: "One" });
    chat.command({ actor, at: 102, channelId: "ch-production", recipients: [actor], text: "Two" });
    chat.command({ actor, at: 103, channelId: "ch-production", recipients: [actor], text: "Three" });

    const [history] = chat.bootstrap(actor);
    expect(history).toMatchObject({
      sessionToken: "sess-1",
      message: {
        type: "chat:history",
        payload: {
          channelId: "ch-production",
          messages: [
            expect.objectContaining({ text: "Two" }),
            expect.objectContaining({ text: "Three" }),
          ],
        },
      },
    });
  });
});
