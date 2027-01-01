import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { closingWords } from './board'

describe('closingWords', () => {
    it('says the closing time in the clock of the reader', () => {
        assert.match(closingWords('2027-01-04T00:00:00.000Z', 'en-GB', 'Asia/Kolkata') ?? '', /Monday.*4 January.*05:30/)
        assert.match(closingWords('2027-01-04T00:00:00.000Z', 'en-GB', 'America/New_York') ?? '', /Sunday.*3 January.*19:00/)
    })
    it('says nothing when the date is broken', () => {
        assert.equal(closingWords('soon'), null)
    })
})
