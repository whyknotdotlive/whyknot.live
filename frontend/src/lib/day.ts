/** A day as people read it: 2 January 2027. Days are counted in UTC, like the weeks. */
const DAY = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' })

export function longDay(value: Date | string): string {
    const date = value instanceof Date ? value : new Date(value)
    return Number.isNaN(date.valueOf()) ? '' : DAY.format(date)
}
