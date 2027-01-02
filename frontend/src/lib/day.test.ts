import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { longDay } from './day'

describe('longDay', () => {
    it('reads like a day in a letter, in UTC', () => {
        assert.equal(longDay('2027-01-02'), '2 January 2027')
        assert.equal(longDay(new Date('2026-12-31T23:59:59Z')), '31 December 2026')
    })
    it('writes nothing for a date nobody can read', () => assert.equal(longDay('soon'), ''))
})
