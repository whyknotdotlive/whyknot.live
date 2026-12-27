import { afterEach, describe, test } from 'node:test'
import assert from 'node:assert/strict'
import payments from '../routes/payments'
import { SELLER } from '../utils/seller'
import { saleWords } from '../utils/sale-words'

const ENV_NAMES = [
    'CHECKOUT_OPEN',
    'RAZORPAY_KEY_ID',
    'RAZORPAY_KEY_SECRET',
    'RAZORPAY_PLAN_PRO_ID',
    'RAZORPAY_PLAN_TEAM_ID',
] as const

const savedEnv = new Map(ENV_NAMES.map((name) => [name, process.env[name]]))
const savedSeller = { ...SELLER }

afterEach(() => {
    for (const name of ENV_NAMES) {
        const value = savedEnv.get(name)
        if (value === undefined) delete process.env[name]
        else process.env[name] = value
    }
    Object.assign(SELLER, savedSeller)
})

function openCheckoutWithoutPaymentProvider() {
    process.env.CHECKOUT_OPEN = 'true'
    for (const field of Object.keys(SELLER) as Array<keyof typeof SELLER>) {
        SELLER[field] = 'Test value'
    }
    // The unmodified route stops at configuration instead of contacting a provider or database.
    for (const name of ENV_NAMES) {
        if (name.startsWith('RAZORPAY_')) delete process.env[name]
    }
}

describe('plans without their own delivered product are not for sale', () => {
    for (const plan of ['pro', 'team'] as const) {
        test(`an open checkout refuses a ${plan} subscription before creating anything`, async () => {
            openCheckoutWithoutPaymentProvider()
            const response = await payments.request('/payments/create-subscription', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                    email: 'buyer@example.com',
                    plan,
                    agreed: saleWords(plan).boxes,
                }),
            })

            assert.equal(response.status, 400)
            assert.deepEqual(await response.json(), {
                error: 'plan_not_for_sale',
                message: 'This plan is not for sale.',
            })
        })
    }
})
