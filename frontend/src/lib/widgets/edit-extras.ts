/** The maker's side of a launch: pictures before it is read, and news, a new launch and the live counter after. */
import { getApiBaseUrl } from '../api-base'
import { ask, sayTrouble, type Answer } from '../ask'
import { saveMakerSession } from '../maker-session'

export const PICTURE_WIDTH = 1280
const PICTURES_MAX = 4
/** A little under what the server takes, written as text. */
const TEXT_MAX = 800_000

/** Any picture the browser can read, made smaller here, as JPEG text without its heading. */
async function asJpeg(file: File): Promise<string | null> {
    const bitmap = await createImageBitmap(file).catch(() => null)
    if (!bitmap) return null
    const scale = Math.min(1, PICTURE_WIDTH / bitmap.width)
    const sheet = document.createElement('canvas')
    sheet.width = Math.max(1, Math.round(bitmap.width * scale))
    sheet.height = Math.max(1, Math.round(bitmap.height * scale))
    const pen = sheet.getContext('2d')
    if (!pen) return null
    pen.fillStyle = 'white'
    pen.fillRect(0, 0, sheet.width, sheet.height)
    pen.drawImage(bitmap, 0, 0, sheet.width, sheet.height)
    for (const quality of [0.86, 0.72, 0.55]) {
        const text = sheet.toDataURL('image/jpeg', quality).split(',')[1] ?? ''
        if (text && text.length <= TEXT_MAX) return text
    }
    return null
}

/** `back`: a person asked for a change, so nothing returns to them before Save is pressed. */
export async function bootPictures(box: HTMLElement, slug: string, token: string, back = false): Promise<void> {
    const then = back ? ' Press Save changes to send it back to us.' : ''
    const path = `/api/submissions/${encodeURIComponent(slug)}/pictures`
    const list = box.querySelector('ul')!
    const input = box.querySelector<HTMLInputElement>('input[type=file]')!
    const told = box.querySelector('[data-pictures-say]')!
    const count = () => { input.disabled = list.children.length >= PICTURES_MAX }
    const add = (id: string, jpeg: string) => {
        const item = document.createElement('li')
        const picture = new Image()
        picture.alt = `Your picture ${list.children.length + 1}`
        picture.src = `data:image/jpeg;base64,${jpeg}`
        const out = document.createElement('button')
        out.type = 'button'
        out.className = 'btn btn-ghost btn-sm'
        out.textContent = 'Take out'
        out.addEventListener('click', async () => {
            out.disabled = true
            const answer = await ask(`${path}/${id}`, { method: 'DELETE', token })
            out.disabled = false
            if (answer.kind !== 'ok') { told.textContent = sayTrouble(answer, 'The picture is still there.'); return }
            item.remove()
            told.textContent = `Taken out.${then}`
            count()
            input.focus()
        })
        item.append(picture, out)
        list.append(item)
        count()
    }
    const held = await ask<{ pictures: Array<{ id: string; jpeg: string }> }>(path, { token, timeoutMs: 30_000 })
    if (held.kind === 'ok') held.data.pictures.forEach((one) => add(one.id, one.jpeg))
    else told.textContent = sayTrouble(held, 'Your pictures are safe; open this page again to see them.')
    input.addEventListener('change', async () => {
        const files = [...input.files ?? []].slice(0, PICTURES_MAX - list.children.length)
        input.value = ''
        for (const file of files) {
            told.textContent = 'One moment.'
            const jpeg = await asJpeg(file)
            if (!jpeg) { told.textContent = `${file.name} cannot be read as a picture. Try a PNG or JPEG.`; return }
            const answer = await ask<{ id: string }>(path, { method: 'POST', body: { jpeg }, token, timeoutMs: 30_000 })
            if (answer.kind !== 'ok') {
                told.textContent = answer.kind === 'refused' && answer.error === 'enough' ? 'Four is the most.' : sayTrouble(answer, 'That picture was not added. Choose it once more.')
                return
            }
            add(answer.data.id, jpeg)
            told.textContent = `Added.${then}`
        }
    })
}

