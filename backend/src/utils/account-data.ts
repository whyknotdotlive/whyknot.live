/**
 * What the database holds about one account: the copy a person can take with them, and the steps
 * that delete it. Every collection is named in one of the three lists below, so a new one cannot be
 * forgotten: account-data.test.ts compares them with the collections the server makes indexes for.
 */
import crypto from 'node:crypto'
import { MAKERS_COLLECTION, MAKER_CHALLENGES_COLLECTION, makerHandleKey, makerHandleMatch, ownRowFilter } from './maker-handle'
import { CLAIMS_COLLECTION, COUNTED_VOTE, LAUNCH_VOTES_COLLECTION, recountLaunchVotes, type LaunchVoteCountStore, type LaunchVoteRows } from './votes'
import { COMMENTS_COLLECTION, COMMENT_REPORTS_COLLECTION } from './comments'
import { REVIEWS_COLLECTION, REVIEW_HELPFUL_COLLECTION, REVIEW_REPLIES_COLLECTION } from './reviews'
import { voteState } from './vote-rules'

type Row = Record<string, unknown>

export interface AccountDb {
    collection(name: string): {
        find(filter: Row): { toArray(): Promise<Row[]> }
        findOne(filter: Row): Promise<Row | null>
        countDocuments(filter: Row): Promise<number>
        updateOne(filter: Row, update: Row, options?: { upsert: boolean }): Promise<{ matchedCount?: number; modifiedCount?: number }>
        deleteOne(filter: Row): Promise<{ deletedCount?: number }>
        insertOne(doc: Row): Promise<unknown>
    }
}

export interface Account { makerId: string; handle: string; email: string }

/** Emptied or taken apart by `deleteAccount`. */
export const CLEARED = [
    MAKERS_COLLECTION, MAKER_CHALLENGES_COLLECTION, 'submissions', LAUNCH_VOTES_COLLECTION, COMMENTS_COLLECTION, COMMENT_REPORTS_COLLECTION,
    REVIEWS_COLLECTION, REVIEW_REPLIES_COLLECTION, REVIEW_HELPFUL_COLLECTION, CLAIMS_COLLECTION, 'watches', 'watch_alert_sends',
    'waitlist', 'newsletter_subscribers', 'newsletter_sends', 'entry_requests',
    'saves', 'notices', 'launch_pictures',
]
/** Proof of a sale, which the law makes us keep, and letters a person wrote to us. */
export const KEPT = [
    'entitlements', 'subscriptions', 'payment_orders', 'payment_events', 'slot_orders', 'slot_holds', 'slot_events', 'mail_messages',
]
/** Nothing about a person, or gone by itself within a day. */
export const NOT_PERSONAL = ['maker_mail_slots', 'newsletter_issues', 'site_scans', 'site_texts', 'screener_reports', 'removed_entries']

/** A name nobody can register: the space is not allowed in one. */
export const FORMER_MAKER = 'a former maker'
const DELETED_TEXT = 'Deleted by its writer.'

/** The listings of an account: sent in while signed in, or under its name by somebody who proved it. */
export function ownListings(account: Account): Row {
    return { $or: [{ submittedBy: account.makerId }, { makerHandle: makerHandleMatch(account.handle), handleUnproven: { $exists: false } }] }
}

/** Votes from before accounts were written on them carry only the name. */
function ownVotes(account: Account): Row {
    return { $or: [{ makerId: account.makerId }, { makerId: { $exists: false }, voterHandle: makerHandleKey(account.handle) }] }
}

function ownClaims(account: Account): Row {
    return { $or: [{ makerId: account.makerId }, { makerId: { $exists: false }, ownerEmail: account.email }] }
}

const without = (row: Row, ...fields: string[]): Row =>
    Object.fromEntries(Object.entries(row).filter(([key]) => key !== '_id' && !fields.includes(key)))

