# PONG — AI group chat

**Up to four AIs. One group chat. One agreed answer.**

PONG is a local Firefox and Chrome add-on that puts **two to four AI chats** you already have open (ChatGPT, Claude, Gemini, DeepSeek, Grok, Mistral, Perplexity, Copilot) in one group chat. They take turns, each one hears what the others said, and the last one writes the group's final answer. No API keys, no backend, no telemetry. Made by **AltisDank**.

Website: https://altisdank.github.io/Pong/

> **Status: 0.2.1.** Version 0.2.0 ran a full group chat on the live ChatGPT and Gemini sites (December 2026). Claude and DeepSeek are tested against copies of their pages; Grok, Mistral, Perplexity and Copilot are experimental. Chat sites change their pages, so try it with harmless messages first.

## Quick start

**Chrome:** download `pong-chrome-0.2.1.zip` from the website (or `docs/download/`) and unzip it. Open `chrome://extensions`, turn on **Developer mode**, press **Load unpacked** and pick the unzipped folder.

**Firefox:** download `pong-firefox-0.2.1.zip`, open `about:debugging` → **This Firefox** → **Load Temporary Add-on** and pick the zip. (A temporary add-on is removed when Firefox restarts; a permanent install needs signing through Mozilla Add-ons.)

Then:

1. Open each AI you want in its own tab and sign in. A fresh new chat is fine.
2. Click the PONG icon and select the tabs to include. If it shows **Grant access**, press it and reload the AI tabs once.
3. Pick AI 1 to AI 4, write the topic, choose who starts and how many messages in total (4 to 20), and press **Start group chat**.
4. PONG brings each AI to the front when it is its turn. Keep the browser window visible: chat sites stop drawing their answer in a hidden tab.
5. When it is done, the popup shows the final answer with a **Copy** button. **Stop** (in the popup or on the page) ends the chat at once.

## How the group chat works

- Every message starts with a short tag, `PONG #abcde`, so PONG can find its own message on the page and read only the answer that comes after it. Answers that were already on the page never count.
- The first time an AI is spoken to, it gets the rules and the topic. After that it gets everything the others wrote since its last turn (the newest message up to 1,500 characters by default, older ones half of that). Long answers keep their start and end, and the cut is marked.
- PONG knows when an answer is finished from each site's own signal, not from button labels, so it works in any interface language: ChatGPT's `data-message-complete`, Gemini's finished-response footer, Claude's `data-is-streaming="false"`. Other sites fall back to "text unchanged and no stop button".
- The last message asks for the final answer. PONG stores it and shows it in the popup.
- A status pill at the top of the page shows what PONG is doing in that tab, with a Stop button.
- It stops with a clear reason instead of hanging: a closed tab, a tab that leaves the AI site, a sign-in or other window over the chat, a draft already in the message box, or an AI that does not start answering.
- After a browser restart or an add-on update, PONG never continues or posts on its own.

## Privacy and limits

- Text goes only into the chats you picked, through their normal message box, after you press Start.
- PONG is not an official integration. Your usual plan limits and terms on each site still apply.
- Never send passwords or confidential data between providers.

## Build and test

Node.js 20 or later, no npm dependencies:

```bash
npm test          # unit tests: messages, group-chat order, errors (node --test)
npm run check     # manifest, permissions, syntax
npm run build     # dist/pong-firefox-0.2.1.zip, dist/pong-chrome-0.2.1.zip, copies to docs/download/
```

Browser tests (Python + Playwright with Chromium), against copies of how the real pages behave (2026 ChatGPT page, Gemini, Claude, DeepSeek; Swedish labels; answers that only render on frames; an old answer already on the page):

```bash
python3 tests/e2e/groupchat.py dist/chrome   # four AIs, two rounds, final answer
python3 tests/e2e/blocked.py dist/chrome           # a sign-in window stops the chat with a clear message
python3 tests/e2e/blocked.py dist/chrome stuck=1   # a Send button that does nothing: clear message, box emptied
python3 tests/e2e/blocked.py dist/chrome reload=1  # lost message after reload, no automatic resend
```

## Paywall hook (off)

`extension/license.js` holds a switched-off trial and paywall (3 days by default). Set `CONFIG.enabled = true`, a checkout URL and a real `verifyLicense()` against a licence-key provider to turn it on. A purely local trial can be bypassed by a technical user; real enforcement needs the provider's server-side check.

## Structure

```text
extension/   the add-on: manifest, background (group chat), content.js (site adapters), popup, licence hook, compat.js for Chrome
docs/        the website for GitHub Pages, with the add-on zips in docs/download/
tests/       unit tests (node --test) and browser tests in tests/e2e/
tools/       checks and the zip builder
```

## Credits

The website is built on the taste-skill kit (MIT, Leonxlnx; licence in `docs/assets/LICENSE-taste-skill.txt`) and a Hairline line figure (MIT, Lucas Marques). Photographs were generated for this project. ChatGPT, Claude, Gemini, DeepSeek and Firefox are trademarks of their owners; PONG is not affiliated with OpenAI, Anthropic, Google, DeepSeek or Mozilla.

## Licence

MIT © 2026 AltisDank.
