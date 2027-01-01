/** Poster letters: words on lines, and the longest line decides how large they can be. */
export function posterLines(name: string, most = 3): string[] {
    const words = name.trim().split(/\s+/).filter(Boolean)
    if (words.length === 0) return ['']
    const total = words.join(' ').length
    const room = Math.max(Math.ceil(total / most), ...words.map((word) => word.length), 6)
    const lines: string[] = []
    for (const word of words) {
        const last = lines.at(-1)
        if (last !== undefined && `${last} ${word}`.length <= room) lines[lines.length - 1] = `${last} ${word}`
        else lines.push(word)
    }
    return lines
}

/** Letters in the longest line, for the size in the style sheet. */
export const posterLength = (lines: readonly string[]) => Math.max(4, ...lines.map((line) => line.length))
