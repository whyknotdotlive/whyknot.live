import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { nextStep, type OwnLaunch } from './account'

const launch = (over: Partial<OwnLaunch> = {}): OwnLaunch => ({
    slug: 'acme', name: 'Acme', tagline: 'A line', url: 'https://acme.test/', status: 'approved', slotDate: '2026-12-28', state: 'open',
    closesAt: '2027-01-04T00:00:00.000Z', reviewReason: '', votes: 1, comments: 0, place: 2, of: 14, unanswered: 0, ...over,
})

describe('the next step for an own launch', () => {
    it('says where it stands and gives one thing to do', () => {
        const cases: Array<[Partial<OwnLaunch>, string, string, string]> = [
            [{ status: 'queued', state: null }, 'Being read', 'See it', '/launch-status/?slug=acme'],
            [{ status: 'changes_requested', state: null, reviewReason: 'Say what it costs.' }, 'Needs a change', 'Make the change', '/edit/?slug=acme'],
            [{ status: 'rejected', state: null }, 'Not taken', 'Write to us', '/contact/'],
            [{ state: 'not_open', place: null, of: null }, 'Said yes', 'Open your page', '/launches/acme/'],
            [{}, 'Place 2 of 14', 'Open your page', '/launches/acme/'],
            [{ unanswered: 2 }, 'Place 2 of 14', 'Answer 2 questions', '/launches/acme/#comments'],
            [{ state: 'closed' }, 'Place 2 of 14', 'Get the badge', '/badges/?launch=acme'],
        ]
        for (const [over, where, label, href] of cases) {
            const step = nextStep(launch(over))
            assert.deepEqual([step.where, step.label, step.href], [where, label, href])
            assert.doesNotMatch(step.words, /null|undefined|NaN/)
        }
    })
    it('passes the reader’s own reason on', () => {
        assert.equal(nextStep(launch({ status: 'changes_requested', reviewReason: 'Say what it costs.' })).words, 'Say what it costs.')
        assert.match(nextStep(launch()).words, /Monday 4 January 2027\. 1 vote\./)
    })
})
