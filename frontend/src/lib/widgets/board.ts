/** The week board in the browser: closing time in the reader's own clock, and the cord answering votes. */

import { countdownParts } from '../launch-events'

/** "Monday 4 January, 05:30" in the reader's zone; null when the date is broken. */
export function closingWords(iso: string, locale?: string, timeZone?: string): string | null {
    const at = new Date(iso)
    if (Number.isNaN(at.valueOf())) return null
    return new Intl.DateTimeFormat(locale ?? 'en-GB', { weekday: 'long', day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit', timeZone }).format(at)
}

/** "3 d 04:12:09" until the week closes; empty once it has, or when the date is broken. */
export function timeLeft(iso: string, now: number): string {
    const ms = new Date(iso).valueOf() - now
    if (!Number.isFinite(ms) || ms <= 0) return ''
    const { days, hours, mins, secs } = countdownParts(iso, now)
    const two = (n: number) => String(n).padStart(2, '0')
    return `${days > 0 ? `${days} d ` : ''}${two(hours)}:${two(mins)}:${two(secs)}`
}

/** Ticks beside the closing time. It reads that time anew, so a newer week swapped in is counted to. */
function countDown(root: ParentNode): void {
    const left = root.querySelector<HTMLElement>('[data-week-countdown]:not([data-ticking])')
    if (!left) return
    left.setAttribute('data-ticking', '')
    const tick = () => {
        const close = root.querySelector<HTMLTimeElement>('[data-week-close]')
        const words = close ? timeLeft(close.dateTime, Date.now()) : ''
        left.textContent = words
        if (!words || !left.isConnected) clearInterval(timer)
    }
    const timer = setInterval(tick, 1000)
    tick()
}

export function initBoard(root: ParentNode = document): void {
    root.querySelectorAll<HTMLTimeElement>('[data-week-close]').forEach((time) => {
        const words = closingWords(time.dateTime)
        if (words) time.textContent = words
    })

    countDown(root)

    const still = window.matchMedia('(prefers-reduced-motion: reduce)').matches
    const hanging = [...root.querySelectorAll<HTMLElement>('[data-hanging]:not([data-hung])')]
    hanging.forEach((site) => site.setAttribute('data-hung', ''))

    // A vote is weight. The vote button sets aria-pressed only after the server has answered.
    for (const site of hanging) {
        const button = site.querySelector('[data-boost]')
        if (!button) continue
        const weigh = () => site.classList.toggle('is-pulled', button.getAttribute('aria-pressed') === 'true')
        weigh()
        new MutationObserver(weigh).observe(button, { attributes: true, attributeFilter: ['aria-pressed'] })
    }

    if (still || !('IntersectionObserver' in window)) return
    // Everything is already in place and readable; the sway is only an answer to being seen, once.
    const seen = new IntersectionObserver((entries) => {
        for (const entry of entries) {
            if (!entry.isIntersecting) continue
            entry.target.classList.add('is-arriving')
            seen.unobserve(entry.target)
        }
    }, { threshold: 0.25 })
    hanging.forEach((site) => seen.observe(site))
}
