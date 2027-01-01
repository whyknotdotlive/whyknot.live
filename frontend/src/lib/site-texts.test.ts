import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { builtInTexts, loadTexts, mergeTexts } from './site-texts'

describe('mergeTexts', () => {
    it('takes known places with words in them and keeps the rest', () => {
        const texts = mergeTexts({ 'home.week': 'Now hanging', 'home.lede': '  ', stranger: 'x' })
        assert.equal(texts['home.week'], 'Now hanging')
        assert.equal(texts['home.lede'], builtInTexts['home.lede'])
        assert.ok(!('stranger' in texts))
    })
    it('survives any answer', () => {
        for (const answer of [null, [], 'x', 3]) assert.deepEqual(mergeTexts(answer), builtInTexts)
    })
    it('lets a build go on when the server is silent', async () => {
        const silent = (async () => { throw new Error('offline') }) as unknown as typeof fetch
        assert.equal(await loadTexts('https://api.example', silent, () => {}), null)
    })
})
