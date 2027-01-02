/**
 * Mails somebody waits for: our answer on a launch, a question to its maker, and the launches a
 * person asked to hear about. Each is sent once: its key is taken in the database before sending,
 * and given back when the mail did not go out.
 */
import crypto from 'node:crypto'
import { getSiteBase, sendNewsletterEmail, type NewsletterEmailResult } from './email'
import { FORMER_MAKER } from './account-data'
import { MAKERS_COLLECTION, makerHandleKey } from './maker-handle'
import { noticeMailCap, withinDailyCaps } from './maker-limits'
import { SAVES_COLLECTION } from './saves'
import { voteWindow } from './vote-rules'

export const NOTICES_COLLECTION = 'notices'
/** The kinds a person can switch off. Our answer on their own launch is not one of them. */
export const MUTABLE = ['openings', 'questions'] as const
export type Mutable = (typeof MUTABLE)[number]

type Row = Record<string, unknown>
export interface NoticeDb {
    collection(name: string): {
        find(filter: Row): { toArray(): Promise<Row[]> }
        findOne(filter: Row): Promise<Row | null>
        insertOne(doc: Row): Promise<unknown>
        updateOne(filter: Row, update: Row, options?: { upsert: boolean }): Promise<unknown>
        deleteOne(filter: Row): Promise<unknown>
    }
}
export interface Letter { subject: string; lines: string[]; links: Array<{ label: string; url: string }>; stop?: { label: string; url: string } }
export type SendLetter = (to: string, letter: Letter, key: string) => Promise<NewsletterEmailResult>

