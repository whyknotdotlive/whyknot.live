/**
 * One durable outbox for every letter that must not arrive twice: receipts and refund letters,
 * watch alerts and newsletter issues. One row per letter, under a key that never changes, which is
 * also the key the mail provider deduplicates by.
 *
 *   pending  -> nothing has been accepted yet, or the last answer was lost
 *   sending  -> one sender holds it (another may take over after the lease)
 *   sent     -> the provider said yes
 *   unsure   -> an answer was lost and the provider no longer remembers the key: a person looks;
 *               it is never sent again by itself
 *
 * A letter whose text is stored here is carried out by `drainOutbox` even if the process that
 * queued it died.
 */
import type { SaleMail, SendSaleMail } from './sale-mails'

export const MAIL_OUTBOX = 'mail_outbox'
/** How long one sender holds a letter before another may take it. */
export const MAIL_LEASE_MS = 10 * 60 * 1000
/** The provider remembers a key for 24 hours; a retry is only safe well inside that. */
export const PROVIDER_WINDOW_MS = 23 * 60 * 60 * 1000

type Row = Record<string, unknown>
export type OutboxDb = {
    collection(name: string): {
        insertOne(doc: Row): Promise<unknown>
        findOne(filter: Row): Promise<Row | null>
        find(filter: Row): { toArray(): Promise<Row[]> }
        updateOne(filter: Row, update: Row): Promise<unknown>
    }
}
export type Attempt = (idempotencyKey: string) => Promise<{ ok: boolean; reason?: string }>
/** sent: it left now. already: it left before. held: another sender has it. refused: not accepted,
 *  try again. unknown: maybe accepted, try again under the same key. unsure: never again. */
export type Delivery = 'sent' | 'already' | 'held' | 'refused' | 'unknown' | 'unsure'

const duplicate = (error: unknown) => Boolean(error && typeof error === 'object' && 'code' in error && error.code === 11000)

/** Writes the letter down once. Safe to call again with the same key. */
export async function queueLetter(db: OutboxDb, key: string, letter: SaleMail | null, at: Date): Promise<void> {
    try {
        await db.collection(MAIL_OUTBOX).insertOne({ _id: key, state: 'pending', attempts: 0, createdAt: at, ...(letter ? { letter } : {}) })
    } catch (error) {
        if (!duplicate(error)) throw error
    }
}

export async function deliver(db: OutboxDb, key: string, send: Attempt, at: Date): Promise<Delivery> {
    const rows = db.collection(MAIL_OUTBOX)
    await queueLetter(db, key, null, at)
    const row = await rows.findOne({ _id: key })
    if (!row) return 'held'
    if (row.state === 'sent') return 'already'
    if (row.state === 'unsure') return 'unsure'
    const claimedAt = row.claimedAt instanceof Date ? row.claimedAt.getTime() : 0
    if (row.state === 'sending' && at.getTime() - claimedAt < MAIL_LEASE_MS) return 'held'
    const attempts = Number(row.attempts ?? 0)
    // `firstAt` stands only while some attempt may have been accepted.
    const firstAt = row.firstAt instanceof Date ? row.firstAt : null
    const asRead = { _id: key, state: row.state, attempts }
    if (firstAt && at.getTime() - firstAt.getTime() >= PROVIDER_WINDOW_MS) {
        await rows.updateOne(asRead, { $set: { state: 'unsure', unsureAt: at } })
        return 'unsure'
    }
    const took = await rows.updateOne(asRead, {
        $set: { state: 'sending', claimedAt: at, attempts: attempts + 1, firstAt: firstAt ?? at },
    }) as { matchedCount?: number }
    if (took.matchedCount !== 1) return 'held'
    let result: { ok: boolean; reason?: string }
    try {
        result = await send(key)
    } catch {
        result = { ok: false, reason: 'error' }
    }
    const mine = { _id: key, state: 'sending', claimedAt: at }
    if (result.ok) {
        await rows.updateOne(mine, { $set: { state: 'sent', sentAt: at }, $unset: { letter: '' } })
        return 'sent'
    }
    // Only a lost answer leaves doubt. A refusal, or mail switched off, means nothing was taken.
    const lost = result.reason === 'error'
    await rows.updateOne(mine, lost || firstAt
        ? { $set: { state: 'pending' } }
        : { $set: { state: 'pending' }, $unset: { firstAt: '' } })
    return lost ? 'unknown' : 'refused'
}

/** Carries out every stored letter that has not left. Run by the daily job. */
export async function drainOutbox(db: OutboxDb, send: SendSaleMail, at: Date): Promise<{ sent: number; unsure: number }> {
    const waiting = await db.collection(MAIL_OUTBOX).find({ state: { $in: ['pending', 'sending'] } }).toArray()
    let sent = 0
    for (const row of waiting) {
        const letter = row.letter as SaleMail | undefined
        if (!letter) continue
        const key = String(row._id)
        if (await deliver(db, key, (idempotencyKey) => send(letter, idempotencyKey), at) === 'sent') sent += 1
    }
    const unsure = await db.collection(MAIL_OUTBOX).find({ state: 'unsure' }).toArray()
    return { sent, unsure: unsure.length }
}
