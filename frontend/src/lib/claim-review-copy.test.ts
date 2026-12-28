import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { it } from 'node:test';

it('describes a manual claim review without promising a response deadline', () => {
    for (const file of ['../components/ClaimForm.astro', '../pages/maker/claim/index.astro']) {
        const copy = readFileSync(new URL(file, import.meta.url), 'utf8');
        assert.match(copy, /manual review/i, file);
        assert.doesNotMatch(copy, /48\s*(?:hours?|h)\b|(?:within|in)\s+(?:2|two)\s+days/i, file);
    }
});
