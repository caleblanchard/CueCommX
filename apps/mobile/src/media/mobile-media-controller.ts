import { Device } from "mediasoup-client";
import type {
  Consumer,
  Producer,
  ProducerOptions,
  Transport,
} from "mediasoup-client/types";
import type {
  ConnectionQuality,
  ConnectionQualityGrade,
  MediaConsumerAvailableMessage,
  MediaConsumerStateMessage,
  ServerSignalingMessage,
} from "@cuecommx/protocol";
import {
  CueCommXRealtimeClient,
  toMediasoupRtpCapabilities,
  toMediasoupRtpParameters,
  toMediasoupTransportOptions,
  toProtocolRtpParameters,
} from "@cuecommx/core";
import {
  MediaStream,
  mediaDevices,
  type MediaStreamTrack as ReactNativeMediaStreamTrack,
} from "react-native-webrtc";

import {
  type AudioEnergySnapshot,
  computeRmsLevel,
  extractAudioLevelFromStats,
  extractEnergySnapshot,
} from "./audio-stats";

export interface MobileRemoteTalkerSnapshot {
  activeChannelIds: string[];
  consumerId: string;
  producerUserId: string;
  producerUsername: string;
}

export type BandwidthTier = "good" | "fair" | "poor";

export interface BandwidthTierInfo {
  tier: BandwidthTier;
  bitrate: number;
  fec: boolean;
}

const BANDWIDTH_TIERS: Record<BandwidthTier, { maxBitrate: number; fec: boolean }> = {
  good: { maxBitrate: 32_000, fec: false },
  fair: { maxBitrate: 24_000, fec: true },
  poor: { maxBitrate: 16_000, fec: true },
};

export interface MobileMediaControllerOptions {
  audioConstraints?: {
    noiseSuppression: boolean;
    autoGainControl: boolean;
    echoCancellation: boolean;
  };
  onBandwidthTierChange?: (info: BandwidthTierInfo) => void;
  onConnectionQualityChange?: (quality: ConnectionQuality | undefined) => void;
  onError?: (error: Error) => void;
  onLocalLevelChange?: (level: number) => void;
  onRemoteTalkersChange?: (talkers: MobileRemoteTalkerSnapshot[]) => void;
  realtimeClient: CueCommXRealtimeClient;
}

interface RemoteConsumerRecord {
  activeChannelIds: string[];
  consumer: Consumer;
  producerUserId: string;
  producerUsername: string;
  stream: MediaStream;
  track: ReactNativeAudioTrack;
}

interface MixSettings {
  activeListenChannelIds: string[];
  activeTalkerChannelIds: string[];
  channelPriorities: Record<string, number>;
  channelVolumes: Record<string, number>;
  duckingEnabled: boolean;
  duckLevel: number;
  masterVolume: number;
}

type ReactNativeAudioTrack = ReactNativeMediaStreamTrack & {
  _setVolume?: (volume: number) => void;
};

type ProducerTrack = NonNullable<ProducerOptions["track"]>;

const DEFAULT_MIX_SETTINGS: MixSettings = {
  activeListenChannelIds: [],
  activeTalkerChannelIds: [],
  channelPriorities: {},
  channelVolumes: {},
  duckingEnabled: true,
  duckLevel: 0.3,
  masterVolume: 1,
};

function clampVolume(value: number): number {
  return Math.max(0, Math.min(1, value));
}

function computeQualityGradeMobile(
  rttMs: number,
  lossPercent: number,
  jitterMs: number,
): ConnectionQualityGrade {
  if (rttMs <= 30 && lossPercent <= 0.5 && jitterMs <= 5) return "excellent";
  if (rttMs <= 50 && lossPercent <= 1 && jitterMs <= 15) return "good";
  if (rttMs <= 100 && lossPercent <= 5 && jitterMs <= 30) return "fair";
  return "poor";
}

