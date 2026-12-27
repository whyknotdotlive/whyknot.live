/**
 * The version that was live before acknowledged a captured payment whose message carried no email,
 * and granted nothing. The payment company never sends it again, and a redelivery is deduped by the
 * row that version wrote. After going back and forward again, this settles those payments from our
 * own order rows and a live read of the payment. Run at server start and by the daily job.
 */
import { razorpayBack } from '../routes/refunds'
import { mailPaid } from '../routes/payments'
import { applyEntitlementGrant, type EntitlementsCollection } from '../utils/entitlements'
import { apiLogger } from '../utils/logger'
import { sendSaleMail, type SendSaleMail } from '../utils/sale-mails'
import { markPaid, type SalesDb } from '../utils/sales'

type Row = Record<string, unknown>
type Live = { id?: string; status?: string; amount?: number | string; currency?: string; amount_refunded?: number | null; refund_status?: string | null; created_at?: number }

const ENDED = new Set(['cancelled', 'completed', 'expired', 'refunded'])

export async function reconcileOldPayments(
    db: SalesDb,
    deps: { fetchPayment?: (id: string) => Promise<Live | null>; send?: SendSaleMail } = {},
): Promise<number> {
    const fetchPayment = deps.fetchPayment ?? razorpayBack()?.fetchPayment as ((id: string) => Promise<Live | null>) | undefined
    if (!fetchPayment) return 0
    const events = db.collection('payment_events')
    // Only the old version writes no `state`.
    const old = await events.find({ state: { $exists: false }, type: { $in: ['payment.captured', 'order.paid', 'subscription.charged'] }, reconciledAt: { $exists: false } }).toArray()
    let settled = 0
    for (const event of old) {
        try {
            const payload = (event.raw as { payload?: { payment?: { entity?: Row }; subscription?: { entity?: Row } } } | undefined)?.payload
            const payment = payload?.payment?.entity
            const notes = (value: unknown) => (value as { notes?: { email?: unknown } } | undefined)?.notes?.email
            // With an email the old version did grant; only the others were dropped.
            if (payment?.email || notes(payment) || notes(payload?.subscription?.entity)) continue
            const paymentId = String(event.paymentId ?? payment?.id ?? '')
            const monthly = event.type === 'subscription.charged'
            const id = monthly ? { subscriptionId: String(event.subscriptionId ?? '') } : { orderId: String(event.orderId ?? '') }
            const store = monthly ? 'subscriptions' : 'payment_orders'
            const sale = await db.collection(store).findOne(id)
            if (!paymentId || !sale) continue
            const live = await fetchPayment(paymentId)
            if (!live || live.status !== 'captured' || Number(live.amount_refunded ?? 0) > 0 || live.refund_status) continue
            if (!monthly && (Number(live.amount) !== Number(sale.amount) || live.currency !== sale.currency)) {
                apiLogger.warn('old payment does not match its order; a person must look', { paymentId })
                continue
            }
            const paidAt = live.created_at ? new Date(live.created_at * 1000) : undefined
            if (!(monthly && ENDED.has(String(sale.status)))) {
                await applyEntitlementGrant(db.collection('entitlements') as unknown as EntitlementsCollection, {
                    email: String(sale.email),
                    tier: sale.plan === 'team' ? 'team' : sale.plan === 'pro' ? 'pro' : 'verified',
                    razorpayPaymentId: paymentId,
                    ...(monthly ? { razorpaySubscriptionId: id.subscriptionId, razorpayChargedAt: paidAt } : { razorpayOrderId: id.orderId }),
                })
            }
            if (paidAt) {
                await markPaid(db.collection(store), id as { orderId: string }, { paymentId, paidAt })
                if (!monthly) await db.collection(store).updateOne(id, { $set: { status: 'paid' } })
                await mailPaid(store, id as { orderId: string }, db, deps.send ?? sendSaleMail)
            }
            await events.updateOne({ key: event.key }, { $set: { reconciledAt: new Date() } })
            settled += 1
        } catch (error) {
            apiLogger.error('old payment not settled', { error: error instanceof Error ? error.message : 'Unknown' })
        }
    }
    return settled
}
