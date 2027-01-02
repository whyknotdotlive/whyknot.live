/** What somebody typed in a long form, kept in this browser only, so a closed tab loses nothing. */
export const DRAFT_DAYS = 30
export type Draft = Record<string, string>
type Store = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>

const key = (form: string) => `whyknot:draft:${form}`
function browserStore(): Store | null {
    try { return typeof localStorage === 'undefined' ? null : localStorage } catch { return null }
}

export function saveDraft(form: string, draft: Draft, now = Date.now(), store: Store | null = browserStore()): void {
    const kept = Object.fromEntries(Object.entries(draft).filter(([, value]) => value.trim()))
    try {
        if (Object.keys(kept).length === 0) store?.removeItem(key(form))
        else store?.setItem(key(form), JSON.stringify({ at: now, kept }))
    } catch { /* A full or closed store: typing goes on without a draft. */ }
}

export function readDraft(form: string, now = Date.now(), store: Store | null = browserStore()): Draft | null {
    try {
        const held = JSON.parse(store?.getItem(key(form)) ?? 'null') as { at?: unknown; kept?: unknown } | null
        if (!held || typeof held.at !== 'number' || now - held.at > DRAFT_DAYS * 86_400_000 || typeof held.kept !== 'object' || !held.kept) return null
        return Object.fromEntries(Object.entries(held.kept).filter((pair): pair is [string, string] => typeof pair[1] === 'string'))
    } catch { return null }
}

export function dropDraft(form: string, store: Store | null = browserStore()): void {
    try { store?.removeItem(key(form)) } catch { /* Nothing was kept. */ }
}
