/**
 * A signed-in person's own list: sites kept, makers followed, launches to hear about, and which
 * mails they want. Every answer is about the account in the sign-in and about nobody else.
 */
import { Hono, type Context } from 'hono'
import { bodyLimit } from 'hono/body-limit'
import { z } from 'zod'
import { connectMongo, getDb } from '../utils/mongo'
import { validateEnv } from '../utils/env'
import { apiLogger } from '../utils/logger'
import { verifyMakerAuthSession } from '../utils/maker-session'
import { MAKERS_COLLECTION, isSessionCurrent } from '../utils/maker-handle'
import { MUTABLE, readStopToken } from '../utils/notices'
import { SAVES_COLLECTION, SAVES_MAX, isSaveKind, saveTarget, type SaveKind } from '../utils/saves'
import { SITE_SCANS_COLLECTION } from '../utils/sites'
import { extractBearerToken, makerSessionSecret } from './submit'
import { launchDayOf } from './votes'
import { voteState } from '../utils/vote-rules'

type Row = Record<string, unknown>
export interface SavesDb {
    collection(name: string): {
        find(filter: Row): { sort(order: Record<string, 1 | -1>): { limit(n: number): { toArray(): Promise<Row[]> } } }
        findOne(filter: Row): Promise<Row | null>
        countDocuments(filter: Row): Promise<number>
        updateOne(filter: Row, update: Row, options?: { upsert: boolean }): Promise<unknown>
        deleteOne(filter: Row): Promise<unknown>
    }
}
export interface SavesDeps { db?: () => Promise<SavesDb>; secret?: () => string; now?: () => Date }

async function defaultDb(): Promise<SavesDb> {
    const env = validateEnv()
    await connectMongo(env.MONGODB_URI, env.MONGODB_DB)
    return getDb() as unknown as SavesDb
}

const mailsOf = (maker: Row | null) => {
    const muted = Array.isArray(maker?.mutedMail) ? maker.mutedMail : []
    return Object.fromEntries(MUTABLE.map((kind) => [kind, !muted.includes(kind)]))
}

