import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { readSource } from './guard-helpers'

// The layout once had a counting animation for every [data-count]. The hanging row carries that mark
// too, so after a live update the first three sites were replaced by the figure 3.
describe('the hanging row keeps its sites', () => {
    it('no page-wide script takes hold of [data-count]', () => {
        assert.doesNotMatch(readSource(import.meta.url, '../layouts/Layout.astro'), /data-count/)
        assert.match(readSource(import.meta.url, '../components/WeekRows.astro'), /class="hang-row" data-count=/)
    })
})
