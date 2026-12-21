import type { MediaRtpCapabilities, MediaTransportOptions } from "@cuecommx/protocol";
import type { RtpParameters as MediasoupRtpParameters } from "mediasoup-client/types";
import { describe, expect, it } from "vitest";

import {
  toMediasoupRtpCapabilities,
  toMediasoupRtpParameters,
  toMediasoupTransportOptions,
  toProtocolRtpParameters,
} from "../src/index.js";

describe("primitive parameter normalization", () => {
  it("drops unsupported values while keeping primitive parameters", () => {
    const wire = toProtocolRtpParameters({
      codecs: [
        {
          mimeType: "audio/opus",
          payloadType: 111,
          clockRate: 48_000,
          parameters: {
            enabled: true,
            label: "cuecommx",
            nested: { ignored: true },
            unset: undefined,
          },
        },
      ],
    });

    expect(wire.codecs[0].parameters).toEqual({
      enabled: true,
      label: "cuecommx",
    });
  });

  it("omits a map whose values are all unsupported", () => {
    const wire = toProtocolRtpParameters({
      codecs: [
        {
          mimeType: "audio/opus",
          payloadType: 111,
          clockRate: 48_000,
          parameters: { nested: { ignored: true } },
        },
      ],
    });

    expect(wire.codecs[0].parameters).toBeUndefined();
  });
});

describe("toProtocolRtpParameters", () => {
  it("keeps supported RTP header extensions and normalizes primitive parameters", () => {
    const rtpParameters = {
      codecs: [
        {
          mimeType: "audio/opus",
          payloadType: 111,
          clockRate: 48_000,
          channels: 2,
          parameters: {
            useinbandfec: 1,
            extra: {
              ignored: true,
            },
          },
          rtcpFeedback: [],
        },
      ],
      encodings: [
        {
          ssrc: 12345,
        },
      ],
      headerExtensions: [
        {
          encrypt: false,
          id: 1,
          parameters: {
            mid: "0",
          },
          uri: "urn:ietf:params:rtp-hdrext:sdes:mid",
        },
        {
          encrypt: false,
          id: 99,
          parameters: {},
          uri: "urn:cuecommx:unsupported",
        },
      ],
      mid: "0",
      rtcp: {
        cname: "cuecommx",
        mux: true,
        reducedSize: true,
      },
    } as unknown as MediasoupRtpParameters; // includes an out-of-protocol URI to exercise filtering

    expect(toProtocolRtpParameters(rtpParameters)).toMatchObject({
      codecs: [
        {
          mimeType: "audio/opus",
          parameters: {
            useinbandfec: 1,
          },
        },
      ],
      headerExtensions: [
        {
          id: 1,
          uri: "urn:ietf:params:rtp-hdrext:sdes:mid",
        },
      ],
      mid: "0",
      rtcp: { cname: "cuecommx", mux: true, reducedSize: true },
    });
  });

  it("defaults optional encodings, header extensions, feedback and rtcp", () => {
    expect(
      toProtocolRtpParameters({
        codecs: [
          {
            mimeType: "audio/opus",
            payloadType: 111,
            clockRate: 48_000,
          },
        ],
      }),
    ).toEqual({
      codecs: [
        {
          mimeType: "audio/opus",
          payloadType: 111,
          clockRate: 48_000,
          channels: undefined,
          parameters: undefined,
          rtcpFeedback: [],
        },
      ],
      encodings: [],
      headerExtensions: [],
      mid: undefined,
      rtcp: undefined,
    });
  });
});

describe("toMediasoupRtpParameters", () => {
  it("maps codecs, encodings, header extensions and rtcp back to mediasoup", () => {
    expect(
      toMediasoupRtpParameters({
        codecs: [
          {
            mimeType: "audio/opus",
            payloadType: 111,
            clockRate: 48_000,
            channels: 2,
            parameters: { useinbandfec: 1 },
            rtcpFeedback: [],
          },
        ],
        encodings: [{ ssrc: 12345, maxBitrate: 32_000 }],
        headerExtensions: [
          {
            id: 1,
            uri: "urn:ietf:params:rtp-hdrext:sdes:mid",
            parameters: { mid: "0" },
          },
        ],
        mid: "0",
        rtcp: { cname: "cuecommx", mux: true, reducedSize: true },
      }),
    ).toEqual({
      codecs: [
        {
          mimeType: "audio/opus",
          payloadType: 111,
          clockRate: 48_000,
          channels: 2,
          parameters: { useinbandfec: 1 },
          rtcpFeedback: [],
        },
      ],
      encodings: [
        {
          codecPayloadType: undefined,
          dtx: undefined,
          maxBitrate: 32_000,
          rid: undefined,
          scalabilityMode: undefined,
          ssrc: 12345,
        },
      ],
      headerExtensions: [
        {
          encrypt: undefined,
          id: 1,
          parameters: { mid: "0" },
          uri: "urn:ietf:params:rtp-hdrext:sdes:mid",
        },
      ],
      mid: "0",
      rtcp: { cname: "cuecommx", mux: true, reducedSize: true },
    });
  });

  it("round-trips rtcp mux across the seam", () => {
    const wire = toProtocolRtpParameters({
      codecs: [{ mimeType: "audio/opus", payloadType: 111, clockRate: 48_000 }],
      rtcp: { cname: "cuecommx", mux: false, reducedSize: true },
    });

    expect(toMediasoupRtpParameters(wire).rtcp).toEqual({
      cname: "cuecommx",
      mux: false,
      reducedSize: true,
    });
  });
});

