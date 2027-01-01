/** The week board in the browser: closing time in the reader's own clock, and the cord answering votes. */

/** "Monday 4 January, 05:30" in the reader's zone; null when the date is broken. */
export function closingWords(iso: string, locale?: string, timeZone?: string): string | null {
    const at = new Date(iso)
    if (Number.isNaN(at.valueOf())) return null
    return new Intl.DateTimeFormat(locale, { weekday: 'long', day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit', timeZone }).format(at)
}

export function initBoard(root: ParentNode = document): void {
    root.querySelectorAll<HTMLTimeElement>('[data-week-close]').forEach((time) => {
        const words = closingWords(time.dateTime)
        if (words) time.textContent = words
    })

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
