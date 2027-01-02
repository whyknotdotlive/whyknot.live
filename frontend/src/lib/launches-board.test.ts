/**
 * The launch boards read as ranked rows (Jay's pick, 5 Dec 2026). Every board
 * (today, week, month, rising) renders one LaunchRow per launch, never a tile grid. l37 turned
 * the today board into the ranked list; these read the page sources so the other three cannot
 * lag behind and quietly go back to tiles.
 *
 * Only the boards that compute a real order print a rank numeral. Today ranks by backing
 * velocity and Rising by decayed velocity, so their number is a rank. Week and Month sort
 * newest-first, which is date order, so they pass no rank at all - the row's accessible name
 * would otherwise tell a screen-reader user that the newest launch is "Rank 1" of a ranking
 * nobody computed (review F1, 5 Dec 2026). SCR-25 (re-score round 2) exception: the week
 * board numbers its newest-first positions, labelled Position in the row — a true
 * statement about a date-ordered list, with the board family's numeral restored.
 *
 * Every assertion runs over source with its comments stripped: the first version matched raw
 * text, so a comment could satisfy it and `rank={0}` passed `rank={` (review F3).
 *
 * The row's own shape (8px radius, mono rank, no card class) is guarded in
 * scripts/launch-row-guards.test.ts, against the one component all boards use.
 */
import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { readSource, stripAstroComments } from './guard-helpers'

const markup = (rel: string) => stripAstroComments(readSource(import.meta.url, rel))

/** Every class token in the markup, from class= or className=, in either quote style. */
function classTokens(source: string): string[] {
    const tokens: string[] = []
    for (const found of source.matchAll(/\bclass(?:Name)?\s*=\s*(?:\{?\s*)?(["'`])([^"'`]*)\1/g)) {
        tokens.push(...found[2].split(/\s+/).filter(Boolean))
    }
    return tokens
}

const boards = ['index', 'week', 'month', 'rising'] as const
type BoardName = (typeof boards)[number]

// The index and the week page both render WeekBoard, which hands its ranked rows to WeekRows; Rising hands them over itself.
const rankedBoards: Partial<Record<BoardName, { call: RegExp; rank: RegExp }>> = {
    index: { call: /<LaunchRow launch=\{row\.launch\} /, rank: /rank=\{row\.rank\} / },
    rising: { call: /<LaunchRow launch=\{row\.launch\} /, rank: /rank=\{row\.rank\} / },
    week: { call: /<LaunchRow launch=\{row\.launch\} /, rank: /rank=\{row\.rank\} / },
}

// Where each board's row markup lives. The index and week pages no longer hold their own rows.
const rowSource = (board: BoardName): string =>
    board !== 'month' ? '../components/WeekRows.astro' : `../pages/launches/${board}.astro`

const datedBoards = ['month'] as const

const rendersLaunchRowsNotGrid = (source: string): boolean => {
    const clean = stripAstroComments(source)
    return (
        /import LaunchRow from/.test(clean) &&
        /<ol class="launch-rows(?: stagger)?"/.test(clean) &&
        !/<LaunchCard/.test(clean) &&
        !classTokens(clean).includes('card-grid')
    )
}

const passesOwnRankContract = (source: string, board: BoardName): boolean => {
    const clean = stripAstroComments(source)
    const ranked = rankedBoards[board]
    if (ranked) {
        return ranked.call.test(clean) && ranked.rank.test(clean)
    }
    // Month passes a picture prop too, so allow any props before the closing slash.
    return /<LaunchRow launch=\{launch\} [^>]*\/>/.test(clean) && !/rank=\{/.test(clean)
}

const sortsNewestFirst = (source: string): boolean =>
    /b\.publishedAt\.valueOf\(\) - a\.publishedAt\.valueOf\(\)/.test(stripAstroComments(source))

// The week header now lives in WeekBoard: a fixed "This week" heading and a live range line.
const hasGuardedWeeklyHeader = (source: string): boolean => {
    const clean = stripAstroComments(source)
    return (
        /const range = formatDayRange\(monday, /.test(clean) &&
        /<h1>This week<\/h1>/.test(clean) &&
        /data-fill="range"/.test(clean) &&
        !/<SectionHeader[^>]*description=\{description\}/.test(clean) &&
        !/Every launch in the week of/i.test(clean)
    )
}

describe('every launch board', () => {
    for (const board of boards) {
        it(`${board} renders launch rows, not a tile grid`, () => {
            assert.strictEqual(rendersLaunchRowsNotGrid(markup(rowSource(board))), true)
        })

        it(`${board} passes the rank its own order computes, and no other`, () => {
            assert.strictEqual(passesOwnRankContract(markup(rowSource(board)), board), true)
        })
    }

    // The week board is ranked by votes now, not by date. Its ranking is computed in WeekBoard.
    it('week is ranked by votes, not by date', () => {
        assert.strictEqual(/rankedBoard\(boardRows\('week'/.test(markup('../components/WeekBoard.astro')), true)
    })

    it('rising numbers the order it computed and hands it to the shared rows', () => {
        const page = markup('../pages/launches/rising.astro')
        assert.match(page, /boardRows\('rising', launches\)/)
        assert.match(page, /board\.map\(\(launch, index\) => \(\{ launch, rank: index \+ 1 \}\)\)/)
        assert.match(page, /<WeekRows board=\{places\}/)
    })

    it('negative control: a card-grid or <LaunchCard> fails the launch-rows guard', () => {
        assert.strictEqual(
            rendersLaunchRowsNotGrid('import LaunchRow from "x"; <ol class="launch-rows card-grid"></ol>'),
            false,
        )
        assert.strictEqual(
            rendersLaunchRowsNotGrid('import LaunchRow from "x"; <ol class="launch-rows"><LaunchCard /></ol>'),
            false,
        )
    })

    it('negative control: passing rank={index + 1} on month board fails the rank contract guard', () => {
        assert.strictEqual(
            passesOwnRankContract('<LaunchRow launch={launch} rank={index + 1} />', 'month'),
            false,
        )
    })

    for (const board of datedBoards) {
        it(`${board} is date order, newest first`, () => {
            assert.strictEqual(sortsNewestFirst(markup(`../pages/launches/${board}.astro`)), true)
        })
    }
})

describe('the weekly header', () => {
    // The header moved into WeekBoard. The old ISO-week eyebrow is no longer in the source, so it is not checked.
    it('carries the guarded range line and drops the repeated description', () => {
        assert.strictEqual(hasGuardedWeeklyHeader(markup('../components/WeekBoard.astro')), true)
    })

    it('negative control: rendering description={description} or repeating the range fails the weekly header guard', () => {
        const week = markup('../components/WeekBoard.astro')
        assert.strictEqual(
            hasGuardedWeeklyHeader(`${week}\n<SectionHeader description={description} />`),
            false,
        )
        assert.strictEqual(
            hasGuardedWeeklyHeader(`${week}\n<p>Every launch in the week of 2026</p>`),
            false,
        )
    })
})
