import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { createMeRouter } from '../routes/me'
import { createMakerAuthRouter, safeBack, type MakerAuthDb } from '../routes/maker-auth'
import { CLEARED, FORMER_MAKER, KEPT, NOT_PERSONAL, type AccountDb } from '../utils/account-data'
import { INDEX_SPECS } from '../utils/mongo'
import { signMakerAuthSession } from '../utils/maker-session'
import { fakeDb } from './fake-db'

const SECRET = 'account_test_secret_at_least_32_characters'
type Row = Record<string, unknown>
const NOW = new Date('2026-12-30T12:00:00Z')

const maker = (handle: string): Row => ({ makerId: `id-${handle}`, handle, normalizedHandle: handle, email: `${handle}@example.com`, createdAt: NOW })
const launch = (slug: string, over: Row = {}): Row => ({
    slug, name: slug, tagline: 'A line', url: `https://${slug}.test/`, status: 'approved', makerHandle: 'asha', slotDate: '2026-12-28',
    createdAt: new Date('2026-12-20T00:00:00Z'), votes: 0, legacyVoteBase: 0, ...over,
})

function setup(stores: Record<string, Row[]>) {
    const db = fakeDb({ makers: [maker('asha'), maker('ben')], ...stores })
    const mails: string[] = []
    const router = createMeRouter({
        db: async () => db as unknown as AccountDb, secret: () => SECRET, now: () => NOW,
        sendDeletion: async (_to, url) => { mails.push(url); return { ok: true } },
    })
    const ask = async (method: string, path: string, handle: string | null, body?: unknown) => {
        const token = handle && await signMakerAuthSession({ makerId: `id-${handle}`, makerHandle: handle, email: `${handle}@example.com` }, SECRET)
        const res = await router.request(path, {
            method, headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
            ...(body === undefined ? {} : { body: JSON.stringify(body) }),
        })
        return { status: res.status, body: (await res.json()) as Row }
    }
    const askLink = async () => {
        await ask('POST', '/me/delete/ask', 'asha', { handle: '@Asha' })
        return mails.at(-1)?.split('#delete=')[1] ?? ''
    }
    return { db, mails, ask, askLink, rows: (name: string) => db.stores[name] ?? [] }
}

describe('my launches', () => {
    it('shows only my own, with the place among the week and the questions nobody answered', async () => {
        const t = setup({
            submissions: [launch('mine', { votes: 3 }), launch('other', { makerHandle: 'ben', votes: 5 }), launch('squat', { handleUnproven: true }),
                launch('next', { slotDate: '2027-01-04' }), launch('waiting', { status: 'changes_requested', reviewReason: 'Say what it costs.' })],
            comments: [
                { commentId: 'a', slug: 'mine', authorHandle: 'ben', body: 'How?', parentId: null },
                { commentId: 'b', slug: 'mine', authorHandle: 'ben', body: 'Why?', parentId: null },
                { commentId: 'c', slug: 'mine', authorHandle: 'asha', body: 'Like so.', parentId: 'a' },
            ],
        })
        const { body } = await t.ask('GET', '/me/launches', 'asha')
        const list = body.launches as Row[]
        assert.deepEqual(list.map((row) => row.slug).sort(), ['mine', 'next', 'waiting'])
        const mine = list.find((row) => row.slug === 'mine')!
        assert.deepEqual([mine.place, mine.of, mine.unanswered, mine.state], [2, 3, 1, 'open'])
        assert.equal(list.find((row) => row.slug === 'next')!.place, null)
        assert.equal(list.find((row) => row.slug === 'waiting')!.reviewReason, 'Say what it costs.')
    })
    it('answers nobody without a sign-in', async () => {
        for (const path of ['/me', '/me/launches', '/me/export']) assert.equal((await setup({}).ask('GET', path, null)).status, 401)
    })
})

describe('a copy of my data', () => {
    it('holds what I gave, and no secret or anybody else', async () => {
        const t = setup({
            claims: [{ makerId: 'id-asha', domain: 'asha.test', status: 'verified', method: 'dns', token: 'secret-proof', ownerEmail: 'asha@example.com' }],
            launch_votes: [{ slug: 'x', voterHandle: 'asha', makerId: 'id-asha', inboxHash: 'hash-of-inbox', createdAt: NOW }, { slug: 'x', voterHandle: 'ben', makerId: 'id-ben' }],
        })
        const text = JSON.stringify((await t.ask('GET', '/me/export', 'asha')).body)
        assert.match(text, /asha\.test/)
        assert.doesNotMatch(text, /secret-proof|hash-of-inbox|ben/)
    })
})

