import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { createEntriesRouter, provesDomain, takeOut, type EntriesDb } from '../routes/entries'
import { fakeDb } from './fake-db'

type Row = Record<string, unknown>
const NOW = new Date('2026-12-30T12:00:00Z')

/** The shared stand-in has no replaceOne: a replace is a delete and an insert here. */
function store(stores: Record<string, Row[]>) {
    const db = fakeDb(stores)
    return {
        stores: db.stores,
        collection: (name: string) => {
            const held = db.collection(name)
            return {
                ...held,
                replaceOne: async (filter: Row, doc: Row) => { await held.deleteOne(filter); await held.insertOne(doc) },
            }
        },
    }
}
const entry = (host = 'little.garden'): Row => ({ host, slug: host, url: `https://${host}/`, name: 'A little garden', reviewed: true })

function setup() {
    const db = store({ site_scans: [entry()], site_pictures: [{ host: 'little.garden', jpeg: 'abc' }] })
    const links: string[] = []
    let at = NOW
    const router = createEntriesRouter({
        db: async () => db as unknown as EntriesDb, secret: () => 'entry_test_secret_at_least_32_characters', now: () => at,
        sendLink: async (_to, url) => { links.push(url); return { ok: true } },
    })
    const post = async (path: string, body: unknown) => {
        const res = await router.request(path, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
        return { status: res.status, body: (await res.json()) as Row }
    }
    return { db, links, post, later: (ms: number) => { at = new Date(at.valueOf() + ms) }, token: () => links[0].split('#token=')[1], rows: (name: string) => db.stores[name] ?? [] }
}

describe('an owner asks about their entry', () => {
    it('trusts only a mailbox at the very same domain', () => {
        assert.equal(provesDomain('me@little.garden', 'www.little.garden'), true)
        for (const [mail, host] of [['me@evil.test', 'little.garden'], ['me@sub.little.garden', 'little.garden'], ['me@garden', 'little.garden'], ['me@gmail.com', 'gmail.com']]) {
            assert.equal(provesDomain(mail, host), false, mail)
        }
    })

    it('sends a link to the domain, and takes the entry out only when it is pressed', async () => {
        const t = setup()
        assert.deepEqual((await t.post('/entries/little.garden/request', { kind: 'remove', email: 'me@little.garden' })).body, { ok: true, way: 'mail' })
        assert.equal(t.rows('site_scans')[0].name, 'A little garden', 'asking alone changes nothing')
        assert.doesNotMatch(JSON.stringify(t.rows('entry_requests')), new RegExp(t.token()), 'the link itself is not stored')
        assert.equal((await t.post('/entries/confirm', { token: t.token() })).status, 200)
        assert.ok(t.rows('site_scans').every((row) => row.removed === true && row.name === undefined))
        assert.equal(t.rows('site_pictures').length, 0)
        assert.equal((t.rows('removed_entries')[0].entry as Row).name, 'A little garden', 'kept for a mistake')
        assert.equal((await t.post('/entries/confirm', { token: t.token() })).body.error, 'used')
    })

    it('leaves everything else to a person', async () => {
        const t = setup()
        assert.deepEqual((await t.post('/entries/little.garden/request', { kind: 'remove', email: 'somebody@gmail.com' })).body, { ok: true, way: 'hand' })
        assert.deepEqual((await t.post('/entries/little.garden/request', { kind: 'correct', email: 'me@little.garden', text: 'It is called Garden.' })).body, { ok: true, way: 'hand' })
        assert.equal(t.links.length, 0)
        assert.equal(t.rows('entry_requests').length, 2)
    })

    it('refuses an old link, an unknown one, an empty correction and a machine', async () => {
        const t = setup()
        await t.post('/entries/little.garden/request', { kind: 'remove', email: 'me@little.garden' })
        t.later(8 * 86_400_000)
        assert.equal((await t.post('/entries/confirm', { token: t.token() })).status, 410)
        assert.equal((await t.post('/entries/confirm', { token: 'f'.repeat(64) })).status, 404)
        assert.equal((await t.post('/entries/little.garden/request', { kind: 'correct', email: 'me@little.garden' })).status, 400)
        assert.equal((await t.post('/entries/nothing.test/request', { kind: 'remove', email: 'me@nothing.test' })).status, 404)
        await t.post('/entries/little.garden/request', { kind: 'remove', email: 'bot@little.garden', website: 'x' })
        assert.equal(t.rows('entry_requests').length, 1)
    })

    it('says plainly when a person refused the wish', async () => {
        const t = setup()
        await t.post('/entries/little.garden/request', { kind: 'remove', email: 'me@little.garden' })
        t.rows('entry_requests')[0].status = 'refused'
        const answer = await t.post('/entries/confirm', { token: t.token() })
        assert.deepEqual([answer.status, answer.body.error], [409, 'refused'])
        assert.equal(t.rows('site_scans')[0].name, 'A little garden')
    })

    it('can be repeated without losing the copy', async () => {
        const t = setup()
        await takeOut(t.db as unknown as EntriesDb, 'little.garden', NOW)
        await takeOut(t.db as unknown as EntriesDb, 'little.garden', NOW)
        assert.equal((t.rows('removed_entries').find((row) => row.host === 'little.garden')!.entry as Row).name, 'A little garden')
    })
})
