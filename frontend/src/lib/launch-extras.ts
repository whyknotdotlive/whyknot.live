/** Pictures, an offer and news of a launch, read from our server and written as plain text. */
import { getApiBaseUrl } from './api-base'
import { ask } from './ask'

export interface Extras {
    pictures: string[]
    offer: { text: string; code: string; until: string } | null
    news: Array<{ text: string; at: string }>
    again: { of: string; changed: string } | null
    next: string | null
}
const day = (value: string) => new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' }).format(new Date(value))

export function offerLine(offer: NonNullable<Extras['offer']>): string {
    return `Until ${day(`${offer.until}T00:00:00Z`)}`
}

export async function initLaunchExtras(root: ParentNode = document): Promise<void> {
    for (const box of root.querySelectorAll<HTMLElement>('[data-extras]:not([data-wired])')) {
        box.dataset.wired = 'true'
        const answer = await ask<Extras>(`/api/launches/${encodeURIComponent(box.dataset.launch ?? '')}/more`)
        // Extra is extra: when it does not load, the page is whole without it.
        if (answer.kind !== 'ok') continue
        const { pictures, offer, news, again, next } = answer.data
        const part = (name: string) => box.querySelector<HTMLElement>(`[data-part="${name}"]`)!
        const text = (name: string, value: string) => { box.querySelector(`[data-${name}]`)!.textContent = value }
        if (offer) {
            text('offer-text', offer.text)
            text('offer-until', offerLine(offer))
            const copy = box.querySelector<HTMLButtonElement>('[data-offer-code]')!
            copy.hidden = !offer.code
            copy.textContent = offer.code
            copy.setAttribute('aria-label', `Copy the code ${offer.code}`)
            copy.addEventListener('click', () => void navigator.clipboard.writeText(offer.code)
                .then(() => text('offer-said', 'Copied.'), () => text('offer-said', 'Select the code and copy it by hand.')))
            part('offer').hidden = false
        }
        if (pictures.length) {
            part('pictures').querySelector('ul')!.append(...pictures.map((path, index) => {
                const item = document.createElement('li')
                const picture = new Image()
                picture.loading = 'lazy'
                picture.decoding = 'async'
                picture.alt = `Picture ${index + 1} of ${pictures.length} from the maker`
                picture.src = `${getApiBaseUrl()}${path}`
                item.append(picture)
                return item
            }))
            part('pictures').hidden = false
        }
        if (news.length) {
            part('news').querySelector('ol')!.append(...news.map((one) => {
                const item = document.createElement('li')
                const when = document.createElement('time')
                when.dateTime = one.at
                when.textContent = day(one.at)
                const words = document.createElement('p')
                words.textContent = one.text
                item.append(when, words)
                return item
            }))
            part('news').hidden = false
        }
        if (again) {
            text('again-changed', again.changed)
            box.querySelector<HTMLAnchorElement>('[data-again-first]')!.href = `/launches/${encodeURIComponent(again.of)}/`
            part('again').hidden = false
        }
        if (next) {
            box.querySelector<HTMLAnchorElement>('[data-next]')!.href = `/launches/${encodeURIComponent(next)}/`
            part('next').hidden = false
        }
    }
}
