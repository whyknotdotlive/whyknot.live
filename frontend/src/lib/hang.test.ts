import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { HANG_MAX, HANG_MIN, hangDepth, hostOf, picturesByHost } from './hang'

describe('hangDepth', () => {
    it('hangs the most voted lowest and a site without votes highest', () => {
        assert.equal(hangDepth(40, 40), HANG_MAX)
        assert.equal(hangDepth(0, 40), HANG_MIN)
        assert.ok(hangDepth(20, 40) > HANG_MIN && hangDepth(20, 40) < HANG_MAX)
    })
    it('stays on the cord when nobody has voted or a number is broken', () => {
        assert.equal(hangDepth(0, 0), HANG_MIN)
        assert.equal(hangDepth(Number.NaN, 10), HANG_MIN)
        assert.equal(hangDepth(50, 40), HANG_MAX)
    })
})

describe('picturesByHost', () => {
    it('finds a picture with or without www and ignores sites that have none', () => {
        const found = picturesByHost([{ url: 'https://www.example.com/a', screenshot: '/a.png' }, { url: 'https://none.example', screenshot: null }])
        assert.equal(found.get(hostOf('https://example.com')), '/a.png')
        assert.equal(found.size, 1)
        assert.equal(hostOf('not an address'), '')
    })
})
