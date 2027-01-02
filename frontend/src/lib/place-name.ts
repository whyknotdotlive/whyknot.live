/** What a found page is, in words: a raw address tells a reader nothing. */
const PLACES: ReadonlyArray<[RegExp, string]> = [
    [/^\/$/, 'Home'],
    [/^\/sites\/[^/]+\//, 'Site in the library'],
    [/^\/launches\/(week|month|rising|upcoming|winners|years)\//, 'Board'],
    [/^\/launches\/[^/]+\//, 'Launch'],
    [/^\/maker\/[^/]+\//, 'Maker'],
    [/^\/alternatives\//, 'Alternatives'],
    [/^\/(topics|collections)\//, 'Shelf'],
    [/^\/newsletter\//, 'Letter'],
    [/^\/blog\//, 'Story'],
]

export function placeName(url: string): string {
    const path = `${url.split(/[?#]/)[0].replace(/\/+$/, '')}/`
    return PLACES.find(([shape]) => shape.test(path))?.[1] ?? 'Page'
}
