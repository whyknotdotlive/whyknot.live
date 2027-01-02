/**
 * What a signed-in person keeps: sites in their own list, makers they follow, and launches they
 * want to hear about. One row for each, nobody else can see it, and it goes with the account.
 */
import { makerHandleKey } from './maker-handle'

export const SAVES_COLLECTION = 'saves'
export const SAVES_MAX = 300
export const SAVE_KINDS = ['site', 'maker', 'launch'] as const
export type SaveKind = (typeof SAVE_KINDS)[number]

export const isSaveKind = (value: unknown): value is SaveKind => SAVE_KINDS.includes(value as SaveKind)

/** The one way a thing is written down, or null when it cannot be one of ours. */
export function saveTarget(kind: SaveKind, raw: string): string | null {
    const target = kind === 'maker' ? makerHandleKey(raw.trim().replace(/^@/, '')) : raw.trim().toLowerCase()
    // A maker's name may begin with a line; an address or a launch never does.
    return (kind === 'maker' ? /^[a-z0-9_-]{1,64}$/ : /^[a-z0-9][a-z0-9._-]{0,119}$/).test(target) ? target : null
}
