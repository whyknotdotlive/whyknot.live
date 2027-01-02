/** Save a site, follow a maker, be told when a launch opens: one button, three sentences. */
import { ask, sayTrouble } from '../ask'
import { signInHref } from '../back'
import { readMakerSignIn } from '../maker-session'

export type SaveKind = 'site' | 'maker' | 'launch'
/** Words before and after, and what the person is told. */
export const SAVE_WORDS: Record<SaveKind, { off: string; on: string; done: string; undone: string }> = {
    site: { off: 'Save', on: 'Saved', done: 'In your list.', undone: 'Out of your list.' },
    maker: { off: 'Follow', on: 'Following', done: 'We mail you when they open something.', undone: 'No more mails about this maker.' },
    launch: { off: 'Remind me', on: 'Reminder set', done: 'We mail you when it opens.', undone: 'No reminder any more.' },
}
const WANTED = 'whyknot:save-after-sign-in'
const PATH = (button: HTMLElement) => `/api/me/saves/${button.dataset.kind}/${encodeURIComponent(button.dataset.target ?? '')}`

let held: Promise<Set<string>> | undefined
function loadHeld(token: string): Promise<Set<string>> {
    held ??= ask<{ saves: Array<{ kind: string; target: string }> }>('/api/me/saves', { token })
        .then((answer) => new Set(answer.kind === 'ok' ? answer.data.saves.map((one) => `${one.kind}:${one.target}`) : []))
    return held
}

function show(button: HTMLButtonElement, on: boolean): void {
    const words = SAVE_WORDS[button.dataset.kind as SaveKind]
    button.setAttribute('aria-pressed', String(on))
    const label = button.querySelector('[data-save-label]')
    if (label) label.textContent = on ? words.on : words.off
}

const idOf = (button: HTMLElement) => `${button.dataset.kind}:${(button.dataset.target ?? '').toLowerCase()}`

async function press(button: HTMLButtonElement): Promise<void> {
    const words = SAVE_WORDS[button.dataset.kind as SaveKind]
    const told = button.parentElement?.querySelector<HTMLElement>('[data-save-say]')
    const token = readMakerSignIn()?.token
    if (!token) {
        try { sessionStorage.setItem(WANTED, idOf(button)) } catch { /* They press once more after signing in. */ }
        location.href = signInHref(location.pathname + location.search)
        return
    }
    const on = button.getAttribute('aria-pressed') !== 'true'
    button.disabled = true
    const answer = await ask(PATH(button), { method: on ? 'PUT' : 'DELETE', token })
    button.disabled = false
    if (answer.kind === 'ok') {
        show(button, on)
        const list = await loadHeld(token)
        if (on) list.add(idOf(button)); else list.delete(idOf(button))
        if (told) told.textContent = on ? words.done : words.undone
    } else if (told) {
        told.textContent = answer.kind === 'refused' && answer.status === 401 ? 'Your sign-in has ended. Sign in again, then press once more.'
            : answer.kind === 'refused' && answer.error === 'list_full' ? 'Your list is full. Take something out first.'
                : sayTrouble(answer, 'Nothing was changed.')
    }
}

export async function initSaveButtons(root: ParentNode = document): Promise<void> {
    const buttons = [...root.querySelectorAll<HTMLButtonElement>('[data-save]:not([data-wired])')]
    for (const button of buttons) {
        button.dataset.wired = 'true'
        button.addEventListener('click', () => void press(button))
    }
    const token = readMakerSignIn()?.token
    if (!token || buttons.length === 0) return
    const list = await loadHeld(token)
    for (const button of buttons) show(button, list.has(idOf(button)))
    let wanted: string | null = null
    try { wanted = sessionStorage.getItem(WANTED); sessionStorage.removeItem(WANTED) } catch { /* Nothing was asked before. */ }
    const first = buttons.find((button) => idOf(button) === wanted)
    if (first && first.getAttribute('aria-pressed') !== 'true') await press(first)
}
