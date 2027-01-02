/**
 * The pull. Everything on this site hangs from one cord, so a touch, a scroll, a vote or an arrival
 * is a force: the cord gives, the card swings, both settle, and then it is still. Nothing moves
 * without a cause, and nothing at all when less motion is asked for.
 */
import { advance, isStill, push, sag, swing, type Spring } from '../spring'

interface Hanging { el: HTMLElement; spring: Spring; seen: boolean; show: (x: number) => void }

const moving = new Set<Hanging>()
let frame = 0
let last = 0

function tick(now: number): void {
    const seconds = last ? (now - last) / 1000 : 1 / 60
    last = now
    for (const one of moving) {
        advance(one.spring, seconds)
        if (isStill(one.spring, one.spring.stiffness > 80 ? 0.001 : 0.02)) {
            one.spring.x = one.spring.to
            one.spring.v = 0
            moving.delete(one)
        }
        one.show(one.spring.x)
    }
    frame = moving.size ? requestAnimationFrame(tick) : 0
    if (!frame) last = 0
}

function wake(one: Hanging): void {
    moving.add(one)
    frame ||= requestAnimationFrame(tick)
}

const calm = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches
const small = () => window.matchMedia('(max-width: 768px)').matches

/* ---------- cards and cords ---------- */
const cards = new Map<Element, Hanging>()
const cords = new Map<Element, Hanging>()

function onCord(card: HTMLElement): Hanging | undefined {
    const cord = card.closest('.hang, .maker-line, .price-line')?.querySelector(':scope > .cord')
    return cord ? cords.get(cord) : undefined
}

/** A card takes a push in degrees per second; its neighbours feel a little of it, and the cord gives. */
function strike(card: HTMLElement, speed: number, weight: number): void {
    const one = cards.get(card)
    if (!one) return
    push(one.spring, speed, 60)
    wake(one)
    for (const near of [card.previousElementSibling, card.nextElementSibling]) {
        const other = near ? cards.get(near) : undefined
        if (!other) continue
        push(other.spring, -speed * 0.35, 60)
        wake(other)
    }
    const cord = onCord(card)
    if (!cord || !weight) return
    push(cord.spring, weight, 2.4)
    wake(cord)
}

const sight = 'IntersectionObserver' in window ? new IntersectionObserver((entries) => {
    let turn = 0
    for (const entry of entries) {
        const one = cards.get(entry.target) ?? cords.get(entry.target)
        if (!one) continue
        const first = entry.isIntersecting && !one.el.dataset.swung
        one.seen = entry.isIntersecting
        if (!first) continue
        one.el.dataset.swung = ''
        const way = cards.has(entry.target) ? (turn % 2 ? -1 : 1) : 0
        window.setTimeout(() => {
            if (way) push(one.spring, way * (small() ? 16 : 30), 60)
            else push(one.spring, 1.1, 2.4)
            wake(one)
        }, 90 * turn)
        turn += 1
    }
}, { threshold: 0.2 }) : undefined

function hangUp(root: ParentNode): void {
    for (const cord of root.querySelectorAll<HTMLElement>('.cord')) {
        if (cords.has(cord)) continue
        // Only its depth gives, from the line it is fixed on; the weave is not laid again.
        const canvas = cord.querySelector<HTMLElement>('canvas')
        if (!canvas) continue
        canvas.style.transformOrigin = '50% 0'
        const one: Hanging = { el: cord, spring: sag(), seen: false, show: (x) => { canvas.style.transform = Math.abs(x) < 0.0005 ? '' : `scaleY(${(1 + x).toFixed(4)})` } }
        cords.set(cord, one)
        sight?.observe(cord)
    }
    for (const card of root.querySelectorAll<HTMLElement>('.hanging, .price-tags > li, .maker-tags > *')) {
        if (cards.has(card)) continue
        card.style.transformOrigin = '50% 0'
        const one: Hanging = { el: card, spring: swing(), seen: false, show: (x) => { card.style.transform = Math.abs(x) < 0.01 ? '' : `rotate(${x.toFixed(3)}deg)` } }
        cards.set(card, one)
        sight?.observe(card)
        // It leans a little to the hand, and keeps its speed when the hand leaves.
        card.addEventListener('pointermove', (event) => {
            if (event.pointerType !== 'mouse') return
            const box = card.getBoundingClientRect()
            const overButton = (event.target as Element | null)?.closest('button, input')
            one.spring.to = overButton ? one.spring.to : ((event.clientX - box.left) / box.width - 0.5) * -1.6
            wake(one)
        })
        card.addEventListener('pointerleave', () => { one.spring.to = 0; wake(one) })
        const vote = card.querySelector('[data-boost]')
        if (vote) {
            let was = vote.getAttribute('aria-pressed')
            new MutationObserver(() => {
                const now = vote.getAttribute('aria-pressed')
                if (now === was) return
                was = now
                strike(card, now === 'true' ? 26 : -16, now === 'true' ? 1.6 : -0.9)
            }).observe(vote, { attributes: true, attributeFilter: ['aria-pressed'] })
        }
    }
}

/* ---------- forces from the whole page ---------- */
function listenToPage(): void {
    let y = window.scrollY
    window.addEventListener('scroll', () => {
        const by = Math.max(-70, Math.min(70, window.scrollY - y))
        y = window.scrollY
        if (Math.abs(by) < 6) return
        let turn = 0
        for (const one of cards.values()) {
            if (!one.seen) continue
            push(one.spring, by * (turn % 2 ? -0.05 : 0.05) * (small() ? 0.5 : 1), 14)
            wake(one)
            turn += 1
        }
    }, { passive: true })

    const menu = document.querySelector<HTMLElement>('.main-nav')
    const cord = menu?.querySelector('.cord')
    menu?.addEventListener('pointermove', (event) => {
        const one = cord ? cords.get(cord) : undefined
        if (!one || !cord || event.pointerType !== 'mouse') return
        const box = cord.getBoundingClientRect()
        const near = event.clientY > box.top - 14 && event.clientY < box.bottom
        const to = near ? 0.22 : 0
        if (one.spring.to === to) return
        one.spring.to = to
        wake(one)
    })
    menu?.addEventListener('pointerleave', () => {
        const one = cord ? cords.get(cord) : undefined
        if (one) { one.spring.to = 0; wake(one) }
    })
}