const NEWS_NO: Record<string, string> = { one_a_day: 'One piece of news a day. Come back tomorrow.', not_your_launch: 'Sign in as the maker of this launch to write news.', unauthorized: 'Sign in to write news.', invalid_body: 'Write at least two letters.' }
export function againTrouble(answer: Answer<unknown>): string {
    if (answer.kind !== 'refused') return sayTrouble(answer, 'Your words are still here.')
    return ({
        too_soon: 'It is too soon. A site can launch again sixty days after its voting closed.',
        already_sent: 'A new launch of this site is already on its way.',
        say_what_changed: 'Say in 20 to 300 letters what changed.',
    } as Record<string, string>)[answer.error] ?? sayTrouble(answer, 'Your words are still here.')
}

export function counterSnippet(apiBase: string, siteBase: string, slug: string, name: string, theme: string): string {
    const safe = name.replace(/[&<>"]/g, (sign) => `&#${sign.charCodeAt(0)};`)
    const at = encodeURIComponent(slug)
    return `<a href="${siteBase}/launches/${at}/"><img src="${apiBase}/api/launches/${at}/live.svg${theme === 'dark' ? '?theme=dark' : ''}" width="260" height="56" alt="${safe} on WhyKnot"></a>`
}

export function bootAfter(box: HTMLElement, launch: { slug: string; name: string }, token: string): void {
    const form = (name: string) => box.querySelector<HTMLFormElement>(`[data-${name}-form]`)!
    const wire = (name: string, send: (words: string) => Promise<Answer<unknown>>, done: string, trouble: (answer: Answer<unknown>) => string) => {
        const at = form(name)
        const words = at.querySelector('textarea')!
        const told = at.querySelector('[role=status]')!
        const button = at.querySelector('button')!
        at.addEventListener('submit', async (event) => {
            event.preventDefault()
            button.disabled = true
            const answer = await send(words.value.trim())
            button.disabled = false
            if (answer.kind === 'ok') words.value = ''
            told.textContent = answer.kind === 'ok' ? done : trouble(answer)
        })
    }
    const slug = encodeURIComponent(launch.slug)
    wire('news', (body) => ask(`/api/launches/${slug}/comments`, { method: 'POST', body: { body, news: true }, token }), 'It stands on your launch now.',
        (answer) => (answer.kind === 'refused' ? NEWS_NO[answer.error] : undefined) ?? sayTrouble(answer, 'Your words are still here.'))
    wire('again', async (changed) => {
        const answer = await ask<{ slug: string; editToken?: string }>(`/api/submissions/${slug}/again`, { method: 'POST', body: { changed }, token })
        // This browser can open and change the new launch, also without an account.
        if (answer.kind === 'ok' && answer.data.editToken) saveMakerSession(answer.data.slug, answer.data.editToken)
        return answer
    }, 'Sent. A person reads it first, and it waits on your page.', againTrouble)

    const code = box.querySelector('[data-counter-code]')!
    const picture = box.querySelector<HTMLImageElement>('[data-counter-picture]')!
    const show = (theme: string) => {
        code.textContent = counterSnippet(getApiBaseUrl(), location.origin, launch.slug, launch.name, theme)
        picture.src = `${getApiBaseUrl()}/api/launches/${slug}/live.svg?theme=${theme}`
        for (const choice of box.querySelectorAll<HTMLButtonElement>('[data-counter-theme]')) choice.setAttribute('aria-pressed', String(choice.dataset.counterTheme === theme))
    }
    for (const choice of box.querySelectorAll<HTMLButtonElement>('[data-counter-theme]')) choice.addEventListener('click', () => show(choice.dataset.counterTheme!))
    show('light')
    box.querySelector('[data-counter-copy]')!.addEventListener('click', () => void navigator.clipboard.writeText(code.textContent ?? '')
        .then(() => { box.querySelector('[data-counter-say]')!.textContent = 'Copied.' }, () => { box.querySelector('[data-counter-say]')!.textContent = 'Select the code and copy it by hand.' }))
}
