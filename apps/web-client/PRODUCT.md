# Product

<!-- impeccable:product-schema 1 -->

## Platform

web

## Users

Live-production crew members and the production/technical director share this one operator surface. The director is not a separate persona with a separate app: they are a crew member with extra privileges, and the `admin` / `operator` / `user` roles plus per-channel talk and listen permissions decide what any given person can do (confirmed by the user, 2026-10-25).

The surface is opened in a browser on whatever device the crew member has — phone, tablet, or laptop — during setup and while a show is running. It is used one-handed in a working environment where the operator is also doing another job, and it stays open for the length of the show.

## Product Purpose

CueCommX is a software-defined professional intercom for live production teams. It turns any phone, tablet, or laptop on the local network into a comms station, replacing dedicated hardware and cloud talk systems.

Success means the whole crew is on comms minutes after a Linux host starts the Docker container: the admin creates the roster and channels, each crew member joins from their device, arms audio, and can talk and listen on the channels that matter to their role.

## Positioning

CueCommX runs entirely on the local network. There are no cloud accounts, no dedicated intercom hardware, and no per-seat fees, and the server is a LAN box the production owns.

That is the claim a hosted or hardware intercom vendor cannot truthfully copy without abandoning its delivery model. Every feature decision has to survive the same test: it must work with no internet connection and no vendor service.

## Operating Context

- **Show day.** The server runs as a container on a Linux host on the production LAN. Crew members open the web app from the host's address, often discovered by mDNS, QR code, or a typed IP.
- **Channel structure follows the production.** Typical channels are Production, Audio, Video/Camera, Lighting, and Stage. Each person sees only the channels their permissions expose, in their own saved order.
- **Comms are continuous.** Talk, listen, All-Page, direct calls, IFB feeds, and channel chat all happen while the show is live; state changes must be readable without stopping work.
- **Audio needs arming.** Browser autoplay rules mean the operator must deliberately arm audio before monitoring works; the surface has to make that state obvious and recoverable.
- **The network is local and imperfect.** Wi-Fi can drop, devices sleep, and operators may need to reconnect mid-show without losing their place in the channel list.
- **Devices are mixed.** The same browser surface serves a phone in a pocket, a tablet on a stand, and a laptop at the director's position.
- **iOS browsers need HTTPS** for WebRTC on non-localhost origins; deployments may use the included self-signed CA.

## Capabilities and Constraints

Confirmed capabilities of this surface, from the implementation and project docs:

- Operator sign-in against the local roster, plus first-run setup when no admin exists yet.
- Per-channel talk and listen with momentary push-to-talk, latching, and VOX talk modes; keyboard shortcuts for the core talk action.
- All-Page announcements, direct calls, and IFB (interrupted foldback) for admins and operators.
- Per-channel chat that shares the WebSocket transport but is a separate concern from live talk routing.
- Per-user channel ordering, persisted to the server as a profile.
- Audio device selection, input level metering, echo cancellation, noise suppression, auto gain, and a preflight audio test.
- Live visibility of who is talking, connection quality, recording state, and tally state.
- Notification sounds for calls, standby, GO, All-Page, direct calls, chat, connection loss/restore, and push-to-talk, individually configurable.
- Reconnection that restores the Operator session rather than forcing a fresh sign-in.

Technical constraints that future work must preserve:

- **LAN-only.** No cloud dependency, no SaaS assumption, no WAN-first workflow.
- **One producer per user**, routed server-side to every channel that is active for talk. Client-side mixing stays a client concern; the server owns routing.
- **Two WebRTC transports per client** (one send, one receive) over mediasoup.
- Wire types live in `@cuecommx/protocol`; shared session logic lives in `@cuecommx/core` and must stay portable to React Native, so browser-only APIs stay behind boundaries.
- The app is served by the same Fastify server that handles media and Operator-session coordination.
- Terminology: use **Operator session**, **Operator-session coordination**, and **Channel chat** as defined in `CONTEXT.md`; do not call these "realtime" generically.

Recorded open decisions (not established, do not invent):

- No accessibility standard or specific accessibility need has been confirmed.
- No confirmed brand voice, logo system, or visual asset library.
- No settled policy for which features are admin-only versus operator-visible in the UI.

## Brand Commitments

- Product name: **CueCommX**. The name is fixed.
- No voice, logo, typography, or asset commitment has been confirmed yet (user, 2026-10-25: "nothing binding yet"). Do not treat the incumbent CSS or any current styling as a brand standard.

## Evidence on Hand

Real product material that future design work may draw on:

- `README.md` — product summary, feature list, architecture, deployment path.
- `CONTEXT.md` — authoritative domain language for Operator sessions and Channel chat.
- `01-PRODUCT-DESIGN.md`, `02-MVP-DESIGN.md`, `03-POST-MVP-FEATURES.md` — vision, MVP scope, and planned features.
- `DEPLOY.md` and `certs/README.md` — how the LAN host is deployed and how HTTPS is configured.
- The running web client itself, including its audio preflight, settings, and in-show states.

Known absences that future work must not fabricate: no customer testimonials, named productions, benchmarks, pricing claims, or press coverage exist in this repository. Do not write them into the interface.

## Product Principles

1. **On-air reliability outranks expression.** A control that looks impressive but costs a second of clarity during a live cue is a regression.
2. **Talk is the primary verb.** Every layout decision should make talking and listening faster to read and reach than chat, settings, or profile work.
3. **Live state must be legible at a glance.** Who is talking, what is latched, what is recording, and whether audio is armed should be answerable without reading a paragraph or opening a panel.
4. **The LAN is the product boundary.** No feature may assume internet access, a vendor account, or a cloud fallback.
5. **One product, several surfaces.** The web and mobile clients must agree on session truth, channel state, and terminology even when their interaction models differ.