function getRemoteConsumerVolume(activeChannelIds: readonly string[], settings: MixSettings): number {
  const matchingChannelIds = activeChannelIds.filter((channelId) =>
    settings.activeListenChannelIds.includes(channelId),
  );

  if (matchingChannelIds.length === 0) {
    return 0;
  }

  const loudestChannel = Math.max(
    ...matchingChannelIds.map((channelId) => settings.channelVolumes[channelId] ?? 1),
  );

  let volume = clampVolume(settings.masterVolume * loudestChannel);

  if (settings.duckingEnabled && settings.activeTalkerChannelIds.length > 0) {
    const highestActivePriority = Math.max(
      ...settings.activeTalkerChannelIds.map((id) => settings.channelPriorities[id] ?? 5),
    );
    const consumerMaxPriority = Math.max(
      ...matchingChannelIds.map((id) => settings.channelPriorities[id] ?? 5),
    );

    if (consumerMaxPriority < highestActivePriority) {
      volume *= settings.duckLevel;
    }
  }

  return clampVolume(volume);
}

export class MobileMediaController {
  private currentBandwidthTier: BandwidthTier = "good";

  private device: Device | undefined;

  private lastEnergySnapshot: AudioEnergySnapshot | undefined;

  private lastBytesSent: number | undefined;

  private localLevelTimer: ReturnType<typeof setInterval> | undefined;

  private localStream: MediaStream | undefined;

  private mixSettings: MixSettings = DEFAULT_MIX_SETTINGS;

  private readonly pendingConsumers = new Map<string, MediaConsumerAvailableMessage["payload"]>();

  private producer: Producer | undefined;

  private qualityTimer: ReturnType<typeof setInterval> | undefined;

  private readonly remoteConsumers = new Map<string, RemoteConsumerRecord>();

  private recvTransport: Transport | undefined;

  private sendTransport: Transport | undefined;

  constructor(private readonly options: MobileMediaControllerOptions) {}

  async close(): Promise<void> {
    this.resetConnection();
    this.stopLocalLevelPolling();
    this.stopQualityMonitor();
    this.stopLocalStream();
    this.device = undefined;
    this.options.onLocalLevelChange?.(0);
    this.emitRemoteTalkers();
  }

  async handleServerMessage(message: ServerSignalingMessage): Promise<void> {
    if (message.type === "media:consumer:available") {
      if (!this.recvTransport) {
        this.pendingConsumers.set(message.payload.consumerId, message.payload);
        return;
      }

      await this.consumeRemoteAudio(message.payload);
      return;
    }

    if (message.type === "media:consumer:state") {
      this.updateRemoteConsumerState(message.payload);
      return;
    }

    if (message.type === "media:consumer:closed") {
      this.removeRemoteConsumer(message.payload.consumerId);
    }
  }

  resetConnection(): void {
    this.stopQualityMonitor();
    this.producer?.close();
    this.producer = undefined;
    this.stopLocalLevelPolling();
    this.sendTransport?.close();
    this.sendTransport = undefined;
    this.recvTransport?.close();
    this.recvTransport = undefined;
    this.pendingConsumers.clear();

    for (const consumerId of [...this.remoteConsumers.keys()]) {
      this.removeRemoteConsumer(consumerId);
    }
  }

  async start(): Promise<void> {
    const START_TIMEOUT_MS = 15_000;

    const result = await Promise.race([
      this.doStart(),
      new Promise<never>((_, reject) =>
        setTimeout(
          () => reject(new Error("Audio setup timed out after 15 seconds. Please try again.")),
          START_TIMEOUT_MS,
        ),
      ),
    ]);

    return result;
  }

  private async doStart(): Promise<void> {
    await this.ensureLocalCapture();

    if (!this.device) {
      this.device = await Device.factory({ handlerName: "ReactNative106" });
      const routerRtpCapabilities = await this.options.realtimeClient.requestMediaCapabilities();

      await this.device.load({
        routerRtpCapabilities: toMediasoupRtpCapabilities(routerRtpCapabilities),
      });
    }

    if (!this.sendTransport || !this.recvTransport) {
      await this.setupTransports();
    }

    if (!this.producer) {
      const track = this.getLocalTrack();

      this.producer = await this.sendTransport!.produce({
        track: track as unknown as ProducerTrack,
        codecOptions: {
          opusDtx: true,
          opusFec: true,
          opusPtime: 10,
          opusStereo: false,
        },
        disableTrackOnPause: false,
        stopTracks: false,
        zeroRtpOnPause: false,
      });
    }

    this.startLocalLevelPolling();
    this.startQualityMonitor();
    await this.consumePendingRemoteAudio();
    this.updateMix(this.mixSettings);
  }

