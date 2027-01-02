/** A kind of site as people read it: "developer-tools" becomes "Developer tools". */
export function categoryLabel(value: string | null | undefined): string {
    const words = (value ?? '').trim().replace(/[-_]+/g, ' ')
    return words ? words[0].toUpperCase() + words.slice(1) : ''
}
