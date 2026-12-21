import type {
  DtlsParameters as MediasoupDtlsParameters,
  RtpCapabilities as MediasoupRtpCapabilities,
  RtpParameters as MediasoupRtpParameters,
  TransportOptions as MediasoupTransportOptions,
} from "mediasoup-client/types";
import type {
  MediaDtlsParameters,
  MediaParameterMap,
  MediaRtpCapabilities,
  MediaRtpHeaderExtensionUri,
  MediaRtpParameters,
  MediaTransportOptions,
} from "@cuecommx/protocol";

/**
 * Translation between CueCommX protocol media types and mediasoup-client's
 * types. Both operator clients cross this seam, so the mapping lives in core
 * instead of being duplicated in each platform adapter. Mediasoup's real types
 * are imported rather than hand-copied: a change in mediasoup is then a compile
 * error here, not a silent drift in two clients.
 */
const SUPPORTED_HEADER_EXTENSION_URIS = new Set<MediaRtpHeaderExtensionUri>([
  "urn:ietf:params:rtp-hdrext:sdes:mid",
  "urn:ietf:params:rtp-hdrext:sdes:rtp-stream-id",
  "urn:ietf:params:rtp-hdrext:sdes:repaired-rtp-stream-id",
  "urn:ietf:params:rtp-hdrext:ssrc-audio-level",
  "urn:3gpp:video-orientation",
  "urn:ietf:params:rtp-hdrext:toffset",
  "http://www.ietf.org/id/draft-holmer-rmcat-transport-wide-cc-extensions-01",
  "http://www.webrtc.org/experiments/rtp-hdrext/abs-send-time",
  "http://www.webrtc.org/experiments/rtp-hdrext/abs-capture-time",
  "http://www.webrtc.org/experiments/rtp-hdrext/playout-delay",
  "https://aomediacodec.github.io/av1-rtp-spec/#dependency-descriptor-rtp-header-extension",
]);

function isSupportedHeaderExtensionUri(uri: string): uri is MediaRtpHeaderExtensionUri {
  return SUPPORTED_HEADER_EXTENSION_URIS.has(uri as MediaRtpHeaderExtensionUri);
}

function toMediasoupParameterMap(
  parameters: MediaParameterMap | undefined,
): Record<string, unknown> | undefined {
  if (!parameters) {
    return undefined;
  }

  return { ...parameters };
}

function toProtocolParameterMap(
  parameters: Record<string, unknown> | undefined,
): MediaParameterMap | undefined {
  if (!parameters) {
    return undefined;
  }

  const entries = Object.entries(parameters).filter((entry): entry is [string, string | number | boolean | null] => {
    const value = entry[1];
    return (
      value === null ||
      typeof value === "boolean" ||
      typeof value === "number" ||
      typeof value === "string"
    );
  });

  if (entries.length === 0) {
    return undefined;
  }

  return Object.fromEntries(entries);
}

function toMediasoupDtlsParameters(
  dtlsParameters: MediaDtlsParameters,
): MediasoupDtlsParameters {
  return {
    role: dtlsParameters.role,
    fingerprints: dtlsParameters.fingerprints.map((fingerprint) => ({
      algorithm: fingerprint.algorithm,
      value: fingerprint.value,
    })),
  };
}

export function toMediasoupRtpCapabilities(
  routerRtpCapabilities: MediaRtpCapabilities,
): MediasoupRtpCapabilities {
  return {
    codecs: routerRtpCapabilities.codecs.map((codec) => {
      if (codec.preferredPayloadType === undefined) {
        throw new Error("CueCommX router capabilities are missing a preferred payload type.");
      }

      return {
        kind: codec.kind,
        mimeType: codec.mimeType,
        preferredPayloadType: codec.preferredPayloadType,
        clockRate: codec.clockRate,
        channels: codec.channels,
        parameters: toMediasoupParameterMap(codec.parameters),
        rtcpFeedback: codec.rtcpFeedback ?? [],
      };
    }),
    headerExtensions: routerRtpCapabilities.headerExtensions.map((extension) => {
      if (extension.preferredId === undefined) {
        throw new Error("CueCommX router capabilities are missing a preferred header extension id.");
      }

      return {
        kind: extension.kind ?? "audio",
        uri: extension.uri,
        preferredId: extension.preferredId,
        preferredEncrypt: extension.preferredEncrypt,
        direction: extension.direction,
      };
    }),
  };
}