  updateMix(settings: Partial<MixSettings>): void {
    this.mixSettings = {
      ...this.mixSettings,
      ...settings,
    };

    for (const record of this.remoteConsumers.values()) {
      const volume = getRemoteConsumerVolume(record.activeChannelIds, this.mixSettings);

      record.track.enabled = volume > 0;
      record.track._setVolume?.(Math.max(0, Math.min(10, volume * 10)));
    }
  }

  private async consumePendingRemoteAudio(): Promise<void> {
    for (const payload of [...this.pendingConsumers.values()]) {
      await this.consumeRemoteAudio(payload);
    }

    this.pendingConsumers.clear();
  }

  private async consumeRemoteAudio(
    payload: MediaConsumerAvailableMessage["payload"],
  ): Promise<void> {
    if (!this.recvTransport || this.remoteConsumers.has(payload.consumerId)) {
      return;
    }

    try {
      const consumer = await this.recvTransport.consume({
        id: payload.consumerId,
        producerId: payload.producerId,
        kind: payload.kind,
        rtpParameters: toMediasoupRtpParameters(payload.rtpParameters),
      });
      const track = consumer.track as unknown as ReactNativeAudioTrack;
      const stream = new MediaStream([track]);

      const record: RemoteConsumerRecord = {
        activeChannelIds: payload.activeChannelIds,
        consumer,
        producerUserId: payload.producerUserId,
        producerUsername: payload.producerUsername,
        stream,
        track,
      };

      this.remoteConsumers.set(payload.consumerId, record);
      this.updateMix(this.mixSettings);
      this.emitRemoteTalkers();
      await this.options.realtimeClient.resumeMediaConsumer(payload.consumerId);
    } catch (error) {
      this.options.onError?.(
        error instanceof Error ? error : new Error("Unable to consume CueCommX remote audio."),
      );
    }
  }

  private async ensureLocalCapture(): Promise<ReactNativeAudioTrack> {
    if (this.localStream) {
      return this.getLocalTrack();
    }

    const constraints = this.options.audioConstraints;
    const stream = await mediaDevices.getUserMedia({
      // react-native-webrtc types don't include audio processing constraints,
      // but the native WebRTC layer supports them
      audio: constraints
        ? ({
            noiseSuppression: constraints.noiseSuppression,
            autoGainControl: constraints.autoGainControl,
            echoCancellation: constraints.echoCancellation,
          } as Record<string, boolean>)
        : true,
      video: false,
    });
    const [track] = stream.getAudioTracks();

    if (!track) {
      throw new Error("CueCommX did not receive an audio track from this device.");
    }

    this.localStream = stream;
    track.enabled = true;

    return track as ReactNativeAudioTrack;
  }

  private emitRemoteTalkers(): void {
    this.options.onRemoteTalkersChange?.(
      [...this.remoteConsumers.entries()]
        .map(([consumerId, record]) => ({
          consumerId,
          producerUserId: record.producerUserId,
          producerUsername: record.producerUsername,
          activeChannelIds: record.activeChannelIds,
        }))
        .sort((left, right) => left.producerUsername.localeCompare(right.producerUsername)),
    );
  }

  private getLocalTrack(): ReactNativeAudioTrack {
    const [track] = this.localStream?.getAudioTracks() ?? [];

    if (!track) {
      throw new Error("CueCommX local audio track is not available.");
    }

    return track as ReactNativeAudioTrack;
  }

  private removeRemoteConsumer(consumerId: string): void {
    const record = this.remoteConsumers.get(consumerId);

    if (!record) {
      return;
    }

    record.track.enabled = false;
    record.consumer.close();
    record.stream.release();
    this.remoteConsumers.delete(consumerId);
    this.emitRemoteTalkers();
  }

