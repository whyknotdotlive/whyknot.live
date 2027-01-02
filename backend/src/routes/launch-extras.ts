/**
 * What a launch can carry besides its words: pictures its maker adds, an offer, news, a second
 * launch after a big change, and a small live picture for the maker's own site.
 *
 * Pictures and the offer can change only while a person still reads the launch, so nothing reaches
 * a page unseen. News is a comment of the maker (routes/comments.ts) and is moderated like one.
 */
import { Hono, type Context } from 'hono'
import { bodyLimit } from 'hono/body-limit'
import crypto from 'node:crypto'
import { z } from 'zod'
import { connectMongo, getDb } from '../utils/mongo'
import { validateEnv } from '../utils/env'
import { apiLogger } from '../utils/logger'
import { COMMENTS_COLLECTION, isPublishedComment } from '../utils/comments'
import { liveCounterSvg } from '../utils/live-counter'
import { signMakerSession } from '../utils/maker-session'
import { createLiveData, weekOf, type LiveDb } from '../utils/live-data'
import { cleanWords } from '../utils/site-texts'
import { nextMonday, voteState, voteWindow } from '../utils/vote-rules'
import { verifyAdminToken } from './admin'
import { PICTURE_TEXT_MAX, isJpeg } from './admin-library'
import { extractBearerToken, makerSessionSecret, mayChange, type SubmitDb } from './submit'
import { launchDayOf } from './votes'

export const LAUNCH_PICTURES_COLLECTION = 'launch_pictures'
export const PICTURES_MAX = 4
/** Two launches of one site are at least this far apart, counted from the end of the last one. */
export const AGAIN_DAYS = 60
const NEWS_SHOWN = 5
const DAY = 86_400_000

type Row = Record<string, unknown>
export interface ExtrasDb {
    collection(name: string): {
        find(filter: Row): { sort(order: Record<string, 1 | -1>): { limit(n: number): { toArray(): Promise<Row[]> } } }
        findOne(filter: Row): Promise<Row | null>
        countDocuments(filter: Row): Promise<number>
        insertOne(doc: Row): Promise<unknown>
        updateOne(filter: Row, update: Row): Promise<{ matchedCount?: number }>
        deleteOne(filter: Row): Promise<unknown>
    }
}
export interface ExtrasDeps { db?: () => Promise<ExtrasDb>; secret?: () => string; now?: () => Date; memoryMs?: number }

async function defaultDb(): Promise<ExtrasDb> {
    const env = validateEnv()
    await connectMongo(env.MONGODB_URI, env.MONGODB_DB)
    return getDb() as unknown as ExtrasDb
}

/** An offer whose last day is over is not shown any more. */
export function openOffer(value: unknown, now: Date): { text: string; code: string; until: string } | null {
    const offer = value as { text?: unknown; code?: unknown; until?: unknown } | null | undefined
    if (!offer || typeof offer.text !== 'string' || typeof offer.until !== 'string') return null
    if (Date.parse(`${offer.until}T23:59:59Z`) < now.valueOf()) return null
    return { text: offer.text, code: typeof offer.code === 'string' ? offer.code : '', until: offer.until }
}

