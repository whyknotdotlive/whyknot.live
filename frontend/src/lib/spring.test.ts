import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { advance, isStill, push, sag, swing } from './spring'

describe('the spring everything hangs on', () => {
    it('swings past the middle, then comes to rest within two seconds', () => {
        const card = swing()
        push(card, 30, 60)
        let least = 0
        let most = 0
        for (let i = 0; i < 180; i += 1) { advance(card, 1 / 60); least = Math.min(least, card.x); most = Math.max(most, card.x) }
        assert.ok(most > 1 && most < 4, `goes ${most.toFixed(1)} degrees out`)
        assert.ok(least < 0, 'and a little back over the middle')
        assert.ok(isStill(card, 0.05), `still moving at ${card.x}`)
    })
    it('keeps its speed when a new target comes', () => {
        const cord = sag()
        push(cord, 1, 5)
        advance(cord, 0.05)
        const speed = cord.v
        cord.to = 1
        assert.equal(cord.v, speed)
    })
    it('never runs away after a long pause or a storm of pushes', () => {
        const card = swing()
        for (let i = 0; i < 500; i += 1) push(card, 50, 60)
        advance(card, 30)
        assert.ok(Math.abs(card.v) <= 60 && Math.abs(card.x) < 8)
    })
})
