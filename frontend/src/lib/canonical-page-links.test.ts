import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { pageAddress, rewritePage } from './canonical-page-links.mjs';
const origin='https://www.whyknot.live', routes=new Set(['/a','/sites/thing.app','/search']);
describe('canonical addresses of built public pages', () => {
    it('keeps query, hash, absolute origin and dotted slugs', () => {
        for (const [before, after] of [['/a','/a/'],['/a?x=1&y=2#z','/a/?x=1&y=2#z'],['/sites/thing.app#here','/sites/thing.app/#here'],[origin+'/a',origin+'/a/']]) assert.equal(pageAddress(before,routes,origin),after);
    });
    it('leaves everything except matching public page addresses alone', () => {
        for(const url of ['//www.whyknot.live/a','mailto:a@b.test','https://external.example/a','http://www.whyknot.live/a',origin+':9000/a','/graphics/image.png','/api/views','/a/','?q=1','#here','/no-page','https://user@www.whyknot.live/a','javascript:void(0)']) assert.equal(pageAddress(url,routes,origin),url);
    });
    it('preserves query entities, body text, and inline scripts', () => {
        const original='<a href="/a?q=a&amp;x=2">/a</a><script>var a=\'<a href="/a">\'</script><link rel="canonical" href="'+origin+'/a"><form action="/search"></form>';
        const expected=original.replace('href="/a?q','href="/a/?q').replace(origin+'/a"',origin+'/a/"').replace('action="/search"','action="/search/"');
        assert.equal(rewritePage(original,routes,origin),expected); assert.equal(rewritePage(expected,routes,origin),expected);
    });
});
