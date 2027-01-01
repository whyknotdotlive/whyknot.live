import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { sign } from 'hono/jwt'
import { createAdminLibraryRouter, isJpeg, type AdminLibraryDb } from '../routes/admin-library'
import { createAdminTextsRouter, type AdminTextsDb } from '../routes/admin-texts'
import { cleanWords, publishedTexts } from '../utils/site-texts'

Object.assign(process.env, { MONGODB_URI: 'mongodb://127.0.0.1:1', MONGODB_DB: 'fixture', ADMIN_PASSWORD_HASH: '$2b$12$' + 'a'.repeat(53), ADMIN_JWT_SECRET: 'fixture-only-secret-at-least-32-characters' })
const headers = async () => ({ 'content-type': 'application/json', origin: 'https://www.whyknot.live', cookie: `adminToken=${await sign({ sub: 'admin', exp: Math.floor(Date.now() / 1000) + 600 }, process.env.ADMIN_JWT_SECRET!)}` })
const send = async (router: { request: (path: string, init?: RequestInit) => Response | Promise<Response> }, method: string, path: string, body?: unknown) =>
    router.request(path, { method, headers: await headers(), body: body === undefined ? undefined : JSON.stringify(body) })

const words = { name: 'Site', tagline: 'One line', category: 'Fun', credit: 'Somebody', editorNote: '', goodToKnow: '' }
function library(held: Record<string, unknown> | null, matchedCount = 1) {
    const writes: Array<{ kind: string; update: Record<string, unknown> }> = []
    const db = { collection: () => ({
        findOne: async (filter: Record<string, unknown>) => (held && held.host === filter.host ? held : null),
        updateOne: async (_f: unknown, update: Record<string, unknown>) => { writes.push({ kind: 'update', update }); return { matchedCount } },
        insertOne: async (update: Record<string, unknown>) => { writes.push({ kind: 'insert', update }) },
    }) } as unknown as AdminLibraryDb
    return { writes, router: createAdminLibraryRouter({ db: async () => db }) }
}

describe('admin library', () => {
    it('adds a site without any score, and never one its owner took out', async () => {
        const fresh = library(null, 0)
        assert.equal((await send(fresh.router, 'POST', '/admin/library', { ...words, url: 'https://new.example/' })).status, 201)
        const inserted = fresh.writes.find((write) => write.kind === 'insert')!.update
        assert.equal(inserted.reviewed, true)
        assert.ok(!('score' in inserted))
        const taken = library({ host: 'www.new.example', removed: true })
        const refused = await send(taken.router, 'POST', '/admin/library', { ...words, url: 'https://new.example/' })
        assert.equal(refused.status, 409)
        assert.deepEqual(await refused.json(), { error: 'owner_removed' })
    })
    it('changes only named words and can hide and show again', async () => {
        const { router, writes } = library({ host: 'a.example' })
        assert.equal((await send(router, 'PATCH', '/admin/library/a.example', { tagline: ' New  <b>line ' })).status, 200)
        assert.equal((writes[0].update.$set as Record<string, unknown>).tagline, 'New b line')
        assert.equal((await send(router, 'PATCH', '/admin/library/a.example', { score: 100 })).status, 400)
        assert.equal((await send(router, 'POST', '/admin/library/a.example/hidden', { hidden: true })).status, 200)
        assert.equal((await send(router, 'POST', '/admin/library/a.example/hidden', { hidden: false })).status, 200)
    })
    it('refuses everybody without the admin sign-in, and files that are no JPEG', async () => {
        const { router } = library(null)
        assert.equal((await router.request('/admin/library')).status, 401)
        assert.equal(isJpeg(Buffer.from([0xff, 0xd8, 0xff, 0xe0, 1, 2]).toString('base64')), true)
        assert.equal(isJpeg(Buffer.from('<svg onload=x>').toString('base64')), false)
    })
})

describe('admin texts', () => {
    function texts(row: Record<string, unknown> | null) {
        const updates: Record<string, unknown>[] = []
        let told = 0
        const db = { collection: () => ({ findOne: async () => row, updateOne: async (_f: unknown, update: Record<string, unknown>) => { updates.push(update); return { matchedCount: 1 } } }) } as unknown as AdminTextsDb
        return { updates, told: () => told, router: createAdminTextsRouter({ db: async () => db, published: () => { told += 1 } }) }
    }
    it('publishes exactly the words the editor saw and keeps the earlier ones', async () => {
        const held = texts({ key: 'home.lede', draft: 'New', published: 'Old', history: [] })
        assert.equal((await send(held.router, 'POST', '/admin/texts/home.lede/publish', { text: 'Other' })).status, 409)
        assert.equal(held.told(), 0)
        assert.equal((await send(held.router, 'POST', '/admin/texts/home.lede/publish', { text: 'New' })).status, 200)
        assert.equal(held.told(), 1)
        assert.match(JSON.stringify(held.updates.at(-1)), /"text":"Old"/)
    })
    it('goes back, also to the built-in words', async () => {
        const held = texts({ key: 'home.lede', draft: null, published: 'New', history: [{ text: null, until: new Date() }] })
        assert.deepEqual(await (await send(held.router, 'POST', '/admin/texts/home.lede/undo')).json(), { ok: true, published: null })
        assert.equal((await send(texts(null).router, 'POST', '/admin/texts/home.lede/undo')).status, 409)
    })
    it('knows only its own places and keeps their length', async () => {
        const held = texts(null)
        assert.equal((await send(held.router, 'PUT', '/admin/texts/constructor', { text: 'x' })).status, 404)
        assert.equal((await send(held.router, 'PUT', '/admin/texts/home.week', { text: 'x'.repeat(41) })).status, 400)
        assert.equal(cleanWords(' a\n<b> c '), 'a b c')
        assert.equal(publishedTexts([])['home.week'], 'Hanging this week')
    })
    it('has the same built-in words as the public site', () => {
        const read = (path: string) => readFileSync(new URL(path, import.meta.url), 'utf8')
        assert.equal(read('../data/site-texts.json'), read('../../../frontend/src/data/site-texts.json'))
    })
})
