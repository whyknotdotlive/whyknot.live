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
            if (way) push(one.spring, way * (small() ? 26 : 44), 60)
            else push(one.spring, 1.7, 2.4)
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
            one.spring.to = overButton ? one.spring.to : ((event.clientX - box.left) / box.width - 0.5) * -2.4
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
                strike(card, now === 'true' ? 40 : -24, now === 'true' ? 2.2 : -1.3)
            }).observe(vote, { attributes: true, attributeFilter: ['aria-pressed'] })
        }
    }
}

/** The loose loop low on the first page hangs too; its place is set by the stylesheet, so only its turn moves. */
function looseLoop(): void {
    const loop = document.querySelector<HTMLElement>('.free-loop-knot')
    if (!loop || !sight || cards.has(loop)) return
    const one: Hanging = { el: loop, spring: swing(), seen: false, show: (x) => { loop.style.rotate = Math.abs(x) < 0.01 ? '' : `${x.toFixed(3)}deg` } }
    cards.set(loop, one)
    sight.observe(loop)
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
            push(one.spring, by * (turn % 2 ? -0.09 : 0.09) * (small() ? 0.6 : 1), 22)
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
        const to = near ? 0.16 : 0
        if (one.spring.to === to) return
        one.spring.to = to
        wake(one)
    })
    menu?.addEventListener('pointerleave', () => {
        const one = cord ? cords.get(cord) : undefined
        if (one) { one.spring.to = 0; wake(one) }
    })
}

/* ---------- the knots: the one on the first page arrives once, and each answers the hand ---------- */
function knot(big: HTMLElement | null, arrives: boolean): void {
    const stage = big?.parentElement
    if (!big || !stage) return
    const turn: Hanging = { el: big, spring: swing(), seen: true, show: () => place() }
    const drop: Hanging = { el: big, spring: { ...swing(), stiffness: 70, damping: 9 }, seen: true, show: () => place() }
    const place = () => { big.style.transform = `translateY(${drop.spring.x.toFixed(2)}px) rotate(${turn.spring.x.toFixed(3)}deg)` }
    big.style.transformOrigin = '60% 0'
    let met = !arrives
    if (arrives) try { met = sessionStorage.getItem('whyknot:knot') === '1'; sessionStorage.setItem('whyknot:knot', '1') } catch { /* It may arrive twice then. */ }
    if (!met && 'waits' in big.dataset) {
        drop.spring.x = -130
        turn.spring.x = -11
        place()
        delete big.dataset.waits
        wake(drop)
        wake(turn)
    }
    stage.addEventListener('pointermove', (event) => {
        if (event.pointerType !== 'mouse') return
        const box = stage.getBoundingClientRect()
        turn.spring.to = ((event.clientX - box.left) / box.width - 0.5) * -11
        drop.spring.to = ((event.clientY - box.top) / box.height - 0.5) * 18
        wake(turn)
        wake(drop)
    })
    stage.addEventListener('pointerleave', () => { turn.spring.to = 0; drop.spring.to = 0; wake(turn); wake(drop) })
}

/* ---------- things that come to rest when they are first seen ---------- */
const SETTLE = '.thread-row > *, .library-grid > *, .bundles > *, .launch-rows > *, .pick, .alt-node, .card-grid > *, .finder-site, .saved-list > *, .you-list > *, .wall > *, .checker-looks li, .poster-stand'
const ARRIVE = 'cubic-bezier(0.16, 1, 0.3, 1)'

/**
 * The way in of one thing, held at its start until it is seen. What the visitor already sees has no way in:
 * it would vanish in front of them first.
 */
const held = new Map<Element, Animation>()
function hold(el: HTMLElement, frames: Keyframe[], timing: KeyframeAnimationOptions): boolean {
    const seen = el.getClientRects().length > 0 && el.getBoundingClientRect().top < window.innerHeight
    if (seen && performance.getEntriesByType('paint').length > 0) return false
    const way = el.animate(frames, { ...timing, fill: 'backwards' })
    way.pause()
    held.set(el, way)
    return true
}
function letIn(el: Element, delay: number): void {
    const way = held.get(el)
    held.delete(el)
    way?.effect?.updateTiming({ delay })
    way?.play()
}
// On paper everything is there.
window.addEventListener('beforeprint', () => {
    held.forEach((way) => way.cancel())
    held.clear()
})

function settle(root: ParentNode): void {
    if (!sight) return
    held.forEach((_, el) => el.isConnected || held.delete(el))
    const waiting = [...root.querySelectorAll<HTMLElement>(SETTLE)].filter((el) => !('settled' in el.dataset))
    const watch = new IntersectionObserver((entries) => {
        let turn = 0
        for (const { target, isIntersecting } of entries) {
            if (!isIntersecting) continue
            watch.unobserve(target)
            letIn(target, Math.min(turn, 6) * 60)
            turn += 1
        }
    }, { rootMargin: '0px 0px -4% 0px' })
    for (const el of waiting) {
        el.dataset.settled = ''
        if (hold(el, [{ translate: '0 22px', opacity: 0 }, { translate: '0 0', opacity: 1 }], { duration: 520, easing: ARRIVE })) watch.observe(el)
    }
    // The three steps: the cord is drawn from left to right, as a hand would lay it.
    const draw = new IntersectionObserver((entries) => entries.forEach(({ target, isIntersecting }) => {
        if (!isIntersecting) return
        draw.unobserve(target)
        // Side by side they follow one another; below one another each has its own moment.
        const cord = target.querySelector(':scope > .cord')
        if (cord) letIn(cord, Math.max(0, [...(cord.closest('.ties')?.querySelectorAll('.cord') ?? [])].indexOf(cord)) * 260)
    }), { rootMargin: '0px 0px -20% 0px' })
    for (const cord of root.querySelectorAll<HTMLElement>('.ties .cord:not([data-drawn]), .told .cord:not([data-drawn])')) {
        cord.dataset.drawn = ''
        if (hold(cord, [{ clipPath: 'inset(-20% 100% -20% 0)' }, { clipPath: 'inset(-20% 0 -20% 0)' }], { duration: 900, easing: 'cubic-bezier(0.65, 0, 0.35, 1)' })) {
            // Clipped away, the cord itself never counts as seen; the step it belongs to does.
            draw.observe(cord.parentElement!)
        }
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
    // A page that is left in a hurry ends its transition early; that is no fault.
    for (const moment of ['pageswap', 'pagereveal']) {
        window.addEventListener(moment, (event) => {
            const change = (event as Event & { viewTransition?: { ready: Promise<void>; finished: Promise<void> } | null }).viewTransition
            change?.ready.catch(() => undefined)
            change?.finished.catch(() => undefined)
        })
    }
}

export function initMotion(): void {
    if (calm()) return
    hangUp(document)
    looseLoop()
    settle(document)
    listenToPage()
    knot(document.querySelector('.home-knot'), true)
    knot(document.querySelector('.launch-knot'), false)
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
