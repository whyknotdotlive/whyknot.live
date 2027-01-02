import { it } from 'node:test'
import assert from 'node:assert/strict'
import { placeName } from './place-name'

it('says what a found page is', () => {
    const pairs: Array<[string, string]> = [['/', 'Home'], ['/sites/pudding.cool/', 'Site in the library'], ['/launches/week/2027-W01/', 'Board'], ['/launches/pudding-cool', 'Launch'], ['/maker/asha/', 'Maker'], ['/pricing/', 'Page'], ['/launches/', 'Page']]
    for (const [url, name] of pairs) assert.equal(placeName(url), name, url)
})
