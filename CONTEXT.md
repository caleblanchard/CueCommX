# CueCommX

CueCommX is a local-network intercom for live production teams. This context captures the live-operations terms that shape the deepest seams in the server and client modules.

## Language

**Operator session**:
One authenticated live connection for a user, carrying talk, listen, all-page, direct-call, and IFB state.
_Avoid_: websocket session, realtime connection

**Operator-session coordination**:
The server-side logic that interprets operator commands and produces live outcomes across Operator sessions.
_Avoid_: realtime service, signaling hub

**Channel chat**:
Per-channel text traffic that shares transport with live comms but is separate from Operator-session coordination.
_Avoid_: signaling, realtime coordination

**Media wire translation**:
The shared mapping between CueCommX protocol media types and the mediasoup transport types used to set up Operator session audio. Lives in `@cuecommx/core`; the web and mobile operator clients cross the same interface.
_Avoid_: media controller mapping, mediasoup adapter

**Integration configuration**:
The resolved `CUECOMMX_*` settings for OSC, GPIO, Tally, and StreamDeck adapters, parsed once in `apps/server/src/config.ts` and carried on `CueCommXConfig`.
_Avoid_: env parsing in app wiring, build*Config helpers

## Relationships

- **Operator-session coordination** reads and updates **Operator session** state
- **Channel chat** shares transport with **Operator-session coordination** but remains a sibling concern
- Both operator clients cross **Media wire translation** when establishing Operator session audio
- **Integration configuration** supplies the OSC, GPIO, Tally, and StreamDeck adapters wired into **Operator-session coordination**

## Example dialogue

> **Dev:** "When an operator starts All-Page, does **Channel chat** belong in the same module?"
> **Domain expert:** "No — **Operator-session coordination** should own the live talk/listen consequences, while **Channel chat** stays a sibling concern on the same transport."

## Flagged ambiguities

- "realtime" was being used for both **Operator-session coordination** and **Channel chat** — resolved: use the more specific term for each concern.