describe('deleting an account', () => {
    it('needs the typed name and the mail, and refuses while a plan runs', async () => {
        const t = setup({})
        assert.equal((await t.ask('POST', '/me/delete/ask', 'asha', { handle: 'ben' })).status, 400)
        assert.equal(t.mails.length, 0)
        assert.equal((await t.ask('POST', '/me/delete', null, { token: 'a'.repeat(64) })).status, 401)
        const paying = setup({ entitlements: [{ email: 'asha@example.com', status: 'active' }] })
        assert.deepEqual((await paying.ask('POST', '/me/delete/ask', 'asha', { handle: 'asha' })).body, { ok: false, error: 'plan_running' })
    })

    it('takes the person out of everything and keeps what belongs to others', async () => {
        const t = setup({
            submissions: [launch('public', { slotDate: '2026-12-21', story: 'my story' }), launch('draft', { status: 'queued' }), launch('open', { makerHandle: 'ben', votes: 2 }), launch('closed', { makerHandle: 'ben', slotDate: '2026-12-14', votes: 1 })],
            launch_votes: [
                { slug: 'open', voterHandle: 'asha', makerId: 'id-asha', inboxHash: 'h1' }, { slug: 'open', voterHandle: 'zoe', makerId: 'id-zoe' },
                { slug: 'closed', voterHandle: 'asha', makerId: 'id-asha', inboxHash: 'h1' },
                { slug: 'struck', voterHandle: 'asha', makerId: 'id-asha', inboxHash: 'h1', removedAt: NOW },
            ],
            comments: [{ commentId: 'a', slug: 'open', authorHandle: 'asha', authorName: 'asha', body: 'Hello', parentId: null, createdAt: NOW }, { commentId: 'b', slug: 'open', authorHandle: 'ben', body: 'Hi', parentId: 'a', createdAt: NOW }],
            reviews: [{ slug: 's', authorHandle: 'asha', body: 'Good', createdAt: NOW }],
            watches: [{ slug: 's', deviceKey: 'k', email: 'asha@example.com' }, { slug: 's', deviceKey: 'l', email: 'ben@example.com' }],
            newsletter_subscribers: [{ email: 'asha@example.com', unsubscribeToken: 'u1' }],
            payment_orders: [{ orderId: 'o1', email: 'asha@example.com' }],
        })
        const token = await t.askLink()
        assert.deepEqual((await t.ask('POST', '/me/delete', null, { token })).body, { ok: true, kept: [] })

        assert.deepEqual(t.rows('submissions').map((row) => row.slug).sort(), ['closed', 'open', 'public'], 'a draft goes, a public page stays')
        const page = t.rows('submissions').find((row) => row.slug === 'public')!
        assert.deepEqual([page.makerHandle, page.story, page.submittedBy], [FORMER_MAKER, '', undefined])
        assert.equal(t.rows('submissions').find((row) => row.slug === 'open')!.votes, 1, 'the open week is counted again')
        assert.equal(t.rows('submissions').find((row) => row.slug === 'closed')!.votes, 1, 'a closed week keeps its result')
        const struck = t.rows('launch_votes').find((row) => row.slug === 'struck')!
        assert.equal(struck.inboxHash, 'h1', 'a fake vote keeps its mark')
        const closed = t.rows('launch_votes').find((row) => row.slug === 'closed')!
        assert.deepEqual([closed.makerId, closed.inboxHash], [undefined, undefined])
        assert.match(String(closed.voterHandle), /^gone-/)
        assert.equal(t.rows('comments').find((row) => row.commentId === 'a')!.body, 'Deleted by its writer.')
        assert.equal(t.rows('comments').find((row) => row.commentId === 'b')!.body, 'Hi')
        assert.deepEqual([t.rows('reviews').length, t.rows('watches').length, t.rows('newsletter_subscribers').length], [0, 1, 0])
        assert.equal(t.rows('newsletter_unsubscribes')[0].emailHash, 'u1')
        assert.equal(t.rows('payment_orders').length, 1, 'proof of a sale is not touched')
        const gone = t.rows('makers').find((row) => row.makerId === 'id-asha')!
        assert.deepEqual([gone.gone, gone.normalizedHandle, String(gone.email).includes('@')], [true, 'asha', false])

        assert.equal((await t.ask('GET', '/me', 'asha')).status, 401, 'the old sign-in is over')
        assert.equal((await t.ask('POST', '/me/delete', null, { token })).status, 401, 'the link works once')
    })

    it('can be finished after a stop in the middle', async () => {
        const t = setup({ claims: [{ makerId: 'id-asha', ownerEmail: 'asha@example.com', domain: 'a.test' }] })
        const token = await t.askLink()
        const real = t.db.collection
        let broken = true
        t.db.collection = ((name: string) => {
            const held = real(name)
            return name === 'claims' && broken ? { ...held, deleteOne: async () => { throw new Error('gone away') } } : held
        }) as typeof real
        assert.deepEqual((await t.ask('POST', '/me/delete', null, { token })).body, { ok: false, error: 'not_finished' })
        broken = false
        assert.equal((await t.ask('POST', '/me/delete', null, { token })).status, 200)
        assert.equal(t.rows('claims').length, 0)
    })

    it('knows what to do with every collection the server keeps', () => {
        const known = new Set([...CLEARED, ...KEPT, ...NOT_PERSONAL])
        assert.deepEqual([...new Set(INDEX_SPECS.map((spec) => spec.collection))].filter((name) => !known.has(name)), [])
    })
})