  private async setupTransports(): Promise<void> {
    if (!this.device) {
      throw new Error("CueCommX mediasoup Device is not ready.");
    }

    const sendTransportOptions = await this.options.realtimeClient.createMediaTransport("send");
    const recvTransportOptions = await this.options.realtimeClient.createMediaTransport("recv");

    this.sendTransport = this.device.createSendTransport(
      toMediasoupTransportOptions(sendTransportOptions),
    );
    this.recvTransport = this.device.createRecvTransport(
      toMediasoupTransportOptions(recvTransportOptions),
    );

    this.sendTransport.on("connect", ({ dtlsParameters }, callback, errback) => {
      void this.options.realtimeClient
        .connectMediaTransport(sendTransportOptions.id, dtlsParameters)
        .then(callback)
        .catch((error: unknown) => errback(error instanceof Error ? error : new Error(String(error))));
    });
    this.sendTransport.on("produce", ({ rtpParameters }, callback, errback) => {
      void this.options.realtimeClient
        .createMediaProducer(sendTransportOptions.id, toProtocolRtpParameters(rtpParameters))
        .then((id) => callback({ id }))
        .catch((error: unknown) => errback(error instanceof Error ? error : new Error(String(error))));
    });
    this.sendTransport.on("connectionstatechange", (state) => {
      if (state === "failed" || state === "disconnected" || state === "closed") {
        this.options.onError?.(new Error(`CueCommX mobile send transport entered ${state}.`));
      }
    });

    this.recvTransport.on("connect", ({ dtlsParameters }, callback, errback) => {
      void this.options.realtimeClient
        .connectMediaTransport(recvTransportOptions.id, dtlsParameters)
        .then(callback)
        .catch((error: unknown) => errback(error instanceof Error ? error : new Error(String(error))));
    });
    this.recvTransport.on("connectionstatechange", (state) => {
      if (state === "failed" || state === "disconnected" || state === "closed") {
        this.options.onError?.(new Error(`CueCommX mobile receive transport entered ${state}.`));
      }
    });
  }

  private stopLocalStream(): void {
    for (const track of this.localStream?.getTracks() ?? []) {
      track.stop();
    }

    this.localStream?.release(true);
    this.localStream = undefined;
  }

  private startQualityMonitor(): void {
    if (this.qualityTimer) {
      return;
    }

    this.qualityTimer = setInterval(() => {
      void this.collectQualityStats();
    }, 5_000);
  }

  private stopQualityMonitor(): void {
    if (!this.qualityTimer) {
      return;
    }

    clearInterval(this.qualityTimer);
    this.qualityTimer = undefined;
    this.options.onConnectionQualityChange?.(undefined);
  }

  private async collectQualityStats(): Promise<void> {
    const transport = this.sendTransport;

    if (!transport) {
      return;
    }

    try {
      const stats = await transport.getStats();
      const quality = this.extractQualityFromStats(stats);

      if (quality) {
        this.options.onConnectionQualityChange?.(quality);
        this.options.realtimeClient.reportConnectionQuality(quality);
        void this.adaptBandwidth(quality.grade);
      }
    } catch {
      // Stats collection may fail during transport teardown
    }
  }

  private async adaptBandwidth(grade: ConnectionQualityGrade): Promise<void> {
    const targetTier: BandwidthTier = grade === "good" || grade === "excellent"
      ? "good"
      : grade === "fair"
        ? "fair"
        : "poor";

    if (targetTier === this.currentBandwidthTier || !this.producer) {
      return;
    }

    this.currentBandwidthTier = targetTier;
    const tierConfig = BANDWIDTH_TIERS[targetTier];

    try {
      const sender = this.producer.rtpSender;
      if (sender) {
        const senderParams = sender.getParameters();
        if (senderParams.encodings && senderParams.encodings.length > 0) {
          senderParams.encodings[0].maxBitrate = tierConfig.maxBitrate;
          await sender.setParameters(senderParams);
        }
      }
    } catch {
      // Encoding adaptation may fail — continue with current settings
    }

    this.options.onBandwidthTierChange?.({
      tier: targetTier,
      bitrate: tierConfig.maxBitrate,
      fec: tierConfig.fec,
    });
  }

