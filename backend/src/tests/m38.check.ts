/**
 * The second outside check (M38), point by point, against a real MongoDB with stand-in providers:
 *
 *   MAKER_TEST_MONGODB_URI=mongodb://127.0.0.1:27017 bun run test:db
 */
import { after, before, describe, it } from 'node:test'
import assert from 'node:assert'
import { MongoClient, type Db } from 'mongodb'
import { failRefund, finishRefund } from '../routes/refunds'
import { applyEntitlementGrant, applyEntitlementRevoke, recordPaymentEvent, selectEntitlement, type EntitlementsCollection } from '../utils/entitlements'
import { markPaid, refundVerdict, sendOnce, type SalesDb } from '../utils/sales'
import { createCatalogRouter, type CatalogDb } from '../routes/catalog'
import { createVotesRouter, type VotesDb } from '../routes/votes'
import { signMakerAuthSession } from '../utils/maker-session'
import { VOTES_PER_DAY } from '../utils/vote-rules'

// The site's own loader. Named at run time so the backend's compiler does not pull in the frontend.
const LOADER = '../../../frontend/src/lib/catalog-merge'

const uri = process.env.MAKER_TEST_MONGODB_URI
let client: MongoClient
let root: Db
let n = 0
/** A fresh database for each check. */
const fresh = () => client.db(`m38_${Date.now()}_${(n += 1)}`)
const made: Db[] = []
const database = () => { const db = fresh(); made.push(db); return db }
const sales = (db: Db) => db as unknown as SalesDb
const entitlements = (db: Db) => db.collection('entitlements') as unknown as EntitlementsCollection
const sleep = (ms: number) => new Promise((done) => setTimeout(done, ms))

before(async () => {
    assert.ok(uri, 'MAKER_TEST_MONGODB_URI is not set')
    client = await new MongoClient(uri).connect()
    root = client.db('admin')
    await root.command({ ping: 1 })
})
after(async () => {
    for (const db of made) await db.dropDatabase()
    await client?.close()
})

/** Runs `move` right after the first read of a collection: another process got there in between. */
function between(db: Db, name: string, move: () => Promise<unknown>): SalesDb {
    let done = false
    return {
        collection: (wanted: string) => {
            const real = db.collection(wanted)
            if (wanted !== name) return real
            return new Proxy(real, {
                get: (target, property) => {
                    const value = Reflect.get(target, property) as unknown
                    if (property !== 'findOne') return typeof value === 'function' ? value.bind(target) : value
                    return async (...args: unknown[]) => {
                        const row = await (value as (...a: unknown[]) => Promise<unknown>).apply(target, args)
                        if (!done) { done = true; await move() }
                        return row
                    }
                },
            })
        },
    } as unknown as SalesDb
}

describe('M38 point 2: a delayed failure of refund A never touches the newer attempt B', () => {
    const claim = (over: Record<string, unknown>) => ({
        _id: 'refund:pay_1' as never, want: 'refund', reference: 'WK-1', order: 'order_1', product: 'verified', email: 'b@example.com',
        askedAt: new Date('2026-12-03T10:00:00Z'), paymentId: 'pay_1', amount: 100, ...over,
    })
    const fail = (db: SalesDb) => failRefund({ db, paymentId: 'pay_1', refundId: 'rfnd_A', why: 'refund rfnd_A failed', send: async () => ({ ok: true }) })

    it('while B is being made (the claim still carries A)', async () => {
        const db = database()
        await db.collection('refund_claims').insertOne(claim({ state: 'working', refundId: 'rfnd_A', at: new Date() }))
        await fail(sales(db))
        assert.equal((await db.collection('refund_claims').findOne({}))!.state, 'working')
    })

    it('when B is recorded between the read and the write', async () => {
        const db = database()
        await db.collection('refund_claims').insertOne(claim({ state: 'sent', refundId: 'rfnd_A', at: new Date() }))
        const racing = between(db, 'refund_claims', () => db.collection('refund_claims').updateOne({}, { $set: { state: 'sent', refundId: 'rfnd_B', at: new Date(Date.now() + 1) } }))
        await fail(racing)
        const after = (await db.collection('refund_claims').findOne({}))!
        assert.deepEqual([after.state, after.refundId], ['sent', 'rfnd_B'])
    })

    it('a real failure of the recorded attempt still hands it over', async () => {
        const db = database()
        await db.collection('refund_claims').insertOne(claim({ state: 'sent', refundId: 'rfnd_A', at: new Date() }))
        await fail(sales(db))
        assert.equal((await db.collection('refund_claims').findOne({}))!.state, 'waiting')
        assert.ok(finishRefund)
    })
})