export function toMediasoupRtpParameters(
  rtpParameters: MediaRtpParameters,
): MediasoupRtpParameters {
  return {
    codecs: rtpParameters.codecs.map((codec) => ({
      mimeType: codec.mimeType,
      payloadType: codec.payloadType,
      clockRate: codec.clockRate,
      channels: codec.channels,
      parameters: toMediasoupParameterMap(codec.parameters),
      rtcpFeedback: codec.rtcpFeedback ?? [],
    })),
    encodings: rtpParameters.encodings.map((encoding) => ({
      codecPayloadType: encoding.codecPayloadType,
      dtx: encoding.dtx,
      maxBitrate: encoding.maxBitrate,
      rid: encoding.rid,
      scalabilityMode: encoding.scalabilityMode,
      ssrc: encoding.ssrc,
    })),
    headerExtensions: rtpParameters.headerExtensions.map((extension) => ({
      encrypt: extension.encrypt,
      id: extension.id,
      parameters: toMediasoupParameterMap(extension.parameters),
      uri: extension.uri,
    })),
    mid: rtpParameters.mid,
    rtcp: rtpParameters.rtcp
      ? {
          cname: rtpParameters.rtcp.cname,
          mux: rtpParameters.rtcp.mux,
          reducedSize: rtpParameters.rtcp.reducedSize,
        }
      : undefined,
  };
}

export function toProtocolRtpParameters(
  rtpParameters: MediasoupRtpParameters,
): MediaRtpParameters {
  return {
    codecs: rtpParameters.codecs.map((codec) => ({
      mimeType: codec.mimeType,
      payloadType: codec.payloadType,
      clockRate: codec.clockRate,
      channels: codec.channels,
      parameters: toProtocolParameterMap(codec.parameters),
      rtcpFeedback: codec.rtcpFeedback ?? [],
    })),
    encodings: (rtpParameters.encodings ?? []).map((encoding) => ({
      codecPayloadType: encoding.codecPayloadType,
      dtx: encoding.dtx,
      maxBitrate: encoding.maxBitrate,
      rid: encoding.rid,
      scalabilityMode: encoding.scalabilityMode,
      ssrc: encoding.ssrc,
    })),
    headerExtensions: (rtpParameters.headerExtensions ?? []).flatMap((extension) => {
      if (!isSupportedHeaderExtensionUri(extension.uri)) {
        return [];
      }

      return [
        {
          encrypt: extension.encrypt,
          id: extension.id,
          parameters: toProtocolParameterMap(extension.parameters),
          uri: extension.uri,
        },
      ];
    }),
    mid: rtpParameters.mid,
    rtcp: rtpParameters.rtcp
      ? {
          cname: rtpParameters.rtcp.cname,
          mux: rtpParameters.rtcp.mux,
          reducedSize: rtpParameters.rtcp.reducedSize,
        }
      : undefined,
  };
}

export function toMediasoupTransportOptions(
  transport: MediaTransportOptions,
): MediasoupTransportOptions {
  return {
    id: transport.id,
    iceParameters: {
      usernameFragment: transport.iceParameters.usernameFragment,
      password: transport.iceParameters.password,
      iceLite: transport.iceParameters.iceLite,
    },
    iceCandidates: transport.iceCandidates.map((candidate) => ({
      foundation: candidate.foundation,
      priority: candidate.priority,
      address: candidate.address ?? candidate.ip,
      ip: candidate.ip,
      protocol: candidate.protocol,
      port: candidate.port,
      type: candidate.type,
      tcpType: candidate.tcpType,
    })),
    dtlsParameters: toMediasoupDtlsParameters(transport.dtlsParameters),
  };
}
