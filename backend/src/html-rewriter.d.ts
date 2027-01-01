/** The part of Bun's built-in HTMLRewriter we use (https://bun.com/docs/runtime/html-rewriter). */
declare namespace HTMLRewriterTypes {
    interface Element {
        getAttribute(name: string): string | null
        setAttribute(name: string, value: string): Element
        removeAttribute(name: string): Element
        setInnerContent(content: string, options?: { html?: boolean }): Element
        append(content: string, options?: { html?: boolean }): Element
        remove(): Element
    }
}

declare class HTMLRewriter {
    on(selector: string, handlers: { element?(element: HTMLRewriterTypes.Element): void }): HTMLRewriter
    transform(html: string): string
}