describe('a first sign-in without a name', () => {
    function signIn() {
        const db = fakeDb({ makers: [maker('ben')] })
        const links: string[] = []
        const router = createMakerAuthRouter({
            db: async () => db as unknown as MakerAuthDb, secret: () => SECRET, now: () => NOW,
            sendMagicLink: async (_to, url) => { links.push(url); return { ok: true } }, sendNotice: async () => ({ ok: true }),
        })
        const post = async (path: string, body: unknown) => {
            const res = await router.request(path, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
            return { status: res.status, body: (await res.json()) as Row }
        }
        return { db, links, post }
    }

    it('sends the link, asks for a name, and keeps the link good until a name is free', async () => {
        const t = signIn()
        assert.equal((await t.post('/auth/maker/request', { email: 'new@example.com', back: '/launches/acme/', for: 'vote' })).status, 200)
        const held = new URLSearchParams(new URL(t.links[0]).hash.slice(1))
        assert.deepEqual([held.get('handle'), held.get('back'), held.get('for')], [null, '/launches/acme/', 'vote'])
        const token = held.get('token')!
        assert.deepEqual((await t.post('/auth/maker/verify', { token })).body, { ok: false, error: 'handle_needed' })
        assert.deepEqual((await t.post('/auth/maker/verify', { token, makerHandle: 'Ben' })).body, { ok: false, error: 'handle_taken' })
        const done = await t.post('/auth/maker/verify', { token, makerHandle: '@nina' })
        assert.deepEqual([done.status, done.body.isNew, (done.body.maker as Row).makerHandle], [200, true, 'nina'])
        assert.equal((await t.post('/auth/maker/verify', { token, makerHandle: 'nina2' })).status, 401, 'used once')
    })

    it('stops a link that only tries names', async () => {
        const t = signIn()
        await t.post('/auth/maker/request', { email: 'new@example.com' })
        const token = new URLSearchParams(new URL(t.links[0]).hash.slice(1)).get('token')!
        t.db.stores.maker_login_challenges[0].tries = 10
        assert.equal((await t.post('/auth/maker/verify', { token, makerHandle: 'free' })).status, 401)
    })

    it('goes back only to our own pages', () => {
        assert.equal(safeBack('/launches/acme/?a=1#comments'), '/launches/acme/?a=1#comments')
        for (const bad of [undefined, '', 'https://evil.test/', '//evil.test', '/\\evil.test', 'javascript:alert(1)', '/account/signin/', '/a\nb']) assert.equal(safeBack(bad), null, String(bad))
    })
})