export function createSavesRouter(deps: SavesDeps = {}): Hono {
    const router = new Hono()
    const resolveDb = deps.db ?? defaultDb
    const resolveSecret = deps.secret ?? (() => makerSessionSecret(validateEnv()))
    const now = deps.now ?? (() => new Date())
    const limit = bodyLimit({ maxSize: 2048 })
    const failed = (c: Context, what: string, error: unknown) => {
        apiLogger.error(`Saved list: ${what} failed`, { error: error instanceof Error ? error.message : 'Unknown error' })
        return c.json({ ok: false, error: 'server_error' }, 500)
    }
    async function signedIn(c: Context): Promise<{ db: SavesDb; makerId: string } | null> {
        const token = extractBearerToken(c.req.header('Authorization'))
        const session = token ? await verifyMakerAuthSession(token, resolveSecret()) : null
        if (!session) return null
        const db = await resolveDb()
        return (await isSessionCurrent(db as never, session)) ? { db, makerId: session.makerId } : null
    }
    const out = (c: Context) => c.json({ ok: false, error: 'unauthorized' }, 401)
    const thing = (c: Context): { kind: SaveKind; target: string } | null => {
        const kind = c.req.param('kind')
        const target = isSaveKind(kind) ? saveTarget(kind, c.req.param('target') ?? '') : null
        return isSaveKind(kind) && target ? { kind, target } : null
    }

    /** Each thing with the words its page shows today, so a list stays readable. */
    async function named(db: SavesDb, row: Row) {
        const kind = row.kind as SaveKind
        const target = String(row.target)
        const base = { kind, target, at: row.createdAt }
        if (kind === 'maker') return { ...base, name: `@${target}`, line: '', link: `/maker/${target}/` }
        if (kind === 'site') {
            const site = await db.collection(SITE_SCANS_COLLECTION).findOne({ host: target, removed: { $ne: true } })
            return { ...base, name: String(site?.name ?? target), line: String(site?.tagline ?? ''), link: `/sites/${target}/` }
        }
        const launch = await db.collection('submissions').findOne({ slug: target, status: 'approved' })
        return {
            ...base, name: String(launch?.name ?? target), line: String(launch?.tagline ?? ''), link: `/launches/${target}/`,
            ...(launch ? { opens: launchDayOf(launch).toISOString(), state: voteState(launchDayOf(launch), now()) } : {}),
        }
    }

    router.get('/me/saves', async (c) => {
        try {
            const me = await signedIn(c)
            if (!me) return out(c)
            const rows = await me.db.collection(SAVES_COLLECTION).find({ makerId: me.makerId }).sort({ createdAt: -1 }).limit(SAVES_MAX).toArray()
            const maker = await me.db.collection(MAKERS_COLLECTION).findOne({ makerId: me.makerId })
            c.header('Cache-Control', 'no-store')
            // The buttons on a page need only what is saved; the account page asks for the words too.
            const saves = c.req.query('names') === '1'
                ? await Promise.all(rows.map((row) => named(me.db, row)))
                : rows.map((row) => ({ kind: row.kind, target: row.target }))
            return c.json({ ok: true, saves, mails: mailsOf(maker) })
        } catch (error) { return failed(c, 'reading', error) }
    })

    router.put('/me/saves/:kind/:target', async (c) => {
        try {
            const me = await signedIn(c)
            if (!me) return out(c)
            const what = thing(c)
            if (!what) return c.json({ ok: false, error: 'invalid_request' }, 400)
            const saves = me.db.collection(SAVES_COLLECTION)
            const row = { makerId: me.makerId, ...what }
            if (!(await saves.findOne(row)) && await saves.countDocuments({ makerId: me.makerId }) >= SAVES_MAX) {
                return c.json({ ok: false, error: 'list_full' }, 409)
            }
            await saves.updateOne(row, { $setOnInsert: { createdAt: now() } }, { upsert: true })
            return c.json({ ok: true, saved: true })
        } catch (error) { return failed(c, 'saving', error) }
    })

    router.delete('/me/saves/:kind/:target', async (c) => {
        try {
            const me = await signedIn(c)
            if (!me) return out(c)
            const what = thing(c)
            if (!what) return c.json({ ok: false, error: 'invalid_request' }, 400)
            await me.db.collection(SAVES_COLLECTION).deleteOne({ makerId: me.makerId, ...what })
            return c.json({ ok: true, saved: false })
        } catch (error) { return failed(c, 'taking out', error) }
    })

    async function setMail(db: SavesDb, makerId: string, wanted: Partial<Record<(typeof MUTABLE)[number], boolean>>) {
        const maker = await db.collection(MAKERS_COLLECTION).findOne({ makerId })
        const on = { ...mailsOf(maker), ...wanted }
        await db.collection(MAKERS_COLLECTION).updateOne({ makerId, gone: { $exists: false } }, { $set: { mutedMail: MUTABLE.filter((kind) => !on[kind]) } })
        return on
    }

    router.patch('/me/mails', limit, async (c) => {
        try {
            const me = await signedIn(c)
            if (!me) return out(c)
            const parsed = z.object({ openings: z.boolean().optional(), questions: z.boolean().optional() }).strict().safeParse(await c.req.json().catch(() => null))
            if (!parsed.success) return c.json({ ok: false, error: 'invalid_request' }, 400)
            return c.json({ ok: true, mails: await setMail(me.db, me.makerId, parsed.data) })
        } catch (error) { return failed(c, 'mail choice', error) }
    })

    /** From the link at the foot of a mail: no sign-in, and it can only switch that kind off. */
    router.post('/mails/stop', limit, async (c) => {
        try {
            const body = z.object({ token: z.string().max(300) }).strict().safeParse(await c.req.json().catch(() => null))
            const read = body.success ? readStopToken(body.data.token, resolveSecret()) : null
            if (!read) return c.json({ ok: false, error: 'unknown' }, 404)
            await setMail(await resolveDb(), read.makerId, { [read.kind]: false })
            return c.json({ ok: true, kind: read.kind })
        } catch (error) { return failed(c, 'stopping mail', error) }
    })

    return router
}

export default createSavesRouter()
