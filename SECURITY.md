# Security model

PONG is a local browser add-on that writes messages only in *the two tabs you choose*. It has no server, collects no data and uses no API keys. The source is in `extension/`.

**Risks:** site changes can break or misdirect the automation. AI answers can contain attacker-controlled text, so each receiving AI should treat relayed text as untrusted. Do not send passwords or sensitive data. Long code blocks can be cut by the token saver. Two AIs can go in circles: keep a reply limit.

**Safeguards:** explicit start, explicit tab choice, session ID, tab ID and URL checks, a maximum number of replies, no automatic restart, no external HTTP requests, bounded handover size, a clear Stop button. The `scripting` permission is used only to inject the add-on's own `content.js` into the two chosen tabs. No `eval`, no secret tokens, no remote code.

**Report a problem:** open an issue in this repository. Never post secrets in an issue.
