import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { createSavesRouter, type SavesDb } from '../routes/saves'
import { signMakerAuthSession } from '../utils/maker-session'
import { stopToken } from '../utils/notices'
import { saveTarget } from '../utils/saves'
import { fakeDb } from './fake-db'

type Row = Record<string, unknown>
const SECRET = 'saves_test_secret_at_least_32_characters'
const NOW = new Date('2027-01-05T09:00:00Z')
const maker = (handle: string): Row => ({ makerId: `id-${handle}`, handle, normalizedHandle: handle, email: `${handle}@example.com`, createdAt: NOW })

function setup(stores: Record<string, Row[]> = {}) {
    const db = fakeDb({ makers: [maker('asha'), maker('ben')], ...stores })
    const router = createSavesRouter({ db: async () => db as unknown as SavesDb, secret: () => SECRET, now: () => NOW })
    const ask = async (method: string, path: string, handle: string | null, body?: unknown) => {
        const token = handle && await signMakerAuthSession({ makerId: `id-${handle}`, makerHandle: handle, email: `${handle}@example.com` }, SECRET)
        const res = await router.request(path, { method, headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) }, ...(body ? { body: JSON.stringify(body) } : {}) })
        return { status: res.status, body: await res.json() as Row }
    }
    return { db, ask }
}

describe('an own list', () => {
    it('is closed without a sign-in and never shows somebody else\'s', async () => {
        const t = setup()
        assert.equal((await t.ask('GET', '/me/saves', null)).status, 401)
        assert.equal((await t.ask('PUT', '/me/saves/site/little.garden', null)).status, 401)
        await t.ask('PUT', '/me/saves/site/little.garden', 'asha')
        assert.deepEqual((await t.ask('GET', '/me/saves', 'ben')).body.saves, [])
    })

    it('keeps a thing once, names it, and lets it go', async () => {
        const t = setup({ submissions: [{ slug: 'little', name: 'Little', tagline: 'Grows.', status: 'approved', slotDate: '2027-01-11' }] })
        await t.ask('PUT', '/me/saves/launch/little', 'asha')
        await t.ask('PUT', '/me/saves/launch/little', 'asha')
        const saves = (await t.ask('GET', '/me/saves?names=1', 'asha')).body.saves as Row[]
        assert.deepEqual([saves.length, saves[0].name, saves[0].state], [1, 'Little', 'not_open'])
        await t.ask('DELETE', '/me/saves/launch/little', 'asha')
        assert.deepEqual((await t.ask('GET', '/me/saves', 'asha')).body.saves, [])
    })

    it('refuses what cannot be one of ours', async () => {
        const t = setup()
        assert.equal((await t.ask('PUT', '/me/saves/thing/x', 'asha')).status, 400)
        assert.equal((await t.ask('PUT', '/me/saves/site/%3Cb%3E', 'asha')).status, 400)
        assert.equal(saveTarget('maker', '@Nina'), 'nina')
        assert.equal(saveTarget('maker', '_nina'), '_nina')
        assert.equal(saveTarget('site', '_nina'), null)
    })
})

describe('which mails a person wants', () => {
    it('starts with all, changes one at a time, and the link in a mail needs no sign-in', async () => {
        const t = setup()
        assert.deepEqual((await t.ask('GET', '/me/saves', 'asha')).body.mails, { openings: true, questions: true })
        assert.deepEqual((await t.ask('PATCH', '/me/mails', 'asha', { questions: false })).body.mails, { openings: true, questions: false })
        assert.equal((await t.ask('POST', '/mails/stop', null, { token: stopToken('id-asha', 'openings', SECRET) })).body.kind, 'openings')
        assert.deepEqual((await t.ask('GET', '/me/saves', 'asha')).body.mails, { openings: false, questions: false })
        assert.equal((await t.ask('POST', '/mails/stop', null, { token: 'id-asha.openings.wrong' })).status, 404)
    })
})
