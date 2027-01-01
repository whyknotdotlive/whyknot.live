import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { cropFor } from './lib/picture'

describe('cropFor', () => {
  it('keeps the top of a tall page', () => {
    assert.deepEqual(cropFor(1200, 5000), { x: 0, y: 0, width: 1200, height: 750 })
  })
  it('keeps the middle of a wide picture', () => {
    assert.deepEqual(cropFor(2000, 600), { x: 520, y: 0, width: 960, height: 600 })
  })
})