describe('M38 point 6: charges and cancellations arrive in any order', () => {
    const email = 'b@example.com'
    const charge = (id: string, at?: string, sub = 'sub_1') => ({
        email, tier: 'pro' as const, razorpaySubscriptionId: sub, razorpayPaymentId: id, ...(at ? { razorpayChargedAt: new Date(at) } : {}),
    })
    const held = async (db: Db) => (await db.collection('entitlements').findOne({ email }))!.tiers.pro

    it('an undated or equal-time other charge does not replace the one on record', async () => {
        const db = database()
        await applyEntitlementGrant(entitlements(db), charge('pay_feb', '2027-02-01T00:00:00Z'))
        await applyEntitlementGrant(entitlements(db), charge('pay_undated'))
        await applyEntitlementGrant(entitlements(db), charge('pay_twin', '2027-02-01T00:00:00Z'))
        assert.equal((await held(db)).razorpayPaymentId, 'pay_feb')
    })

    it('an undated record is not replaced by another undated charge', async () => {
        const db = database()
        await applyEntitlementGrant(entitlements(db), charge('pay_first'))
        await applyEntitlementGrant(entitlements(db), charge('pay_other'))
        assert.equal((await held(db)).razorpayPaymentId, 'pay_first')
        await applyEntitlementGrant(entitlements(db), charge('pay_next', '2027-03-01T00:00:00Z'))
        assert.equal((await held(db)).razorpayPaymentId, 'pay_next', 'a dated renewal still moves it on')
    })

    it('a subscription that ended stays ended, whatever arrives late, also when another one holds the tier', async () => {
        for (const other of [false, true]) {
            const db = database()
            await applyEntitlementGrant(entitlements(db), charge('pay_jan', '2027-01-01T00:00:00Z'))
            if (other) await applyEntitlementGrant(entitlements(db), charge('pay_new', '2027-01-20T00:00:00Z', 'sub_2'))
            await applyEntitlementRevoke(entitlements(db), { email, tier: 'pro', reason: 'cancelled', razorpaySubscriptionId: 'sub_1', ended: true } as never)
            await applyEntitlementGrant(entitlements(db), charge('pay_late', '2027-02-01T00:00:00Z'))
            const doc = (await db.collection('entitlements').findOne({ email }))!
            if (other) assert.equal(doc.tiers.pro.razorpaySubscriptionId, 'sub_2')
            else assert.equal(selectEntitlement(doc as never)?.status, 'cancelled')
        }
    })

    it('February arriving before January does not reopen the 14 days', async () => {
        const db = database()
        const rows = db.collection('subscriptions')
        await rows.insertOne({ subscriptionId: 'sub_1', email, plan: 'pro', status: 'active' })
        const mark = (paymentId: string, paidAt: string, currentEnd: string) =>
            markPaid(rows as never, { subscriptionId: 'sub_1' }, { paymentId, paidAt: new Date(paidAt), currentEnd: new Date(currentEnd) })
        const first = await mark('pay_feb', '2027-02-01T10:00:00Z', '2027-03-01T10:00:00Z')
        const second = await mark('pay_jan', '2027-01-01T10:00:00Z', '2027-02-01T10:00:00Z')
        const row = (await rows.findOne({}))!
        assert.deepEqual([first, second], [true, false], 'one "you paid" letter')
        assert.equal(row.paymentId, 'pay_jan')
        assert.equal(row.lastPaymentId, 'pay_feb')
        assert.equal(refundVerdict({ paidAt: row.paidAt, product: 'pro', status: 'active' } as never, new Date('2027-02-03T00:00:00Z')), 'late')
    })

    it('a first-seen renewal dates the sale from the start of the subscription, and the first charge corrects it', async () => {
        const db = database()
        const rows = db.collection('subscriptions')
        await rows.insertOne({ subscriptionId: 'sub_1', email, plan: 'pro', status: 'active' })
        await markPaid(rows as never, { subscriptionId: 'sub_1' }, { paymentId: 'pay_feb', paidAt: new Date('2027-02-01T10:00:00Z'), currentEnd: new Date('2027-03-01T10:00:00Z'), startedAt: new Date('2027-01-01T10:00:00Z') } as never)
        assert.equal((await rows.findOne({}))!.paidAt.toISOString(), '2027-01-01T10:00:00.000Z')
        await markPaid(rows as never, { subscriptionId: 'sub_1' }, { paymentId: 'pay_jan', paidAt: new Date('2027-01-01T10:00:05Z'), currentEnd: new Date('2027-02-01T10:00:00Z') })
        const row = (await rows.findOne({}))!
        assert.equal(row.paymentId, 'pay_jan')
    })
})

