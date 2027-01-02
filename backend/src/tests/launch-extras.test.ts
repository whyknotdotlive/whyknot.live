import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { createLaunchExtrasRouter, openOffer, type ExtrasDb } from '../routes/launch-extras'
import { counterWords, liveCounterSvg, type Counter } from '../utils/live-counter'
import { signMakerSession } from '../utils/maker-session'
import { fakeDb } from './fake-db'

type Row = Record<string, unknown>
const SECRET = 'extras_test_secret_at_least_32_characters'
const JPEG = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(120, 7)]).toString('base64')
const launch = (more: Row = {}): Row => ({ slug: 'little', name: 'Little', tagline: 'Grows.', url: 'https://little.garden', makerHandle: 'nina', status: 'queued', slotDate: '2026-10-05', votes: 3, comments: 0, ...more })

async function setup(rows: Row[], at = '2027-01-05T09:00:00Z') {
    const db = fakeDb({ submissions: rows })
    const router = createLaunchExtrasRouter({ db: async () => db as unknown as ExtrasDb, secret: () => SECRET, now: () => new Date(at), memoryMs: 0 })
    const key = await signMakerSession({ slug: 'little', makerHandle: 'nina' }, SECRET)
    const call = async (method: string, path: string, body?: unknown, token: string | null = key) => {
        const res = await router.request(path, { method, headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) }, ...(body ? { body: JSON.stringify(body) } : {}) })
        return { status: res.status, type: res.headers.get('Content-Type') ?? '', body: res.headers.get('Content-Type')?.includes('json') ? await res.json() as Row : await res.text() }
    }
    return { db, call }
}

describe('pictures a maker adds', () => {
    it('takes four, from the maker only, and shows them to the public once the launch is in', async () => {
        const t = await setup([launch()])
        assert.equal((await t.call('POST', '/submissions/little/pictures', { jpeg: JPEG }, null)).status, 401)
        assert.equal((await t.call('POST', '/submissions/little/pictures', { jpeg: JPEG }, 'nonsense')).status, 404)
        assert.equal((await t.call('POST', '/submissions/little/pictures', { jpeg: Buffer.alloc(120, 1).toString('base64') })).status, 400)
        for (let i = 0; i < 4; i += 1) assert.equal((await t.call('POST', '/submissions/little/pictures', { jpeg: JPEG })).status, 201)
        assert.equal((await t.call('POST', '/submissions/little/pictures', { jpeg: JPEG })).status, 409)
        assert.ok(t.db.stores.submissions[0].updatedAt, 'the launch is marked as changed, so an older look cannot approve it')
        const id = String(t.db.stores.launch_pictures[0].pictureId)
        assert.equal((await t.call('GET', `/launches/little/pictures/${id}`)).status, 404, 'nobody has read it yet')
        t.db.stores.submissions[0].status = 'approved'
        assert.equal((await t.call('GET', `/launches/little/pictures/${id}`)).type, 'image/jpeg')
        assert.equal(((await t.call('GET', '/launches/little/more')).body as { pictures: string[] }).pictures.length, 4)
        assert.equal((await t.call('DELETE', `/submissions/little/pictures/${id}`)).status, 409, 'a read launch stays as it was read')
    })
})

describe('an offer', () => {
    it('is gone after its last day', () => {
        const offer = { text: '20% off', code: 'KNOT', until: '2027-01-05' }
        assert.deepEqual(openOffer(offer, new Date('2027-01-05T22:00:00Z')), offer)
        assert.equal(openOffer(offer, new Date('2027-01-06T00:00:00Z')), null)
        assert.equal(openOffer({ until: 'soon' }, new Date()), null)
    })
})

describe('launching again', () => {
    const words = { changed: 'It has a whole new editor and works without a network.' }
    it('waits sixty days after voting closed, needs words, and goes to a person', async () => {
        const early = await setup([launch({ status: 'approved' })], '2026-12-01T00:00:00Z')
        assert.deepEqual([(await early.call('POST', '/submissions/little/again', words)).body], [{ ok: false, error: 'too_soon', from: '2026-12-11' }])
        const t = await setup([launch({ status: 'approved' })])
        assert.equal((await t.call('POST', '/submissions/little/again', { changed: 'new' })).status, 400)
        const sent = (await t.call('POST', '/submissions/little/again', words)).body as Row
        assert.equal(sent.slug, 'little-again-2')
        assert.equal((await t.call('GET', '/submissions/little-again-2/pictures', undefined, String(sent.editToken))).status, 200, 'its own key opens it')
        const next = t.db.stores.submissions[1]
        assert.deepEqual([next.status, next.slotDate, next.againOf, next.votes], ['queued', '2027-01-11', 'little', undefined])
        assert.equal((await t.call('POST', '/submissions/little/again', words)).status, 409)
    })
})

describe('the live counter', () => {
    const counter: Counter = { name: 'A & <b>', votes: 1, state: 'open', place: 2, of: 9, opens: '2027-01-11', theme: 'light' }
    it('says what is true in each state and lets no markup through', () => {
        assert.equal(counterWords(counter), 'now 2 of 9, 1 vote')
        assert.equal(counterWords({ ...counter, state: 'closed', votes: 1200 }), 'finished 2 of 9, 1,200 votes')
        assert.match(counterWords({ ...counter, state: 'not_open' }), /^opens 11 Jan/)
        assert.doesNotMatch(liveCounterSvg(counter), /<b>/)
    })
    it('answers 404 for a launch nobody has read', async () => {
        const t = await setup([launch()])
        assert.equal((await t.call('GET', '/launches/little/live.svg')).status, 404)
    })
})
