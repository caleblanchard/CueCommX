import type {
  MediaConsumerAvailableMessage,
  MediaConsumerClosedMessage,
  MediaConsumerStateMessage,
  MediaRtpParameters,
} from "@cuecommx/protocol";

import { arraysEqual, sortIds } from "../realtime/arrays.js";

export interface MediaRoutingSession {
  directCallPeerSessionToken?: string;
  hasProducer: boolean;
  hasRecvTransport: boolean;
  ifbPeerSessionToken?: string;
  listenChannelIds: string[];
  sessionToken: string;
  talkChannelIds: string[];
  userId: string;
  username: string;
}

export interface DesiredMediaRoute {
  activeChannelIds: string[];
  listenerSessionToken: string;
  producerSessionToken: string;
  producerUserId: string;
  producerUsername: string;
}

export type MediaRouteNotification = {
  message: MediaConsumerAvailableMessage | MediaConsumerClosedMessage | MediaConsumerStateMessage;
  sessionToken: string;
};

export const DIRECT_CALL_CHANNEL_ID = "__direct_call__";
export const IFB_CHANNEL_ID = "__ifb__";

export interface MediaRouteCreatedConsumer<TConsumer extends { id: string }> {
  consumer: TConsumer;
  onClose: (closeListener: () => void) => void;
  producerId: string;
  rtpParameters: MediaRtpParameters;
}

export interface MediaRouteGateway<TConsumer extends { id: string }> {
  canConsume(producerSessionToken: string): boolean;
  closeConsumer(consumer: TConsumer): void;
  createConsumer(
    listenerSessionToken: string,
    producerSessionToken: string,
  ): Promise<MediaRouteCreatedConsumer<TConsumer>>;
}

export interface MediaRouteReconciler<TConsumer extends { id: string }> {
  closeSession(sessionToken: string): void;
  findConsumer(sessionToken: string, consumerId: string): TConsumer | undefined;
  reconcile(sessions: readonly MediaRoutingSession[]): Promise<MediaRouteNotification[]>;
}

interface MediaConsumerRecord<TConsumer extends { id: string }> {
  activeChannelIds: string[];
  consumer: TConsumer;
  producerUsername: string;
}

export function createMediaRouteReconciler<TConsumer extends { id: string }>(
  gateway: MediaRouteGateway<TConsumer>,
): MediaRouteReconciler<TConsumer> {
  const consumersByListener = new Map<string, Map<string, MediaConsumerRecord<TConsumer>>>();

  return {
    closeSession(sessionToken) {
      const records = consumersByListener.get(sessionToken);

      if (!records) {
        return;
      }

      for (const record of records.values()) {
        gateway.closeConsumer(record.consumer);
      }

      consumersByListener.delete(sessionToken);
    },

    findConsumer(sessionToken, consumerId) {
      for (const record of consumersByListener.get(sessionToken)?.values() ?? []) {
        if (record.consumer.id === consumerId) {
          return record.consumer;
        }
      }

      return undefined;
    },

    async reconcile(sessions) {
      const notifications: MediaRouteNotification[] = [];
      const orderedSessions = [...sessions].sort((left, right) =>
        left.sessionToken.localeCompare(right.sessionToken),
      );
      const sessionByToken = new Map(orderedSessions.map((s) => [s.sessionToken, s]));
      const desiredByListener = buildDesiredRoutesByListener(orderedSessions, sessionByToken);

      for (const session of orderedSessions) {
        const desiredForListener = desiredByListener.get(session.sessionToken) ?? new Map();
        const records = consumersByListener.get(session.sessionToken) ?? new Map<string, MediaConsumerRecord<TConsumer>>();

        for (const [producerSessionToken, record] of [...records.entries()]) {
          const desiredRoute = desiredForListener.get(producerSessionToken);

          if (!desiredRoute) {
            gateway.closeConsumer(record.consumer);
            records.delete(producerSessionToken);
            notifications.push({
              sessionToken: session.sessionToken,
              message: {
                type: "media:consumer:closed",
                payload: { consumerId: record.consumer.id },
              },
            });
            continue;
          }

          if (
            arraysEqual(record.activeChannelIds, desiredRoute.activeChannelIds) &&
            record.producerUsername === desiredRoute.producerUsername
          ) {
            continue;
          }

          record.activeChannelIds = desiredRoute.activeChannelIds;
          record.producerUsername = desiredRoute.producerUsername;

          notifications.push({
            sessionToken: session.sessionToken,
            message: {
              type: "media:consumer:state",
              payload: {
                consumerId: record.consumer.id,
                producerUserId: desiredRoute.producerUserId,
                producerUsername: desiredRoute.producerUsername,
                activeChannelIds: desiredRoute.activeChannelIds,
              },
            },
          });
        }

        for (const route of desiredForListener.values()) {
          if (records.has(route.producerSessionToken)) {
            continue;
          }

          if (!gateway.canConsume(route.producerSessionToken)) {
            continue;
          }

          const created = await gateway.createConsumer(
            session.sessionToken,
            route.producerSessionToken,
          );

          records.set(route.producerSessionToken, {
            activeChannelIds: route.activeChannelIds,
            consumer: created.consumer,
            producerUsername: route.producerUsername,
          });
          consumersByListener.set(session.sessionToken, records);

          created.onClose(() => {
            records.delete(route.producerSessionToken);
          });

          notifications.push({
            sessionToken: session.sessionToken,
            message: {
              type: "media:consumer:available",
              payload: {
                consumerId: created.consumer.id,
                producerId: created.producerId,
                producerUserId: route.producerUserId,
                producerUsername: route.producerUsername,
                kind: "audio",
                activeChannelIds: route.activeChannelIds,
                rtpParameters: created.rtpParameters,
              },
            },
          });
        }
      }

      return notifications;
    },
  };
}

