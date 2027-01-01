/**
 * The signed-in person's own things: who they are here, their launches, a copy of their data, and
 * deleting the account. Every answer is about the account in the sign-in and about nobody else.
 */
import { Hono, type Context } from 'hono'
import { bodyLimit } from 'hono/body-limit'
import { z } from 'zod'
import crypto from 'node:crypto'
import { connectMongo, getDb } from '../utils/mongo'
import { validateEnv } from '../utils/env'
import { apiLogger } from '../utils/logger'
import { getSiteBase, sendAccountDeletionEmail, type NewsletterEmailResult } from '../utils/email'
import { verifyMakerAuthSession } from '../utils/maker-session'
import { MAKERS_COLLECTION, MAKER_CHALLENGES_COLLECTION, ensureMakerIndexes, isSessionCurrent, makerHandleKey } from '../utils/maker-handle'
import { mailCaps, withinDailyCaps } from '../utils/maker-limits'
import { deleteAccount, exportAccount, hasRunningPlan, ownListings, type Account, type AccountDb } from '../utils/account-data'
import { COMMENTS_COLLECTION, isPublishedComment } from '../utils/comments'
import { byVotes, voteState, voteWindow } from '../utils/vote-rules'
import { voteCount } from '../utils/votes'
import { extractBearerToken, makerSessionSecret } from './submit'
import { launchDayOf } from './votes'
import { hashMagicToken } from './maker-auth'

const LINK_TTL_MS = 15 * 60 * 1000
const MAX_LAUNCHES = 100
type Row = Record<string, unknown>

export interface MeDeps {
    db?: () => Promise<AccountDb>
    secret?: () => string
    now?: () => Date
    sendDeletion?: (email: string, url: string, handle: string) => Promise<NewsletterEmailResult>
}

async function defaultDb(): Promise<AccountDb> {
    const env = validateEnv()
    await connectMongo(env.MONGODB_URI, env.MONGODB_DB)
    return getDb() as unknown as AccountDb
}