/* ---------- the knot on the first page: it arrives once, then answers the hand ---------- */
function knot(): void {
    const big = document.querySelector<HTMLElement>('.home-knot')
    const stage = big?.parentElement
    if (!big || !stage) return
    const turn: Hanging = { el: big, spring: swing(), seen: true, show: () => place() }
    const drop: Hanging = { el: big, spring: { ...swing(), stiffness: 70, damping: 9 }, seen: true, show: () => place() }
    const place = () => { big.style.transform = `translateY(${drop.spring.x.toFixed(2)}px) rotate(${turn.spring.x.toFixed(3)}deg)` }
    big.style.transformOrigin = '60% 0'
    let met = false
    try { met = sessionStorage.getItem('whyknot:knot') === '1'; sessionStorage.setItem('whyknot:knot', '1') } catch { /* It may arrive twice then. */ }
    if (!met && window.scrollY < 80) {
        drop.spring.x = small() ? -22 : -46
        turn.spring.x = -5
        wake(drop)
    }
    wake(turn)
    stage.addEventListener('pointermove', (event) => {
        if (event.pointerType !== 'mouse') return
        const box = stage.getBoundingClientRect()
        turn.spring.to = ((event.clientX - box.left) / box.width - 0.5) * -5
        drop.spring.to = ((event.clientY - box.top) / box.height - 0.5) * 10
        wake(turn)
        wake(drop)
    })
    stage.addEventListener('pointerleave', () => { turn.spring.to = 0; drop.spring.to = 0; wake(turn); wake(drop) })
}

/* ---------- things that come to rest when they are first seen ---------- */
const SETTLE = '.thread-row > *, .library-grid > *, .bundles > *, .launch-rows > *, .pick, .alt-node, .card-grid > *, .finder-site, .saved-list > *, .you-list > *, .wall > *, .checker-looks li, .poster-stand'
const ARRIVE = 'cubic-bezier(0.16, 1, 0.3, 1)'

function settle(root: ParentNode): void {
    if (!sight) return
    const waiting = [...root.querySelectorAll<HTMLElement>(SETTLE)].filter((el) => !('settled' in el.dataset))
    const watch = new IntersectionObserver((entries) => {
        let turn = 0
        for (const { target, isIntersecting } of entries) {
            if (!isIntersecting) continue
            watch.unobserve(target)
            // Until this moment it stands there, whole and readable; the way in is only played on top.
            target.animate([{ translate: '0 22px', opacity: 0 }, { translate: '0 0', opacity: 1 }], { duration: 520, delay: Math.min(turn, 6) * 60, easing: ARRIVE, fill: 'backwards' })
            turn += 1
        }
    }, { rootMargin: '0px 0px -4% 0px' })
    for (const el of waiting) {
        el.dataset.settled = ''
        watch.observe(el)
    }
    // The three steps: the cord is drawn from left to right, as a hand would lay it.
    const draw = new IntersectionObserver((entries) => entries.forEach(({ target, isIntersecting }) => {
        if (!isIntersecting) return
        draw.unobserve(target)
        const turn = [...(target.closest('.ties, .told')?.querySelectorAll('.cord') ?? [])].indexOf(target)
        target.animate([{ clipPath: 'inset(-20% 100% -20% 0)' }, { clipPath: 'inset(-20% 0 -20% 0)' }], { duration: 900, delay: Math.max(0, turn) * 260, easing: 'cubic-bezier(0.65, 0, 0.35, 1)', fill: 'backwards' })
    }), { threshold: 0.5 })
    for (const cord of root.querySelectorAll<HTMLElement>('.ties .cord:not([data-drawn]), .told .cord:not([data-drawn])')) {
        cord.dataset.drawn = ''
        draw.observe(cord)
    }
}

/** The picture that was pressed flies into the page it opens (tied.css names its place there). */
function fly(): void {
    document.addEventListener('click', (event) => {
        if (event.defaultPrevented || event.button || event.metaKey || event.ctrlKey || event.shiftKey) return
        const link = (event.target as Element | null)?.closest<HTMLAnchorElement>('a[href^="/launches/"], a[href^="/sites/"]')
        const from = link?.closest('.hanging, .threaded, .site-card, .launch-row, .alt-node, .pick, .finder-site, .you-row')?.querySelector<HTMLElement>('.hanging-shot, .site-shot')
        if (!from) return
        document.querySelectorAll<HTMLElement>('[data-flying]').forEach((old) => { old.style.viewTransitionName = ''; delete old.dataset.flying })
        from.dataset.flying = ''
        from.style.viewTransitionName = 'site-picture'
    })
}

export function initMotion(): void {
    if (calm()) return
    hangUp(document)
    settle(document)
    listenToPage()
    knot()
    fly()
}

/** After a part of the page brought itself up to date. */
export function refreshMotion(): void {
    if (calm()) return
    for (const held of [cards, cords]) for (const [el, one] of held) if (!el.isConnected) { held.delete(el); moving.delete(one) }
    hangUp(document)
    // What is already on the screen was not "first seen" now: it stays where it is.
    document.querySelectorAll<HTMLElement>(SETTLE).forEach((el) => { el.dataset.settled ??= '' })
}
