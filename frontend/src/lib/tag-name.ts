/** A long address on a name tag breaks after a dot, never inside a word, and is set smaller when one part alone is too wide. */
export const tagParts = (name: string): string[] => name.split(/(?<=\.)/)
export const isLongTag = (name: string): boolean => tagParts(name).some((part) => part.length > 14)

export function writeTagName(target: HTMLElement, name: string): void {
    target.replaceChildren(...tagParts(name).flatMap((part, i) => (i ? [document.createElement('wbr'), part] : [part])))
    target.toggleAttribute('data-long', isLongTag(name))
}