export function createLaunchExtrasRouter(deps: ExtrasDeps = {}): Hono {
    const router = new Hono()
    const resolveDb = deps.db ?? defaultDb
    const resolveSecret = deps.secret ?? (() => makerSessionSecret(validateEnv()))
    const now = deps.now ?? (() => new Date())
    const live = createLiveData(async () => await resolveDb() as unknown as LiveDb, deps.memoryMs)
    const failed = (c: Context, what: string, error: unknown) => {
        apiLogger.error(`Launch extras: ${what} failed`, { error: error instanceof Error ? error.message : 'Unknown error' })
        return c.json({ ok: false, error: 'server_error' }, 500)
    }
    const slugOf = (c: Context) => (c.req.param('slug') ?? '').trim()
    const jpeg = (c: Context, row: Row | null, keep: string) => (typeof row?.jpeg === 'string'
        ? c.body(Buffer.from(row.jpeg, 'base64'), 200, { 'Content-Type': 'image/jpeg', 'X-Content-Type-Options': 'nosniff', 'Cache-Control': keep })
        : c.body(null, 404))

    /** The listing, when the caller may change it; a stranger hears the same as for no listing. */
    async function own(c: Context): Promise<{ db: ExtrasDb; launch: Row } | Response> {
        const token = extractBearerToken(c.req.header('Authorization'))
        if (!token) return c.json({ ok: false, error: 'unauthorized' }, 401)
        const db = await resolveDb()
        const launch = await db.collection('submissions').findOne({ slug: slugOf(c) })
        if (!launch || !(await mayChange(db as unknown as SubmitDb, token, resolveSecret(), launch))) return c.json({ ok: false, error: 'not_found' }, 404)
        return { db, launch }
    }
    /** Marks the launch as changed while it still waits. An approval of what stood there before is then refused. */
    const touch = async (db: ExtrasDb, slug: string) =>
        (await db.collection('submissions').updateOne({ slug, status: { $in: ['queued', 'changes_requested'] } }, { $set: { updatedAt: now() } })).matchedCount === 1
    const waits = (launch: Row) => launch.status === 'queued' || launch.status === 'changes_requested'

    router.get('/launches/:slug/more', async (c) => {
        try {
            const db = await resolveDb()
            const slug = slugOf(c)
            const launch = await db.collection('submissions').findOne({ slug, status: 'approved' })
            if (!launch) return c.json({ ok: false, error: 'not_found' }, 404)
            const [pictures, news, next] = await Promise.all([
                db.collection(LAUNCH_PICTURES_COLLECTION).find({ slug }).sort({ createdAt: 1 }).limit(PICTURES_MAX).toArray(),
                db.collection(COMMENTS_COLLECTION).find({ slug, news: true }).sort({ createdAt: -1 }).limit(NEWS_SHOWN * 2).toArray(),
                db.collection('submissions').findOne({ againOf: slug, status: 'approved' }),
            ])
            c.header('Cache-Control', 'public, max-age=30')
            return c.json({
                ok: true,
                pictures: pictures.map((row) => `/api/launches/${encodeURIComponent(slug)}/pictures/${String(row.pictureId)}`),
                offer: openOffer(launch.offer, now()),
                news: news.filter(isPublishedComment).slice(0, NEWS_SHOWN).map((row) => ({ text: row.body, at: row.createdAt })),
                again: typeof launch.againOf === 'string' ? { of: launch.againOf, changed: String(launch.changed ?? '') } : null,
                next: typeof next?.slug === 'string' ? next.slug : null,
            })
        } catch (error) { return failed(c, 'reading', error) }
    })

    router.get('/launches/:slug/pictures/:id', async (c) => {
        try {
            const db = await resolveDb()
            const slug = slugOf(c)
            if (!(await db.collection('submissions').findOne({ slug, status: 'approved' }))) return c.body(null, 404)
            return jpeg(c, await db.collection(LAUNCH_PICTURES_COLLECTION).findOne({ slug, pictureId: c.req.param('id') }), 'public, max-age=3600')
        } catch (error) { return failed(c, 'picture', error) }
    })

    /** For the maker and for the person who reads it: the pictures of a launch that is not public yet. */
    const listed = async (db: ExtrasDb, slug: string) =>
        (await db.collection(LAUNCH_PICTURES_COLLECTION).find({ slug }).sort({ createdAt: 1 }).limit(PICTURES_MAX).toArray())
            .map((row) => ({ id: row.pictureId, jpeg: row.jpeg }))

    router.get('/submissions/:slug/pictures', async (c) => {
        try {
            const mine = await own(c)
            if (mine instanceof Response) return mine
            c.header('Cache-Control', 'no-store')
            return c.json({ ok: true, pictures: await listed(mine.db, slugOf(c)), open: waits(mine.launch) })
        } catch (error) { return failed(c, 'own pictures', error) }
    })
    router.get('/admin/submissions/:slug/pictures', verifyAdminToken, async (c) => {
        try {
            return c.json({ ok: true, pictures: await listed(await resolveDb(), slugOf(c)) })
        } catch (error) { return failed(c, 'pictures to read', error) }
    })

    router.post('/submissions/:slug/pictures', bodyLimit({ maxSize: PICTURE_TEXT_MAX + 1024 }), async (c) => {
        try {
            const mine = await own(c)
            if (mine instanceof Response) return mine
            if (!waits(mine.launch)) return c.json({ ok: false, error: 'locked' }, 409)
            const parsed = z.object({ jpeg: z.string().min(100).max(PICTURE_TEXT_MAX) }).strict().safeParse(await c.req.json().catch(() => null))
            if (!parsed.success || !isJpeg(parsed.data.jpeg)) return c.json({ ok: false, error: 'not_a_jpeg' }, 400)
            const pictures = mine.db.collection(LAUNCH_PICTURES_COLLECTION)
            const slug = slugOf(c)
            if (await pictures.countDocuments({ slug }) >= PICTURES_MAX) return c.json({ ok: false, error: 'enough' }, 409)
            if (!(await touch(mine.db, slug))) return c.json({ ok: false, error: 'locked' }, 409)
            const pictureId = crypto.randomBytes(12).toString('hex')
            await pictures.insertOne({ pictureId, slug, jpeg: parsed.data.jpeg, createdAt: now() })
            // Two at once could both have counted three: the one too many goes again.
            if (await pictures.countDocuments({ slug }) > PICTURES_MAX) {
                await pictures.deleteOne({ pictureId })
                return c.json({ ok: false, error: 'enough' }, 409)
            }
            return c.json({ ok: true, id: pictureId }, 201)
        } catch (error) { return failed(c, 'adding a picture', error) }
    })

    router.delete('/submissions/:slug/pictures/:id', async (c) => {
        try {
            const mine = await own(c)
            if (mine instanceof Response) return mine
            if (!waits(mine.launch)) return c.json({ ok: false, error: 'locked' }, 409)
            if (!(await touch(mine.db, slugOf(c)))) return c.json({ ok: false, error: 'locked' }, 409)
            await mine.db.collection(LAUNCH_PICTURES_COLLECTION).deleteOne({ slug: slugOf(c), pictureId: c.req.param('id') })
            return c.json({ ok: true })
        } catch (error) { return failed(c, 'taking a picture out', error) }
    })

    /** The same site once more, after a big change. It waits for a person like any other launch. */
    router.post('/submissions/:slug/again', bodyLimit({ maxSize: 4096 }), async (c) => {
        try {
            const mine = await own(c)
            if (mine instanceof Response) return mine
            const parsed = z.object({ changed: z.string().max(1000).transform((value) => cleanWords(value)).pipe(z.string().min(20).max(300)) }).strict().safeParse(await c.req.json().catch(() => null))
            if (!parsed.success) return c.json({ ok: false, error: 'say_what_changed' }, 400)
            const { db, launch } = mine
            if (launch.status !== 'approved') return c.json({ ok: false, error: 'not_launched' }, 409)
            const first = typeof launch.firstLaunch === 'string' ? launch.firstLaunch : String(launch.slug)
            const submissions = db.collection('submissions')
            const later = await submissions.findOne({ againOf: launch.slug, status: { $in: ['queued', 'changes_requested', 'approved'] } })
            if (later) return c.json({ ok: false, error: 'already_sent', slug: later.slug }, 409)
            const at = now()
            const free = voteWindow(launchDayOf(launch)).closesAt.valueOf() + AGAIN_DAYS * DAY
            if (at.valueOf() < free) return c.json({ ok: false, error: 'too_soon', from: new Date(free).toISOString().slice(0, 10) }, 409)
            for (let number = 2; number < 30; number += 1) {
                const slug = `${first}-again-${number}`
                if (await submissions.findOne({ slug })) continue
                await submissions.insertOne({
                    url: launch.url, urlNormalized: `${String(launch.url)}#again-${number}`, name: launch.name, slug, tagline: launch.tagline,
                    topics: launch.topics ?? [], makerHandle: launch.makerHandle, story: launch.story ?? '',
                    ...(launch.submittedBy ? { submittedBy: launch.submittedBy } : {}), ...(launch.handleUnproven ? { handleUnproven: true } : {}),
                    againOf: launch.slug, firstLaunch: first, changed: parsed.data.changed,
                    status: 'queued', slotDate: nextMonday(at).toISOString().slice(0, 10), createdAt: at, updatedAt: at,
                })
                // Without an account this key is the only way to see and change it.
                const editToken = await signMakerSession({ slug, makerHandle: String(launch.makerHandle) }, resolveSecret())
                return c.json({ ok: true, slug, editToken }, 201)
            }
            return c.json({ ok: false, error: 'enough' }, 409)
        } catch (error) {
            if (typeof error === 'object' && error !== null && (error as { code?: unknown }).code === 11000) return c.json({ ok: false, error: 'already_sent' }, 409)
            return failed(c, 'launching again', error)
        }
    })

    /** Votes and place as a picture, for the maker's own site. No script, no cookie. */
    router.get('/launches/:slug/live.svg', async (c) => {
        try {
            const launches = await live.launches()
            const launch = launches.find((row) => row.slug === slugOf(c))
            if (!launch) return c.body(null, 404)
            const state = voteState(launch.slotDate!, now())
            const week = weekOf(launches, launch)
            const svg = liveCounterSvg({
                name: launch.name, votes: launch.votes, state, place: week.indexOf(launch) + 1, of: week.length,
                opens: launch.slotDate!, theme: c.req.query('theme') === 'dark' ? 'dark' : 'light',
            })
            return c.body(svg, 200, {
                'Content-Type': 'image/svg+xml; charset=utf-8', 'Cache-Control': 'public, max-age=60',
            })
        } catch (error) { return failed(c, 'live counter', error) }
    })

    return router
}

export default createLaunchExtrasRouter()
