/**
 * The library, edited by hand: list, add, change, hide, show again, and the picture.
 *
 * Every change is seen on the public site at once (utils/live-data.ts). Hiding keeps the row and
 * can be undone. Taking a site out at its owner's request is the other, lasting thing
 * (utils/library.ts): it leaves only the address, and a hidden row never becomes that by itself.
 */
import { Hono, type Context } from 'hono'
import { bodyLimit } from 'hono/body-limit'
import { z } from 'zod'
import { validateEnv } from '../utils/env'
import { connectMongo, getDb } from '../utils/mongo'
import { apiLogger } from '../utils/logger'
import { forgetLive } from '../utils/live-data'
import { publicHttpUrl } from '../utils/http-url'
import { removalHosts } from '../utils/library'
import { SITE_PICTURES_COLLECTION, SITE_SCANS_COLLECTION, hostFromUrl } from '../utils/sites'
import { cleanWords } from '../utils/site-texts'
import { verifyAdminToken } from './admin'

/** About 600 KB of picture once it is written as text. */
export const PICTURE_TEXT_MAX = 820_000
const PAGE = 50

export interface AdminLibraryDb {
    collection(name: string): {
        find(filter: Record<string, unknown>): {
            sort(order: Record<string, 1 | -1>): { skip(n: number): { limit(n: number): { toArray(): Promise<Record<string, unknown>[]> } } }
        }
        findOne(filter: Record<string, unknown>): Promise<Record<string, unknown> | null>
        countDocuments(filter: Record<string, unknown>): Promise<number>
        insertOne(doc: Record<string, unknown>): Promise<unknown>
        updateOne(filter: Record<string, unknown>, update: Record<string, unknown>): Promise<{ matchedCount: number }>
        replaceOne(filter: Record<string, unknown>, doc: Record<string, unknown>, options: { upsert: true }): Promise<unknown>
        deleteOne(filter: Record<string, unknown>): Promise<unknown>
    }
}
export interface AdminLibraryDeps { db?: () => Promise<AdminLibraryDb>; now?: () => Date }

async function defaultDb(): Promise<AdminLibraryDb> {
    const env = validateEnv()
    await connectMongo(env.MONGODB_URI, env.MONGODB_DB)
    return getDb() as unknown as AdminLibraryDb
}

const line = (max: number) => z.string().max(max * 2).transform(cleanWords).pipe(z.string().min(1).max(max))
const optionalLine = (max: number) => z.string().max(max * 2).transform(cleanWords).pipe(z.string().max(max)).transform((value) => value || null)
const wordsSchema = z.object({
    name: line(120), tagline: line(200), category: line(60), credit: line(120),
    editorNote: optionalLine(600), goodToKnow: optionalLine(300),
}).strict()
const entrySchema = wordsSchema.extend({ url: z.string().max(500) }).strict()

const LISTS: Record<string, Record<string, unknown>> = {
    shown: { reviewed: true, removed: { $ne: true }, hidden: { $ne: true } },
    hidden: { hidden: true, removed: { $ne: true } },
    scans: { reviewed: { $ne: true }, removed: { $ne: true }, hidden: { $ne: true } },
}

const toRow = (doc: Record<string, unknown>) => ({
    host: doc.host, url: doc.url, name: doc.name, tagline: doc.tagline ?? '', category: doc.category ?? '', credit: doc.credit ?? '',
    editorNote: doc.editorNote ?? '', goodToKnow: doc.goodToKnow ?? '', hidden: doc.hidden === true, reviewed: doc.reviewed === true,
    hasPicture: Boolean(doc.pictureTakenAt), pictureTakenAt: doc.pictureTakenAt ?? null, addedAt: doc.addedAt ?? null,
})

/** A JPEG begins with these three bytes; anything else is refused before it is stored. */
export function isJpeg(base64: string): boolean {
    if (!/^[A-Za-z0-9+/]+={0,2}$/.test(base64)) return false
    const head = Buffer.from(base64.slice(0, 8), 'base64')
    return head[0] === 0xff && head[1] === 0xd8 && head[2] === 0xff
}