describe('M38 point 7: a payment the old version acknowledged without granting is settled after going forward', () => {
    const oldRow = (over: Record<string, unknown> = {}) => ({
        key: 'evt_old', paymentId: 'pay_1', orderId: 'order_1', type: 'payment.captured', createdAt: new Date(),
        raw: { event: 'payment.captured', payload: { payment: { entity: { id: 'pay_1', order_id: 'order_1', amount: 100, currency: 'INR', status: 'captured', created_at: 1_798_000_000 } } } },
        ...over,
    })
    const order = { orderId: 'order_1', email: 'b@example.com', plan: 'verified', amount: 100, currency: 'INR', status: 'created' }
    const live = async () => ({ id: 'pay_1', status: 'captured', amount: 100, currency: 'INR', amount_refunded: 0, created_at: 1_798_000_000 })
    const reconcile = async (db: Db, fetchPayment: () => Promise<unknown>, letters: string[]) => {
        const { reconcileOldPayments } = await import('../jobs/reconcile-old-payments')
        return reconcileOldPayments(db as never, { fetchPayment: fetchPayment as never, send: async (l) => { letters.push(l.subject); return { ok: true } } })
    }

    it('redelivery is deduped by the old row, so the job grants from it, once', async () => {
        const db = database()
        await db.collection('payment_events').createIndex({ key: 1 }, { unique: true })
        await db.collection('payment_events').insertOne(oldRow())
        await db.collection('payment_orders').insertOne({ ...order })
        assert.equal(await recordPaymentEvent({ eventId: 'evt_old', type: 'payment.captured', raw: {} }, db as never), false)
        const letters: string[] = []
        await Promise.all([reconcile(db, live, letters), reconcile(db, live, letters)])
        await reconcile(db, live, letters)
        const doc = await db.collection('entitlements').findOne({ email: order.email })
        assert.equal(doc?.tiers?.verified?.razorpayPaymentId, 'pay_1')
        assert.ok((await db.collection('payment_orders').findOne({}))!.paidAt)
        assert.equal(letters.length, 1)
    })

    it('grants nothing when the money went back or does not match', async () => {
        for (const payment of [
            { id: 'pay_1', status: 'captured', amount: 100, currency: 'INR', amount_refunded: 100 },
            { id: 'pay_1', status: 'captured', amount: 90, currency: 'INR', amount_refunded: 0 },
        ]) {
            const db = database()
            await db.collection('payment_events').insertOne(oldRow())
            await db.collection('payment_orders').insertOne({ ...order })
            await reconcile(db, async () => payment, [])
            assert.equal(await db.collection('entitlements').countDocuments(), 0)
        }
    })
})

