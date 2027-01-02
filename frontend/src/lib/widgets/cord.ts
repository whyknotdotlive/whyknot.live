/**
 * Lays the woven cord along its path. The weave is a photograph-like strip that repeats; here it is
 * bent along the line and given its colour, so it is never stretched, at any width.
 * Without this script the cord stays what the page drew: one plain, matt line.
 */
const WEAVE = '/images/knot/cord.avif'
/** The strip is 48 px high and the cord in it 44. */
const STRIP = { height: 48, cord: 44 }
const STEP = 4

export interface Point { x: number; y: number }

/** The line in CSS pixels: walk it in even steps, so every piece of weave has the same length. */
export function evenSteps(points: Point[], step: number): Point[] {
    const first = points[0]
    if (!first || step <= 0) return []
    const out = [first]
    let from = first
    let gone = 0
    for (const to of points.slice(1)) {
        let left = Math.hypot(to.x - from.x, to.y - from.y)
        while (left > 0 && gone + left >= step) {
            const part = (step - gone) / left
            from = { x: from.x + (to.x - from.x) * part, y: from.y + (to.y - from.y) * part }
            out.push(from)
            left = Math.hypot(to.x - from.x, to.y - from.y)
            gone = 0
        }
        gone += left
        from = to
    }
    return out
}

let weave: Promise<HTMLImageElement> | undefined
function loadWeave(): Promise<HTMLImageElement> {
    weave ??= new Promise((done, failed) => {
        const image = new Image()
        image.onload = () => done(image)
        image.onerror = () => failed(new Error('The weave did not load'))
        image.src = WEAVE
    })
    return weave
}

/** How much of the light comes from the other side: 0 going right, 1 going left, half straight up or down. */
export function turnedOver(angle: number): number {
    const back = (1 - Math.cos(angle)) / 2
    return back * back * (3 - 2 * back)
}

/** The strings on this cord start at the cord, wherever it is above their card. */
function hang(cord: HTMLElement, line: Point[], pad: number): void {
    const box = cord.getBoundingClientRect()
    cord.parentElement?.querySelectorAll<HTMLElement>('.tie').forEach((tie) => {
        const card = tie.parentElement?.getBoundingClientRect()
        if (!card) return
        const middle = card.left + card.width / 2 - box.left
        const above = line.find((point) => point.x >= middle)
        const gap = above ? card.top - box.top - (above.y - pad) : 0
        // A card in a later row hangs from the card above it and keeps the height of the stylesheet.
        tie.style.height = gap > 0 && gap < 160 ? `${Math.round(gap)}px` : ''
    })
    // A voted site keeps its own depth; only the upper end of its string moves, to sit behind the weave.
    cord.parentElement?.querySelectorAll<HTMLElement>('.hanging-tie').forEach((tie) => {
        const site = tie.parentElement
        if (!site || site.offsetParent !== cord.offsetParent) return
        const sides = site.getBoundingClientRect()
        const above = line.find((point) => point.x >= sides.left + sides.width / 2 - box.left)
        const top = above ? cord.offsetTop + above.y - pad - site.offsetTop : Number.NaN
        if (!(Math.abs(top) < 120)) return
        tie.style.top = `${Math.round(top)}px`
        tie.style.height = `calc(var(--drop, 2rem) + 0.5rem - ${Math.round(top)}px)`
    })
}

