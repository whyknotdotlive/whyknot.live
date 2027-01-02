/**
 * An owner asks about their entry in the library: correct it, or take it out. Free, and no account.
 *
 * A wish to take it out from a mailbox at the very same domain is proof enough: it gets a link, and
 * pressing it takes the entry out at once. Everything else waits for a person. What is taken out is
 * kept for 30 days, so a mistake can be put right; then only the address remains, so that nobody's
 * scan brings the site back (utils/library.ts).
 */
import { Hono, type Context } from 'hono'
import { bodyLimit } from 'hono/body-limit'
import { z } from 'zod'
import crypto from 'node:crypto'
import { connectMongo, getDb } from '../utils/mongo'
import { validateEnv } from '../utils/env'
import { apiLogger } from '../utils/logger'
import { getClientAddress } from '../utils/request'
import { getSiteBase, sendEntryRemovalEmail, type NewsletterEmailResult } from '../utils/email'
import { removalHosts, removeLibraryEntry, type LibraryDb } from '../utils/library'
import { SITE_PICTURES_COLLECTION, SITE_SCANS_COLLECTION } from '../utils/sites'
import { forgetLive } from '../utils/live-data'
import { visitorKey, withinDailyCaps } from '../utils/maker-limits'
import { cleanWords } from '../utils/site-texts'
import { makerSessionSecret } from './submit'
import { hashMagicToken } from './maker-auth'
import { verifyAdminToken } from './admin'

export const ENTRY_REQUESTS_COLLECTION = 'entry_requests'
export const REMOVED_ENTRIES_COLLECTION = 'removed_entries'
const LINK_DAYS = 7
const KEEP_DAYS = 30
const DAY = 86_400_000
const LIST_MAX = 200
/** Anybody can have a mailbox there, so the domain proves nothing. */
const MAIL_PROVIDERS = new Set([
    'gmail.com', 'googlemail.com', 'outlook.com', 'hotmail.com', 'live.com', 'yahoo.com', 'icloud.com', 'me.com', 'proton.me', 'protonmail.com',
    'aol.com', 'gmx.de', 'gmx.net', 'web.de', 'mail.com', 'zoho.com', 'yandex.com', 'qq.com', '163.com', 'fastmail.com', 'hey.com',
])

type Row = Record<string, unknown>
export interface EntriesDb {
    collection(name: string): {
        find(filter: Row): { sort(order: Record<string, 1 | -1>): { limit(n: number): { toArray(): Promise<Row[]> } } }
        findOne(filter: Row): Promise<Row | null>
        insertOne(doc: Row): Promise<unknown>
        updateOne(filter: Row, update: Row, options?: { upsert: boolean }): Promise<{ matchedCount?: number; modifiedCount?: number }>
        replaceOne(filter: Row, doc: Row, options: { upsert: true }): Promise<unknown>
        deleteOne(filter: Row): Promise<unknown>
    }
}
export interface EntriesDeps {
    db?: () => Promise<EntriesDb>
    secret?: () => string
    now?: () => Date
    sendLink?: (email: string, url: string, host: string) => Promise<NewsletterEmailResult>
}

const wish = z.object({
    kind: z.enum(['correct', 'remove']),
    email: z.string().trim().toLowerCase().email().max(254),
    text: z.string().max(2000).default('').transform((value) => cleanWords(value).slice(0, 1000)),
    /** A field no person sees. */
    website: z.string().max(200).default(''),
}).strict()

const bare = (host: string) => host.trim().toLowerCase().replace(/^www\./, '')

/** Whether this mailbox is at the site's very own domain. */
export function provesDomain(email: string, host: string): boolean {
    const domain = bare(email.slice(email.lastIndexOf('@') + 1))
    return domain === bare(host) && !MAIL_PROVIDERS.has(domain)
}

async function defaultDb(): Promise<EntriesDb> {
    const env = validateEnv()
    await connectMongo(env.MONGODB_URI, env.MONGODB_DB)
    return getDb() as unknown as EntriesDb
}

