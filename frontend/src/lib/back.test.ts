import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { purposeOf, safeBack, signInHref } from './back'

describe('the way back after signing in', () => {
    it('keeps a page of ours with its question and its place', () => {
        assert.equal(safeBack('/launches/acme/?a=1#comments'), '/launches/acme/?a=1#comments')
    })
    it('refuses everything that leaves the site or loops', () => {
        for (const bad of [null, '', 'https://evil.test/', '//evil.test', '/\\evil.test', 'javascript:alert(1)', '/account/signin/', '/a\nb']) assert.equal(safeBack(bad), null, String(bad))
    })
    it('writes the link', () => {
        assert.equal(signInHref('/launches/acme/', 'vote'), '/account/signin/?back=%2Flaunches%2Facme%2F&for=vote')
        assert.equal(signInHref('/'), '/account/signin/')
        assert.equal(purposeOf('admin'), null)
    })
})
