/** The words on the site: keep a draft, publish it, go back. The public site follows at once. */
import { Hono, type Context } from 'hono'
import { bodyLimit } from 'hono/body-limit'
import { z } from 'zod'
import { validateEnv } from '../utils/env'
import { connectMongo, getDb } from '../utils/mongo'
import { apiLogger } from '../utils/logger'
import { SITE_TEXTS_COLLECTION, TEXT_HISTORY_MAX, TEXT_KEYS, builtIn, cleanWords, isTextKey, type StoredText } from '../utils/site-texts'
import { livePages } from './live-pages'
import { verifyAdminToken } from './admin'

export interface AdminTextsDb {
    collection(name: string): {
        find(filter: Record<string, unknown>): { toArray(): Promise<Record<string, unknown>[]> }
        findOne(filter: Record<string, unknown>): Promise<Record<string, unknown> | null>
        updateOne(filter: Record<string, unknown>, update: Record<string, unknown>, options?: { upsert: true }): Promise<{ matchedCount: number }>
    }
}
export interface AdminTextsDeps { db?: () => Promise<AdminTextsDb>; now?: () => Date; published?: () => void }

async function defaultDb(): Promise<AdminTextsDb> {
    const env = validateEnv()
    await connectMongo(env.MONGODB_URI, env.MONGODB_DB)
    return getDb() as unknown as AdminTextsDb
}

export function createAdminTextsRouter(deps: AdminTextsDeps = {}): Hono {
    const router = new Hono()
    const store = async () => (await (deps.db ?? defaultDb)()).collection(SITE_TEXTS_COLLECTION)
    const now = deps.now ?? (() => new Date())
    const published = deps.published ?? livePages.forgetTexts
    const failed = (c: Context, error: unknown) => {
        apiLogger.error('Admin texts error', { error: error instanceof Error ? error.message : 'Unknown error' })
        return c.json({ error: 'server_error' }, 500)
    }

    router.get('/admin/texts', verifyAdminToken, async (c) => {
        try {
            const rows = new Map(((await (await store()).find({}).toArray()) as unknown as StoredText[]).map((row) => [row.key, row]))
            return c.json({
                ok: true,
                texts: TEXT_KEYS.map((key) => {
                    const row = rows.get(key)
                    const { text, where, max } = builtIn(key)
                    return { key, where, max, builtIn: text, published: row?.published ?? null, draft: row?.draft ?? null, earlier: row?.history?.length ?? 0, updatedAt: row?.updatedAt ?? null }
                }),
            })
        } catch (error) { return failed(c, error) }
    })

    router.put('/admin/texts/:key', verifyAdminToken, bodyLimit({ maxSize: 8192 }), async (c) => {
        const key = c.req.param('key') ?? ''
        if (!isTextKey(key)) return c.json({ error: 'not_found' }, 404)
        const parsed = z.object({ text: z.string().max(2000) }).strict().safeParse(await c.req.json().catch(() => null))
        if (!parsed.success) return c.json({ error: 'invalid_request' }, 400)
        const draft = cleanWords(parsed.data.text)
        if (!draft) return c.json({ error: 'empty' }, 400)
        if (draft.length > builtIn(key).max) return c.json({ error: 'too_long', max: builtIn(key).max }, 400)
        try {
            await (await store()).updateOne({ key }, { $set: { draft, updatedAt: now() }, $setOnInsert: { key, published: null, history: [] } }, { upsert: true })
            return c.json({ ok: true, draft })
        } catch (error) { return failed(c, error) }
    })

    router.post('/admin/texts/:key/publish', verifyAdminToken, async (c) => {
        const key = c.req.param('key') ?? ''
        if (!isTextKey(key)) return c.json({ error: 'not_found' }, 404)
        // The page sends the words it showed, so what goes live is what the editor read.
        const parsed = z.object({ text: z.string().min(1).max(2000) }).strict().safeParse(await c.req.json().catch(() => null))
        if (!parsed.success) return c.json({ error: 'invalid_request' }, 400)
        try {
            const texts = await store()
            const row = await texts.findOne({ key }) as StoredText | null
            if (!row?.draft || row.draft !== parsed.data.text) return c.json({ error: 'changed_meanwhile' }, 409)
            const at = now()
            const done = await texts.updateOne(
                { key, draft: row.draft, published: row.published ?? null },
                {
                    $set: { published: row.draft, draft: null, updatedAt: at },
                    $push: { history: { $each: [{ text: row.published ?? null, until: at }], $slice: -TEXT_HISTORY_MAX } },
                },
            )
            if (done.matchedCount === 0) return c.json({ error: 'changed_meanwhile' }, 409)
            published()
            return c.json({ ok: true, published: row.draft })
        } catch (error) { return failed(c, error) }
    })

    router.post('/admin/texts/:key/undo', verifyAdminToken, async (c) => {
        const key = c.req.param('key') ?? ''
        if (!isTextKey(key)) return c.json({ error: 'not_found' }, 404)
        try {
            const texts = await store()
            const row = await texts.findOne({ key }) as StoredText | null
            const last = row?.history?.at(-1)
            if (!row || !last) return c.json({ error: 'nothing_to_undo' }, 409)
            const done = await texts.updateOne(
                { key, published: row.published ?? null },
                { $set: { published: last.text, updatedAt: now() }, $pop: { history: 1 } },
            )
            if (done.matchedCount === 0) return c.json({ error: 'changed_meanwhile' }, 409)
            published()
            return c.json({ ok: true, published: last.text })
        } catch (error) { return failed(c, error) }
    })

    return router
}

export default createAdminTextsRouter()
