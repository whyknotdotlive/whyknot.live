/** The small live picture a maker puts on their own site: votes now, and the place once it is decided. */
export interface Counter { name: string; votes: number; state: 'not_open' | 'open' | 'closed'; place: number; of: number; opens: string; theme: 'light' | 'dark' }

const escape = (text: string) => text.replace(/[&<>"']/g, (sign) => `&#${sign.charCodeAt(0)};`)
const cut = (text: string, max: number) => ([...text].length > max ? `${[...text].slice(0, max - 1).join('')}…` : text)
const DAY = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', timeZone: 'UTC' })

export function counterWords({ votes, state, place, of, opens }: Counter): string {
    if (state === 'not_open') return `opens ${DAY.format(new Date(opens))}`
    return `${state === 'closed' ? 'finished' : 'now'} ${place} of ${of}, ${votes.toLocaleString('en-US')} ${votes === 1 ? 'vote' : 'votes'}`
}

export function liveCounterSvg(counter: Counter): string {
    const dark = counter.theme === 'dark'
    const [ground, ink, soft] = dark ? ['#062c31', '#eafffc', '#a9d8d6'] : ['#ffffff', '#062c31', '#3d5f63']
    const name = cut(counter.name, 24)
    const words = counterWords(counter)
    const label = escape(`${counter.name} on WhyKnot: ${words}`)
    return `<svg xmlns="http://www.w3.org/2000/svg" width="260" height="56" viewBox="0 0 260 56" role="img" aria-label="${label}"><title>${label}</title>`
        + '<defs><linearGradient id="w" x1="0" x2="1" y1="0" y2="1"><stop offset="0" stop-color="#18b3a5"/><stop offset=".55" stop-color="#4fcdf2"/><stop offset="1" stop-color="#3a92e6"/></linearGradient></defs>'
        + `<rect x=".5" y=".5" width="259" height="55" rx="14" fill="${ground}" stroke="${dark ? '#16474d' : '#cfe9ea'}"/>`
        + '<path d="M19 37C12 30 14 18 24 17s19 7 16 15-14 7-15 0 6-11 12-7 8 8 8 14" fill="none" stroke="url(#w)" stroke-width="5" stroke-linecap="round"/>'
        + `<g font-family="system-ui,-apple-system,'Segoe UI',Roboto,sans-serif"><text x="58" y="25" font-size="14" font-weight="700" fill="${ink}">${escape(name)}</text>`
        + `<text x="58" y="42" font-size="12" fill="${soft}">${escape(words)}</text></g></svg>`
}
