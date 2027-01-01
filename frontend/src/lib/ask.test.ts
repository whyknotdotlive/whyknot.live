import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { ask, sayTrouble } from './ask'

const answering = (status: number, body: string) => ({ apiBase: 'https://api.example/', fetchImpl: (async () => new Response(body, { status })) as unknown as typeof fetch })

describe('ask', () => {
    it('tells a yes, a no and no answer apart', async () => {
        assert.deepEqual(await ask('/x', answering(200, '{"ok":true}')), { kind: 'ok', data: { ok: true } })
        assert.deepEqual(await ask('/x', answering(409, '{"error":"handle_taken"}')), { kind: 'refused', status: 409, error: 'handle_taken' })
        assert.deepEqual(await ask('/x', answering(404, 'not json')), { kind: 'refused', status: 404, error: '' })
        assert.deepEqual(await ask('/x', answering(503, '{}')), { kind: 'down' })
        assert.deepEqual(await ask('/x', answering(200, '<html>')), { kind: 'down' }, 'a page that is not ours is no answer')
    })
    it('stops waiting, and says so', async () => {
        const never = ((_url: string, init: RequestInit) => new Promise((_ok, no) => init.signal!.addEventListener('abort', () => no(new Error('aborted'))))) as unknown as typeof fetch
        assert.deepEqual(await ask('/x', { apiBase: 'https://api.example', fetchImpl: never, timeoutMs: 5 }), { kind: 'slow' })
    })
    it('sends the sign-in in the header only', async () => {
        let seen: [string, RequestInit] | null = null
        await ask('/me', { apiBase: 'https://api.example', token: 't', fetchImpl: (async (url: string, init: RequestInit) => { seen = [url, init]; return new Response('{}') }) as unknown as typeof fetch })
        assert.equal(seen![0], 'https://api.example/me')
        assert.equal((seen![1].headers as Record<string, string>).Authorization, 'Bearer t')
    })
    it('names no cause it does not know', () => {
        assert.equal(sayTrouble({ kind: 'down' }, 'Your text is still here.'), 'We are not answering right now. Your text is still here.')
        assert.equal(sayTrouble({ kind: 'offline' }), 'You are offline.')
        assert.match(sayTrouble({ kind: 'refused', status: 429, error: '' }), /Wait a minute/)
    })
})
