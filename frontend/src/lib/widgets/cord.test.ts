import { strict as assert } from 'node:assert'
import { describe, it } from 'node:test'
import { evenSteps, turnedOver } from './cord'

describe('the woven cord', () => {
    it('walks a bent line in even steps', () => {
        const steps = evenSteps([{ x: 0, y: 0 }, { x: 10, y: 0 }, { x: 10, y: 10 }], 4)
        assert.deepEqual(steps.map(({ x, y }) => [Math.round(x), Math.round(y)]), [[0, 0], [4, 0], [8, 0], [10, 2], [10, 6], [10, 10]])
    })

    it('keeps the light above when the cord runs back', () => {
        assert.equal(turnedOver(0), 0)
        assert.equal(turnedOver(Math.PI), 1)
        assert.ok(Math.abs(turnedOver(Math.PI / 2) - 0.5) < 1e-9)
    })

    it('draws nothing for an empty line or a step of nothing', () => {
        assert.deepEqual(evenSteps([], 4), [])
        assert.deepEqual(evenSteps([{ x: 0, y: 0 }], 0), [])
    })
})
