/**
 * /launches/<slug> for a listing that is not built yet.
 *
 * A submission is minted with a permanent slug the moment it is queued
 * (`backend/src/routes/submit.ts:241`), but the site is static and only builds
 * `/launches/<slug>` for `status: 'approved'` rows (`routes/catalog.ts:24`). The
 * Render rewrite in `public/_redirects` sends every unbuilt slug here.
 *
 * The page never asserts a status of its own: `describeListing` maps whatever
 * the API said, and an unknown or missing status is never shown as approved.
 */

export type ListingState = 'queued' | 'changes_requested' | 'approved' | 'rejected' | 'unknown'

export interface ListingView {
    slug: string
    name: string
    tagline: string
    slotDate: string
    status: string
    reviewReason: string
}

export interface ListingCopy {
    eyebrow: string
    headline: string
    body: string
}

export type ListingOutcome =
    | { state: 'ok'; listing: ListingView; listingState: ListingState; copy: ListingCopy }
    | { state: 'not_found'; copy: ListingCopy }
    | { state: 'error'; copy: ListingCopy }

const BASE: Record<ListingState, ListingCopy> = {
    queued: {
        eyebrow: 'Being read',
        headline: 'A person is reading it',
        body: 'We write to the maker with a yes, or with a note on what to change.',
    },
    changes_requested: {
        eyebrow: 'Needs a change',
        headline: 'Nearly there',
        body: 'Our reader sent the maker a note. Once the change is in, a person reads it again.',
    },
    approved: {
        eyebrow: 'Approved',
        headline: 'We said yes',
        body: 'Its page opens on its Monday at 00:00 UTC, and voting opens with it.',
    },
    rejected: {
        eyebrow: 'Not taken',
        headline: 'We said no to this one',
        body: 'The maker has our reasons by mail.',
    },
    unknown: {
        eyebrow: 'Not clear',
        headline: 'We cannot tell right now',
        body: 'Its state did not come through. Try again in a minute.',
    },
}

const NOT_FOUND: ListingCopy = {
    eyebrow: 'Nothing here',
    headline: 'No launch at this address',
    body: 'The link may be mistyped. If it is yours, sign in to see it: a launch that is still being read is shown to its maker only.',
}

export const ERROR: ListingCopy = {
    eyebrow: 'No answer',
    headline: 'This does not load right now',
    body: 'We are not answering. Try again in a moment.',
}

/**
 * The slug a launch URL carries: the segment after `/launches/`.
 *
 * `/launches`, `/launches/` and a bare `/` name no listing, and the shell must
 * not invent one from them. A board path such as `/launches/week` never reaches
 * this page — the build produces it, and a real resource beats the rewrite.
 */
export function readListingSlug(pathname: string): string | null {
    const path = pathname.split('?')[0].split('#')[0]
    const match = /^\/launches\/([^/]+)\/?$/.exec(path)
    if (!match) return null
    try {
        return decodeURIComponent(match[1])
    } catch {
        return match[1]
    }
}

const KNOWN: Record<string, ListingState> = {
    queued: 'queued',
    changes_requested: 'changes_requested',
    approved: 'approved',
    rejected: 'rejected',
}

/** Map a stored status to one of the page's states. Anything unrecognised is `unknown`. */
export function toListingState(status: unknown): ListingState {
    if (typeof status !== 'string') return 'unknown'
    return KNOWN[status] ?? 'unknown'
}

/**
 * Badge tone per state. Only `approved` and `rejected` are final; the rest are in flight. Kept
 * here, not in the page, so a test can prove an approved listing renders success and never a
 * warning — the page used to pass the transport result ('ok') and paint every listing the same.
 */
const VARIANTS: Record<ListingState, string> = {
    queued: 'info',
    changes_requested: 'warning',
    approved: 'success',
    rejected: 'danger',
    unknown: 'warning',
}

export function badgeVariant(state: string): string {
    return VARIANTS[state as ListingState] ?? VARIANTS.unknown
}

/** `Monday 4 January 2027`, or the stored words when they are not a day. */
function dayInWords(stored: string): string {
    const date = new Date(`${stored}T00:00:00Z`)
    return Number.isNaN(date.valueOf()) ? stored : new Intl.DateTimeFormat('en-GB', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' }).format(date).replace(',', '')
}

/** The copy for a listing. Never says approved unless the stored status said so. */
export function describeListing(listing: {
    slug: string
    name?: unknown
    tagline?: unknown
    slotDate?: unknown
    status?: unknown
    reviewReason?: unknown
}): { state: ListingState; copy: ListingCopy } {
    const state = toListingState(listing.status)
    const base = BASE[state]
    const slot =
        typeof listing.slotDate === 'string' && listing.slotDate.trim().length > 0
            ? `The day asked for: ${dayInWords(listing.slotDate.trim())}.`
            : ''
    const reviewReason = typeof listing.reviewReason === 'string' ? listing.reviewReason.trim() : ''
    const reason = state === 'changes_requested' && reviewReason ? `Our reader writes: ${reviewReason}` : ''
    return {
        state,
        copy: {
            eyebrow: base.eyebrow,
            headline: base.headline,
            body: [base.body, reason, slot].filter(Boolean).join(' '),
        },
    }
}

export interface FetchDeps {
    apiBase: string
    fetchImpl?: typeof fetch
    /** This listing's maker key, when the browser holds one. Without it a pitch in progress is a 404. */
    makerSession?: string | null
}

/**
 * Read one submission's public view. The state comes from the API's answer alone:
 * a 404 is `not_found`, anything else that is not a usable 2xx body is `error`,
 * and a dropped or timed-out (10s) connection is `error` (never `not_found`).
 */
export async function fetchListing(slug: string, deps: FetchDeps): Promise<ListingOutcome> {
    const doFetch = deps.fetchImpl ?? fetch
    const url = `${deps.apiBase.replace(/\/+$/, '')}/api/submissions/${encodeURIComponent(slug)}`
    const headers: Record<string, string> = { accept: 'application/json' }
    if (deps.makerSession) headers.authorization = `Bearer ${deps.makerSession}`
    let res: Response
    try {
        res = await doFetch(url, { headers, signal: AbortSignal.timeout(10000) })
    } catch {
        return { state: 'error', copy: ERROR }
    }
    if (res.status === 404) return { state: 'not_found', copy: NOT_FOUND }
    let body: unknown = null
    try {
        body = await res.json()
    } catch {
        body = null
    }
    if (!res.ok) return { state: 'error', copy: ERROR }
    const raw = (body ?? {}) as Record<string, unknown>
    if (typeof raw.slug !== 'string' || raw.slug.length === 0) {
        return { state: 'error', copy: ERROR }
    }
    const listing: ListingView = {
        slug: raw.slug,
        name: typeof raw.name === 'string' ? raw.name : '',
        tagline: typeof raw.tagline === 'string' ? raw.tagline : '',
        slotDate: typeof raw.slotDate === 'string' ? raw.slotDate : '',
        status: typeof raw.status === 'string' ? raw.status : '',
        reviewReason: typeof raw.reviewReason === 'string' ? raw.reviewReason : '',
    }
    const { state, copy } = describeListing(listing)
    return { state: 'ok', listing, listingState: state, copy }
}
