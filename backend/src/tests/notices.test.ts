import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { decisionLetter, makerOf, notify, questionKey, readStopToken, sendOpenings, stopToken, type Letter, type NoticeDb } from '../utils/notices'
import { fakeDb } from './fake-db'

type Row = Record<string, unknown>
const NOW = new Date('2027-01-05T09:00:00Z')
const MONDAY = '2027-01-04'
const SECRET = 'notice_test_secret_at_least_32_characters'

async function setup(stores: Record<string, Row[]> = {}) {
    const db = fakeDb({
        makers: [
            { makerId: 'm1', normalizedHandle: 'nina', email: 'nina@little.garden' }, { makerId: 'm2', normalizedHandle: 'sam', email: 'sam@rivers.test' },
            { makerId: 'm3', normalizedHandle: 'gone', email: 'gone:m3', gone: true },
        ],
        ...stores,
    })
    await db.collection('notices').createIndex({ key: 1 }, { unique: true })
    const sent: Array<{ to: string; letter: Letter; key: string }> = []
    let works = true
    const send = async (to: string, letter: Letter, key: string) => { if (works) sent.push({ to, letter, key }); return works ? { ok: true as const } : { ok: false as const, reason: 'down' as never } }
    return { db: db as unknown as NoticeDb, stores: db.stores, sent, deps: { now: NOW, secret: SECRET, send }, breakMail: (broken: boolean) => { works = !broken } }
}
const plain = (): Letter => ({ subject: 's', lines: ['l'], links: [] })

describe('mails somebody waits for', () => {
    it('sends each one once, and again only when it did not go out', async () => {
        const t = await setup()
        t.breakMail(true)
        assert.equal(await notify(t.db, 'm1', 'k', null, plain, t.deps), 'failed')
        t.breakMail(false)
        assert.equal(await notify(t.db, 'm1', 'k', null, plain, t.deps), 'sent')
        assert.equal(await notify(t.db, 'm1', 'k', null, plain, t.deps), 'already')
        assert.deepEqual(t.sent.map((one) => one.to), ['nina@little.garden'])
    })

    it('writes to nobody without an account, to no deleted one, and not against a wish', async () => {
        const t = await setup()
        assert.equal(await notify(t.db, null, 'a', null, plain, t.deps), 'nobody')
        assert.equal(await notify(t.db, 'm3', 'b', null, plain, t.deps), 'nobody')
        t.stores.makers[0].mutedMail = ['questions']
        assert.equal(await notify(t.db, 'm1', 'c', 'questions', plain, t.deps), 'off')
        assert.equal(await notify(t.db, 'm1', 'd', null, plain, t.deps), 'sent', 'our own answer cannot be switched off')
    })

    it('finds the maker by account first, and never by a name nobody proved', async () => {
        const t = await setup()
        assert.equal(await makerOf(t.db, { submittedBy: 'm2', makerHandle: 'nina' }), 'm2')
        assert.equal(await makerOf(t.db, { makerHandle: 'Nina' }), 'm1')
        assert.equal(await makerOf(t.db, { makerHandle: 'nina', handleUnproven: true }), null)
    })

    it('says what was decided and carries the reader\'s words', () => {
        const row = { name: 'Little', slug: 'little', slotDate: MONDAY }
        assert.match(decisionLetter(row, 'approved', null).lines[0], /opens on Monday,? 4 January/)
        assert.match(decisionLetter(row, 'changes_requested', 'Say what it costs.').lines.join(' '), /Say what it costs\./)
        assert.match(decisionLetter(row, 'rejected', null).links[0].url, /\/submit\/$/)
    })

    it('a question mail goes out once in six hours for a launch', () => {
        assert.equal(questionKey('a', new Date('2027-01-05T06:00:00Z')), questionKey('a', new Date('2027-01-05T11:59:00Z')))
        assert.notEqual(questionKey('a', new Date('2027-01-05T11:59:00Z')), questionKey('a', new Date('2027-01-05T12:00:00Z')))
    })

    it('the stop link works for its own person and kind only', () => {
        const token = stopToken('m1', 'openings', SECRET)
        assert.deepEqual(readStopToken(token, SECRET), { makerId: 'm1', kind: 'openings' })
        assert.equal(readStopToken(token.replace('m1', 'm2'), SECRET), null)
        assert.equal(readStopToken(token.replace('openings', 'questions'), SECRET), null)
        assert.equal(readStopToken(token, `${SECRET}x`), null)
        assert.equal(readStopToken('', SECRET), null)
    })
})

describe('the mail that says a launch is open', () => {
    const launches = () => [
        { slug: 'a', name: 'A', status: 'approved', slotDate: MONDAY, makerHandle: 'sam' }, { slug: 'b', name: 'B', status: 'approved', slotDate: MONDAY, makerHandle: 'x' },
        { slug: 'next', name: 'Next', status: 'approved', slotDate: '2027-01-11', makerHandle: 'sam' }, { slug: 'waits', name: 'Waits', status: 'queued', slotDate: MONDAY, makerHandle: 'sam' },
    ]

    it('is one mail for each person, with everything they wait for, once', async () => {
        const t = await setup({ submissions: launches(), saves: [
            { makerId: 'm1', kind: 'launch', target: 'a' }, { makerId: 'm1', kind: 'maker', target: 'sam' }, { makerId: 'm1', kind: 'launch', target: 'b' }, { makerId: 'm2', kind: 'launch', target: 'next' },
        ] })
        assert.deepEqual(await sendOpenings(t.db, t.deps), { sent: 1, left: false })
        assert.deepEqual(t.sent[0].letter.links.map((link) => link.label).sort(), ['A', 'B'])
        assert.deepEqual(await sendOpenings(t.db, t.deps), { sent: 0, left: false })
    })

    it('keeps the rest for a later run when the day\'s share is used up', async () => {
        const t = await setup({ submissions: launches(), saves: [{ makerId: 'm1', kind: 'launch', target: 'a' }, { makerId: 'm2', kind: 'launch', target: 'a' }] })
        await (t.db.collection('maker_mail_slots') as unknown as { createIndex(keys: Row, options: Row): Promise<void> }).createIndex({ key: 1 }, { unique: true })
        process.env.NOTICE_MAIL_OVERALL_PER_DAY = '1'
        try {
            assert.deepEqual(await sendOpenings(t.db, t.deps), { sent: 1, left: true })
            assert.deepEqual(await sendOpenings(t.db, { ...t.deps, now: new Date('2027-01-06T09:00:00Z') }), { sent: 1, left: false })
        } finally { delete process.env.NOTICE_MAIL_OVERALL_PER_DAY }
    })
})
