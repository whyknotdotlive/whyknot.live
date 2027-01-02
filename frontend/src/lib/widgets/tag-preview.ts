/** The maker's own tag, filled in while they type. Text only, never markup. */
import { hostOf } from '../hang'

/** The host of what has been typed so far; people leave out "https://". */
export function typedHost(value: string): string {
    const text = value.trim()
    if (!text) return ''
    const host = hostOf(/^https?:\/\//i.test(text) ? text : `https://${text}`)
    return host.includes('.') ? host : ''
}

export function bootTagPreview(root: ParentNode = document): void {
    const tag = root.querySelector('[data-tag-preview]')
    if (!tag) return
    const follow = (field: string, slot: string, read: (value: string) => string) => {
        const input = root.querySelector<HTMLInputElement>(field)
        const target = tag.querySelector(slot)
        if (!input || !target) return
        const resting = target.textContent ?? ''
        const show = () => { target.textContent = read(input.value) || resting }
        input.addEventListener('input', show)
        show()
    }
    follow('#submit-url', '[data-tag-host]', typedHost)
    follow('#submit-name, #edit-name', '[data-tag-name]', (value) => value.trim())
    follow('#submit-tagline, #edit-tagline', '[data-tag-line]', (value) => value.trim())
}
