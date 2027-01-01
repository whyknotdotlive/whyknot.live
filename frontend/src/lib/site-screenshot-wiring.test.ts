/**
 * Guards GOAL-03 wiring: the site profile must show the site's screenshot.
 *
 * `FlatSite.screenshot` (store-backed sites only, from the scan row's
 * og:image) is wired on the launch page (`launches/[slug].astro` passes
 * `desktopSrc={site?.screenshot ?? undefined}`) but the site profile itself
 * rendered `<ScreenshotViewer>` with no sources, so every profile fell back
 * to the monogram placeholder. This guard reads the real page source
 * (comments stripped) and asserts the sites page passes its screenshot
 * through, and that the viewer's no-source placeholder branch still exists
 * so a site without a screenshot keeps an honest placeholder.
 */
import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

const withoutComments = (source: string) =>
    source
        .replace(/\/\*[\s\S]*?\*\//g, '')
        .replace(/^\s*\/\/.*$/gm, '')
        .replace(/<!--[\s\S]*?-->/g, '')

/** True when the first `tag` in the source passes `site.screenshot` as the `prop` attribute. */
function passesScreenshot(source: string, tag: RegExp, prop: string): boolean {
    const found = source.match(tag)?.[0] ?? ''
    return new RegExp(`\\b${prop}=\\{\\s*site\\.screenshot\\b`).test(found)
}

const pageSource = withoutComments(
    readFileSync(new URL('../pages/sites/[slug].astro', import.meta.url), 'utf8'),
)
const viewerSource = withoutComments(
    readFileSync(new URL('../components/ScreenshotViewer.astro', import.meta.url), 'utf8'),
)
const heroSource = withoutComments(
    readFileSync(new URL('../components/SiteHero.astro', import.meta.url), 'utf8'),
)

const VIEWER_TAG = /<ScreenshotViewer\b[^>]*>/
const IMG_TAG = /<img\b[^>]*>/

describe('the site profile screenshot wiring', () => {
    // The profile's top moved into SiteHero, which draws the picture itself; the page hands it the site.
    it('passes the site screenshot through SiteHero as the picture source', () => {
        assert.match(pageSource, /<SiteHero\b[^>]*\bsite=\{site\}/, 'sites/[slug] must hand the whole site to SiteHero')
        assert.ok(
            passesScreenshot(heroSource, IMG_TAG, 'src'),
            'SiteHero must draw the picture with src={site.screenshot …} (twin of launches/[slug])',
        )
    })

    it('negative control: a page source without desktopSrc fails the same extraction', () => {
        const fixture = '<ScreenshotViewer name={site.name} accent={site.accent} />'
        assert.strictEqual(passesScreenshot(fixture, VIEWER_TAG, 'desktopSrc'), false, 'a bare ScreenshotViewer must not count as wired')
    })

    it('negative control: a picture with a fixed or fallback-only source fails the same extraction', () => {
        assert.strictEqual(
            passesScreenshot('<img src="/images/og-image.png" alt="" />', IMG_TAG, 'src'),
            false,
            'a picture that ignores site.screenshot must not count as wired',
        )
    })

    it('negative control: similarly-named props do not count as the screenshot wiring', () => {
        assert.strictEqual(
            passesScreenshot('<ScreenshotViewer desktopSrc={site.screenshotXYZ ?? undefined} />', VIEWER_TAG, 'desktopSrc'),
            false,
            'site.screenshotXYZ is a different prop and must not pass',
        )
        assert.strictEqual(
            passesScreenshot('<ScreenshotViewer desktopSrc={site.screenshots[0]} />', VIEWER_TAG, 'desktopSrc'),
            false,
            'site.screenshots[0] is a different prop and must not pass',
        )
        assert.strictEqual(
            passesScreenshot('<ScreenshotViewer desktopSrc={other.screenshot ?? undefined} />', VIEWER_TAG, 'desktopSrc'),
            false,
            'another object\u2019s screenshot must not pass',
        )
        assert.strictEqual(
            passesScreenshot('<img src={site.screenshotXYZ ?? undefined} />', IMG_TAG, 'src'),
            false,
            'site.screenshotXYZ in a picture is a different prop and must not pass',
        )
    })

    // The viewer's no-source branch is now a placeholder frame; the profile top has its own placeholder.
    it('keeps the honest placeholder for sites with no screenshot', () => {
        assert.match(viewerSource, /desktopSrc \|\| mobileSrc/, 'the viewer must branch on having a source')
        assert.match(viewerSource, /is-placeholder/, 'the no-source branch must render the placeholder frame')
        assert.match(heroSource, /class="site-shot is-placeholder"/, 'SiteHero must render the placeholder when there is no screenshot')
    })
})