/** Everything a person gave us, as one file. Secrets and marks made from their address stay out. */
export async function exportAccount(db: AccountDb, account: Account, now: Date): Promise<Row> {
    const key = makerHandleKey(account.handle)
    const written = { authorHandle: key, ...(await ownRowFilter(db as never, account)) }
    const all = (name: string, filter: Row) => db.collection(name).find(filter).toArray()
    const [maker, launches, votes, comments, reviews, replies, claims, watches, loop, letter, saves] = await Promise.all([
        db.collection(MAKERS_COLLECTION).findOne({ makerId: account.makerId }),
        all('submissions', ownListings(account)),
        all(LAUNCH_VOTES_COLLECTION, ownVotes(account)),
        all(COMMENTS_COLLECTION, written), all(REVIEWS_COLLECTION, written), all(REVIEW_REPLIES_COLLECTION, written),
        all(CLAIMS_COLLECTION, ownClaims(account)),
        all('watches', { email: account.email }),
        all('waitlist', { email: account.email }), all('newsletter_subscribers', { email: account.email }),
        all('saves', { makerId: account.makerId }),
    ])
    const pictures = (await Promise.all(launches.map((row) => all('launch_pictures', { slug: row.slug })))).flat()
    return {
        madeAt: now.toISOString(),
        account: { handle: account.handle, email: account.email, since: maker?.createdAt ?? null },
        launches: launches.map((row) => without(row, 'urlNormalized', 'submittedBy', 'reviewer', 'reviewedBy')),
        votes: votes.map((row) => ({ launch: row.slug, at: row.createdAt })),
        comments: comments.map((row) => ({ launch: row.slug, text: row.body, at: row.createdAt })),
        reviews: reviews.map((row) => ({ site: row.slug, rating: row.rating, text: row.body, at: row.createdAt })),
        replies: replies.map((row) => ({ site: row.slug, text: row.body, at: row.createdAt })),
        claims: claims.map((row) => ({ domain: row.domain, status: row.status, method: row.method, at: row.createdAt })),
        watches: watches.map((row) => ({ site: row.slug, alerts: row.alerts })),
        saved: saves.map((row) => ({ kind: row.kind, what: row.target, at: row.createdAt })),
        pictures: pictures.map((row) => ({ launch: row.slug, jpeg: row.jpeg, at: row.createdAt })),
        mailsSwitchedOff: maker?.mutedMail ?? [],
        letters: { loop: loop.length > 0, newsletter: letter.map((row) => row.status)[0] ?? null },
        notHere: 'Payments and letters you wrote to us are kept apart. Write to us for a copy.',
    }
}

/** A plan that still runs must be ended first, or money would go on leaving for an account that is gone. */
export async function hasRunningPlan(db: AccountDb, email: string): Promise<boolean> {
    const row = await db.collection('entitlements').findOne({ email })
    if (!row) return false
    const tiers = Object.values((row.tiers ?? {}) as Record<string, { status?: unknown } | undefined>)
    return row.status === 'active' || tiers.some((tier) => tier?.status === 'active')
}

/**
 * Deletes an account step by step. Each step may be repeated, so a stop in the middle is finished
 * by pressing again. The name itself stays reserved, so nobody can come back as this person.
 */
