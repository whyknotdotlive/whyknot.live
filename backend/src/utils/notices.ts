/**
 * Mails somebody waits for: our answer on a launch, a question to its maker, and the launches a
 * person asked to hear about. Each has one row in the database, taken before sending and marked
 * after. A row that was taken but never marked is free again after ten minutes, so a restart in the
 * middle loses nothing, and the provider refuses a second letter with the same key.
 */
import crypto from 'node:crypto'
import { getSiteBase, sendNewsletterEmail, type NewsletterEmailResult } from './email'
import { FORMER_MAKER } from './account-data'
import { COMMENTS_COLLECTION, isPublishedComment } from './comments'
import { MAKERS_COLLECTION, makerHandleKey } from './maker-handle'
import { noticeMailCaps, reservePlace } from './maker-limits'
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
        updateOne(filter: Row, update: Row, options?: { upsert: boolean }): Promise<{ matchedCount?: number }>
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
const LOCK_MS = 10 * 60_000
const TRIES_MAX = 3

/** Takes the notice for ten minutes, or says that it is done, given up, or in other hands. */
async function takeNotice(db: NoticeDb, key: string, row: Row, now: Date): Promise<boolean> {
    const notices = db.collection(NOTICES_COLLECTION)
    const lockedUntil = new Date(now.valueOf() + LOCK_MS)
    try {
        await notices.insertOne({ ...row, key, at: now, tries: 0, lockedUntil, expiresAt: new Date(now.valueOf() + 90 * 86_400_000) })
        return true
    } catch (error) {
        if (!duplicate(error)) throw error
    }
    const again = await notices.updateOne({ key, sentAt: { $exists: false }, tries: { $lt: TRIES_MAX }, lockedUntil: { $lte: now } }, { $set: { lockedUntil } })
    return again.matchedCount === 1
}

/** `about` is kept on the row, so a notice that has to wait can be written again later. */
export async function notify(
    db: NoticeDb, makerId: unknown, key: string, kind: Mutable | null, letter: (stopUrl: string) => Letter, deps: NoticeDeps, about: Row = {},
): Promise<NoticeResult> {
    if (typeof makerId !== 'string' || !makerId) return 'nobody'
    const maker = await db.collection(MAKERS_COLLECTION).findOne({ makerId })
    if (!maker || maker.gone === true || typeof maker.email !== 'string' || !maker.email.includes('@')) return 'nobody'
    if (kind && Array.isArray(maker.mutedMail) && maker.mutedMail.includes(kind)) return 'off'
    if (!(await takeNotice(db, key, { ...about, makerId, kind: kind ?? 'decision' }, deps.now))) return 'already'
    const notices = db.collection(NOTICES_COLLECTION)
    // An answer a person wrote goes out whatever the day's share is. Trying the same notice again takes no second place.
    if (kind && !(await reservePlace(db, deps.now, `notices:${kind}`, noticeMailCaps()[kind], key))) {
        await notices.updateOne({ key }, { $set: { lockedUntil: deps.now, waiting: true } })
        return 'later'
    }
    const stopUrl = kind ? `${getSiteBase()}/account/stop/#token=${stopToken(makerId, kind, deps.secret)}` : ''
    const result = await (deps.send ?? sendLetter)(maker.email, letter(stopUrl), key)
    if (result.ok) {
        await notices.updateOne({ key }, { $set: { sentAt: deps.now }, $unset: { waiting: '' } })
        return 'sent'
    }
    await notices.updateOne({ key }, { $inc: { tries: 1 }, $set: { waiting: true } })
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
        // The first launch still holds the address of the site, so a later one starts from there.
        links: [{ label: 'Send it in again', url: typeof row.againOf === 'string' ? `${getSiteBase()}/edit/?slug=${encodeURIComponent(row.againOf)}` : `${getSiteBase()}/submit/` }],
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

const WAIT_DAYS = 7

/** Question mails that did not fit into a day, or did not go out. An answered-for or hidden question needs none. */
export async function sendWaitingQuestions(db: NoticeDb, deps: NoticeDeps): Promise<number> {
    const since = new Date(deps.now.valueOf() - WAIT_DAYS * 86_400_000)
    const waiting = await db.collection(NOTICES_COLLECTION).find({ kind: 'questions', waiting: true, sentAt: { $exists: false }, at: { $gt: since } }).toArray()
    let sent = 0
    for (const row of waiting) {
        const comment = await db.collection(COMMENTS_COLLECTION).findOne({ commentId: row.commentId })
        const launch = comment && isPublishedComment(comment) && comment.authorHandle ? await db.collection('submissions').findOne({ slug: comment.slug, status: 'approved' }) : null
        if (!comment || !launch) {
            await db.collection(NOTICES_COLLECTION).updateOne({ key: row.key }, { $unset: { waiting: '' } })
            continue
        }
        const result = await notify(db, row.makerId, String(row.key), 'questions', (stopUrl) => questionLetter(launch, String(comment.authorName), String(comment.body), stopUrl), deps)
        if (result === 'sent') sent += 1
        if (result === 'later') break
    }
    return sent
}
