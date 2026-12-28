/** A measurement ID alone is not permission to collect analytics. */
export function optionalAnalyticsId(production: boolean, enabled: unknown, id: unknown): string | null {
    return production && enabled === 'true' && typeof id === 'string' && /^G-[A-Z0-9]+$/.test(id) ? id : null;
}