  private extractQualityFromStats(stats: unknown): ConnectionQuality | undefined {
    if (!stats || typeof stats !== "object") {
      return undefined;
    }

    // react-native-webrtc returns stats as a Map-like or iterable
    const entries: Iterable<[string, Record<string, unknown>]> =
      typeof (stats as Map<string, unknown>).values === "function"
        ? (stats as Map<string, Record<string, unknown>>).entries()
        : Object.entries(stats as Record<string, Record<string, unknown>>);

    let rttMs = 0;
    let lossPercent = 0;
    let jitterMs = 0;

    for (const [, report] of entries) {
      if (report.type === "candidate-pair" && report.nominated) {
        rttMs = (typeof report.currentRoundTripTime === "number" ? report.currentRoundTripTime : 0) * 1_000;
      }

      if (report.type === "outbound-rtp") {
        const packetsSent = typeof report.packetsSent === "number" ? report.packetsSent : 0;
        const nackCount = typeof report.nackCount === "number" ? report.nackCount : 0;
        const totalPackets = packetsSent + nackCount;

        if (totalPackets > 0 && nackCount > 0) {
          lossPercent = (nackCount / totalPackets) * 100;
        }
      }

      if (report.type === "remote-inbound-rtp") {
        jitterMs = (typeof report.jitter === "number" ? report.jitter : 0) * 1_000;
      }
    }

    const grade = computeQualityGradeMobile(rttMs, lossPercent, jitterMs);

    return {
      grade,
      roundTripTimeMs: Math.round(rttMs * 10) / 10,
      packetLossPercent: Math.round(lossPercent * 100) / 100,
      jitterMs: Math.round(jitterMs * 10) / 10,
    };
  }

  private startLocalLevelPolling(): void {
    if (!this.producer || this.localLevelTimer) {
      return;
    }

    this.lastEnergySnapshot = undefined;
    this.lastBytesSent = undefined;
    let reading = false;

    this.localLevelTimer = setInterval(() => {
      if (reading || !this.producer) {
        return;
      }

      reading = true;
      void this.producer
        .getStats()
        .then((stats) => {
          // Strategy 1: direct audioLevel (browsers + react-native-webrtc media-source)
          const directLevel = extractAudioLevelFromStats(stats);

          if (directLevel !== undefined) {
            this.options.onLocalLevelChange?.(Math.min(100, Math.round(directLevel * 100)));
            return;
          }

          // Strategy 2: energy-based RMS (totalAudioEnergy delta)
          const snapshot = extractEnergySnapshot(stats);

          if (snapshot) {
            if (this.lastEnergySnapshot) {
              const rms = computeRmsLevel(this.lastEnergySnapshot, snapshot);

              if (rms !== undefined) {
                this.options.onLocalLevelChange?.(Math.min(100, Math.round(rms * 100)));
              }
            }

            this.lastEnergySnapshot = snapshot;
            return;
          }

          // Strategy 3: bytes-sent delta as crude activity indicator
          const bytesSent = this.extractBytesSent(stats);

          if (bytesSent !== undefined) {
            if (this.lastBytesSent !== undefined) {
              const delta = bytesSent - this.lastBytesSent;
              // Rough heuristic: ~6000 bytes/150ms at 48kHz mono Opus = active speech
              const level = Math.min(100, Math.round((delta / 6000) * 60));

              this.options.onLocalLevelChange?.(Math.max(0, level));
            }

            this.lastBytesSent = bytesSent;
          }
        })
        .catch(() => undefined)
        .finally(() => {
          reading = false;
        });
    }, 150);
  }

  private extractBytesSent(stats: unknown): number | undefined {
    if (!(stats instanceof Map)) {
      return undefined;
    }

    for (const value of stats.values()) {
      if (
        typeof value === "object" &&
        value !== null &&
        (value as Record<string, unknown>).type === "outbound-rtp" &&
        typeof (value as Record<string, unknown>).bytesSent === "number"
      ) {
        return (value as Record<string, unknown>).bytesSent as number;
      }
    }

    return undefined;
  }

  private stopLocalLevelPolling(): void {
    if (!this.localLevelTimer) {
      return;
    }

    clearInterval(this.localLevelTimer);
    this.localLevelTimer = undefined;
    this.lastEnergySnapshot = undefined;
    this.lastBytesSent = undefined;
    this.options.onLocalLevelChange?.(0);
  }

  private updateRemoteConsumerState(payload: MediaConsumerStateMessage["payload"]): void {
    const record = this.remoteConsumers.get(payload.consumerId);

    if (!record) {
      return;
    }

    record.activeChannelIds = payload.activeChannelIds;
    record.producerUserId = payload.producerUserId;
    record.producerUsername = payload.producerUsername;
    this.updateMix(this.mixSettings);
    this.emitRemoteTalkers();
  }
}

export function createMobileMediaController(
  options: MobileMediaControllerOptions,
): MobileMediaController {
  return new MobileMediaController(options);
}
