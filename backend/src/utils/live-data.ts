/**
 * What the live pages show, read from the database and kept in memory for a few seconds.
 *
 * Opening and closing need no job: a launch is open when its Monday has come and the next one has
 * not (vote-rules.ts), and that is worked out at each reading.
 */
import { toPublicLaunch, type PublicLaunch, type SubmissionLike } from './catalog'
import { SITE_SCANS_COLLECTION, toPublicSite, type PublicSite, type StoredSiteScan } from './sites'
import { voteState, voteWindow } from './vote-rules'

export const LIVE_MEMORY_MS = 10_000
/** More rows than any page shows; the server never reads an unbounded list. */
export const LIVE_ROWS_MAX = 500

export interface LiveDb {
    collection(name: string): {
        find(filter: Record<string, unknown>): {
            sort(order: Record<string, 1 | -1>): { limit(count: number): { toArray(): Promise<Record<string, unknown>[]> } }
        }
        findOne(filter: Record<string, unknown>): Promise<Record<string, unknown> | null>
    }
}

/** One value, loaded at most once per `ttl`, shared by everyone who asks meanwhile. */
export function remember<T>(load: () => Promise<T>, ttl = LIVE_MEMORY_MS, clock: () => number = Date.now) {
    let held: { at: number; value: Promise<T> } | null = null
    return {
        get(): Promise<T> {
            if (held && clock() - held.at < ttl) return held.value
            const entry = { at: clock(), value: load() }
            held = entry
            // A failure is not remembered: the next reader tries again.
            entry.value.catch(() => { if (held === entry) held = null })
            return entry.value
        },
        clear() { held = null },
    }
}

const forgetters = new Set<() => void>()
/** Called after every change in the admin, so the next reader sees it. */
export function forgetLive(): void { for (const forget of forgetters) forget() }

export function createLiveData(db: () => Promise<LiveDb>, ttl = LIVE_MEMORY_MS) {
    const launches = remember(async (): Promise<PublicLaunch[]> => {
        const rows = await (await db()).collection('submissions').find({ status: 'approved' }).sort({ slotDate: -1, _id: -1 }).limit(LIVE_ROWS_MAX).toArray()
        return rows.map((row) => toPublicLaunch(row as SubmissionLike)).filter((row): row is PublicLaunch => row !== null && row.slotDate !== null)
    }, ttl)
    const sites = remember(async (): Promise<PublicSite[]> => {
        const rows = await (await db()).collection(SITE_SCANS_COLLECTION).find({ reviewed: true, removed: { $ne: true }, hidden: { $ne: true } }).sort({ addedAt: -1, _id: -1 }).limit(LIVE_ROWS_MAX).toArray()
        return rows.map((row) => toPublicSite(row as StoredSiteScan)).filter((row): row is PublicSite => row !== null)
    }, ttl)
    forgetters.add(() => { launches.clear(); sites.clear() })
    return { launches: launches.get, sites: sites.get }
}
export type LiveData = ReturnType<typeof createLiveData>

/** Most votes first; equal votes: the earlier launch, then the name. The same order as the board. */
export function byVotes(a: PublicLaunch, b: PublicLaunch): number {
    return b.votes - a.votes
        || (a.publishedAt ?? '').localeCompare(b.publishedAt ?? '')
        || a.slug.localeCompare(b.slug)
}

export function openLaunches(launches: PublicLaunch[], now: Date): PublicLaunch[] {
    return launches.filter((launch) => voteState(launch.slotDate!, now) === 'open').sort(byVotes)
}

/** The launches of the same week, in order, whatever its state. */
export function weekOf(launches: PublicLaunch[], launch: PublicLaunch): PublicLaunch[] {
    const closes = voteWindow(launch.slotDate!).closesAt.valueOf()
    return launches.filter((other) => voteWindow(other.slotDate!).closesAt.valueOf() === closes).sort(byVotes)
}