function draw(cord: HTMLElement, strip: HTMLImageElement): void {
    const svg = cord.querySelector('svg')
    const path = cord.querySelector('path')
    const canvas = cord.querySelector('canvas')
    const width = cord.clientWidth
    const height = cord.clientHeight
    if (!svg || !path || !canvas || !width || !height) return
    const size = Number(cord.dataset.size) || 14
    const box = svg.viewBox.baseVal
    const density = Math.min(window.devicePixelRatio || 1, 2)
    const pad = size
    canvas.width = Math.ceil(width * density)
    canvas.height = Math.ceil((height + pad * 2) * density)
    canvas.style.inset = `${-pad}px 0 auto`
    canvas.style.height = `${height + pad * 2}px`
    const pen = canvas.getContext('2d')
    if (!pen) return

    const length = path.getTotalLength()
    const count = Math.max(2, Math.ceil(length / 8))
    const rough = Array.from({ length: count + 1 }, (_, i) => {
        const at = path.getPointAtLength((length * i) / count)
        return { x: (at.x / box.width) * width, y: (at.y / box.height) * height + pad }
    })
    // At the edge of the screen the cord runs on past it; anywhere else it has an end of its own.
    const sides = cord.getBoundingClientRect()
    const screen = document.documentElement.clientWidth
    for (const atStart of [true, false]) {
        const [end, inner] = atStart ? [rough[0], rough[1]] : [rough[rough.length - 1], rough[rough.length - 2]]
        if (!end || !inner) continue
        const outside = (end.x <= 0.5 && sides.left <= 1) || (end.x >= width - 0.5 && sides.right >= screen - 1)
        if (!outside) continue
        const far = Math.hypot(end.x - inner.x, end.y - inner.y) || 1
        const beyond = { x: end.x + ((end.x - inner.x) / far) * size, y: end.y + ((end.y - inner.y) / far) * size }
        if (atStart) rough.unshift(beyond)
        else rough.push(beyond)
    }
    const line = evenSteps(rough, STEP)

    // The weave is laid a little wider than the cord; the outline is cut once, in the end, so bends stay smooth.
    const scale = (size * 1.08) / STRIP.cord
    const thick = STRIP.height * scale
    const piece = STEP / scale
    pen.imageSmoothingQuality = 'high'
    line.forEach((from, i) => {
        const before = line[i - 1] ?? from
        const to = line[i + 1] ?? { x: from.x * 2 - before.x, y: from.y * 2 - before.y }
        const next = line[i + 2] ?? to
        const turn = Math.atan2(to.y - from.y, to.x - from.x)
        const bend = next === to ? 0 : Math.abs(Math.sin(Math.atan2(next.y - to.y, next.x - to.x) - turn))
        // Each piece reaches under the next one, further in a bend, so no gap shows. The last one fills the round end.
        const reach = line[i + 1] ? 1 + bend * thick : size
        const cut = (i * piece) % (strip.naturalWidth - piece - reach / scale)
        const lay = (up: 1 | -1) => {
            pen.setTransform(density * Math.cos(turn), density * Math.sin(turn), -density * Math.sin(turn) * up, density * Math.cos(turn) * up, density * from.x, density * from.y)
            const back = i ? 0 : size
            pen.drawImage(strip, cut, 0, piece + reach / scale, STRIP.height, -back, -thick / 2, STEP + reach + back, thick)
        }
        // The light stays above, also where the cord runs back.
        pen.globalAlpha = 1
        lay(1)
        pen.globalAlpha = turnedOver(turn)
        if (pen.globalAlpha > 0.01) lay(-1)
    })

    pen.globalAlpha = 1
    pen.setTransform(1, 0, 0, 1, 0, 0)
    const look = getComputedStyle(cord)
    const colour = pen.createLinearGradient(0, 0, canvas.width, 0)
    ;[0, 0.35, 0.65, 1].forEach((stop, i) => colour.addColorStop(stop, look.getPropertyValue(`--weave-${i + 1}`).trim() || '#40dccd'))
    pen.globalCompositeOperation = 'multiply'
    pen.fillStyle = colour
    pen.fillRect(0, 0, canvas.width, canvas.height)
    pen.globalCompositeOperation = 'destination-in'
    pen.setTransform(density, 0, 0, density, 0, 0)
    pen.lineWidth = size
    pen.lineCap = 'round'
    pen.lineJoin = 'round'
    pen.beginPath()
    rough.forEach((point) => pen.lineTo(point.x, point.y))
    pen.stroke()
    pen.globalCompositeOperation = 'source-over'
    cord.dataset.woven = 'true'
    hang(cord, line, pad)
}

export async function initCords(root: ParentNode = document): Promise<void> {
    const cords = [...root.querySelectorAll<HTMLElement>('.cord:not([data-wired])')]
    if (!cords.length) return
    cords.forEach((cord) => { cord.dataset.wired = 'true' })
    const strip = await loadWeave().catch(() => null)
    if (!strip) return
    const sizes = new ResizeObserver((changes) => changes.forEach(({ target }) => draw(target as HTMLElement, strip)))
    cords.forEach((cord) => sizes.observe(cord))
}
