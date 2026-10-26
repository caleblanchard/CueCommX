# Product

<!-- impeccable:product-schema 1 -->

## Platform

web

## Users

The primary user is the person who installs and runs CueCommX for a production: the admin or technical lead who owns the Linux host, the network, and the roster. That work happens in two very different moments:

1. **Install and setup day.** The host is up but the system is empty. This person creates the first admin, names the channels the production actually uses, adds the crew, and assigns what each person can hear and say.
2. **Show day, under pressure.** The show is live and something needs a decision: check who is connected, see active talkers and All-Page state, force-unlatch a stuck channel, or confirm a recording is running.

The same person is often also a crew member or director on the operator surface, so the admin panel must not assume a dedicated IT operator with time to read documentation.

## Product Purpose

The admin panel is the browser-based control room for the CueCommX server, served at `/admin` alongside the operator web app. It answers two questions: **is the system healthy right now?** and **who is allowed to do what?**

It owns the first-run setup, the roster and per-channel permissions, channel definitions, reusable channel groups, local recordings, and the integrations that connect CueCommX to the rest of the production (tally, OSC, StreamDeck/Companion, GPIO).

Success means a non-specialist can go from a fresh container to a working crew roster without editing config files, and can diagnose or correct a live problem in seconds.

## Positioning

Unlike a cloud intercom admin console, this panel manages a box that sits on the production network: it shows the server's own LAN address and connection QR, its protocol and version, its mDNS discovery state, and its local recordings. There is no account hierarchy, no billing, and no remote tenant to manage.

## Operating Context

- **Desktop-first, not desktop-only.** It is a browser surface, typically on a laptop at the tech position, but nothing critical should break on a tablet.
- **Setup is once; operation is periodic.** The roster and channel structure change between productions; the dashboard is checked before and during a show.
- **Live state is shared with the operator surface.** All-Page, active talkers, unlatch actions, and recording state come from the same server as the crew's Operator sessions.
- **Integrations are configured outside this UI in part.** OSC, GPIO, OBS/TSL tally, and StreamDeck settings are driven by server environment variables, with the panel reporting status and configuration, so it must be honest about what it can and cannot change from the browser.
- **Recordings are local files.** They live on the server, are listed and played in the panel, and never leave the LAN.
- **Failure is visible.** The panel has to distinguish "server unreachable" from "not signed in" from "no admin exists yet" without the user guessing.

## Capabilities and Constraints

Confirmed capabilities of this surface:

- First-run setup that creates the first admin account and PIN; ongoing PIN sign-in for admins.
- Dashboard: server identity, LAN address and connect QR, discovery/status, protocol version, connected users, channel count, managed users, active talkers, All-Page state, and emergency unlatch of a channel.
- Users: create, edit, and delete crew accounts; assign `admin` / `operator` / `user` roles; set per-channel talk and listen permissions; assign channel groups.
- Channels: create, edit, and delete channels, including the global-channel behavior that keeps confidence/monitor channels always visible.
- Groups: named sets of channels that control what a crew member sees, reusable across users.
- Integrations: recording controls and status, OBS WebSocket and TSL UMD tally status, OSC, StreamDeck/Companion, and GPIO reporting.
- Recordings: list local channel recordings and replay them with a timeline of talk segments.

Technical constraints that future work must preserve:

- **LAN-only**, served by the same Fastify server as the operator app; no cloud identity, billing, or remote administration.
- The panel is a separate React app built and served at `/admin`; it must not assume it owns the origin's root route.
- Admin actions are authorized server-side; the UI reflects permissions but does not invent its own.
- Wire types come from `@cuecommx/protocol`; do not duplicate admin models locally.
- Terminology follows `CONTEXT.md`: Operator session, Operator-session coordination, Channel chat.

Recorded open decisions (not established, do not invent):

- No accessibility standard has been confirmed.
- No confirmed brand voice or asset system.
- No stated multi-admin policy (how many admins, who can create admins, whether admins can be demoted).

## Brand Commitments

- Product name: **CueCommX**.
- No voice, logo, or asset commitment is confirmed (user, 2026-10-25: "nothing binding yet"). Current styling is not a brand standard.

## Evidence on Hand

- `apps/admin-ui/src/pages/` — the real page set (Dashboard, Users, Channels, Groups, Integrations) and their live states.
- `README.md` and `DEPLOY.md` — deployment path, admin panel location, firewall and TLS requirements.
- `.env.example`, `apps/server/src/config.ts` — the authoritative integration and server settings the panel reports.
- `CONTEXT.md` — domain language.

Known absences: no testimonials, customer names, pricing, or benchmarks. Do not fabricate them in admin copy.

## Product Principles

1. **Health first, configuration second.** The default view answers "is the show okay?" before it offers forms.
2. **Reversible, explicit admin actions.** Destructive or show-affecting actions (delete a user, delete a channel, unlatch everyone) name the consequence and never hide behind an icon alone.
3. **Honest system status.** Report what the server actually knows; never show a green state the panel has not verified.
4. **Setup without documentation.** First-run flow should be completable by the person who deployed the container, using the language of the production rather than server internals.
5. **The panel administers; it does not perform.** Live talk, listening, and mixing belong to the operator surfaces. The admin panel observes and corrects.
