import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { typedHost } from './tag-preview'

describe('typedHost', () => {
    it('reads the host with or without the scheme', () => {
        assert.equal(typedHost('https://www.example.com/start'), 'example.com')
        assert.equal(typedHost('example.com'), 'example.com')
    })
    it('waits until there is an address', () => {
        assert.equal(typedHost(''), '')
        assert.equal(typedHost('exam'), '')
        assert.equal(typedHost('not an address'), '')
    })
})
