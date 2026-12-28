import { describe, it, afterEach } from 'node:test'
import assert from 'node:assert'
import { createPageCounter } from './page-counter'

type Listener = () => void
const globals = globalThis as unknown as { window?: unknown; document?: unknown }

function install(pathname: string, visibility: 'visible' | 'hidden', consent: string | null = '{"analytics":true}') {
    const listeners: Listener[] = []
    globals.window = {
        localStorage: {getItem: () => consent}, addEventListener: () => {},
        location: { pathname, hostname: 'localhost', origin: 'http://localhost:10000' },
    }
    globals.document = {
        visibilityState: visibility,
        addEventListener: (_event: string, listener: Listener) => {
            listeners.push(listener)
        },
    }
    return listeners
}

function recorder() {
    const calls: Array<{ url: string; init: RequestInit }> = []
    const fetchImpl = async (url: string, init: RequestInit) => {
        calls.push({ url, init })
        return { ok: true }
    }
    return { calls, fetchImpl }
}

afterEach(() => {
    delete globals.window
    delete globals.document
})

describe('page counter', () => {
    it('sends one path to our own API and nothing else', async () => {
        install('/launches/acme', 'visible')
        const { calls, fetchImpl } = recorder()
        createPageCounter(fetchImpl).init()

        assert.strictEqual(calls.length, 1)
        assert.match(calls[0].url, /\/api\/views$/)
        assert.deepStrictEqual(JSON.parse(String(calls[0].init.body)), { path: '/launches/acme' })
        assert.strictEqual(calls[0].init.method, 'POST')
        assert.strictEqual(calls[0].init.keepalive, true)
    })

    it('counts one view per page, not one per call', async () => {
        install('/pricing', 'visible')
        const { calls, fetchImpl } = recorder()
        const counter = createPageCounter(fetchImpl)
        counter.init()
        counter.init()
        assert.strictEqual(calls.length, 1)
    })

    it('counts a return to a different page again', async () => {
        install('/sites', 'visible')
        const { calls, fetchImpl } = recorder()
        createPageCounter(fetchImpl).init()

        install('/makers', 'visible')
        createPageCounter(fetchImpl).init()
        assert.strictEqual(calls.length, 2)
        assert.deepStrictEqual(JSON.parse(String(calls[1].init.body)), { path: '/makers' })
    })

    it('does not count a page that was never shown, and counts it when it is', async () => {
        const listeners = install('/blog', 'hidden')
        const { calls, fetchImpl } = recorder()
        createPageCounter(fetchImpl).init()
        assert.strictEqual(calls.length, 0, 'a hidden page is not a view')

        ;(globals.document as { visibilityState: string }).visibilityState = 'visible'
        for (const listener of listeners) listener()
        assert.strictEqual(calls.length, 1)
        assert.deepStrictEqual(JSON.parse(String(calls[0].init.body)), { path: '/blog' })
    })

    it('denies missing, false, malformed, string and inaccessible consent; strips private report IDs', () => {
        const {calls,fetchImpl}=recorder();
        for(const choice of [null,'{}','broken','{"analytics":false}','{"analytics":"true"}']) { install('/contact','visible',choice); createPageCounter(fetchImpl).init() }; assert.equal(calls.length,0);
        install('/contact','visible'); (globals.window as any).localStorage.getItem=()=>{throw Error('denied')}; createPageCounter(fetchImpl).init(); assert.equal(calls.length,0);
        install('/screener/report/private-id/','visible'); createPageCounter(fetchImpl).init(); assert.deepEqual(JSON.parse(String(calls[0].init.body)),{path:'/screener/report/'}); assert.equal(calls[0].init.referrerPolicy,'no-referrer'); assert.equal(calls[0].init.credentials,'omit');
    });
    it('honors affirmative consent in place, then withdrawal on a different tab', () => {
        install('/first','visible',null); const w=globals.window as any, events=new Map(); let choice: string|null=null;
        w.localStorage.getItem=()=>choice; w.addEventListener=(name:string, fn:Function)=>events.set(name,fn);
        const {calls,fetchImpl}=recorder(), counter=createPageCounter(fetchImpl); counter.init(); assert.equal(calls.length,0);
        choice='{"analytics":true}'; events.get('cookie-consent-update')(); counter.init(); assert.equal(calls.length,1);
        choice=null; w.location.pathname='/second'; events.get('storage')({key:null}); counter.init(); assert.equal(calls.length,1);
    });
    it('never lets a failed count break the page', () => {
        install('/sites', 'visible')
        const failing = async () => {
            throw new Error('network down')
        }
        assert.doesNotThrow(() => createPageCounter(failing).init())
    })
})
