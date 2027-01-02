import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { createLivePagesRouter } from '../routes/live-pages'
import { remember, type LiveDb } from '../utils/live-data'

const NOW = new Date('2027-01-06T12:00:00Z')
const launch = (slug: string, slotDate: string, votes: number, extra = {}) => ({ slug, name: slug.toUpperCase(), tagline: `About ${slug}`, url: `https://${slug}.example/`, status: 'approved', slotDate, votes, comments: 1, createdAt: new Date('2027-01-01'), ...extra })
const ROWS = {
    submissions: [launch('low', '2027-01-04', 2), launch('top', '2027-01-04', 9), launch('later', '2027-01-11', 0), launch('old', '2026-12-28', 50), launch('queued', '2027-01-11', 0, { status: 'queued' })],
    site_scans: [
        { host: 'kept.example', slug: 'kept.example', name: 'Kept', url: 'https://kept.example/', category: 'Fun', reviewed: true, addedAt: new Date('2027-01-02') },
        { host: 'hidden.example', slug: 'hidden.example', name: 'Hidden', url: 'https://hidden.example/', reviewed: true, hidden: true },
    ],
    site_texts: [{ key: 'home.lede', published: 'New words.' }],
    site_pictures: [],
} as Record<string, Record<string, unknown>[]>

const matches = (row: Record<string, unknown>, filter: Record<string, unknown>) => Object.entries(filter).every(([key, want]) => {
    if (want && typeof want === 'object' && '$ne' in want) return row[key] !== want.$ne
    if (want && typeof want === 'object' && '$in' in want) return (want.$in as unknown[]).includes(row[key])
    return row[key] === want
})
const db: LiveDb = { collection: (name) => ({
    find: (filter) => ({ sort: () => ({ limit: () => ({ toArray: async () => (ROWS[name] ?? []).filter((row) => matches(row, filter)) }) }) }),
    findOne: async (filter) => (ROWS[name] ?? []).find((row) => matches(row, filter)) ?? null,
}) }
const TEMPLATE = '<html><head><title>t</title><meta name="robots" content="noindex"></head><body><b data-fill="name"></b><i data-fill="standing" data-if="standing"></i><u data-if="waiting">soon</u><p data-fill="text.home.lede"></p><template data-rows="lead"><li data-fill="slug"></li></template><template data-rows="next"><li data-fill="slug"></li></template><template data-rows="sites"><li data-fill="slug"></li></template></body></html>'
const make = (fetchImpl = (async () => new Response(TEMPLATE)) as unknown as typeof fetch) => createLivePagesRouter({ db: async () => db, fetchImpl, now: () => NOW }).router

describe('live pages', () => {
    it('shows only the launches of this week, most votes first, without any job', async () => {
        const html = await (await make().request('/launches/')).text()
        assert.deepEqual([...html.matchAll(/<li(?:\s[^>]*)?>([^<]*)</g)].map((m) => m[1]), ['top', 'low'])
        assert.match(html, /New words\./)
    })
    it('gives a new launch a page of its own, with its standing once the week is open', async () => {
        const open = await make().request('/launches/low')
        assert.equal(open.status, 200)
        const html = await open.text()
        assert.match(html, />2 of 2</)
        assert.doesNotMatch(html, /soon|noindex/)
        const before = await (await make().request('/launches/later/')).text()
        assert.match(before, /soon/)
        assert.match(before, /noindex/)
    })
    it('does not tell a waiting launch from one that never was, and tells the truth about the rest', async () => {
        const [waiting, nobody] = [await make().request('/launches/queued/'), await make().request('/launches/nobody/')]
        assert.deepEqual([waiting.status, waiting.headers.get('location')], [404, null])
        assert.equal(nobody.status, 404)
        assert.equal(await waiting.text(), await nobody.text())
        assert.equal((await make().request('/sites/hidden.example/')).status, 410)
        assert.equal((await make().request('/sites/kept.example/')).status, 200)
    })
    it('lists only what is shown in the library', async () => {
        const html = await (await make().request('/discover/')).text()
        assert.match(html, /kept\.example/)
        assert.doesNotMatch(html, /hidden\.example/)
    })
    it('says it is down instead of showing half a page', async () => {
        const down = make((async () => { throw new Error('offline') }) as unknown as typeof fetch)
        const response = await down.request('/launches/')
        assert.equal(response.status, 503)
        assert.equal(response.headers.get('retry-after'), '60')
    })
})

describe('remember', () => {
    it('asks once for everyone, again after the time, and never keeps a failure', async () => {
        let asked = 0, at = 0, fail = false
        const memory = remember(async () => { asked += 1; if (fail) throw new Error('no'); return asked }, 10, () => at)
        assert.deepEqual(await Promise.all([memory.get(), memory.get()]), [1, 1])
        at = 11
        assert.equal(await memory.get(), 2)
        memory.clear(); fail = true
        await assert.rejects(memory.get())
        fail = false
        assert.equal(await memory.get(), 4)
    })
})