describe('M38 points 3, 8 and 13: one outbox, one stable key', () => {
    type Provider = { keys: string[]; delivered: Set<string> }
    const provider = (): Provider => ({ keys: [], delivered: new Set() })
    /** Accepts and remembers the key for 24 hours; `lost` loses the answer after accepting. */
    const accept = (p: Provider, lost: boolean) => async (key?: string) => {
        p.keys.push(key ?? '')
        p.delivered.add(key ?? `nokey-${p.keys.length}`)
        return lost ? { ok: false as const, reason: 'error' as const } : { ok: true as const }
    }
    const paid = async (db: Db) => { await db.collection('payment_orders').insertOne({ orderId: 'order_1' }); return db.collection('payment_orders') }
    const attempt = (db: Db, send: (key?: string) => Promise<{ ok: boolean }>, at: Date) =>
        sendOnce(db.collection('payment_orders') as never, { orderId: 'order_1' }, 'paidMailAt', at, send as never, undefined, db as never)

    it('a lost acceptance never becomes a second letter, inside or outside the provider window', async () => {
        const db = database()
        await paid(db)
        const p = provider()
        const start = new Date('2027-01-01T00:00:00Z')
        const hours = (h: number) => new Date(start.getTime() + h * 3_600_000)
        for (const h of [0, 1, 2, 25, 26, 80]) await attempt(db, accept(p, true), hours(h))
        assert.equal(p.delivered.size, 1, 'one key, one letter')
        assert.ok(p.keys.every((key) => key && key === p.keys[0]))
        assert.equal(p.keys.length, 3, 'nothing is sent once the window has passed')
        assert.equal((await db.collection('mail_outbox').findOne({}))!.state, 'unsure', 'and it is written down')
    })

    it('a definite refusal is retried for ever, a day later too', async () => {
        const db = database()
        await paid(db)
        let calls = 0
        const start = new Date('2027-01-01T00:00:00Z')
        await attempt(db, async () => { calls += 1; return { ok: false, reason: 'disabled' } }, start)
        await attempt(db, async () => { calls += 1; return { ok: true } }, new Date(start.getTime() + 72 * 3_600_000))
        assert.equal(calls, 2)
        assert.ok((await db.collection('payment_orders').findOne({}))!.paidMailAt)
    })

    it('a failure notice survives a crash after it was marked as told', async () => {
        const db = database()
        await db.collection('refund_claims').insertOne({
            _id: 'refund:pay_1' as never, want: 'refund', reference: 'WK-1', order: 'order_1', product: 'verified', email: 'b@example.com',
            askedAt: new Date('2026-12-03T10:00:00Z'), paymentId: 'pay_1', amount: 100, state: 'sent', refundId: 'rfnd_A', at: new Date(),
        })
        await db.collection('payment_orders').insertOne({ orderId: 'order_1', email: 'b@example.com', plan: 'verified', status: 'paid', paidAt: new Date('2026-12-01T00:00:00Z'), paymentId: 'pay_1' })
        // The process dies inside the first send.
        void failRefund({ db: sales(db), paymentId: 'pay_1', refundId: 'rfnd_A', why: 'failed', send: () => new Promise(() => {}) })
        await sleep(300)
        const { drainOutbox } = await import('../utils/outbox')
        const sent: string[] = []
        await drainOutbox(db as never, async (letter) => { sent.push(letter.subject); return { ok: true } }, new Date(Date.now() + 11 * 60_000))
        assert.equal(sent.length, 2, 'the buyer and the officer')
    })
})

describe('M38 point 9: an old writer cannot bring a retired pitch back', () => {
    it('the database itself refuses an approved row that gave its address up', async () => {
        const db = database()
        const submissions = db.collection('submissions')
        await submissions.createIndex({ urlNormalized: 1 }, { unique: true })
        await submissions.insertMany([
            { slug: 'a', status: 'rejected', urlNormalized: 'https://x.example#released:a', releasedUrl: 'https://x.example' },
            { slug: 'b', status: 'approved', urlNormalized: 'https://x.example' },
        ])
        const { guardSubmissions } = await import('../utils/mongo')
        await guardSubmissions(db)
        // What the live version writes when an editor approves again.
        await assert.rejects(submissions.updateOne({ slug: 'a' }, { $set: { status: 'approved', reviewedAt: new Date() } }), /validation/i)
        // The new version takes the address back in the same write, so it passes (or meets the unique index).
        await submissions.deleteOne({ slug: 'b' })
        await submissions.updateOne({ slug: 'a' }, { $set: { status: 'approved', urlNormalized: 'https://x.example' }, $unset: { releasedUrl: '' } })
    })
})

describe('M38 point 14: one blank row does not cut the list short', () => {
    it('122 approved rows with one blank tagline publish 121', async () => {
        const db = database()
        await db.collection('submissions').insertMany(Array.from({ length: 122 }, (_, i) => ({
            slug: `s${i}`, name: `N${i}`, tagline: i === 5 ? '' : 'T', url: 'https://a.example', status: 'approved', slotDate: '2026-12-01', createdAt: new Date('2026-11-30T00:00:00Z'),
        })))
        const router = createCatalogRouter({ db: async () => db as unknown as CatalogDb })
        const { fetchCatalogLaunches } = await import(LOADER) as { fetchCatalogLaunches: (base: string, fetch: typeof globalThis.fetch) => Promise<unknown[] | null> }
        const rows = await fetchCatalogLaunches(`https://m38-${Date.now()}.example`, (async (url: string) => {
            const u = new URL(url)
            return router.request(`/launches${u.search}`)
        }) as unknown as typeof fetch)
        assert.equal(rows?.length, 121)
        assert.equal(new Set((rows as Array<{ slug: string }>).map((r) => r.slug)).size, 121, 'no row twice, none missed')
    })
})

