/** One small spring for everything that hangs: it keeps its place and speed when a new force comes, and sleeps when still. */
export interface Spring { x: number; v: number; to: number; stiffness: number; damping: number }

export const swing = (): Spring => ({ x: 0, v: 0, to: 0, stiffness: 60, damping: 5 })
/** Heavy: a cord gives under weight and comes back without bouncing about. */
export const sag = (): Spring => ({ x: 0, v: 0, to: 0, stiffness: 95, damping: 11 })

const STEP = 1 / 120

/** Moves the spring on by `seconds`. Long pauses (a sleeping tab) count as one tenth of a second. */
export function advance(spring: Spring, seconds: number): void {
    for (let left = Math.min(Math.max(seconds, 0), 0.1); left > 0; left -= STEP) {
        const dt = Math.min(left, STEP)
        spring.v += (spring.stiffness * (spring.to - spring.x) - spring.damping * spring.v) * dt
        spring.x += spring.v * dt
    }
}

export function isStill(spring: Spring, near = 0.01): boolean {
    return Math.abs(spring.x - spring.to) < near && Math.abs(spring.v) < near * 10
}

export function push(spring: Spring, speed: number, limit: number): void {
    spring.v = Math.max(-limit, Math.min(limit, spring.v + speed))
}
