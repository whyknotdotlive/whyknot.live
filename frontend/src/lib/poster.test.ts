import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { posterLength, posterLines } from './poster'

describe('poster letters', () => {
    it('keeps every word, in order, on at most a few lines', () => {
        for (const name of ['The Pudding', 'Infinite Mac', 'A little garden of slow and careful things', 'x', 'Supercalifragilistic', 'a b c d e f g h i j']) {
            const lines = posterLines(name)
            assert.equal(lines.join(' '), name)
            assert.ok(lines.length <= 4, name)
        }
    })
    it('gives a long name smaller letters, and a tiny one no giant ones', () => {
        assert.equal(posterLength(['Ek']), 4)
        assert.ok(posterLength(posterLines('Supercalifragilistic')) > posterLength(posterLines('The Pudding')))
    })
})
