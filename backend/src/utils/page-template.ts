/**
 * Fills a page template with what the database holds now.
 *
 * A template is an ordinary page of the public site, built from its real components. Elements say
 * what they hold:
 *
 *   data-fill="name"                     the element's text
 *   data-fill-attr="href:url|src:shot"   attributes, each from a named value
 *   data-if="shot" / data-if="!shot"     the element goes when the value is (not) empty
 *   <template data-rows="sites">…</template>  once for each row
 *
 * A name the data does not carry leaves the template's own words in place. Text is always escaped,
 * and an address is written only when it is http(s), a path of our own, or a page fragment.
 */
export type Value = string | number | boolean | null | undefined
export type Fields = Record<string, Value>

export interface PageData {
    fields: Fields
    rows?: Record<string, Fields[]>
    head?: { title: string; description: string; canonical: string; image?: string | null; index?: boolean }
}

const ROWS = /<template data-rows="([a-z-]+)">([\s\S]*?)<\/template>/g
const ADDRESS_ATTRIBUTES = new Set(['href', 'src', 'srcset', 'action'])

export function safeAddress(value: string): boolean {
    if (/^\/(?![/\\])/.test(value) || value.startsWith('#')) return true
    try {
        const { protocol } = new URL(value)
        return protocol === 'https:' || protocol === 'http:'
    } catch {
        return false
    }
}

const isEmpty = (value: Value) => value === null || value === undefined || value === false || value === '' || value === 0
const words = (value: Value) => (value === null || value === undefined || value === false ? '' : String(value))

function fillMarkup(html: string, fields: Fields): string {
    return new HTMLRewriter()
        .on('[data-if]', {
            element(element) {
                const rule = element.getAttribute('data-if') ?? ''
                const not = rule.startsWith('!')
                const name = not ? rule.slice(1) : rule
                if (!(name in fields)) return
                if (isEmpty(fields[name]) !== not) element.remove()
            },
        })
        .on('[data-fill-attr]', {
            element(element) {
                for (const pair of (element.getAttribute('data-fill-attr') ?? '').split('|')) {
                    const cut = pair.indexOf(':')
                    const attribute = pair.slice(0, cut)
                    const name = pair.slice(cut + 1)
                    if (cut < 1 || !(name in fields)) continue
                    const value = words(fields[name])
                    if (ADDRESS_ATTRIBUTES.has(attribute) && !safeAddress(value)) element.removeAttribute(attribute)
                    else element.setAttribute(attribute, value)
                }
            },
        })
        .on('[data-fill]', {
            element(element) {
                const name = element.getAttribute('data-fill') ?? ''
                if (name in fields) element.setInnerContent(words(fields[name]))
            },
        })
        .transform(html)
}

function fillHead(html: string, head: NonNullable<PageData['head']>): string {
    const meta = (selector: string, content: string) => [selector, {
        element(element: HTMLRewriterTypes.Element) { element.setAttribute('content', content) },
    }] as const
    const rewriter = new HTMLRewriter()
        .on('head > title', { element(element) { element.setInnerContent(head.title) } })
        .on('meta[name="robots"]', { element(element) { if (head.index) element.remove() } })
        .on('link[rel="canonical"]', { element(element) { element.remove() } })
        // The template's structured data describes the template, so it never travels with a real page.
        .on('script[type="application/ld+json"]', { element(element) { element.remove() } })
        .on('head', {
            element(element) {
                if (!head.index || !safeAddress(head.canonical)) return
                element.append(`<link rel="canonical" href="${head.canonical.replace(/&/g, '&amp;').replace(/"/g, '%22')}">`, { html: true })
            },
        })
    for (const [selector, handler] of [
        meta('meta[name="description"]', head.description),
        meta('meta[property="og:title"]', head.title),
        meta('meta[property="og:description"]', head.description),
        meta('meta[property="og:url"]', head.canonical),
        meta('meta[name="twitter:title"]', head.title),
        meta('meta[name="twitter:description"]', head.description),
        ...(head.image && safeAddress(head.image)
            ? [meta('meta[property="og:image"]', head.image), meta('meta[name="twitter:image"]', head.image)]
            : []),
    ]) rewriter.on(selector, handler)
    return rewriter.transform(html)
}

export function fillTemplate(template: string, data: PageData): string {
    // Rows are put in last. Their text is already escaped and already final, so a name that looks
    // like one of our marks is shown as text and never read as a mark.
    const rows: string[] = []
    const shell = template.replace(ROWS, (_whole, name: string, row: string) => {
        const list = data.rows?.[name] ?? []
        rows.push(list.map((fields) => fillMarkup(row, fields)).join(''))
        return `<i data-rows-at="${rows.length - 1}"></i>`
    })
    const filled = fillMarkup(data.head ? fillHead(shell, data.head) : shell, data.fields)
    return filled.replace(/<i data-rows-at="(\d+)"><\/i>/g, (_whole, at: string) => rows[Number(at)] ?? '')
}
