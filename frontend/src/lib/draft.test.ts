import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { dropDraft, readDraft, saveDraft } from './draft'

const store = () => { const held = new Map<string, string>(); return { getItem: (k: string) => held.get(k) ?? null, setItem: (k: string, v: string) => void held.set(k, v), removeItem: (k: string) => void held.delete(k) } }

describe('a draft', () => {
    it('comes back, without empty fields, until it is dropped or thirty days old', () => {
        const s = store()
        saveDraft('submit', { name: 'Little', story: ' ' }, 1000, s)
        assert.deepEqual(readDraft('submit', 2000, s), { name: 'Little' })
        assert.equal(readDraft('submit', 1000 + 31 * 86_400_000, s), null)
        dropDraft('submit', s)
        assert.equal(readDraft('submit', 2000, s), null)
    })
    it('survives broken content and a browser without a store', () => {
        const s = store(); s.setItem('whyknot:draft:submit', '{')
        assert.equal(readDraft('submit', 0, s), null)
        assert.equal(readDraft('submit', 0, null), null)
        saveDraft('submit', { name: 'x' }, 0, null)
    })
})
