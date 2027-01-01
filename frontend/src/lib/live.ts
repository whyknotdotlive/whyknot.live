/**
 * Brings an open page up to date without a rebuild.
 *
 * A page says where its living copy is (`data-live-from`) and which parts may change
 * (`data-live="name"`). We ask our own server for that page and swap a part only when what it
 * says differs, so an unchanged page never moves. No answer: the page stays as it was built.
 */
export const LIVE_WAIT_MS = 6000
/** Told to the document after a swap, so vote buttons and the cord can be wired again. */
export const LIVE_EVENT = 'whyknot:live'

/** What a part says: its filled words, addresses and depths, without looks or spacing. */
export function saying(part: Element): string {
    const marks = [...part.querySelectorAll('[data-fill], [data-fill-attr]')]
    return marks.map((mark) => [
        mark.hasAttribute('data-fill') ? (mark.textContent ?? '').trim() : '',
        ...(mark.getAttribute('data-fill-attr') ?? '').split('|').filter(Boolean).map((pair) => {
            const attribute = pair.slice(0, pair.indexOf(':'))
            // A built page carries the picture as its own file; the server names its own address.
            return attribute === 'src' ? '' : mark.getAttribute(attribute) ?? ''
        }),
    ].join('\u0001')).join('\u0002')
}

export function swapParts(page: ParentNode, living: ParentNode): number {
    let swapped = 0
    for (const part of page.querySelectorAll('[data-live]')) {
        const name = part.getAttribute('data-live') ?? ''
        const next = living.querySelector(`[data-live="${CSS.escape(name)}"]`)
        if (!next || saying(part) === saying(next)) continue
        // Somebody is typing or has the focus in there: never take it away.
        if (part.contains(document.activeElement)) continue
        part.replaceWith(document.importNode(next, true))
        swapped += 1
    }
    return swapped
}

export function setTexts(page: ParentNode, texts: Record<string, unknown>): void {
    for (const place of page.querySelectorAll<HTMLElement>('[data-fill^="text."]')) {
        const text = texts[place.getAttribute('data-fill')!.slice(5)]
        if (typeof text === 'string' && text.trim() && place.textContent !== text) place.textContent = text
    }
}

export async function bringUpToDate(apiBase: string, fetchImpl: typeof fetch = fetch): Promise<void> {
    const base = apiBase.trim().replace(/\/+$/, '')
    if (!base) return
    const ask = (path: string) => fetchImpl(`${base}/pages${path}`, { signal: AbortSignal.timeout(LIVE_WAIT_MS) })
    const holder = document.querySelector<HTMLElement>('[data-live-from]')

    const texts = document.querySelector('[data-fill^="text."]')
        ? ask('/texts.json').then(async (answer) => { if (answer.ok) setTexts(document, await answer.json() as Record<string, unknown>) }).catch(() => undefined)
        : undefined

    if (holder) {
        try {
            const answer = await ask(holder.dataset.liveFrom ?? '/')
            if (answer.status === 410) {
                const gone = document.createElement('p')
                gone.className = 'taken-down'
                gone.setAttribute('role', 'status')
                gone.textContent = 'This page has been taken down.'
                holder.replaceChildren(gone)
            } else if (answer.ok) {
                const living = new DOMParser().parseFromString(await answer.text(), 'text/html')
                if (swapParts(document, living) > 0) document.dispatchEvent(new CustomEvent(LIVE_EVENT))
            }
        } catch {
            // Offline, asleep or slow: the built page is whole as it is.
        }
    }
    await texts
}