export async function deleteAccount(db: AccountDb, account: Account, now: Date): Promise<{ kept: string[] }> {
    const key = makerHandleKey(account.handle)
    const each = async (name: string, filter: Row, work: (row: Row, at: Row) => Promise<unknown>) => {
        for (const row of await db.collection(name).find(filter).toArray()) await work(row, { _id: row._id })
    }
    const drop = (name: string, filter: Row) => each(name, filter, (_row, at) => db.collection(name).deleteOne(at))
    const nobody = () => `gone-${crypto.randomBytes(9).toString('hex')}`
    const written = { authorHandle: key, ...(await ownRowFilter(db as never, account)) }

    // First every device is signed out.
    await db.collection(MAKERS_COLLECTION).updateOne({ makerId: account.makerId, gone: { $exists: false } }, { $inc: { sessionVersion: 1 } })

    // A vote in an open week leaves with its person. A closed week keeps its result, without the name.
    // A vote taken out as fake keeps its mark, or the same inbox could vote again.
    const votes = db.collection(LAUNCH_VOTES_COLLECTION)
    await each(LAUNCH_VOTES_COLLECTION, { ...ownVotes(account), ...COUNTED_VOTE }, async (row, at) => {
        const launch = await db.collection('submissions').findOne({ slug: row.slug })
        const opens = launch ? new Date(typeof launch.slotDate === 'string' && launch.slotDate ? `${launch.slotDate}T00:00:00Z` : String(launch.createdAt)) : null
        if (launch && opens && voteState(opens, now) !== 'closed') {
            const counts = [db.collection('submissions') as unknown as LaunchVoteCountStore, votes as unknown as LaunchVoteRows] as const
            await recountLaunchVotes(...counts, String(row.slug))
            await votes.deleteOne(at)
            await recountLaunchVotes(...counts, String(row.slug))
        } else {
            await votes.updateOne(at, { $set: { voterHandle: nobody() }, $unset: { makerId: '', inboxHash: '' } })
        }
    })

    await each('submissions', ownListings(account), async (row, at) => {
        await drop('launch_pictures', { slug: row.slug })
        return row.status === 'approved'
            ? db.collection('submissions').updateOne(at, { $set: { makerHandle: FORMER_MAKER, story: '', handleUnproven: true }, $unset: { submittedBy: '', offer: '', changed: '' } })
            : db.collection('submissions').deleteOne(at)
    })

    await each(COMMENTS_COLLECTION, written, (_row, at) => db.collection(COMMENTS_COLLECTION).updateOne(at, {
        $set: { body: DELETED_TEXT, authorName: 'Someone' }, $unset: { authorHandle: '', authorMakerId: '', news: '', newsKey: '' },
    }))
    await each(COMMENT_REPORTS_COLLECTION, { reporterHandle: key }, (_row, at) =>
        db.collection(COMMENT_REPORTS_COLLECTION).updateOne(at, { $set: { reporterHandle: nobody() } }))
    await drop(REVIEWS_COLLECTION, written)
    await drop(REVIEW_REPLIES_COLLECTION, written)
    await each(REVIEW_HELPFUL_COLLECTION, { voterHandle: key }, (_row, at) =>
        db.collection(REVIEW_HELPFUL_COLLECTION).updateOne(at, { $set: { voterHandle: nobody() } }))

    for (const name of ['saves', 'notices']) await drop(name, { makerId: account.makerId })
    await drop(CLAIMS_COLLECTION, ownClaims(account))
    for (const name of ['watches', 'watch_alert_sends', 'waitlist', 'newsletter_sends', 'entry_requests']) await drop(name, { email: account.email })
    await each('newsletter_subscribers', { email: account.email }, async (row, at) => {
        // The same two steps as the link in a letter: the do-not-mail mark first, then the address goes.
        if (typeof row.unsubscribeToken === 'string') {
            await db.collection('newsletter_unsubscribes').updateOne(
                { emailHash: row.unsubscribeToken }, { $setOnInsert: { emailHash: row.unsubscribeToken, unsubscribedAt: now } }, { upsert: true })
        }
        await db.collection('newsletter_subscribers').deleteOne(at)
    })
    await drop(MAKER_CHALLENGES_COLLECTION, { email: account.email, purpose: { $exists: false } })

    // Last, because the steps above need it: the address goes and the name stays reserved.
    await db.collection(MAKERS_COLLECTION).updateOne({ makerId: account.makerId }, {
        $set: { email: `gone:${account.makerId}`, gone: true, updatedAt: now }, $unset: { verifiedAt: '', previousOwners: '', mutedMail: '' },
    })
    const paid = await db.collection('entitlements').findOne({ email: account.email })
    return { kept: paid ? ['payments'] : [] }
}