export function createAdminLibraryRouter(deps: AdminLibraryDeps = {}): Hono {
    const router = new Hono()
    const resolveDb = deps.db ?? defaultDb
    const now = deps.now ?? (() => new Date())
    const host = (c: Context) => (c.req.param('host') ?? '').trim().toLowerCase()
    const failed = (c: Context, what: string, error: unknown) => {
        apiLogger.error(`Admin library: ${what}`, { error: error instanceof Error ? error.message : 'Unknown error' })
        return c.json({ error: 'server_error' }, 500)
    }

    router.get('/admin/library', verifyAdminToken, async (c) => {
        const list = LISTS[c.req.query('list') ?? 'shown']
        if (!list) return c.json({ error: 'invalid_request' }, 400)
        const page = Math.min(200, Math.max(1, Number.parseInt(c.req.query('page') ?? '1', 10) || 1))
        try {
            const sites = (await resolveDb()).collection(SITE_SCANS_COLLECTION)
            const [total, rows] = await Promise.all([
                sites.countDocuments(list),
                sites.find(list).sort({ addedAt: -1, scannedAt: -1, _id: -1 }).skip((page - 1) * PAGE).limit(PAGE).toArray(),
            ])
            return c.json({ ok: true, sites: rows.map(toRow), total, page, pages: Math.max(1, Math.ceil(total / PAGE)) })
        } catch (error) { return failed(c, 'list', error) }
    })

    router.post('/admin/library', verifyAdminToken, bodyLimit({ maxSize: 16_384 }), async (c) => {
        const parsed = entrySchema.safeParse(await c.req.json().catch(() => null))
        if (!parsed.success) return c.json({ error: 'invalid_request', field: String(parsed.error.issues[0]?.path[0] ?? '') }, 400)
        const url = publicHttpUrl(parsed.data.url)
        const address = url ? hostFromUrl(url) : null
        if (!url || !address) return c.json({ error: 'invalid_request', field: 'url' }, 400)
        try {
            const db = await resolveDb()
            const sites = db.collection(SITE_SCANS_COLLECTION)
            for (const spelling of removalHosts(address)) {
                const held = await sites.findOne({ host: spelling })
                if (held?.removed === true) return c.json({ error: 'owner_removed' }, 409)
                if (held && (spelling !== address || held.reviewed === true)) return c.json({ error: 'already_there', host: spelling }, 409)
            }
            const at = now()
            const { url: _typed, ...words } = parsed.data
            const entry = { ...words, url, slug: address, stack: [], screenshot: null, reviewed: true, reviewedAt: at, addedAt: at }
            const had = await sites.updateOne({ host: address, removed: { $ne: true } }, { $set: entry, $unset: { hidden: '' } })
            if (had.matchedCount === 0) await sites.insertOne({ host: address, ...entry, verified: false, createdAt: at, scannedAt: at })
            forgetLive()
            return c.json({ ok: true, host: address }, 201)
        } catch (error) {
            if (error && typeof error === 'object' && 'code' in error && error.code === 11000) return c.json({ error: 'already_there', host: address }, 409)
            return failed(c, 'add', error)
        }
    })

    router.patch('/admin/library/:host', verifyAdminToken, bodyLimit({ maxSize: 16_384 }), async (c) => {
        const parsed = wordsSchema.partial().safeParse(await c.req.json().catch(() => null))
        if (!parsed.success) return c.json({ error: 'invalid_request', field: String(parsed.error.issues[0]?.path[0] ?? '') }, 400)
        if (Object.keys(parsed.data).length === 0) return c.json({ error: 'invalid_request' }, 400)
        try {
            const result = await (await resolveDb()).collection(SITE_SCANS_COLLECTION).updateOne(
                { host: host(c), removed: { $ne: true } }, { $set: { ...parsed.data, editedAt: now() } },
            )
            if (result.matchedCount === 0) return c.json({ error: 'not_found' }, 404)
            forgetLive()
            return c.json({ ok: true })
        } catch (error) { return failed(c, 'change', error) }
    })

    router.post('/admin/library/:host/hidden', verifyAdminToken, async (c) => {
        const parsed = z.object({ hidden: z.boolean() }).strict().safeParse(await c.req.json().catch(() => null))
        if (!parsed.success) return c.json({ error: 'invalid_request' }, 400)
        try {
            const result = await (await resolveDb()).collection(SITE_SCANS_COLLECTION).updateOne(
                { host: host(c), removed: { $ne: true } },
                parsed.data.hidden ? { $set: { hidden: true, hiddenAt: now() } } : { $unset: { hidden: '', hiddenAt: '' } },
            )
            if (result.matchedCount === 0) return c.json({ error: 'not_found' }, 404)
            forgetLive()
            return c.json({ ok: true, hidden: parsed.data.hidden })
        } catch (error) { return failed(c, 'hide', error) }
    })

    router.put('/admin/library/:host/picture', verifyAdminToken, bodyLimit({
        maxSize: PICTURE_TEXT_MAX + 256, onError: (c) => c.json({ error: 'picture_too_large' }, 413),
    }), async (c) => {
        const parsed = z.object({ jpeg: z.string().min(100).max(PICTURE_TEXT_MAX) }).strict().safeParse(await c.req.json().catch(() => null))
        if (!parsed.success || !isJpeg(parsed.data.jpeg)) return c.json({ error: 'not_a_jpeg' }, 400)
        try {
            const db = await resolveDb()
            const row = await db.collection(SITE_SCANS_COLLECTION).findOne({ host: host(c) })
            if (!row || row.removed === true) return c.json({ error: 'not_found' }, 404)
            // The picture first, so an entry never points at one that is not there.
            await db.collection(SITE_PICTURES_COLLECTION).replaceOne({ host: host(c) }, { host: host(c), jpeg: parsed.data.jpeg }, { upsert: true })
            await db.collection(SITE_SCANS_COLLECTION).updateOne({ host: host(c) }, { $set: { pictureTakenAt: now() } })
            forgetLive()
            return c.json({ ok: true })
        } catch (error) { return failed(c, 'picture', error) }
    })

    return router
}

export default createAdminLibraryRouter()
