import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import {
    cpSync,
    mkdtempSync,
    readdirSync,
    readFileSync,
    rmSync,
    symlinkSync,
    writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

const frontendRoot = fileURLToPath(new URL('../..', import.meta.url))

function makeOpenCheckoutCopy(destination: string) {
    for (const entry of readdirSync(frontendRoot, { withFileTypes: true })) {
        if (['node_modules', 'dist', '.astro', '.git'].includes(entry.name)) continue
        if (entry.name.startsWith('.env')) continue
        cpSync(join(frontendRoot, entry.name), join(destination, entry.name), { recursive: true })
    }
    symlinkSync(join(frontendRoot, 'node_modules'), join(destination, 'node_modules'), 'dir')

    const sellerPath = join(destination, 'src/data/seller.json')
    const seller = JSON.parse(readFileSync(sellerPath, 'utf8')) as Record<string, string | null>
    for (const field of Object.keys(seller)) seller[field] = 'Test value'
    writeFileSync(sellerPath, `${JSON.stringify(seller, null, 2)}\n`)

    // The second lock in lib/checkout.ts is opened in this throwaway copy only.
    const checkoutPath = join(destination, 'src/lib/checkout.ts')
    const checkout = readFileSync(checkoutPath, 'utf8')
    assert.match(checkout, /PAID_OFFERS_PUBLISHED = false/, 'the real switch stays shut')
    writeFileSync(checkoutPath, checkout.replace('PAID_OFFERS_PUBLISHED = false', 'PAID_OFFERS_PUBLISHED = true'))
}

describe('the rendered open pricing page', () => {
    it('sells Claim without unsupported promises or Pro and Team checkout buttons', { timeout: 600_000 }, () => {
        const directory = mkdtempSync(join(tmpdir(), 'whyknot-pricing-open-'))
        try {
            makeOpenCheckoutCopy(directory)
            const build = spawnSync('bun', ['run', 'build'], {
                cwd: directory,
                env: { ...process.env, PUBLIC_CHECKOUT_OPEN: 'true' },
                encoding: 'utf8',
            })
            assert.equal(build.status, 0, build.stderr || build.stdout)

            const page = readFileSync(join(directory, 'dist/pricing/index.html'), 'utf8')

            // Prove this is the open branch, not a closed page passing absence-only assertions.
            assert.match(page, /data-plan="verified"/)
            assert.doesNotMatch(page, /data-plan="(?:pro|team)"/)
            assert.doesNotMatch(page, />Start (?:Pro|Team)</)

            for (const promise of [
                /maker analytics/i,
                /performance tracking/i,
                /priority review queue/i,
                /API access/i,
                /API \+ webhooks/i,
                /API metering/i,
                /5 seats/i,
                /audit reports \/ month/i,
                /unlimited within fair-use/i,
                /exports ship with every paid tier/i,
                /audit receipts history/i,
                /verification, analytics, distribution, and API access/i,
            ]) {
                assert.doesNotMatch(page, promise, `unsupported rendered promise: ${promise}`)
            }
        } finally {
            rmSync(directory, { recursive: true, force: true })
        }
    })
})
