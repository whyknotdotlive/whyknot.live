import { describe, it } from 'node:test'
import assert from 'node:assert'
import { readFileSync, readdirSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { CHECKOUT_OPEN_ENV, PLAN_CTA, checkoutNote, isCheckoutOpen, planCta, type PaidPlan } from './checkout'
import { sponsorSlotAvailabilityLabel } from './sponsor-availability'

// Claims the live site dropped on 23 Dec 2026 because nothing behind them was
// true. They must not come back with a merge.
const src = join(dirname(fileURLToPath(import.meta.url)), '..')
const BANNED = [
    /verified by (actual )?humans/i,
    /join thousands/i,
    /hand-?picked/i,
    /hand-curated/i,
    /every sunday|see you sunday|sunday roundup is still/i,
    /within 48 hours|48h SLA/i,
    /receipt sent by email|gst invoice|gst receipt/i,
    /scored on real performance/i,
    /one dispatch per week|weekly curated drops/i,
    /one-click unsubscribe in every email/i,
    /rechecked continuously|we keep checking automatically/i,
    /all legitimate requests are honou?red promptly/i,
    /label coverage 100%/i,
    /curated sites are in review/i,
    /audited, scored|entry is audited/i,
    /buys an ad slot/i,
    /Maya Chen|Rowan Bell|Samir Shah|northstar-studio|arcade-atlas/,
]

// A report gets a ticket at once and warns the grievance officer before 48 hours are up
// (backend/src/jobs/send-sale-mails.ts). Both pages stay hidden until that officer is named.
const ANSWERED = new Set(['pages/terms-of-service.astro', 'lib/widgets/cancel-page.ts'])

const files = (dir: string): string[] =>
    readdirSync(join(src, dir), { withFileTypes: true }).flatMap((e) =>
        e.isDirectory() ? files(join(dir, e.name)) : [join(dir, e.name)],
    )
const shipped = files('.').filter(
    (f) => /\.(astro|ts|json|md)$/.test(f) && !/\.test\.ts$/.test(f),
)

describe('claims the site may not make', () => {
    it('finds none in anything that ships', () => {
        const found = shipped.flatMap((f) => {
            const text = readFileSync(join(src, f), 'utf8').replace(/\/\*[\s\S]*?\*\/|<!--[\s\S]*?-->/g, '')
            return BANNED.filter((claim) => claim.test(text) && !(ANSWERED.has(f) && claim.source.startsWith('within 48'))).map((claim) => `${f}: ${claim}`)
        })
        assert.deepStrictEqual(found, [])
    })

    it('has something to read and a pattern that bites', () => {
        assert.ok(shipped.length > 100)
        assert.ok(BANNED.some((claim) => claim.test('Scored on real performance, verified by actual humans.')))
    })

    it('offers nothing for sale while checkout is closed', () => {
        // The one lever both money pages read (`isCheckoutOpen`, lib/checkout.ts):
        // closed unless the deploy says exactly true. While closed, no paid tier
        // offers its buy button, whatever the deploy variable says instead.
        const plans: PaidPlan[] = ['verified']
        const closedEnvs: (Record<string, unknown> | undefined)[] = [
            undefined,
            {},
            { [CHECKOUT_OPEN_ENV]: '' },
            { [CHECKOUT_OPEN_ENV]: 'false' },
            { [CHECKOUT_OPEN_ENV]: '0' },
            { [CHECKOUT_OPEN_ENV]: 'yes' },
        ]
        for (const env of closedEnvs) {
            assert.strictEqual(isCheckoutOpen(env), false, String(JSON.stringify(env) ?? 'unset'))
            for (const plan of plans) {
                const cta = planCta(plan, isCheckoutOpen(env))!
                assert.notStrictEqual(cta.kind, 'checkout', `${plan} on ${String(JSON.stringify(env) ?? 'unset')}`)
                assert.notStrictEqual(cta.label, PLAN_CTA[plan], `${plan} on ${String(JSON.stringify(env) ?? 'unset')}`)
                assert.ok(cta.kind === 'updates' && cta.href === '/newsletter/#subscribe')
            }
        }
        // The closed page explains instead of selling. The note was reworded, so this checks the new words.
        assert.match(checkoutNote(false) ?? '', /No plan or sponsored slot is on sale/)
        assert.strictEqual(checkoutNote(true), null)
        // The sponsor page's closed line claims nothing is open either.
        assert.match(sponsorSlotAvailabilityLabel({ checkoutOpen: false, summary: null }), /Bookings are closed/)
        for (const plan of ['pro', 'team'] as PaidPlan[]) assert.strictEqual(planCta(plan, true), null, plan)
        // The bite: when the deploy does open checkout, exactly these buy buttons render.
        for (const plan of plans)
            assert.deepStrictEqual(planCta(plan, true), { kind: 'checkout', plan, label: PLAN_CTA[plan], href: undefined })
    })
})

// Kept from main (22283e4, 526c5b6): the money pages render their closed version first,
// the live footer and About stay honest, and boards and profiles sell nothing.
describe('closed pages, live footer and About', () => {
    it('renders the closed pricing and sponsor pages first', () => {
        for (const page of ['pages/pricing/index.astro', 'pages/sponsor/index.astro'])
            assert.match(readFileSync(join(src, page), 'utf8'), /\{!checkoutOpen \? \(/, page)
    })

    it('keeps direct feedback and omits retired footer links and hiring claims', () => {
        const layout = readFileSync(join(src, 'layouts/Layout.astro'), 'utf8')
        assert.match(layout, /href="mailto:hello@whyknot\.live\?subject=Feedback"/)
        assert.doesNotMatch(layout, /href="\/(?:careers\/?|status\/?|rss\.xml)"/)
        assert.doesNotMatch(readFileSync(join(src, 'pages/about.astro'), 'utf8'), /View Openings|Join Our Team|we're hiring/i)
    })

    it('does not advertise a purchase on boards, maker profiles or newsletter issues', () => {
        for (const file of ['components/BoardRail.astro', 'components/BoostSlot.astro', 'pages/maker/[handle].astro', 'pages/newsletter/[slug].astro']) {
            const source = readFileSync(join(src, file), 'utf8')
            assert.doesNotMatch(source, /Book a slot|Sponsor (this maker|a slot|this board)|one paid placement a day/i, file)
        }
    })
})
