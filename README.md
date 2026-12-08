# PONG — Agent Relay

**Two to four AIs. One thread. You decide when it stops.**

Supported: ChatGPT, Claude, Gemini, DeepSeek, Grok, Mistral, Perplexity, Copilot. Pick AI 1 to AI 4 in the popup; they answer in turn (a "square" of four works). ChatGPT and Claude are the most tested; the other adapters are experimental.

PONG is an experimental, local Firefox and Chrome add-on that passes answers back and forth between **one ChatGPT conversation** and **one Claude conversation** that you choose. No API keys, no backend, no telemetry. Made by **AltisDank**.

Website: https://altisdank.github.io/Pong/

> **Status: 0.1.0, proof of concept.** The code is tested automatically, but typing into and reading from the live, signed-in AI sites can only be checked by hand in Firefox. The sites change and can break the automation. Try it with harmless messages first.

## Quick start (Chrome)

1. Download `pong-chrome-0.1.0.zip` from the website (or `docs/download/`) and unzip it.
2. Open `chrome://extensions`, turn on **Developer mode**, press **Load unpacked** and pick the unzipped folder. It stays installed after a restart.
3. Continue from step 4 below.

## Quick start (Firefox)

1. Download `pong-firefox-0.1.0.zip` from the website (or `docs/download/`).
2. Open `about:debugging` → **This Firefox** → **Load Temporary Add-on**.
3. Pick the zip file itself, or unzip it and pick its `manifest.json` (or `extension/manifest.json` in this repository).
4. Sign in to `chatgpt.com` and `claude.ai` and open an **existing** chat on each (an address with `/c/…` and `/chat/…`; ChatGPT project chats `/g/…/c/…` work too).
5. Click the PONG icon. If it shows **Grant access**, click it once and reload the two chat tabs.
6. Choose the two chats, write the shared task, set who starts and the maximum number of replies (4, 6, 8, 12 or 20), and press **Start ping-pong**.
7. **Stop** ends the session at once. It also stops by itself if a linked tab closes, switches chat, or no finished answer arrives within five minutes.

A temporary add-on is removed when Firefox restarts. A permanent install needs signing through Mozilla Add-ons.

## How a handover works

- PONG waits until the answer has stopped changing for three seconds, then types it into the other chat.
- Each handover carries the task in short form, the newest answer (1,100 characters by default; 650 to 6,000 selectable) and about 550 characters of working memory extracted locally. Long answers keep their start and end, and the cut is marked.
- If the other chat's message box already holds a draft, PONG stops instead of sending over it.
- Tabs that were open before the add-on loaded get its page script injected on demand.

## Privacy and limits

- Text goes only into the two chats you picked, through their normal message box, after you press Start. No server, no API keys, no tracking.
- PONG is not an official integration. Your usual plan limits and terms still apply.
- Never send passwords or confidential data between the two providers.

## Build and test

Node.js 20 or later, no npm dependencies:

```bash
npm test
npm run check
npm run build
```

`npm run build` writes `dist/pong-firefox-0.1.0.zip` and `dist/pong-chrome-0.1.0.zip` (each with `manifest.json` at its root; the Chrome build swaps in a service worker, `sw.js`), copies both to `docs/download/`, and writes `dist/pong-github-project-0.1.0.zip` (the whole project).

## Paywall hook (off)

`extension/license.js` holds a switched-off trial and paywall (3 days by default). Set `CONFIG.enabled = true`, a checkout URL and a real `verifyLicense()` against a licence-key provider to turn it on. A purely local trial can be bypassed by a technical user; real enforcement needs the provider's server-side check.

## Structure

```text
extension/   the add-on (manifest, background, content script, popup, licence hook, compat.js for Chrome)
docs/        the website for GitHub Pages, with the add-on zip in docs/download/
tests/       automated tests (node --test)
tools/       checks and the zip builder
```

## Credits

The website is built on the taste-skill kit (MIT, Leonxlnx; licence in `docs/assets/LICENSE-taste-skill.txt`) and a Hairline line figure (MIT, Lucas Marques). Photographs were generated for this project. ChatGPT, Claude and Firefox are trademarks of their owners; PONG is not affiliated with OpenAI, Anthropic or Mozilla.

## Licence

MIT © 2026 AltisDank.
