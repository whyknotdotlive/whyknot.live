/**
 * The structured data on a site profile, and the two questions it answers.
 *
 * A profile page is a listing about a website, so it emits three things schema.org (and the
 * search engines that read it) expect:
 *
 * - `WebApplication` for the site itself. `offers` is emitted only when the site's own data
 *   states a price. There is never a rating: a library entry carries no score, and a machine's
 *   measurement is not a review (https://schema.org/WebApplication);
 * - `BreadcrumbList` for the path a reader took: Home > Sites > this site
 *   (https://schema.org/BreadcrumbList);
 * - `FAQPage` with exactly two question/answer pairs, built from this site's own fields
 *   (https://schema.org/FAQPage). The same pair on every page is boilerplate, so every answer
 *   below is assembled from the row: its category and tagline say what the site is, its
 *   technology list says what it runs on, and when there is none the day it came in is told.
 *
 * One exception is deliberate. A stored scan that no editor has categorised carries the label
 * 'Scanned' (frontend/src/lib/site-merge.ts), which says how the entry arrived rather than what
 * the application is, so it is never used as the application's category or in a question.
 *
 * Pure: no Astro, no network. The page passes its own row in, and a test can pass a fixture.
 */

import { text } from './coerce'

/** The label `siteFromRow` gives a site the scan could not categorise. */
export const SCAN_CATEGORY = 'Scanned'

export interface SchemaSite {
    slug: string
    name: string
    url: string
    tagline?: string | null
    category?: string | null
    type?: string | null
    stack?: string[]
    performance?: number | null
    accessibility?: number | null
    seo?: number | null
    bestPractices?: number | null
    scannedAt?: Date | string | null
    publishedAt?: Date | string | null
    verified?: boolean
    screenshot?: string | null
    /** Present only when the site's own listing states a price. Nothing fills this in today. */
    price?: number | null
    priceCurrency?: string | null
}

export interface FaqPair {
    question: string
    answer: string
}

const DEFAULT_ORIGIN = 'https://www.whyknot.live'

function sentence(value: string): string {
    return /[.!?]$/.test(value) ? value : `${value}.`
}

function list(items: string[]): string {
    if (items.length <= 1) return items[0] ?? ''
    if (items.length === 2) return `${items[0]} and ${items[1]}`
    return `${items.slice(0, -1).join(', ')} and ${items[items.length - 1]}`
}

function day(value: unknown): string | null {
    if (value instanceof Date) return Number.isNaN(value.valueOf()) ? null : value.toISOString().slice(0, 10)
    const asText = text(value)
    if (!asText) return null
    const parsed = new Date(asText)
    return Number.isNaN(parsed.valueOf()) ? null : parsed.toISOString().slice(0, 10)
}

function realCategory(site: SchemaSite): string | null {
    const category = text(site.category)
    return category && category !== SCAN_CATEGORY ? category : null
}

/**
 * The two questions, and nothing else. Each one is asked only when the row can answer it; when
 * it cannot, a different question is asked rather than a sentence with a blank in it.
 */
export function siteFaqPairs(site: SchemaSite): FaqPair[] {
    const name = text(site.name) ?? text(site.url) ?? 'This site'
    const tagline = text(site.tagline)
    const category = realCategory(site)
    const stack = (site.stack ?? []).map((item) => text(item)).filter((item): item is string => item !== null)
    const added = day(site.publishedAt)

    let first: FaqPair
    if (tagline && category) {
        first = { question: `What is the ${name} website?`, answer: `${name} is a website listed on WhyKnot under ${category}: ${sentence(tagline)}` }
    } else if (tagline) {
        first = { question: `What is the ${name} website?`, answer: `${name} is listed on WhyKnot: ${sentence(tagline)}` }
    } else if (category) {
        first = { question: `What is the ${name} website?`, answer: `${name} is listed on WhyKnot in the ${category} category.` }
    } else {
        first = { question: `Where is ${name} listed?`, answer: `${name} is listed on WhyKnot at ${site.url}.` }
    }

    let second: FaqPair
    if (stack.length > 0) {
        second = { question: `What does ${name} run on?`, answer: `${name} uses ${list(stack)}.` }
    } else if (added) {
        second = { question: `When did ${name} come into the library?`, answer: `${name} came into the WhyKnot library on ${added}. A person reads every entry first.` }
    } else if (category) {
        second = { question: `How is ${name} listed?`, answer: `${name} is listed on WhyKnot in the ${category} category.` }
    } else {
        second = { question: `Where does ${name} live?`, answer: `${name} is published at ${site.url}.` }
    }

    return [first, second]
}

/** One site to its JSON-LD graph: WebApplication, BreadcrumbList and FAQPage. */
export function siteSchemaGraph(site: SchemaSite, origin: string = DEFAULT_ORIGIN): Record<string, unknown> {
    const base = origin.replace(/\/+$/, '')
    const selfUrl = `${base}/sites/${site.slug}`
    const name = text(site.name) ?? site.slug
    const description = text(site.tagline)
    const category = realCategory(site)
    const price = typeof site.price === 'number' && Number.isFinite(site.price) && site.price >= 0 ? site.price : null

    const application: Record<string, unknown> = {
        '@type': 'WebApplication',
        name,
        url: text(site.url) ?? selfUrl,
        mainEntityOfPage: selfUrl,
    }
    if (description) application.description = description
    if (category) application.applicationCategory = category
    const screenshot = text(site.screenshot)
    if (screenshot) application.screenshot = new URL(screenshot, `${base}/`).href
    const published = day(site.publishedAt)
    if (published) application.datePublished = published
    if (price !== null) {
        application.offers = {
            '@type': 'Offer',
            price,
            priceCurrency: text(site.priceCurrency) ?? 'USD',
        }
    }

    return {
        '@context': 'https://schema.org',
        '@graph': [
            application,
            {
                '@type': 'BreadcrumbList',
                itemListElement: [
                    { '@type': 'ListItem', position: 1, name: 'Home', item: base },
                    { '@type': 'ListItem', position: 2, name: 'Sites', item: `${base}/sites` },
                    { '@type': 'ListItem', position: 3, name, item: selfUrl },
                ],
            },
            {
                '@type': 'FAQPage',
                mainEntity: siteFaqPairs(site).map((pair) => ({
                    '@type': 'Question',
                    name: pair.question,
                    acceptedAnswer: { '@type': 'Answer', text: pair.answer },
                })),
            },
        ],
    }
}
