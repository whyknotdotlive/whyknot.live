/** The address of a report or of a waiting launch opens it, so its code never leaves in any count. */
export function safePath(text: string): string {
    return text
        .replace(/\/screener\/report\/[^\s"'?#):]+\/?/g, '/screener/report/')
        .replace(/([?&](?:id|slug)=)[^&#\s"'):]+/g, '$1')
}