const escape = (text: string) => text.replace(/[&<>"']/g, (sign) => `&#${sign.charCodeAt(0)};`)

export const sendLetter: SendLetter = (to, letter, key) => sendNewsletterEmail({
    to,
    subject: letter.subject,
    html: `<html lang="en"><body>${letter.lines.map((line) => `<p>${escape(line)}</p>`).join('')}${letter.links.map((link) => `<p><a href="${escape(link.url)}">${escape(link.label)}</a></p>`).join('')}${letter.stop ? `<p><small><a href="${escape(letter.stop.url)}">${escape(letter.stop.label)}</a></small></p>` : ''}</body></html>`,
    text: [...letter.lines, ...letter.links.map((link) => `${link.label}: ${link.url}`), ...(letter.stop ? [`${letter.stop.label}: ${letter.stop.url}`] : [])].join('\n\n'),
    tags: [{ name: 'category', value: 'notice' }, { name: 'type', value: key.split(':')[0] }],
    idempotencyKey: key,
})

/** A link that switches one kind of mail off without a sign-in. It can do nothing else. */
const mark = (makerId: string, kind: string, secret: string) => crypto.createHmac('sha256', `${secret}:stop-mail`).update(`${makerId}:${kind}`).digest('hex')
export const stopToken = (makerId: string, kind: Mutable, secret: string) => `${makerId}.${kind}.${mark(makerId, kind, secret)}`
export function readStopToken(token: string, secret: string): { makerId: string; kind: Mutable } | null {
    const [makerId, kind, given] = token.split('.')
    if (!makerId || !given || !MUTABLE.includes(kind as Mutable)) return null
    const right = Buffer.from(mark(makerId, kind, secret))
    const got = Buffer.from(given)
    return got.length === right.length && crypto.timingSafeEqual(got, right) ? { makerId, kind: kind as Mutable } : null
}

const duplicate = (error: unknown) => typeof error === 'object' && error !== null && (error as { code?: unknown }).code === 11000

export interface NoticeDeps { now: Date; secret: string; send?: SendLetter }
/** later: today's share of mail is used up, so the same notice may be tried again. */
export type NoticeResult = 'sent' | 'already' | 'nobody' | 'off' | 'later' | 'failed'

export async function notify(
    db: NoticeDb, makerId: unknown, key: string, kind: Mutable | null, letter: (stopUrl: string) => Letter, deps: NoticeDeps,
): Promise<NoticeResult> {
    if (typeof makerId !== 'string' || !makerId) return 'nobody'
    const maker = await db.collection(MAKERS_COLLECTION).findOne({ makerId })
    if (!maker || maker.gone === true || typeof maker.email !== 'string' || !maker.email.includes('@')) return 'nobody'
    if (kind && Array.isArray(maker.mutedMail) && maker.mutedMail.includes(kind)) return 'off'
    const notices = db.collection(NOTICES_COLLECTION)
    try {
        await notices.insertOne({ key, makerId, at: deps.now, expiresAt: new Date(deps.now.valueOf() + 90 * 86_400_000) })
    } catch (error) {
        if (duplicate(error)) return 'already'
        throw error
    }
    // An answer a person wrote goes out whatever the day's share is.
    if (kind && !(await withinDailyCaps(db, deps.now, [['notices', noticeMailCap()]]))) {
        await notices.deleteOne({ key })
        return 'later'
    }
    const stopUrl = kind ? `${getSiteBase()}/account/stop/#token=${stopToken(makerId, kind, deps.secret)}` : ''
    const result = await (deps.send ?? sendLetter)(maker.email, letter(stopUrl), key)
    if (result.ok) return 'sent'
    await notices.deleteOne({ key })
    return 'failed'
}

const DAY = new Intl.DateTimeFormat('en-GB', { weekday: 'long', day: 'numeric', month: 'long', timeZone: 'UTC' })

/** The account behind a launch: who sent it in, or who holds its proven name. */
export async function makerOf(db: NoticeDb, launch: Row): Promise<string | null> {
    if (typeof launch.submittedBy === 'string') return launch.submittedBy
    if (launch.handleUnproven !== undefined || !launch.makerHandle) return null
    const maker = await db.collection(MAKERS_COLLECTION).findOne({ normalizedHandle: makerHandleKey(String(launch.makerHandle)) })
    return typeof maker?.makerId === 'string' ? maker.makerId : null
}

export function decisionLetter(row: Row, status: string, reason: string | null): Letter {
    const name = String(row.name)
    const page = `${getSiteBase()}/launch-status/?slug=${encodeURIComponent(String(row.slug))}`
    const why = reason ? [`Our reader writes: ${reason}`] : []
    if (status === 'approved') return {
        subject: `${name} is in`,
        lines: [`A person read ${name} and said yes. It opens on ${DAY.format(new Date(String(row.slotDate)))} at 00:00 UTC, and people can vote for a week.`, ...why],
        links: [{ label: 'See your launch', url: `${getSiteBase()}/launches/${encodeURIComponent(String(row.slug))}/` }],
    }
    if (status === 'rejected') return {
        subject: `${name}: not this time`,
        lines: [`A person read ${name} and did not take it.`, ...why, 'You can change it and send it in again. It costs nothing.'],
        links: [{ label: 'Send it in again', url: `${getSiteBase()}/submit/` }],
    }
    return {
        subject: `${name} needs a change`,
        lines: [`A person read ${name}. One thing has to change before it can hang.`, ...why],
        links: [{ label: 'Change it', url: `${getSiteBase()}/edit/?slug=${encodeURIComponent(String(row.slug))}` }, { label: 'See where it stands', url: page }],
    }
}

/** At most one mail for each launch in six hours, however many people ask. */
export const questionKey = (slug: string, now: Date) => `question:${slug}:${Math.floor(now.valueOf() / 21_600_000)}`

export function questionLetter(row: Row, author: string, body: string, stopUrl: string): Letter {
    return {
        subject: `@${author} asks about ${String(row.name)}`,
        lines: [`@${author} wrote under ${String(row.name)}:`, body.length > 400 ? `${body.slice(0, 400)}…` : body],
        links: [{ label: 'Answer', url: `${getSiteBase()}/launches/${encodeURIComponent(String(row.slug))}/#comments` }],
        stop: { label: 'No more mails about questions', url: stopUrl },
    }
}

/**
 * Tells everybody who waited that their launches are open. Run often: one mail for each person and
 * week, and whoever did not fit into today's share is reached by a later run in the same week.
 */
export async function sendOpenings(db: NoticeDb, deps: NoticeDeps): Promise<{ sent: number; left: boolean }> {
    const monday = new Date(voteWindow(deps.now).closesAt.valueOf() - 7 * 86_400_000).toISOString().slice(0, 10)
    const open = await db.collection('submissions').find({ status: 'approved', slotDate: monday }).toArray()
    if (!open.length) return { sent: 0, left: false }
    const byPerson = new Map<string, Map<string, Row>>()
    const saves = db.collection(SAVES_COLLECTION)
    for (const launch of open) {
        const handle = String(launch.makerHandle ?? '')
        const byMaker = handle && handle !== FORMER_MAKER && launch.handleUnproven === undefined
        const waiting = [
            ...await saves.find({ kind: 'launch', target: String(launch.slug) }).toArray(),
            ...(byMaker ? await saves.find({ kind: 'maker', target: makerHandleKey(handle) }).toArray() : []),
        ]
        for (const { makerId } of waiting) {
            const theirs = byPerson.get(String(makerId)) ?? new Map<string, Row>()
            byPerson.set(String(makerId), theirs.set(String(launch.slug), launch))
        }
    }
    let sent = 0
    for (const [makerId, launches] of byPerson) {
        const list = [...launches.values()]
        const result = await notify(db, makerId, `opening:${monday}:${makerId}`, 'openings', (stopUrl) => ({
            subject: list.length === 1 ? `${String(list[0].name)} is open` : `${list.length} sites you wait for are open`,
            lines: [list.length === 1 ? 'You asked us to tell you. Voting runs until Monday, 00:00 UTC.' : 'You asked us to tell you about these. Voting runs until Monday, 00:00 UTC.'],
            links: list.map((launch) => ({ label: String(launch.name), url: `${getSiteBase()}/launches/${encodeURIComponent(String(launch.slug))}/` })),
            stop: { label: 'No more mails about openings', url: stopUrl },
        }), deps)
        if (result === 'sent') sent += 1
        if (result === 'later') return { sent, left: true }
    }
    return { sent, left: false }
}
