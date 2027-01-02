/** What the account page says about each own launch, and the one thing to do next. */
import { utcMoment } from './vote-rules'

export interface OwnLaunch {
    slug: string
    name: string
    tagline: string
    url: string
    status: string
    slotDate: string | null
    state: 'not_open' | 'open' | 'closed' | null
    closesAt: string | null
    reviewReason: string
    votes: number
    comments: number
    place: number | null
    of: number | null
    unanswered: number
}

export interface NextStep { where: string; words: string; label: string; href: string; change?: string }

const count = (n: number, one: string, many = `${one}s`) => `${n.toLocaleString('en-US')} ${n === 1 ? one : many}`
const day = (when: string) => utcMoment(when).split(',')[0]

export function nextStep(launch: OwnLaunch): NextStep {
    const slug = encodeURIComponent(launch.slug)
    const page = `/launches/${slug}/`
    const edit = `/edit/?slug=${slug}`
    const place = launch.place && launch.of ? `Place ${launch.place} of ${launch.of}` : ''
    if (launch.status === 'changes_requested') {
        return { where: 'Needs a change', words: launch.reviewReason || 'Our reader asked for a change. The mail says which.', label: 'Make the change', href: edit }
    }
    if (launch.status === 'rejected') {
        return { where: 'Not taken', words: launch.reviewReason || 'Our reader said no. The mail says why.', label: 'Write to us', href: '/contact/' }
    }
    if (launch.status !== 'approved') {
        return { where: 'Being read', words: `A person reads it first.${launch.slotDate ? ` You asked for ${day(launch.slotDate)}.` : ''}`, label: 'See it', href: `/launch-status/?slug=${slug}`, change: edit }
    }
    if (launch.state === 'closed') {
        return { where: place || 'Finished', words: `Your week is over. ${count(launch.votes, 'vote')}.`, label: 'Get the badge', href: `/badges/?launch=${slug}`, change: edit }
    }
    if (launch.state === 'open') {
        const until = launch.closesAt ? `Voting is open until ${day(launch.closesAt)}.` : 'Voting is open.'
        return launch.unanswered > 0
            ? { where: place || 'On the cord', words: `${until} ${count(launch.votes, 'vote')}.`, label: `Answer ${count(launch.unanswered, 'question')}`, href: `${page}#comments`, change: edit }
            : { where: place || 'On the cord', words: `${until} ${count(launch.votes, 'vote')}.`, label: 'Open your page', href: page, change: edit }
    }
    return { where: 'Said yes', words: launch.slotDate ? `Opens ${day(launch.slotDate)}, 00:00 UTC.` : 'Opens on its Monday.', label: 'Open your page', href: page }
}
