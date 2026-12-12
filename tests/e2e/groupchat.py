"""End-to-end check of a four-AI group chat in Chromium, against copies of how the real chat pages behave
(new 2026 ChatGPT page, Gemini, Claude, DeepSeek; Swedish button labels; answers that only render on frames;
an old finished answer already on the page). Usage: npm run build && python3 tests/e2e/groupchat.py dist/chrome"""
import asyncio, tempfile, sys, json, os
from playwright.async_api import async_playwright
EXT = os.path.abspath(sys.argv[1] if len(sys.argv) > 1 else 'dist/chrome')
MOCK = os.path.join(os.path.dirname(os.path.abspath(__file__)), 'mock')
SITES = [('Gemini', 'https://gemini.google.com/app', 'gemini.html'),
         ('DeepSeek', 'https://chat.deepseek.com/', 'deepseek.html'),
         ('ChatGPT', 'https://chatgpt.com/', 'chatgpt.html'),
         ('Claude', 'https://claude.ai/new', 'claude.html')]
async def main():
    async with async_playwright() as pw:
        ctx = await pw.chromium.launch_persistent_context(tempfile.mkdtemp(), headless=True, channel='chromium', executable_path=os.getenv('CHROMIUM_PATH'),
            ignore_default_args=['--disable-extensions'],
            args=[f'--disable-extensions-except={EXT}', f'--load-extension={EXT}'], viewport={'width': 1100, 'height': 800})
        def make_handler(page_file):
            async def handler(route):
                if route.request.url.endswith('/__mock/common.js'):
                    await route.fulfill(path=f'{MOCK}/common.js', content_type='text/javascript')
                else:
                    await route.fulfill(path=f'{MOCK}/{page_file}', content_type='text/html')
            return handler
        for name, url, f in SITES:
            await ctx.route(f'https://{url.split("/")[2]}/**', make_handler(f))
        for _ in range(40):
            if ctx.service_workers: break
            await asyncio.sleep(0.25)
        ext = ctx.service_workers[0].url.split('/')[2]
        pages = {}
        for name, url, f in SITES:
            pg = await ctx.new_page(); await pg.goto(url); pages[name] = pg
        await asyncio.sleep(1.0)
        pop = await ctx.new_page(); await pop.goto(f'chrome-extension://{ext}/popup.html'); await asyncio.sleep(1.0)
        opts = await pop.evaluate("[...document.querySelector('#slot0').options].map(o=>o.textContent)")
        print('popup lists:', opts)
        auto = await pop.evaluate("[0,1,2,3].map(i=>document.querySelector('#slot'+i).selectedOptions[0]?.textContent)")
        print('auto-filled:', auto)
        ids = dict(await pop.evaluate("browser.tabs.query({}).then(t=>t.map(x=>[new URL(x.url).hostname,x.id]))"))
        for i, (name, url, f) in enumerate(SITES):
            await pop.select_option(f'#slot{i}', str(ids[url.split('/')[2]]))
        # A previous message can be re-rendered before the site displays our own prompt.
        await pages['ChatGPT'].evaluate('''() => {
            window.replyFor = () => '4';
            const form = document.querySelector('form');
            form.addEventListener('submit', () => {
                const list = document.querySelector('ol');
                const user = list.querySelector('li[data-message-role=user]');
                const old = document.createElement('li');
                old.dataset.messageRole = 'assistant';
                old.dataset.messageComplete = '';
                old.textContent = 'OLD ANSWER';
                list.prepend(old);
                const prompt = user.textContent;
                user.textContent = '';
                setTimeout(() => user.textContent = prompt, 3600);
            }, {once: true});
        }''')
        await pop.fill('#mission', 'Vad är bästa sättet att lära sig spanska på tre månader?')
        await pop.select_option('#maxTurns', '8')
        await pop.click('#start')
        vis_samples = []
        s = None
        for t in range(240):
            s = (await pop.evaluate("browser.runtime.sendMessage({kind:'PONG_GET'})"))['session']
            if t % 4 == 0:
                vis_samples.append({n: await p.evaluate('document.visibilityState') for n, p in pages.items()})
            if s['status'] != 'running': break
            await asyncio.sleep(0.5)
        print('status:', s['status'], '| turn', s['turn'], '/', s['maxTurns'], '| error:', s.get('error'))
        for e in s['log']: print('  log:', e['text'])
        for n, p in pages.items():
            got = await p.evaluate('window.__got')
            print(f'{n}: received {len(got)} messages; mistakes: {await p.evaluate("window.__log")}')
        leaked = [n for n, p in pages.items() if any('OLD ANSWER' in m for m in (await p.evaluate('window.__got')))]
        print('old answer leaked into:', leaked or 'nobody')
        print('ChatGPT message 1 starts:', (await pages['ChatGPT'].evaluate('window.__got[0]'))[:160].replace('\n', ' | '))
        print('Final from', s.get('finalFrom'), ':', (s.get('final') or '')[:200])
        hidden_seen = sum(1 for v in vis_samples for x in v.values() if x == 'hidden')
        print('visibility samples with a hidden page:', hidden_seen, 'of', len(vis_samples) * 4)
        counts = [len(await p.evaluate('window.__got')) for p in pages.values()]
        ok = s['status'] == 'done' and not leaked and s.get('finalFrom') == 'Claude' and counts == [2, 2, 2, 2]
        assert s['transcript'][2]['text'] == '4', s
        print('E2E', 'PASS' if ok else 'FAIL')
        await ctx.close()
        sys.exit(0 if ok else 1)
asyncio.run(main())