/** Keeps a copy for 30 days, then takes the entry out for good. Safe to repeat. */
export async function takeOut(db: EntriesDb, host: string, at: Date): Promise<void> {
    for (const spelling of removalHosts(host)) {
        const entry = await db.collection(SITE_SCANS_COLLECTION).findOne({ host: spelling, removed: { $ne: true } })
        if (!entry) continue
        const picture = await db.collection(SITE_PICTURES_COLLECTION).findOne({ host: spelling })
        const { _id: _entryId, ...kept } = entry
        await db.collection(REMOVED_ENTRIES_COLLECTION).replaceOne(
            { host: spelling },
            { host: spelling, entry: kept, jpeg: picture?.jpeg ?? null, removedAt: at, expiresAt: new Date(at.valueOf() + KEEP_DAYS * DAY) },
            { upsert: true })
    }
    await removeLibraryEntry(db as unknown as LibraryDb, host, at)
    forgetLive()
}

export function createEntriesRouter(deps: EntriesDeps = {}): Hono {
    const router = new Hono()
    const resolveDb = deps.db ?? defaultDb
    const resolveSecret = deps.secret ?? (() => makerSessionSecret(validateEnv()))
    const now = deps.now ?? (() => new Date())
    const sendLink = deps.sendLink ?? sendEntryRemovalEmail
    const failed = (c: Context, what: string, error: unknown) => {
        apiLogger.error(`Entry request: ${what} failed`, { error: error instanceof Error ? error.message : 'Unknown error' })
        return c.json({ ok: false, error: 'server_error' }, 500)
    }

    router.post('/entries/:slug/request', bodyLimit({ maxSize: 8192 }), async (c) => {
        const parsed = wish.safeParse(await c.req.json().catch(() => null))
        if (!parsed.success) return c.json({ ok: false, error: 'invalid_request', field: String(parsed.error.issues[0]?.path[0] ?? '') }, 400)
        const { kind, email, text, website } = parsed.data
        if (kind === 'correct' && !text) return c.json({ ok: false, error: 'invalid_request', field: 'text' }, 400)
        // Filled by a machine: it is told the same as everybody and nothing is kept.
        if (website) return c.json({ ok: true, way: 'hand' })
        try {
            const db = await resolveDb()
            const host = (c.req.param('slug') ?? '').trim().toLowerCase()
            const entry = await db.collection(SITE_SCANS_COLLECTION).findOne({ host, reviewed: true, removed: { $ne: true } })
            if (!entry) return c.json({ ok: false, error: 'not_found' }, 404)
            const at = now()
            const visitor = visitorKey(getClientAddress(c), resolveSecret())
            const caps: Array<[string, number]> = [
                ...(visitor ? [[`entry:${visitor}`, 10] as [string, number]] : []),
                [`entry:${email}`, 3], [`entry:${host}`, 5], ['entry:all', 60],
            ]
            if (!(await withinDailyCaps(db, at, caps))) return c.json({ ok: false, error: 'rate_limited' }, 429)

            const byMail = kind === 'remove' && provesDomain(email, host)
            const token = byMail ? crypto.randomBytes(32).toString('hex') : null
            await db.collection(ENTRY_REQUESTS_COLLECTION).insertOne({
                requestId: crypto.randomBytes(12).toString('hex'), host, kind, email, text, way: byMail ? 'mail' : 'hand', status: 'waiting', createdAt: at,
                ...(token ? { tokenHash: hashMagicToken(token), linkUntil: new Date(at.valueOf() + LINK_DAYS * DAY) } : {}),
            })
            if (!token) return c.json({ ok: true, way: 'hand' })
            const sent = await sendLink(email, `${getSiteBase()}/entry/confirm/#token=${token}`, host)
            return c.json({ ok: true, way: sent.ok ? 'mail' : 'hand' })
        } catch (error) { return failed(c, 'asking', error) }
    })

    router.post('/entries/confirm', bodyLimit({ maxSize: 1024 }), async (c) => {
        const parsed = z.object({ token: z.string().regex(/^[0-9a-f]{64}$/) }).strict().safeParse(await c.req.json().catch(() => null))
        if (!parsed.success) return c.json({ ok: false, error: 'unknown' }, 404)
        try {
            const db = await resolveDb()
            const requests = db.collection(ENTRY_REQUESTS_COLLECTION)
            const request = await requests.findOne({ tokenHash: hashMagicToken(parsed.data.token) })
            if (!request) return c.json({ ok: false, error: 'unknown' }, 404)
            if (request.status === 'done') return c.json({ ok: false, error: 'used', host: request.host }, 409)
            const at = now()
            if (request.status === 'refused') return c.json({ ok: false, error: 'refused' }, 409)
            if (request.status !== 'waiting' || new Date(request.linkUntil as Date).valueOf() <= at.valueOf()) return c.json({ ok: false, error: 'expired' }, 410)
            await takeOut(db, String(request.host), at)
            // Marked last, so a stop before this is finished by pressing again.
            await requests.updateOne({ requestId: request.requestId }, { $set: { status: 'done', decidedAt: at, decidedBy: 'owner' } })
            return c.json({ ok: true, host: request.host })
        } catch (error) { return failed(c, 'confirming', error) }
    })

    router.get('/admin/entries', verifyAdminToken, async (c) => {
        const done = c.req.query('list') === 'done'
        try {
            const db = await resolveDb()
            const rows = await db.collection(ENTRY_REQUESTS_COLLECTION).find(done ? { status: { $ne: 'waiting' } } : { status: 'waiting' })
                .sort({ createdAt: -1 }).limit(LIST_MAX).toArray()
            const kept = new Set((await db.collection(REMOVED_ENTRIES_COLLECTION).find({}).sort({ removedAt: -1 }).limit(LIST_MAX).toArray()).flatMap((row) => removalHosts(bare(String(row.host)))))
            return c.json({
                ok: true,
                requests: rows.map((row) => ({
                    id: row.requestId, host: row.host, kind: row.kind, email: row.email, text: row.text, way: row.way, status: row.status,
                    at: row.createdAt, decidedAt: row.decidedAt ?? null, canPutBack: row.kind === 'remove' && row.status === 'done' && kept.has(String(row.host)),
                })),
            })
        } catch (error) { return failed(c, 'listing', error) }
    })

    router.post('/admin/entries/:id/:what', verifyAdminToken, async (c) => {
        const what = c.req.param('what')
        const requestId = c.req.param('id') ?? ''
        try {
            const db = await resolveDb()
            const requests = db.collection(ENTRY_REQUESTS_COLLECTION)
            const request = await requests.findOne({ requestId })
            if (!request) return c.json({ ok: false, error: 'not_found' }, 404)
            const host = String(request.host)
            const at = now()
            const close = (status: string) => requests.updateOne({ requestId }, { $set: { status, decidedAt: at, decidedBy: 'editor' } })
            if (what === 'remove' && request.status === 'waiting' && request.kind === 'remove') {
                await takeOut(db, host, at)
                await close('done')
            } else if (what === 'done' && request.status === 'waiting' && request.kind === 'correct') {
                await close('done')
            } else if (what === 'refuse' && request.status === 'waiting') {
                await close('refused')
            } else if (what === 'put-back' && request.status === 'done') {
                let restored = 0
                for (const spelling of removalHosts(host)) {
                    const kept = await db.collection(REMOVED_ENTRIES_COLLECTION).findOne({ host: spelling })
                    if (!kept) continue
                    if (typeof kept.jpeg === 'string') await db.collection(SITE_PICTURES_COLLECTION).replaceOne({ host: spelling }, { host: spelling, jpeg: kept.jpeg }, { upsert: true })
                    await db.collection(SITE_SCANS_COLLECTION).replaceOne({ host: spelling }, kept.entry as Row, { upsert: true })
                    restored += 1
                }
                if (!restored) return c.json({ ok: false, error: 'not_found' }, 404)
                for (const spelling of removalHosts(host)) {
                    // The block on the other spelling goes too, or the entry could never be scanned again.
                    await db.collection(SITE_SCANS_COLLECTION).deleteOne({ host: spelling, removed: true })
                    await db.collection(REMOVED_ENTRIES_COLLECTION).deleteOne({ host: spelling })
                }
                await close('put-back')
                forgetLive()
            } else return c.json({ ok: false, error: 'not_now' }, 409)
            return c.json({ ok: true })
        } catch (error) { return failed(c, String(what), error) }
    })

    return router
}

export default createEntriesRouter()
