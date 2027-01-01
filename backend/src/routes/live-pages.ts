/**
 * The public site's live pages: its own templates, filled with what the database holds now.
 *
 * The public host forwards /launches/* and /sites/* here for addresses it has no built file for, so
 * a new entry has a readable page at once. Open built pages ask for the same page and swap their
 * live parts (frontend/src/lib/live.ts). Nothing here needs or reads a sign-in.
 */
import { Hono, type Context } from 'hono'
import { cors } from 'hono/cors'
import { allowedOrigins } from '../utils/origins'
import { validateEnv } from '../utils/env'
import { connectMongo, getDb } from '../utils/mongo'
import { apiLogger } from '../utils/logger'
import { fillTemplate, type Fields, type PageData } from '../utils/page-template'
import { byVotes, createLiveData, openLaunches, remember, weekOf, type LiveDb } from '../utils/live-data'
import { SITE_PICTURES_COLLECTION, SITE_SCANS_COLLECTION, type PublicSite } from '../utils/sites'
import { SITE_TEXTS_COLLECTION, publishedTexts, type StoredText } from '../utils/site-texts'
import { voteState, voteWindow } from '../utils/vote-rules'
import type { PublicLaunch } from '../utils/catalog'

const SITE_ORIGIN = () => process.env.SITE_ORIGIN ?? 'https://www.whyknot.live'
const API_ORIGIN = () => process.env.API_ORIGIN ?? 'https://api.whyknot.live'
const TEMPLATE_MEMORY_MS = 5 * 60_000
const SHOWN_SITES = 60

export interface LivePagesDeps {
    db?: () => Promise<LiveDb>
    fetchImpl?: typeof fetch
    now?: () => Date
    memoryMs?: number
}

async function defaultDb(): Promise<LiveDb> {
    const env = validateEnv()
    await connectMongo(env.MONGODB_URI, env.MONGODB_DB)
    return getDb() as unknown as LiveDb
}

const hostOf = (url: string): string => {
    try { return new URL(url).hostname.replace(/^www\./, '') } catch { return '' }
}
const day = (value: Date | string) => new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' }).format(new Date(value))
const shortDay = (value: Date) => new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', timeZone: 'UTC' }).format(value)

/** Same numbers as frontend/src/lib/hang.ts: more votes hang lower. */
const drop = (votes: number, most: number) => `--drop: ${most > 0 && votes > 0 ? Math.round(26 + 82 * Math.min(1, votes / most)) : 26}px`

