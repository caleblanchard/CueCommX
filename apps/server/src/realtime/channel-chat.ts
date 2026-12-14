import { randomUUID } from "node:crypto";

import type { ChatMessagePayload } from "@cuecommx/protocol";

import { buildSignalError } from "./signal-error.js";
import type {
  OperatorSessionCoordinationResult,
  OperatorSessionCoordinationStep,
  OperatorSessionSummary,
  RejectionCode,
  TransportSendStep,
} from "./types.js";

export type ChannelChatSession = Pick<
  OperatorSessionSummary,
  "channelIds" | "sessionToken" | "userId" | "username"
>;

export interface ChannelChatCommand {
  actor: ChannelChatSession;
  at: number;
  channelId: string;
  recipients: readonly ChannelChatSession[];
  text: string;
}

export interface ChannelChatModuleOptions {
  maxMessagesPerChannel?: number;
}

const DEFAULT_MAX_MESSAGES_PER_CHANNEL = 100;

function cloneMessage(message: ChatMessagePayload): ChatMessagePayload {
  return { ...message };
}

export class ChannelChatModule {
  private readonly messagesByChannel = new Map<string, ChatMessagePayload[]>();

  private readonly maxMessagesPerChannel: number;

  constructor(options: ChannelChatModuleOptions = {}) {
    this.maxMessagesPerChannel = options.maxMessagesPerChannel ?? DEFAULT_MAX_MESSAGES_PER_CHANNEL;
  }

  bootstrap(participant: ChannelChatSession): TransportSendStep[] {
    return participant.channelIds.flatMap((channelId): TransportSendStep[] => {
      const messages = this.messagesByChannel.get(channelId);

      if (!messages || messages.length === 0) {
        return [];
      }

      return [{
        adapter: "transport",
        kind: "send",
        sessionToken: participant.sessionToken,
        message: {
          type: "chat:history",
          payload: {
            channelId,
            messages: messages.map(cloneMessage),
          },
        },
      }];
    });
  }

  command(command: ChannelChatCommand): OperatorSessionCoordinationResult {
    if (!command.actor.channelIds.includes(command.channelId)) {
      return this.reject(
        "forbidden",
        "You do not have access to this channel.",
        command.actor.sessionToken,
      );
    }

    const chatMessage: ChatMessagePayload = {
      channelId: command.channelId,
      id: randomUUID(),
      messageType: "text",
      text: command.text,
      timestamp: command.at,
      userId: command.actor.userId,
      username: command.actor.username,
    };

    const messages = this.messagesByChannel.get(command.channelId) ?? [];
    messages.push(chatMessage);

    if (messages.length > this.maxMessagesPerChannel) {
      messages.splice(0, messages.length - this.maxMessagesPerChannel);
    }

    this.messagesByChannel.set(command.channelId, messages);

    const steps: OperatorSessionCoordinationStep[] = [];

    for (const recipient of command.recipients) {
      if (!recipient.channelIds.includes(command.channelId)) {
        continue;
      }

      steps.push({
        adapter: "transport",
        kind: "send",
        sessionToken: recipient.sessionToken,
        message: {
          type: "chat:message",
          payload: cloneMessage(chatMessage),
        },
      });
    }

    steps.push({
      adapter: "audit",
      channelId: command.channelId,
      eventType: "chat:message",
      userId: command.actor.userId,
      username: command.actor.username,
    });

    return {
      decision: "accepted",
      steps,
    };
  }

  private reject(
    code: RejectionCode,
    message: string,
    sessionToken: string,
  ): OperatorSessionCoordinationResult {
    return {
      decision: "rejected",
      rejection: { code, message },
      steps: [{
        adapter: "transport",
        kind: "send",
        sessionToken,
        message: buildSignalError(code, message),
      }],
    };
  }
}
