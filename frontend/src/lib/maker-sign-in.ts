/**
 * /account/signin — ask for a link, then trade the link for a sign-in.
 * Every outcome is read from the API answer, so the page never says "signed in" or "sent" on
 * its own word.
 */
import { canStoreMakerSignIn, saveMakerSignIn, type MakerSignIn, type SessionStorage } from './maker-session';

export interface SignInCopy {
    title: string;
    body: string;
}

export type LinkState = 'sent' | 'not_sent' | 'invalid' | 'wait' | 'failed';

export const LINK_COPY: Record<LinkState, SignInCopy> = {
    sent: {
        title: 'Look in your mail',
        body: 'The link works once, for 15 minutes. No mail after two minutes? Look in spam, or send it again.',
    },
    not_sent: { title: 'The email did not leave', body: 'Sign-in mail is not going out right now. Try again later.' },
    invalid: { title: 'That is not an email address', body: 'It needs a name, an @ and a domain, like asha@example.com.' },
    wait: { title: 'Wait a little', body: 'Only a few links can be sent. Try again later.' },
    failed: { title: 'Nothing was sent', body: 'We are not answering right now. Your address is still in the field.' },
};

/** The link may already be spent by the time a server error comes back, so no promise either way. */
export const VERIFY_FAILED_COPY: SignInCopy = {
    title: 'We could not sign you in just now',
    body: 'Try again. If the link is refused, ask for a new one.',
};

export interface SignInDeps {
    apiBase: string;
    fetchImpl?: typeof fetch;
}

async function post(path: string, payload: unknown, deps: SignInDeps) {
    const res = await (deps.fetchImpl ?? fetch)(`${deps.apiBase.replace(/\/+$/, '')}${path}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
    });
    const data = (await res.json().catch(() => ({}))) as {
        ok?: unknown;
        error?: unknown;
        emailSent?: unknown;
        token?: unknown;
        isNew?: unknown;
        maker?: { makerHandle?: unknown };
    };
    return { status: res.status, data };
}

export async function requestSignInLink(
    input: { email: string; makerHandle?: string; listingKeys: string[]; back?: string | null; purpose?: string | null },
    deps: SignInDeps,
): Promise<LinkState> {
    const makerHandle = (input.makerHandle ?? '').trim().replace(/^@+/, '');
    try {
        const { status, data } = await post(
            '/api/auth/maker/request',
            { email: input.email.trim(), listingKeys: input.listingKeys, ...(makerHandle ? { makerHandle } : {}), ...(input.back ? { back: input.back } : {}), ...(input.purpose ? { for: input.purpose } : {}) },
            deps,
        );
        if (data.ok === true) return data.emailSent === true ? 'sent' : 'not_sent';
        if (status === 429) return 'wait';
        return status === 400 ? 'invalid' : 'failed';
    } catch {
        return 'failed';
    }
}

/** The link's token travels in the fragment, so it is never sent to a server in a URL. */
export function readSignInToken(hash: string): string | null {
    const token = new URLSearchParams(hash.replace(/^#/, '')).get('token')?.trim() ?? '';
    return token.length > 0 ? token : null;
}

export type VerifyOutcome =
    | { kind: 'signed_in'; signIn: MakerSignIn; isNew?: true }
    /** A new person's link asks for a name and stays good until one is free. */
    | { kind: 'handle_needed' | 'handle_taken' }
    | { kind: 'refused' | 'failed' };

export async function verifySignInLink(token: string, deps: SignInDeps, makerHandle = ''): Promise<VerifyOutcome> {
    try {
        const { status, data } = await post('/api/auth/maker/verify', { token, ...(makerHandle ? { makerHandle } : {}) }, deps);
        if (data.ok === true && typeof data.token === 'string') {
            const handle = typeof data.maker?.makerHandle === 'string' ? data.maker.makerHandle : '';
            return { kind: 'signed_in', signIn: { token: data.token, handle }, ...(data.isNew === true ? { isNew: true as const } : {}) };
        }
        if (data.error === 'handle_needed' || data.error === 'handle_taken') return { kind: data.error };
        return { kind: status === 400 || status === 401 || status === 409 ? 'refused' : 'failed' };
    } catch {
        return { kind: 'failed' };
    }
}

/** One page, one link: never retry the exchange just because the local write failed. */
export function persistentLinkAttempt(deps: SignInDeps, storage?: SessionStorage | null) {
    let received: { link: string; signIn: MakerSignIn; isNew?: true } | null = null;
    return async (link: string, makerHandle = ''): Promise<VerifyOutcome> => {
        if (received?.link !== link) received = null;
        if (!received) {
            if (!canStoreMakerSignIn(storage)) return { kind: 'failed' };
            const outcome = await verifySignInLink(link, deps, makerHandle);
            if (outcome.kind !== 'signed_in') return outcome;
            received = { link, signIn: outcome.signIn, ...(outcome.isNew ? { isNew: true as const } : {}) };
        }
        if (!saveMakerSignIn(received.signIn, storage)) return { kind: 'failed' };
        const { signIn, isNew } = received;
        received = null;
        return { kind: 'signed_in', signIn, ...(isNew ? { isNew } : {}) };
    };
}

/** The handle the link was mailed for, shown before the press spends it. */
export function readSignInHandle(hash: string): string {
    return new URLSearchParams(hash.replace(/^#/, '')).get('handle')?.trim() ?? '';
}

export async function signOutEverywhere(token: string, deps: SignInDeps): Promise<boolean> {
    try {
        const res = await (deps.fetchImpl ?? fetch)(`${deps.apiBase.replace(/\/+$/, '')}/api/auth/maker/signout-all`, {
            method: 'POST',
            headers: { Authorization: `Bearer ${token}` },
        });
        if (!res.ok) return false;
        const receipt: unknown = await res.json();
        return typeof receipt === 'object' && receipt !== null && 'ok' in receipt && receipt.ok === true;
    } catch {
        return false;
    }
}
