import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { Hono } from 'hono'
import { rateLimitMiddleware } from '../middleware/security'

function site(keyPrefix: string) {
    const app = new Hono()
    app.use('*', rateLimitMiddleware({ maxRequests: 5, windowSeconds: 60, keyPrefix }))
    app.get('/a', (c) => c.text('ok'))
    return async (ip: string | null, times: number) => {
        let refused = 0
        for (let i = 0; i < times; i += 1) {
            const headers: Record<string, string> = ip ? { 'cf-connecting-ip': ip, 'x-forwarded-for': `9.9.9.${i}` } : {}
            if ((await app.request('/a', { headers })).status === 429) refused += 1
        }
        return refused
    }
}

describe('the limit for one visitor', () => {
    it('stops one busy visitor on Render and nobody else', async () => {
        const before = process.env.RENDER
        process.env.RENDER = 'true'
        try {
            const ask = site('visitor-limit-one')
            assert.equal(await ask('203.0.113.1', 8), 3, 'a made-up first address does not help')
            assert.equal(await ask('203.0.113.2', 5), 0)
        } finally {
            if (before === undefined) delete process.env.RENDER
            else process.env.RENDER = before
        }
    })

    it('is wide when nobody’s address is known, so a few visitors cannot lock out the rest', async () => {
        const ask = site('visitor-limit-all')
        assert.equal(await ask(null, 100), 0)
        assert.equal(await ask(null, 3), 3)
    })
})
