"""A window over a chat (ChatGPT's sign-in box) or a Send button that does nothing must stop the group chat
with a clear reason, not hang, and must not leave PONG's text behind. Usage: python3 tests/e2e/blocked.py dist/chrome"""
import asyncio, tempfile, sys, os
from playwright.async_api import async_playwright
EXT = os.path.abspath(sys.argv[1] if len(sys.argv) > 1 else 'dist/chrome')
MOCK = os.path.join(os.path.dirname(os.path.abspath(__file__)), 'mock')
async def main():
    async with async_playwright() as pw:
        ctx = await pw.chromium.launch_persistent_context(tempfile.mkdtemp(), headless=True, channel='chromium', executable_path=os.getenv('CHROMIUM_PATH'),
            ignore_default_args=['--disable-extensions'],
            args=[f'--disable-extensions-except={EXT}', f'--load-extension={EXT}'])
        def make_handler(page_file):
            async def handler(route):
                if route.request.url.endswith('/__mock/common.js'):
                    await route.fulfill(path=f'{MOCK}/common.js', content_type='text/javascript')
                else:
                    await route.fulfill(path=f'{MOCK}/{page_file}', content_type='text/html')
            return handler
        await ctx.route('https://chatgpt.com/**', make_handler('chatgpt.html'))
        await ctx.route('https://claude.ai/**', make_handler('claude.html'))
        for _ in range(40):
            if ctx.service_workers: break
            await asyncio.sleep(0.25)
        ext = ctx.service_workers[0].url.split('/')[2]
        page_query = sys.argv[2] if len(sys.argv) > 2 else 'modal=1'
        gpt = await ctx.new_page(); await gpt.goto('https://chatgpt.com/?' + page_query)
        cl = await ctx.new_page(); await cl.goto('https://claude.ai/new')
        await asyncio.sleep(1)
        pop = await ctx.new_page(); await pop.goto(f'chrome-extension://{ext}/popup.html'); await asyncio.sleep(1)
        ids = dict(await pop.evaluate("browser.tabs.query({}).then(t=>t.map(x=>[new URL(x.url).hostname,x.id]))"))
        await pop.select_option('#slot0', str(ids['chatgpt.com'])); await pop.select_option('#slot1', str(ids['claude.ai']))
        # Simulate a user who has only allowed access to the two selected sites.
        await pop.evaluate('''() => {
          browser.permissions.contains = async ({origins}) =>
            origins.length === 2 && origins.includes('https://chatgpt.com/*') && origins.includes('https://claude.ai/*');
        }''')
        await pop.fill('#mission', 'Testa att ett fönster över chatten ger ett tydligt fel.')
        await pop.click('#start')
        if page_query.startswith('reload'):
            await gpt.wait_for_function('window.__got.length === 1')
            await gpt.reload()
        for _ in range(90):
            s = (await pop.evaluate("browser.runtime.sendMessage({kind:'PONG_GET'})"))['session']
            if s['status'] != 'running': break
            await asyncio.sleep(0.5)
        s = (await pop.evaluate("browser.runtime.sendMessage({kind:'PONG_GET'})"))['session']
        notice = await pop.text_content('#notice')
        print('status:', s['status'], '| error:', s.get('error'), '| popup says:', notice)
        sent = await gpt.evaluate('window.__got.length')
        left = await gpt.evaluate("document.querySelector('textarea').value")
        print('text left in the box:', repr(left[:40]))
        if page_query.startswith('reload'):
            ok = s['status'] == 'error' and 'pending message' in s['error'] and sent == 0
        elif page_query.startswith('modal'):
            ok = s['status'] == 'error' and 'window over the chat' in (s.get('error') or '') and 'Logga in' in s['error'] and sent == 0
        else:
            ok = s['status'] == 'error' and 'could not press Send' in (s.get('error') or '') and sent == 0 and left == ''
        print('BLOCKED', 'PASS' if ok else 'FAIL')
        await ctx.close()
        sys.exit(0 if ok else 1)
asyncio.run(main())