export function createLivePagesRouter(deps: LivePagesDeps = {}) {
    const router = new Hono()
    const db = deps.db ?? defaultDb
    const ask = deps.fetchImpl ?? fetch
    const now = deps.now ?? (() => new Date())
    const data = createLiveData(db, deps.memoryMs)

    const templates = new Map<string, ReturnType<typeof remember<string>>>()
    const lastGood = new Map<string, string>()
    async function template(path: string): Promise<string> {
        if (!templates.has(path)) {
            templates.set(path, remember(async () => {
                const response = await ask(`${SITE_ORIGIN()}${path}`, { signal: AbortSignal.timeout(8000) })
                // The 404 page is meant to be read; for every other template a miss is a miss.
                if (!response.ok && path !== '/404.html') throw new Error(`template ${path}: ${response.status}`)
                const html = await response.text()
                lastGood.set(path, html)
                return html
            }, TEMPLATE_MEMORY_MS))
        }
        try {
            return await templates.get(path)!.get()
        } catch (error) {
            const held = lastGood.get(path)
            if (held) return held
            throw error
        }
    }

    const texts = remember(async () => publishedTexts(
        (await (await db()).collection(SITE_TEXTS_COLLECTION).find({}).sort({ key: 1 }).limit(200).toArray()) as unknown as StoredText[],
    ), deps.memoryMs)

    const pictureOf = (site: PublicSite | undefined): string | null => (site?.pictureTakenAt
        ? `${API_ORIGIN()}/pages/pictures/${encodeURIComponent(site.slug)}?v=${Date.parse(site.pictureTakenAt)}`
        : null)

    function launchFields(launch: PublicLaunch, place: number, most: number, pictures: Map<string, string>): Fields {
        const host = hostOf(launch.url)
        return {
            slug: launch.slug, name: launch.name, tagline: launch.tagline, place, host: host || launch.name,
            link: `/launches/${launch.slug}/`, questions: `/launches/${launch.slug}/#comments`,
            comments: `${launch.comments} comment${launch.comments === 1 ? '' : 's'}`,
            maker: launch.makerHandle ?? '', votes: launch.votes.toLocaleString('en-US'),
            launchDay: new Date(launch.slotDate!).toISOString(), drop: drop(launch.votes, most),
            voteLabel: `Boost ${launch.slug}, ${launch.votes.toLocaleString('en-US')} votes`,
            picture: pictures.get(host) ?? null,
        }
    }

    function siteFields(site: PublicSite): Fields {
        const added = site.addedAt ?? site.scannedAt
        return {
            slug: site.slug, name: site.name, tagline: site.tagline ?? '', category: site.category ?? 'Website',
            host: hostOf(site.url), url: site.url, link: `/sites/${site.slug}/`, label: `${site.name}: ${site.tagline ?? ''}`, watchLabel: `Watch updates for ${site.name}`,
            change: `/entry/change/?site=${encodeURIComponent(site.slug)}`,
            picture: pictureOf(site), added: added ? day(added) : '', addedIso: added ?? '',
            note: site.editorNote, goodToKnow: site.goodToKnow, credit: site.credit,
            pictureDay: site.pictureTakenAt ? day(site.pictureTakenAt) : null, verified: site.verified,
        }
    }

    async function page(c: Context, path: string, content: PageData, status: 200 | 404 | 410 = 200) {
        const words = await texts.get()
        const html = fillTemplate(await template(path), {
            ...content,
            fields: { ...Object.fromEntries(Object.entries(words).map(([key, text]) => [`text.${key}`, text])), ...content.fields },
        })
        return c.html(html, status, { 'Cache-Control': 'no-cache' })
    }

    const missing = (c: Context, status: 404 | 410) => page(c, '/404.html', { fields: {} }, status)

    async function board() {
        const at = now()
        const [launches, sites] = await Promise.all([data.launches(), data.sites()])
        const pictures = new Map(sites.flatMap((site) => {
            const picture = pictureOf(site)
            return picture ? [[hostOf(site.url), picture] as const] : []
        }))
        const open = openLaunches(launches, at)
        const most = open[0]?.votes ?? 0
        const rows = open.map((launch, index) => launchFields(launch, index + 1, most, pictures))
        // Nothing open: the newest that ever was, so a quiet week is not an empty page.
        const newest = open.length > 0 ? undefined : launches.filter((launch) => voteState(launch.slotDate!, at) === 'closed').sort((a, b) => b.slotDate!.localeCompare(a.slotDate!) || byVotes(a, b))[0]
        const quiet = newest ? [{ ...launchFields(newest, 1, 0, pictures), since: newest.slotDate! }] : []
        const { closesAt } = voteWindow(at)
        const monday = new Date(closesAt.valueOf() - 7 * 86_400_000)
        return { launches, sites, pictures, rows, quiet, closesAt, range: `${shortDay(monday)} \u2013 ${shortDay(new Date(closesAt.valueOf() - 86_400_000))}` }
    }

    const boardFields = (rows: Fields[], quiet: Fields[]): Fields => ({
        count: Math.min(rows.length, 3), any: rows.length, rest: rows.length > 3, quiet: quiet.length, empty: rows.length + quiet.length === 0,
    })

    router.use('*', cors({ origin: allowedOrigins(), allowMethods: ['GET'] }))
    router.onError((error, c) => {
        apiLogger.error('Live page error', { path: c.req.path, error: error instanceof Error ? error.message : 'Unknown error' })
        return c.text('This page does not answer right now. Please try again in a minute.', 503, { 'Retry-After': '60' })
    })

    router.get('/texts.json', async (c) => c.json(await texts.get(), 200, { 'Cache-Control': 'no-cache' }))

    router.on('GET', ['/launches', '/launches/'], async (c) => {
        const { rows, quiet, closesAt, range } = await board()
        return page(c, '/live/week/', {
            fields: { range, closes: closesAt.toISOString(), ...boardFields(rows, quiet) },
            rows: { lead: rows.slice(0, 1), next: rows.slice(1, 3), rest: rows.slice(3), quiet },
            head: {
                title: 'This week on WhyKnot: new sites, ranked by votes',
                description: 'The sites that opened this week, most votes first. One person, one vote. Money never moves a place.',
                canonical: `${SITE_ORIGIN()}/launches/`, index: rows.length > 0,
            },
        })
    })

    router.on('GET', ['/home', '/home/'], async (c) => {
        const { rows, quiet, sites } = await board()
        // The same five, in the same order, as the built home: with a picture first, then the newest.
        const shelf = [...sites].sort((a, b) => Number(Boolean(b.pictureTakenAt)) - Number(Boolean(a.pictureTakenAt))
            || (b.addedAt ?? b.scannedAt ?? '').localeCompare(a.addedAt ?? a.scannedAt ?? '') || a.name.localeCompare(b.name)).slice(0, 5)
        return page(c, '/live/home/', {
            fields: { ...boardFields(rows, quiet), sites: sites.length, shelf: sites.length === 1 ? 'One site' : `${sites.length} sites` },
            rows: { lead: rows.slice(0, 1), next: rows.slice(1, 3), quiet, shelf: shelf.map(siteFields) },
        })
    })

    router.on('GET', ['/launches/:slug', '/launches/:slug/'], async (c) => {
        const slug = c.req.param('slug') ?? ''
        const { launches, pictures } = await board()
        const launch = launches.find((row) => row.slug === slug)
        if (!launch) {
            // A sent launch has a status page; the address itself must not say more than that.
            const waiting = await (await db()).collection('submissions').findOne({ slug, status: { $in: ['queued', 'changes_requested'] } })
            return waiting ? c.redirect(`/launch-status/?slug=${encodeURIComponent(slug)}`, 302) : missing(c, 404)
        }
        const state = voteState(launch.slotDate!, now())
        const { opensAt, closesAt } = voteWindow(launch.slotDate!)
        const week = weekOf(launches, launch)
        const place = week.indexOf(launch) + 1
        const fields = launchFields(launch, place, week[0]?.votes ?? 0, pictures)
        return page(c, '/live/launch/', {
            fields: {
                ...fields, url: launch.url || null, opens: day(opensAt), closes: day(closesAt),
                waiting: state === 'not_open', open: state === 'open', closed: state === 'closed',
                standing: state === 'not_open' ? null : `${place} of ${week.length}`, others: week.length > 1,
            },
            rows: { siblings: week.filter((row) => row !== launch).slice(0, 4).map((row) => launchFields(row, week.indexOf(row) + 1, 0, pictures)) },
            head: {
                title: `${launch.name}: ${launch.tagline} | WhyKnot launches`, description: `${launch.name}: ${launch.tagline}`,
                canonical: `${SITE_ORIGIN()}/launches/${launch.slug}/`, image: fields.picture as string | null, index: state !== 'not_open',
            },
        })
    })

    router.on('GET', ['/discover', '/discover/'], async (c) => {
        const sites = await data.sites()
        return page(c, '/live/library/', {
            fields: { count: `${sites.length} site${sites.length === 1 ? '' : 's'}`, any: sites.length },
            rows: {
                sites: sites.slice(0, SHOWN_SITES).map(siteFields),
                kinds: [...new Set(sites.map((site) => site.category).filter((kind): kind is string => Boolean(kind)))].sort((a, b) => a.localeCompare(b)).map((kind) => ({ kind })),
            },
            head: {
                title: 'The library: real websites worth a click | WhyKnot',
                description: 'Real websites, tools and small wonders, each read by a person before it gets in. Newest first, no scores.',
                canonical: `${SITE_ORIGIN()}/discover/`, index: sites.length > 0,
            },
        })
    })

    router.on('GET', ['/sites/:slug', '/sites/:slug/'], async (c) => {
        const slug = (c.req.param('slug') ?? '').toLowerCase()
        const sites = await data.sites()
        const site = sites.find((row) => row.slug === slug)
        if (!site) {
            const row = await (await db()).collection(SITE_SCANS_COLLECTION).findOne({ host: slug })
            return missing(c, row && (row.removed === true || row.hidden === true) ? 410 : 404)
        }
        const fields = siteFields(site)
        return page(c, '/live/site/', {
            fields: { ...fields, others: sites.some((row) => row !== site && row.category === site.category) },
            rows: { similar: sites.filter((row) => row !== site && row.category === site.category).slice(0, 3).map(siteFields) },
            head: {
                title: site.tagline ? `${site.name}: ${site.tagline} | WhyKnot` : `${site.name} | WhyKnot`,
                description: site.tagline ? `${site.name}: ${site.tagline}` : `${site.name} in the WhyKnot library.`,
                canonical: `${SITE_ORIGIN()}/sites/${site.slug}/`, image: fields.picture as string | null, index: true,
            },
        })
    })

    router.get('/pictures/:slug', async (c) => {
        const host = c.req.param('slug').toLowerCase()
        const site = (await data.sites()).find((row) => row.slug === host)
        const picture = site?.pictureTakenAt ? await (await db()).collection(SITE_PICTURES_COLLECTION).findOne({ host }) : null
        if (typeof picture?.jpeg !== 'string') return c.body(null, 404)
        // The address carries the picture's day, so a new picture has a new address. An hour at most,
        // because an owner who has it taken out should not meet it again tomorrow.
        return c.body(Buffer.from(picture.jpeg, 'base64'), 200, { 'Content-Type': 'image/jpeg', 'Cache-Control': 'public, max-age=3600' })
    })

    return { router, forgetTexts: texts.clear }
}

export const livePages = createLivePagesRouter()
export default livePages.router
