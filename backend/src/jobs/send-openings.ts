/** Mails to people who wait for a launch, every ten minutes. Each mail has its own key in the database, so two servers cannot send it twice. */
import { apiLogger } from '../utils/logger'
import { sendOpenings, sendWaitingQuestions, type NoticeDb } from '../utils/notices'

const EVERY_MS = 10 * 60_000

export function startOpenings(db: () => NoticeDb, secret: string): () => void {
    let running = false
    const run = async () => {
        if (running) return
        running = true
        try {
            const { sent, left } = await sendOpenings(db(), { now: new Date(), secret })
            const questions = await sendWaitingQuestions(db(), { now: new Date(), secret })
            if (sent || left || questions) apiLogger.info('Waiting mails', { sent, left, questions })
        } catch (error) {
            apiLogger.error('Opening mails failed', { error: error instanceof Error ? error.message : 'Unknown error' })
        } finally {
            running = false
        }
    }
    void run()
    const timer = setInterval(() => void run(), EVERY_MS)
    timer.unref()
    return () => clearInterval(timer)
}
