/** How far a site hangs below the cord. More votes weigh more, so first place hangs lowest. */
export const HANG_MIN = 26
export const HANG_MAX = 108

export function hangDepth(votes: number, most: number): number {
    if (!Number.isFinite(votes) || !Number.isFinite(most) || most <= 0 || votes <= 0) return HANG_MIN
    return Math.round(HANG_MIN + (HANG_MAX - HANG_MIN) * Math.min(1, votes / most))
}

/** The host a picture belongs to, without "www.". Empty when the address is not one. */
export function hostOf(url: string | undefined | null): string {
    try {
        return new URL(url ?? '').hostname.replace(/^www\./, '').toLowerCase()
    } catch {
        return ''
    }
}

/** In the library: chosen by an editor. A visitor's scan is not, until an editor has read it. */
export function inLibrary(site: { origin?: string; reviewed?: boolean }): boolean {
    return site.origin !== 'scan' || site.reviewed === true
}

/** Real pictures we hold, by host, so a launch can show the site it is about. */
export function picturesByHost(sites: ReadonlyArray<{ url: string; screenshot?: string | null }>): Map<string, string> {
    const found = new Map<string, string>()
    for (const site of sites) {
        const host = hostOf(site.url)
        if (host && site.screenshot && !found.has(host)) found.set(host, site.screenshot)
    }
    return found
}
