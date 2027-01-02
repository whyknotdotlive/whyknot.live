import { expect, test } from 'bun:test'
import { isLongTag, tagParts } from './tag-name'

test('an address breaks after its dots and keeps every letter', () => {
    expect(tagParts('pinenote.example.test')).toEqual(['pinenote.', 'example.', 'test'])
    expect(tagParts('Your site')).toEqual(['Your site'])
    expect(tagParts('').join('')).toBe('')
})
test('only a part that is too wide makes the letters smaller', () => {
    expect(isLongTag('pinenote.example.test')).toBe(false)
    expect(isLongTag('averyveryverylongname.com')).toBe(true)
})
