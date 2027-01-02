import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { againTrouble, counterSnippet } from './edit-extras'

describe('what a maker copies and hears', () => {
    it('the counter code is one link with one picture, and a name cannot break out of it', () => {
        const code = counterSnippet('https://api.test', 'https://site.test', 'little', 'A "quoted" <b>', 'dark')
        assert.match(code, /^<a href="https:\/\/site\.test\/launches\/little\/"><img src="https:\/\/api\.test\/api\/launches\/little\/live\.svg\?theme=dark"/)
        assert.doesNotMatch(code, /<b>|"quoted"/)
    })
    it('names the reason the server gave, and no reason when there was none', () => {
        assert.match(againTrouble({ kind: 'refused', status: 409, error: 'too_soon' }), /sixty days/)
        assert.match(againTrouble({ kind: 'offline' }), /offline.*still here/)
    })
})