export function createMeRouter(deps: MeDeps = {}): Hono {
    const router = new Hono()
    const resolveDb = deps.db ?? defaultDb
    const resolveSecret = deps.secret ?? (() => makerSessionSecret(validateEnv()))
    const now = deps.now ?? (() => new Date())
    const sendDeletion = deps.sendDeletion ?? sendAccountDeletionEmail
    const limit = bodyLimit({ maxSize: 4096 })

    const failed = (c: Context, what: string, error: unknown) => {
        apiLogger.error(`Account: ${what} failed`, { error: error instanceof Error ? error.message : 'Unknown error' })
        return c.json({ ok: false, error: 'server_error' }, 500)
    }

    async function signedIn(c: Context): Promise<{ db: AccountDb; account: Account } | null> {
        const token = extractBearerToken(c.req.header('Authorization'))
        const session = token ? await verifyMakerAuthSession(token, resolveSecret()) : null
        if (!session) return null
        const db = await resolveDb()
        if (!(await isSessionCurrent(db as never, session))) return null
        return { db, account: { makerId: session.makerId, handle: session.makerHandle, email: session.email.trim().toLowerCase() } }
    }
    const out = (c: Context) => c.json({ ok: false, error: 'unauthorized' }, 401)

    router.get('/me', async (c) => {
        try {
            const me = await signedIn(c)
            if (!me) return out(c)
            c.header('Cache-Control', 'no-store')
            return c.json({ ok: true, handle: me.account.handle, email: me.account.email })
        } catch (error) { return failed(c, 'reading', error) }
    })

    /** Own launches, newest week first, each with its place once voting has begun. */
    router.get('/me/launches', async (c) => {
        try {
            const me = await signedIn(c)
            if (!me) return out(c)
            const listings = me.db.collection('submissions')
            const mine = (await listings.find(ownListings(me.account)).toArray())
                .sort((a, b) => launchDayOf(b).valueOf() - launchDayOf(a).valueOf())
                .slice(0, MAX_LAUNCHES)
            const at = now()
            const weeks = new Map<string, Row[]>()
            const launches = []
            for (const row of mine) {
                const state = row.status === 'approved' ? voteState(launchDayOf(row), at) : null
                let place: number | null = null
                let of: number | null = null
                let unanswered = 0
                if (state) {
                    const day = String(row.slotDate)
                    if (!weeks.has(day)) weeks.set(day, await listings.find({ status: 'approved', slotDate: row.slotDate }).toArray())
                    if (state !== 'not_open') {
                        const ranked = weeks.get(day)!.map((one) => ({
                            slug: String(one.slug), votes: voteCount(one.votes), publishedAt: launchDayOf(one), submittedAt: one.createdAt as Date,
                        })).sort(byVotes)
                        place = ranked.findIndex((one) => one.slug === row.slug) + 1 || null
                        of = ranked.length
                    }
                    const talk = (await me.db.collection(COMMENTS_COLLECTION).find({ slug: row.slug }).toArray()).filter(isPublishedComment)
                    const own = makerHandleKey(me.account.handle)
                    const answered = new Set(talk.filter((one) => one.parentId && one.authorHandle === own).map((one) => one.parentId))
                    unanswered = talk.filter((one) => !one.parentId && one.authorHandle !== own && !answered.has(one.commentId)).length
                }
                launches.push({
                    slug: row.slug, name: row.name, tagline: row.tagline, url: row.url, status: row.status, slotDate: row.slotDate ?? null,
                    state, closesAt: state ? voteWindow(launchDayOf(row)).closesAt.toISOString() : null,
                    reviewReason: row.status === 'changes_requested' || row.status === 'rejected' ? String(row.reviewReason ?? '') : '',
                    votes: voteCount(row.votes), comments: voteCount(row.comments), place, of, unanswered,
                })
            }
            c.header('Cache-Control', 'no-store')
            return c.json({ ok: true, launches })
        } catch (error) { return failed(c, 'launches', error) }
    })

    router.get('/me/export', async (c) => {
        try {
            const me = await signedIn(c)
            if (!me) return out(c)
            const file = await exportAccount(me.db, me.account, now())
            return c.body(JSON.stringify(file, null, 2), 200, {
                'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store',
                'Content-Disposition': 'attachment; filename="whyknot-my-data.json"',
            })
        } catch (error) { return failed(c, 'copy', error) }
    })

    /** Step one: a mail with a link. The typed name must match, so a stray press does nothing. */
    router.post('/me/delete/ask', limit, async (c) => {
        const parsed = z.object({ handle: z.string().max(80) }).strict().safeParse(await c.req.json().catch(() => null))
        try {
            const me = await signedIn(c)
            if (!me) return out(c)
            if (!parsed.success || makerHandleKey(parsed.data.handle) !== makerHandleKey(me.account.handle)) {
                return c.json({ ok: false, error: 'handle_mismatch' }, 400)
            }
            if (await hasRunningPlan(me.db, me.account.email)) return c.json({ ok: false, error: 'plan_running' }, 409)
            if (!(await ensureMakerIndexes(me.db))) return c.json({ ok: false, error: 'server_error' }, 503)
            const at = now()
            const caps = mailCaps()
            if (!(await withinDailyCaps(me.db, at, [[me.account.email, caps.perAddressPerDay], ['all', caps.overallPerDay]]))) {
                return c.json({ ok: false, error: 'rate_limited' }, 429)
            }
            const token = crypto.randomBytes(32).toString('hex')
            await me.db.collection(MAKER_CHALLENGES_COLLECTION).insertOne({
                tokenHash: hashMagicToken(token), purpose: 'delete', makerId: me.account.makerId, email: me.account.email,
                handle: me.account.handle, usedAt: null, createdAt: at, expiresAt: new Date(at.valueOf() + LINK_TTL_MS),
            })
            const sent = await sendDeletion(me.account.email, `${getSiteBase()}/account/#delete=${token}`, me.account.handle)
            return c.json({ ok: true, emailSent: sent.ok })
        } catch (error) { return failed(c, 'asking to delete', error) }
    })

    /** Step two: the link alone is enough, because the first step signs every device out. */
    router.post('/me/delete', limit, async (c) => {
        const parsed = z.object({ token: z.string().regex(/^[0-9a-f]{64}$/) }).strict().safeParse(await c.req.json().catch(() => null))
        if (!parsed.success) return c.json({ ok: false, error: 'invalid_request' }, 400)
        try {
            const db = await resolveDb()
            const links = db.collection(MAKER_CHALLENGES_COLLECTION)
            const tokenHash = hashMagicToken(parsed.data.token)
            const link = await links.findOne({ tokenHash, purpose: 'delete' })
            const at = now()
            if (!link || link.usedAt || new Date(link.expiresAt as Date).valueOf() <= at.valueOf()) {
                return c.json({ ok: false, error: 'invalid_or_expired_token' }, 401)
            }
            const account = { makerId: String(link.makerId), handle: String(link.handle), email: String(link.email) }
            // A handle an editor gave to somebody else since the mail left is not this person's to delete.
            const maker = await db.collection(MAKERS_COLLECTION).findOne({ makerId: account.makerId })
            if (!maker || (maker.gone !== true && maker.email !== account.email)) {
                return c.json({ ok: false, error: 'invalid_or_expired_token' }, 401)
            }
            if (await hasRunningPlan(db, account.email)) return c.json({ ok: false, error: 'plan_running' }, 409)
            try {
                const { kept } = await deleteAccount(db, account, at)
                await links.deleteOne({ tokenHash })
                apiLogger.info('Account deleted', { makerId: account.makerId })
                return c.json({ ok: true, kept })
            } catch (error) {
                // The link stays good, so pressing again finishes what is left.
                apiLogger.error('Account deletion stopped', { makerId: account.makerId, error: error instanceof Error ? error.message : 'Unknown error' })
                return c.json({ ok: false, error: 'not_finished' }, 503)
            }
        } catch (error) { return failed(c, 'deleting', error) }
    })

    return router
}

export default createMeRouter()
