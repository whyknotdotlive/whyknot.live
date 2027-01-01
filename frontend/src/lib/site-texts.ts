/** The words an editor can change. The built-in ones are the same file the server holds. */
import defaults from '../data/site-texts.json'
import { createCachedBuildFetcher, normalizeApiBase } from './build-fetch'

export type TextKey = keyof typeof defaults
export const builtInTexts = Object.fromEntries(Object.entries(defaults).map(([key, entry]) => [key, entry.text])) as Record<TextKey, string>

/** Only places we know, only text that says something; everything else keeps the built-in words. */
export function mergeTexts(answer: unknown): Record<TextKey, string> {
    const given = (answer && typeof answer === 'object' ? answer : {}) as Record<string, unknown>
    return Object.fromEntries((Object.keys(builtInTexts) as TextKey[]).map((key) => {
        const text = Object.hasOwn(given, key) ? given[key] : undefined
        return [key, typeof text === 'string' && text.trim() ? text : builtInTexts[key]]
    })) as Record<TextKey, string>
}

/** One question per build. No answer: the built-in words, and the build goes on. */
export const loadTexts = createCachedBuildFetcher(async (base, fetchImpl, log) => {
    try {
        const response = await fetchImpl(`${normalizeApiBase(base)}/pages/texts.json`, { headers: { accept: 'application/json' }, signal: AbortSignal.timeout(5000) })
        if (!response.ok) throw new Error(String(response.status))
        return mergeTexts(await response.json())
    } catch (error) {
        log(`[texts] built-in words used: ${error instanceof Error ? error.message : 'no answer'}`)
        return null
    }
})
