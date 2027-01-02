import { it } from 'node:test'
import assert from 'node:assert/strict'
import { categoryLabel } from './category-label'

it('names a kind of site in plain words', () => {
    assert.equal(categoryLabel('developer-tools'), 'Developer tools')
    assert.equal(categoryLabel('Data and stories'), 'Data and stories')
    assert.equal(categoryLabel('AI'), 'AI')
    assert.equal(categoryLabel(undefined), '')
})
