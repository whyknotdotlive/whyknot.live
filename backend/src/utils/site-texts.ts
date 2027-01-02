/**
 * The words an editor can change without a release: a fixed list of places, each with a draft, a
 * published text and its earlier versions. The built-in words live in data/site-texts.json, which
 * is the same file, byte for byte, in the public site, so a page is never without words.
 */
import defaults from '../data/site-texts.json'

export const SITE_TEXTS_COLLECTION = 'site_texts'
export const TEXT_HISTORY_MAX = 20

export type TextKey = keyof typeof defaults
export const TEXT_KEYS = Object.keys(defaults) as TextKey[]
export const isTextKey = (key: string): key is TextKey => Object.hasOwn(defaults, key)
export const builtIn = (key: TextKey): { text: string; where: string; max: number } => defaults[key]

export interface StoredText {
    key: string
    draft?: string | null
    published?: string | null
    history?: Array<{ text: string | null; until: Date }>
    updatedAt?: Date
}

/** Plain words: no line breaks, no markup, no double spaces. */
export function cleanWords(value: string): string {
    return value.replace(/[<>]/g, ' ').replace(/\s+/g, ' ').trim()
}

/** What the site shows now, for every place. */
export function publishedTexts(stored: StoredText[]): Record<TextKey, string> {
    const byKey = new Map(stored.map((row) => [row.key, row]))
    return Object.fromEntries(TEXT_KEYS.map((key) => [key, byKey.get(key)?.published || builtIn(key).text])) as Record<TextKey, string>
}
