import { afterEach, beforeEach, describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { Window } from 'happy-dom'
import { LIVE_EVENT, bringUpToDate, saying, setTexts } from './live'

const PAGE = '<main data-live-from="/launches/"><ol data-live="week"><li><b data-fill="name">Old</b><img data-fill-attr="src:picture" src="/file.jpg"></li></ol></main><p data-fill="text.home.lede">Built</p>'
const names = ['document', 'DOMParser', 'CustomEvent', 'CSS'] as const
let kept: Array<[string, PropertyDescriptor | undefined]>

beforeEach(() => {
    const window = new Window()
    window.document.body.innerHTML = PAGE
    kept = names.map((name) => [name, Object.getOwnPropertyDescriptor(globalThis, name)])
    for (const name of names) Object.defineProperty(globalThis, name, { value: window[name as keyof Window], configurable: true, writable: true })
})
afterEach(() => {
    for (const [name, had] of kept) {
        if (had) Object.defineProperty(globalThis, name, had)
        else delete (globalThis as Record<string, unknown>)[name]
    }
})

const server = (html: string, status = 200) => (async (url: string) => url.endsWith('/texts.json')
    ? new Response(JSON.stringify({ 'home.lede': 'Published' }))
    : new Response(html, { status })) as unknown as typeof fetch

describe('bringUpToDate', () => {
    it('swaps a part that says something new and tells the page', async () => {
        let told = 0
        document.addEventListener(LIVE_EVENT, () => { told += 1 })
        await bringUpToDate('https://api.example/', server(PAGE.replace('Old', 'New')))
        assert.equal(document.querySelector('[data-fill=name]')?.textContent, 'New')
        assert.equal(document.querySelector('p')?.textContent, 'Published')
        assert.equal(told, 1)
    })
    it('leaves a page alone when only the picture’s address differs', async () => {
        const before = document.querySelector('[data-live]')
        await bringUpToDate('https://api.example', server(PAGE.replace('/file.jpg', 'https://api.example/p')))
        assert.equal(document.querySelector('[data-live]'), before)
    })
    it('says so when the page was taken down, and keeps the built page when nobody answers', async () => {
        await bringUpToDate('https://api.example', (async () => { throw new Error('offline') }) as unknown as typeof fetch)
        assert.equal(document.querySelector('[data-fill=name]')?.textContent, 'Old')
        await bringUpToDate('https://api.example', server('', 410))
        assert.match(document.querySelector('main')?.textContent ?? '', /taken down/)
    })
    it('asks nobody without an address', async () => {
        await bringUpToDate('', (() => { throw new Error('asked') }) as unknown as typeof fetch)
    })
    it('compares words, not spacing', () => {
        const part = document.querySelector('[data-live]')!
        const was = saying(part)
        part.querySelector('b')!.textContent = '  Old '
        assert.equal(saying(part), was)
        setTexts(document, { 'home.lede': '' })
        assert.equal(document.querySelector('p')?.textContent, 'Built')
    })
})
