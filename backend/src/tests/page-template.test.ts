import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { fillTemplate, safeAddress } from '../utils/page-template'

const PAGE = `<!DOCTYPE html><html><head><title>Template</title><meta name="description" content="x"><meta name="robots" content="noindex"><script type="application/ld+json">{}</script></head><body>
<h1 data-fill="name">Name</h1><p data-fill="other">kept</p><a data-fill-attr="href:url|title:name">go</a><em data-if="note" data-fill="note">n</em><em data-if="!note">none</em>
<ul><template data-rows="sites"><li data-fill="name">row</li></template></ul></body></html>`
const head = { title: 'T & <b>', description: 'D "q"', canonical: 'https://www.example.com/a/', index: true }

describe('fillTemplate', () => {
    it('writes text as text, whatever it looks like', () => {
        const html = fillTemplate(PAGE, { fields: { name: '<img src=x onerror=alert(1)>', url: 'https://example.com/', note: null } })
        // Inside a quoted attribute the words are harmless; as an element they must not exist.
        let pictures = 0
        new HTMLRewriter().on('img', { element() { pictures += 1 } }).transform(html)
        assert.equal(pictures, 0)
        assert.match(html, /<h1[^>]*>&lt;img/)
    })
    it('refuses addresses that could run something', () => {
        for (const url of ['javascript:alert(1)', 'data:text/html,x', '//evil.example', '/\\evil.example']) {
            assert.equal(safeAddress(url), false, url)
            assert.doesNotMatch(fillTemplate(PAGE, { fields: { url } }), /href=/)
        }
        assert.match(fillTemplate(PAGE, { fields: { url: 'https://example.com/?a="b' } }), /href="https:\/\/example\.com\/\?a=&quot;b"/)
    })
    it('keeps or drops a part by its value, and leaves unknown names alone', () => {
        const without = fillTemplate(PAGE, { fields: { note: null } })
        assert.match(without, />none</)
        assert.match(without, />kept</)
        const withNote = fillTemplate(PAGE, { fields: { note: 'Read this' } })
        assert.match(withNote, /Read this/)
        assert.doesNotMatch(withNote, />none</)
    })
    it('repeats rows and never reads a mark out of somebody else’s words', () => {
        const html = fillTemplate(PAGE, { fields: { name: 'Page' }, rows: { sites: [{ name: 'One' }, { name: '<i data-rows-at="0"></i>$&' }] } })
        assert.equal(html.match(/<li/g)?.length, 2)
        assert.ok(html.includes('&lt;i data-rows-at'))
        assert.ok(html.includes('$&') || html.includes('$&amp;'))
        assert.doesNotMatch(html, /<template/)
    })
    it('gives the page its own head and opens it to search only when told', () => {
        const open = fillTemplate(PAGE, { fields: {}, head })
        assert.match(open, /<title>T &amp; &lt;b&gt;<\/title>/)
        assert.match(open, /rel="canonical" href="https:\/\/www\.example\.com\/a\/"/)
        assert.doesNotMatch(open, /noindex|ld\+json/)
        const closed = fillTemplate(PAGE, { fields: {}, head: { ...head, index: false } })
        assert.match(closed, /noindex/)
        assert.doesNotMatch(closed, /canonical/)
    })
})