function addSpecialRoute(
  routes: Map<string, DesiredMediaRoute>,
  listener: MediaRoutingSession,
  peer: MediaRoutingSession | undefined,
  specialChannelId: string,
): void {
  if (!peer || !peer.hasProducer || peer.userId === listener.userId) {
    return;
  }

  const existing = routes.get(peer.sessionToken);

  if (existing) {
    if (!existing.activeChannelIds.includes(specialChannelId)) {
      existing.activeChannelIds = sortIds([...existing.activeChannelIds, specialChannelId]);
    }

    return;
  }

  routes.set(peer.sessionToken, {
    activeChannelIds: [specialChannelId],
    listenerSessionToken: listener.sessionToken,
    producerSessionToken: peer.sessionToken,
    producerUserId: peer.userId,
    producerUsername: peer.username,
  });
}

function buildDesiredRoutesByListener(
  orderedSessions: readonly MediaRoutingSession[],
  sessionByToken: ReadonlyMap<string, MediaRoutingSession>,
): Map<string, Map<string, DesiredMediaRoute>> {
  const routesByListener = new Map<string, Map<string, DesiredMediaRoute>>();

  for (const listener of orderedSessions) {
    if (!listener.hasRecvTransport) {
      continue;
    }

    const routes = new Map<string, DesiredMediaRoute>();
    const listenableChannelIds = new Set(listener.listenChannelIds);

    // Channel-based routes
    if (listenableChannelIds.size > 0) {
      for (const speaker of orderedSessions) {
        if (!speaker.hasProducer || speaker.userId === listener.userId) {
          continue;
        }

        const activeChannelIds = sortIds(
          speaker.talkChannelIds.filter((channelId) => listenableChannelIds.has(channelId)),
        );

        if (activeChannelIds.length === 0) {
          continue;
        }

        routes.set(speaker.sessionToken, {
          activeChannelIds,
          listenerSessionToken: listener.sessionToken,
          producerSessionToken: speaker.sessionToken,
          producerUserId: speaker.userId,
          producerUsername: speaker.username,
        });
      }
    }

    // Direct call and IFB routes add their special channels to the same listener→peer route.
    if (listener.directCallPeerSessionToken) {
      addSpecialRoute(
        routes,
        listener,
        sessionByToken.get(listener.directCallPeerSessionToken),
        DIRECT_CALL_CHANNEL_ID,
      );
    }

    if (listener.ifbPeerSessionToken) {
      addSpecialRoute(
        routes,
        listener,
        sessionByToken.get(listener.ifbPeerSessionToken),
        IFB_CHANNEL_ID,
      );
    }

    routesByListener.set(
      listener.sessionToken,
      new Map([...routes.entries()].sort(([left], [right]) => left.localeCompare(right))),
    );
  }

  return routesByListener;
}