describe('M38 votes: a vote is shown only once it has a place under the daily limit', () => {
    const SECRET = 'vote_test_secret_at_least_32_characters'
    const setup = async (db: Db, wrap: (db: Db) => unknown = (d) => d) => {
        await db.collection('submissions').insertOne({ slug: 'acme', url: 'https://acme.test/', status: 'approved', makerHandle: 'founder', slotDate: '2026-12-22', createdAt: new Date('2026-12-20T09:00:00Z') })
        await db.collection('makers').insertOne({ makerId: 'id-sam', handle: 'sam', normalizedHandle: 'sam', email: 'sam@example.com' })
        const router = createVotesRouter({ db: async () => wrap(db) as VotesDb, secret: () => SECRET, now: () => new Date('2026-12-23T12:00:00Z') })
        const token = await signMakerAuthSession({ makerId: 'id-sam', makerHandle: 'sam', email: 'sam@example.com' }, SECRET)
        return async (slug = 'acme') => {
            const res = await router.request(`/launches/${slug}/vote`, { method: 'POST', headers: { Authorization: `Bearer ${token}` } })
            return { status: res.status, body: await res.json() as Record<string, unknown> }
        }
    }
    const fillTheDay = async (db: Db) => {
        const vote = await setup(db)
        await db.collection('submissions').insertMany(Array.from({ length: VOTES_PER_DAY }, (_, i) => ({ slug: `l${i}`, url: `https://l${i}.test/`, status: 'approved', makerHandle: 'founder', slotDate: '2026-12-22', createdAt: new Date('2026-12-20T09:00:00Z') })))
        for (let i = 0; i < VOTES_PER_DAY; i += 1) assert.equal((await vote(`l${i}`)).status, 200)
    }
    /** The count of the day's votes is slow, or never answers. */
    const slowSlots = (ms: number | null) => (db: Db) => ({
        collection: (name: string) => {
            const real = db.collection(name)
            if (name !== 'maker_mail_slots') return real
            return new Proxy(real, {
                get: (target, property) => {
                    const value = Reflect.get(target, property) as unknown
                    if (property !== 'updateOne') return typeof value === 'function' ? value.bind(target) : value
                    return async (...args: unknown[]) => {
                        if (ms === null) await new Promise(() => {})
                        await sleep(ms!)
                        return (value as (...a: unknown[]) => unknown).apply(target, args)
                    }
                },
            })
        },
    })
    const after = async (db: Db, wrap: (db: Db) => unknown) => {
        const router = createVotesRouter({ db: async () => wrap(db) as VotesDb, secret: () => SECRET, now: () => new Date('2026-12-23T12:00:00Z') })
        const token = await signMakerAuthSession({ makerId: 'id-sam', makerHandle: 'sam', email: 'sam@example.com' }, SECRET)
        return async () => {
            const res = await router.request('/launches/acme/vote', { method: 'POST', headers: { Authorization: `Bearer ${token}` } })
            return { status: res.status, body: await res.json() as Record<string, unknown> }
        }
    }

    it('a process that dies before the count leaves no vote a retry can claim', async () => {
        const db = database()
        await fillTheDay(db)
        const dying = await after(db, slowSlots(null))
        void dying()
        await sleep(400)
        const again = await (await after(db, (d) => d))()
        assert.deepEqual([again.status, again.body.error], [429, 'daily_limit'])
        assert.equal(await db.collection('launch_votes').countDocuments({ slug: 'acme' }), 0)
    })

    it('two presses at once on a full day are both refused', async () => {
        const db = database()
        await fillTheDay(db)
        const press = await after(db, slowSlots(100))
        const first = press()
        await sleep(40)
        const answers = await Promise.all([first, press()])
        assert.deepEqual(answers.map((a) => a.status), [429, 429])
    })
})
