# CueCommX glossary

Domain terms come from `CONTEXT.md`; this glossary also names the seams used in architecture reviews.

- **Operator session**: one authenticated live connection for a user, carrying talk, listen, all-page, direct-call, and IFB state.
- **Operator-session coordination**: the server-side logic that interprets operator commands and produces live outcomes across Operator sessions.
- **Operator-session projection**: the shared interpretation of server messages into Operator session and Channel chat client state changes and platform-neutral presentation effects. Lives in `@cuecommx/core`; the web and mobile operator clients are the two adapters.
- **Outcome dispatch**: the shared application of Operator-session coordination results and Channel chat outcomes across transport, audit, integration, projection, recording, timer, and media-routing effects. Channel chat remains a sibling concern: its logic stays in `ChannelChatModule`, while both concerns share outcome serialization and transport delivery.
- **Operator-session rejection**: the shared interpretation of a rejected Operator-session coordination command, media request, or Channel chat command into a `signal:error` message and an optional transport disconnect carrying the caller's close directive (code, detach reason, and close reason). Lives in `apps/server/src/realtime/rejection.ts`; the command modules and the transport cross the same interface.
- **Channel chat**: per-channel text traffic that shares transport with live comms but is separate from Operator-session coordination.
- **Media wire translation**: the shared mapping between CueCommX protocol media types and mediasoup transport types used to set up Operator session audio. Lives in `@cuecommx/core`; the web and mobile operator clients cross the same interface.
- **Integration configuration**: the resolved `CUECOMMX_*` settings for OSC, GPIO, Tally, and StreamDeck adapters, parsed once in `apps/server/src/config.ts` and carried on `CueCommXConfig`.
