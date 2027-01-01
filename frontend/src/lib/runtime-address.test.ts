import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { forwardFor, listingHref, readReportId, readSlug, reportHref } from './runtime-address'
import { safePath } from './safe-path'

const at = (address: string) => { const url = new URL(address, 'https://x.test'); return { pathname: url.pathname, search: url.search } }

describe('addresses of things made after the build', () => {
    it('reads the code back from the address it writes, and from the old form', () => {
        assert.equal(readReportId(at(reportHref('scan_abc123'))), 'scan_abc123')
        assert.equal(readReportId(at('/screener/report/scan_abc123/')), 'scan_abc123')
        assert.equal(readSlug(at(listingHref('my-site'))), 'my-site')
        assert.equal(readSlug(at('/launches/my-site')), 'my-site')
    })
    it('takes nothing that is not one of our codes', () => {
        for (const bad of ['/screener/report/index/', '/screener/report/index/?id=<b>', '/screener/report/index/?id=../../x', '/screener/report/index/?id=']) assert.equal(readReportId(at(bad)), null, bad)
        for (const bad of ['/launch-status/', '/launch-status/?slug=a/b', '/launches/week/', '/launches/winners/2026-W50/']) assert.equal(readSlug(at(bad)), null, bad)
    })
    it('sends an old link on, and nothing else', () => {
        assert.equal(forwardFor('/screener/report/scan_abc123'), reportHref('scan_abc123'))
        assert.equal(forwardFor('/launches/my-site/'), listingHref('my-site'))
        for (const stays of ['/', '/nothing/', '/launches/', '/launches/month/', '/launches/week/2026-W50/', '/launch-status/', '/screener/report/index/']) assert.equal(forwardFor(stays), null, stays)
    })
    it('never lets a code reach a counter', () => {
        assert.doesNotMatch(safePath(reportHref('scan_abc123')), /abc123/)
        assert.doesNotMatch(safePath(listingHref('secret-pitch')), /secret-pitch/)
    })
})