describe("mediasoup option mappers", () => {
  const routerCapabilities: MediaRtpCapabilities = {
    codecs: [
      {
        kind: "audio",
        mimeType: "audio/opus",
        preferredPayloadType: 111,
        clockRate: 48_000,
        channels: 2,
        parameters: {
          useinbandfec: 1,
        },
        rtcpFeedback: [],
      },
    ],
    headerExtensions: [
      {
        direction: "sendrecv",
        kind: "audio",
        preferredEncrypt: false,
        preferredId: 1,
        uri: "urn:ietf:params:rtp-hdrext:sdes:mid",
      },
    ],
  };

  const transportOptions: MediaTransportOptions = {
    direction: "send",
    id: "transport-1",
    iceCandidates: [
      {
        foundation: "foundation",
        ip: "10.0.0.25",
        port: 40_000,
        priority: 1,
        protocol: "udp",
        type: "host",
      },
    ],
    iceParameters: {
      iceLite: true,
      password: "password",
      usernameFragment: "ufrag",
    },
    dtlsParameters: {
      fingerprints: [
        {
          algorithm: "sha-256",
          value: "AA:BB:CC",
        },
      ],
      role: "auto",
    },
  };

  it("converts router capabilities and transport options for mediasoup-client", () => {
    expect(toMediasoupRtpCapabilities(routerCapabilities)).toMatchObject({
      codecs: [
        {
          mimeType: "audio/opus",
          preferredPayloadType: 111,
        },
      ],
      headerExtensions: [
        {
          preferredId: 1,
          uri: "urn:ietf:params:rtp-hdrext:sdes:mid",
        },
      ],
    });
    expect(toMediasoupTransportOptions(transportOptions)).toMatchObject({
      id: "transport-1",
      iceCandidates: [
        {
          address: "10.0.0.25",
          ip: "10.0.0.25",
          port: 40_000,
        },
      ],
      dtlsParameters: {
        role: "auto",
        fingerprints: [{ algorithm: "sha-256", value: "AA:BB:CC" }],
      },
    });
  });

  it("prefers an explicit ICE address when present", () => {
    const translated = toMediasoupTransportOptions({
      ...transportOptions,
      iceCandidates: [
        {
          ...transportOptions.iceCandidates[0],
          address: "192.168.0.25",
        },
      ],
    });

    expect(translated.iceCandidates[0].address).toBe("192.168.0.25");
  });

  it("defaults a missing header extension kind to audio", () => {
    const translated = toMediasoupRtpCapabilities({
      codecs: routerCapabilities.codecs,
      headerExtensions: [
        {
          uri: "urn:ietf:params:rtp-hdrext:sdes:mid",
          preferredId: 1,
        },
      ],
    });

    expect(translated.headerExtensions?.[0].kind).toBe("audio");
  });

  it("rejects incomplete router capabilities from the server", () => {
    expect(() =>
      toMediasoupRtpCapabilities({
        codecs: [
          {
            kind: "audio",
            mimeType: "audio/opus",
            clockRate: 48_000,
            channels: 2,
            parameters: {},
            rtcpFeedback: [],
          },
        ],
        headerExtensions: [],
      }),
    ).toThrow("preferred payload type");

    expect(() =>
      toMediasoupRtpCapabilities({
        codecs: [
          {
            kind: "audio",
            mimeType: "audio/opus",
            preferredPayloadType: 111,
            clockRate: 48_000,
            channels: 2,
            parameters: {},
            rtcpFeedback: [],
          },
        ],
        headerExtensions: [
          {
            uri: "urn:ietf:params:rtp-hdrext:sdes:mid",
          },
        ],
      }),
    ).toThrow("preferred header extension id");
  });
});
