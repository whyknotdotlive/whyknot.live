import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, relative, sep } from 'node:path';

// Treat a dotted slug as a page only when its file was actually generated.
export function pageAddress(value, routes, origin) {
    if (typeof value !== 'string' || !value || value !== value.trim() || value.includes('\\') || Array.from(value).some(ch => ch.charCodeAt(0) < 32)) return value;
    if (!value.startsWith('/') && !/^https?:\/\//i.test(value)) return value;
    if (value.startsWith('//')) return value;
    const cut = value.search(/[?#]/), head = cut < 0 ? value : value.slice(0, cut);
    if (head.endsWith('/')) return value;
    let url;
    try { url = new URL(value, origin) } catch { return value }
    if (url.origin !== origin || url.username || url.password || url.pathname.startsWith('/api/')) return value;
    let pathname;
    try { pathname = decodeURI(url.pathname) } catch { return value }
    if (!routes.has(pathname)) return value;
    return head + '/' + (cut < 0 ? '' : value.slice(cut));
}

export function rewritePage(html, routes, origin) {
    const rewriter = new HTMLRewriter();
    for (const [selector, attribute] of [
        ['a[href]','href'],['area[href]','href'],['form[action]','action'],
        ['link[rel="canonical"][href]','href'],['meta[property="og:url"]','content'],['meta[name="twitter:url"]','content']
    ]) rewriter.on(selector, { element(el) {
        const before = el.getAttribute(attribute), after = pageAddress(before, routes, origin);
        if (after !== before) el.setAttribute(attribute, after);
    }});
    return rewriter.transform(html);
}

export function canonicalizeBuiltPages(dist, origin) {
    const files = [], routes = new Set();
    function scan(dir) {
        for (const entry of readdirSync(dir, { withFileTypes: true })) {
            const path = join(dir, entry.name);
            if (entry.isDirectory()) { scan(path); continue }
            if (!entry.isFile() || !entry.name.endsWith('.html')) continue;
            files.push(path);
            if (entry.name === 'index.html') routes.add('/' + relative(dist, dir).split(sep).join('/'));
        }
    }
    scan(dist);
    for (const path of files) {
        const before = readFileSync(path, 'utf8'), after = rewritePage(before, routes, origin);
        if (after !== before) writeFileSync(path, after);
    }
}
