import assert from 'node:assert'
import { test } from 'node:test'
import { isLongTag, tagParts } from './tag-name'

test('an address breaks after its dots and keeps every letter', () => {
    assert.deepStrictEqual(tagParts('pinenote.example.test'), ['pinenote.', 'example.', 'test'])
    assert.deepStrictEqual(tagParts('Your site'), ['Your site'])
    assert.strictEqual(tagParts('').join(''), '')
})
test('only a part that is too wide makes the letters smaller', () => {
    assert.strictEqual(isLongTag('pinenote.example.test'), false)
    assert.strictEqual(isLongTag('averyveryverylongname.com'), true)
})
