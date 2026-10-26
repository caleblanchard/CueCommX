# Product

<!-- impeccable:product-schema 1 -->

## Platform

adaptive

## Users

Live-production crew members and the production/technical director, using the phone that is already in their pocket instead of a dedicated belt pack. The director is a crew member with extra privileges, not a separate app or persona (confirmed by the user, 2026-10-25).

The phone is used while its owner is doing another job: camera operating, stage work, audio, lighting. It is held in one hand, clipped to a belt, or set down within reach, usually with an earpiece or a headset connected. Sessions last the whole show, including when the screen is locked or the app is in the background.

## Product Purpose

CueCommX is a software-defined professional intercom for live production teams. This app turns an iOS or Android phone into a full comms station on the production's local network: join the server, arm audio, and talk and listen on the assigned channels.

Success is that a crew member can join and be reliably on comms within seconds of opening the app, and that comms keep working when the phone is pocketed, the screen locks, or the app is backgrounded.

## Positioning

The mobile app carries the same LAN-only promise as the rest of CueCommX: no cloud account, no vendor service, no per-seat fee. Its differentiator on a phone is that it uses the platform's own background and lock-screen capabilities (iOS Live Activity, Android foreground service) so a phone behaves like production hardware rather than a browser tab.

## Operating Context

- **Joining is the first obstacle.** The crew member has to find the server before anything else: mDNS discovery on the LAN, a QR code shown by the admin panel, or a typed server URL. The app remembers the last successful server.
- **Audio is armed deliberately.** WebRTC on a phone requires an explicit audio session; the app must make "microphone not armed" impossible to miss and recoverable in one action.
- **Talk has more than one style.** Momentary push-to-talk, latching, and hands-free modes exist because camera operators, stage hands, and directors hold the phone differently.
- **The screen goes away.** The show does not pause for the lock screen. Talk state and key channel status must remain visible and controllable from the lock screen / notification surface where the platform allows it.
- **Earpiece versus speaker is a social decision.** Private IFB and director feeds belong in an earpiece; a stage-floor conversation may need the speaker.
- **An admin can change the state remotely.** Force-mute, unlatch, and other admin actions arrive as notices and must be understood immediately.
- **Network conditions vary.** Wi-Fi handoff, battery pressure, and background restrictions are normal, not exceptional; reconnection must preserve the Operator session.

## Capabilities and Constraints

Confirmed capabilities of this surface:

- Server discovery via mDNS/zeroconf, QR-code scanning, and manual server URL entry, with the chosen server saved locally.
- PIN sign-in against the local roster, and saving the user's profile back to the server.
- Audio arming, mic test, and device routing between earpiece and speaker.
- Per-channel talk and listen with momentary hold, latched toggle, and hands-free behavior; All-Page; channel chat; per-user channel ordering with reset to default.
- iOS Live Activity showing talk and key channel state from the lock screen.
- Android foreground service keeping the audio session alive while backgrounded.
- Visible connection state, reconnection, and admin-originated notices such as force-mute and unlatch.
- Settings and sign-out.

Technical constraints that future work must preserve:

- **Native build required.** Expo Go is unsupported; the app runs through Expo prebuild/dev-client with local native modules under `apps/mobile/modules/*`. Native dependency or config-plugin changes require a clean prebuild.
- **LAN-only.** No cloud dependency, no remote account, no WAN-first assumptions.
- **One producer per user**, routed server-side to every channel active for talk; two WebRTC transports (send and receive); client mixing stays on the client.
- Shared session and wire logic comes from `@cuecommx/core` and `@cuecommx/protocol`. Browser-only APIs must not leak into shared code.
- **Platform differences are real and intentional.** iOS uses Live Activity; Android uses a foreground service. Design language may follow each OS's expectations, but product truth and terminology must not diverge.
- Terminology follows `CONTEXT.md`: Operator session, Operator-session coordination, Channel chat.

Recorded open decisions (not established, do not invent):

- No accessibility standard has been confirmed.
- No confirmed brand voice or asset system.
- No stated minimum OS version or device-support matrix beyond the Expo/React Native configuration.
- No offline or degraded-audio behavior has been defined beyond reconnect.

## Brand Commitments

- Product name: **CueCommX**.
- No voice, logo, or asset commitment is confirmed (user, 2026-10-25: "nothing binding yet"). Current styling is not a brand standard.

## Evidence on Hand

- `apps/mobile/App.tsx` — the shipped single-screen operator flow, including discovery, sign-in, audio arming, talk controls, chat, and settings.
- `apps/mobile/src/` — session, runtime, discovery, and mobile feedback logic, plus their tests.
- `apps/mobile/modules/cuecommx-live-activity` and `modules/cuecommx-foreground-service` — the native capabilities behind lock-screen and background behavior.
- `README.md` and `DEPLOY.md` — mobile build path, LAN requirements, and the HTTPS constraint for iOS WebRTC.
- `CONTEXT.md` — domain language.

Known absences: no customer stories, production credits, benchmarks, or pricing claims exist in this repository. Do not invent them.

## Product Principles

1. **One tap from pocket to talking.** Joining, arming, and talking should each be a single obvious action.
2. **Never lose comms to the screen.** Locking or backgrounding the phone must not silently end the audio session or hide whether the user is live.
3. **The phone is a tool, not a toy.** Targets stay reachable one-handed, state stays readable in motion, and nothing decorative competes with talk.
4. **Platform-native where it buys reliability.** Use the OS's own lock-screen and background mechanisms rather than fighting them.
5. **Same truth as the web.** Channel state, permissions, talkers, and terminology match the operator web app, even though the interaction model differs.
