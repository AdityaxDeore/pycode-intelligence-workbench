import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import {
  generateCiSummaryComment,
  handleWorkflowRunCompleted,
  EXPECTED_JOBS
} from '../scripts/pr-summary.mjs';
import { MARKERS } from '../scripts/lib/response-templates.mjs';

describe('PR CI Summary Tests - Strict Job Validation & Idempotency', () => {
  // Helper for generating all 5 passing expected jobs
  const makeAllFivePassingJobs = () => [
    { name: 'Backend Validation (Python 3.11)', conclusion: 'success' },
    { name: 'Backend Validation (Python 3.13)', conclusion: 'success' },
    { name: 'PostgreSQL Fresh Database Migration', conclusion: 'success' },
    { name: 'Frontend Validation (Lint, Typecheck, Build)', conclusion: 'success' },
    { name: 'Maintainer Automation Tests', conclusion: 'success' }
  ];

  // 1. All five expected jobs present and passing
  test('1. generates markdown summary with success badges when all five expected jobs pass', () => {
    const jobs = makeAllFivePassingJobs();
    const comment = generateCiSummaryComment({
      jobs,
      runUrl: 'https://github.com/owner/repo/actions/runs/12345',
      overallConclusion: 'success'
    });

    assert.ok(comment.includes(MARKERS.PR_CI_SUMMARY));
    assert.match(comment, /Backend Validation \(Python 3.11\).*✅ Passed/);
    assert.match(comment, /Backend Validation \(Python 3.13\).*✅ Passed/);
    assert.match(comment, /PostgreSQL Fresh Database Migration.*✅ Passed/);
    assert.match(comment, /Frontend Validation \(Lint, Typecheck, Build\).*✅ Passed/);
    assert.match(comment, /Maintainer Automation Tests.*✅ Passed/);
    assert.match(comment, /All automated CI checks passed/);
    assert.match(comment, /Maintainer review is pending/);
  });

  // 2. One expected job missing
  test('2. rejects when one expected job is missing (e.g. Maintainer Automation Tests)', () => {
    const jobs = [
      { name: 'Backend Validation (Python 3.11)', conclusion: 'success' },
      { name: 'Backend Validation (Python 3.13)', conclusion: 'success' },
      { name: 'PostgreSQL Fresh Database Migration', conclusion: 'success' },
      { name: 'Frontend Validation (Lint, Typecheck, Build)', conclusion: 'success' }
    ];
    const comment = generateCiSummaryComment({
      jobs,
      runUrl: 'https://github.com/owner/repo/actions/runs/12345',
      overallConclusion: 'success'
    });

    assert.match(comment, /One or more checks failed or incomplete/);
    assert.ok(!comment.includes('All automated CI checks passed!'));
  });

  // 2b. Missing PostgreSQL Fresh Database Migration job
  test('2b. rejects when PostgreSQL Fresh Database Migration job is missing', () => {
    const jobs = [
      { name: 'Backend Validation (Python 3.11)', conclusion: 'success' },
      { name: 'Backend Validation (Python 3.13)', conclusion: 'success' },
      { name: 'Frontend Validation (Lint, Typecheck, Build)', conclusion: 'success' },
      { name: 'Maintainer Automation Tests', conclusion: 'success' }
    ];
    const comment = generateCiSummaryComment({
      jobs,
      runUrl: 'https://github.com/owner/repo/actions/runs/12345',
      overallConclusion: 'success'
    });

    assert.match(comment, /One or more checks failed or incomplete/);
    assert.ok(!comment.includes('All automated CI checks passed!'));
  });

  // 3. Two expected jobs missing
  test('3. rejects when two expected jobs are missing', () => {
    const jobs = [
      { name: 'Backend Validation (Python 3.11)', conclusion: 'success' },
      { name: 'Frontend Validation (Lint, Typecheck, Build)', conclusion: 'success' }
    ];
    const comment = generateCiSummaryComment({
      jobs,
      runUrl: 'https://github.com/owner/repo/actions/runs/12345',
      overallConclusion: 'success'
    });

    assert.match(comment, /One or more checks failed or incomplete/);
    assert.ok(!comment.includes('All automated CI checks passed!'));
  });

  // 4. Duplicate expected job
  test('4. rejects when duplicate expected jobs are returned', () => {
    const jobs = [
      ...makeAllFivePassingJobs(),
      { name: 'Maintainer Automation Tests', conclusion: 'success' } // duplicate
    ];
    const comment = generateCiSummaryComment({
      jobs,
      runUrl: 'https://github.com/owner/repo/actions/runs/12345',
      overallConclusion: 'success'
    });

    assert.match(comment, /One or more checks failed or incomplete/);
    assert.ok(!comment.includes('All automated CI checks passed!'));
  });

  // 5. One failed job
  test('5. rejects when one expected job has failed', () => {
    const jobs = [
      { name: 'Backend Validation (Python 3.11)', conclusion: 'failure' },
      { name: 'Backend Validation (Python 3.13)', conclusion: 'success' },
      { name: 'PostgreSQL Fresh Database Migration', conclusion: 'success' },
      { name: 'Frontend Validation (Lint, Typecheck, Build)', conclusion: 'success' },
      { name: 'Maintainer Automation Tests', conclusion: 'success' }
    ];
    const comment = generateCiSummaryComment({
      jobs,
      runUrl: 'https://github.com/owner/repo/actions/runs/12345',
      overallConclusion: 'failure'
    });

    assert.match(comment, /Backend Validation \(Python 3.11\).*❌ Failed/);
    assert.match(comment, /One or more checks failed or incomplete/);
    assert.ok(!comment.includes('All automated CI checks passed!'));
  });

  // 5b. Failed PostgreSQL Migration job
  test('5b. rejects when PostgreSQL Fresh Database Migration job has failed', () => {
    const jobs = [
      { name: 'Backend Validation (Python 3.11)', conclusion: 'success' },
      { name: 'Backend Validation (Python 3.13)', conclusion: 'success' },
      { name: 'PostgreSQL Fresh Database Migration', conclusion: 'failure' },
      { name: 'Frontend Validation (Lint, Typecheck, Build)', conclusion: 'success' },
      { name: 'Maintainer Automation Tests', conclusion: 'success' }
    ];
    const comment = generateCiSummaryComment({
      jobs,
      runUrl: 'https://github.com/owner/repo/actions/runs/12345',
      overallConclusion: 'failure'
    });

    assert.match(comment, /PostgreSQL Fresh Database Migration.*❌ Failed/);
    assert.match(comment, /One or more checks failed or incomplete/);
    assert.ok(!comment.includes('All automated CI checks passed!'));
  });

  // 6. One skipped job
  test('6. rejects when one expected job was skipped', () => {
    const jobs = [
      { name: 'Backend Validation (Python 3.11)', conclusion: 'success' },
      { name: 'Backend Validation (Python 3.13)', conclusion: 'skipped' },
      { name: 'PostgreSQL Fresh Database Migration', conclusion: 'success' },
      { name: 'Frontend Validation (Lint, Typecheck, Build)', conclusion: 'success' },
      { name: 'Maintainer Automation Tests', conclusion: 'success' }
    ];
    const comment = generateCiSummaryComment({
      jobs,
      runUrl: 'https://github.com/owner/repo/actions/runs/12345',
      overallConclusion: 'success'
    });

    assert.match(comment, /Backend Validation \(Python 3.13\).*⚪ Skipped/);
    assert.match(comment, /One or more checks failed or incomplete/);
    assert.ok(!comment.includes('All automated CI checks passed!'));
  });

  // 7. One cancelled job
  test('7. rejects when one expected job was cancelled', () => {
    const jobs = [
      { name: 'Backend Validation (Python 3.11)', conclusion: 'success' },
      { name: 'Backend Validation (Python 3.13)', conclusion: 'cancelled' },
      { name: 'PostgreSQL Fresh Database Migration', conclusion: 'success' },
      { name: 'Frontend Validation (Lint, Typecheck, Build)', conclusion: 'success' },
      { name: 'Maintainer Automation Tests', conclusion: 'success' }
    ];
    const comment = generateCiSummaryComment({
      jobs,
      runUrl: 'https://github.com/owner/repo/actions/runs/12345',
      overallConclusion: 'cancelled'
    });

    assert.match(comment, /Backend Validation \(Python 3.13\).*⚪ Cancelled/);
    assert.match(comment, /One or more checks failed or incomplete/);
    assert.ok(!comment.includes('All automated CI checks passed!'));
  });

  // 8. Null conclusion
  test('8. rejects when a job conclusion is null (still in progress or unknown)', () => {
    const jobs = [
      { name: 'Backend Validation (Python 3.11)', conclusion: 'success' },
      { name: 'Backend Validation (Python 3.13)', conclusion: null },
      { name: 'PostgreSQL Fresh Database Migration', conclusion: 'success' },
      { name: 'Frontend Validation (Lint, Typecheck, Build)', conclusion: 'success' },
      { name: 'Maintainer Automation Tests', conclusion: 'success' }
    ];
    const comment = generateCiSummaryComment({
      jobs,
      runUrl: 'https://github.com/owner/repo/actions/runs/12345',
      overallConclusion: 'in_progress'
    });

    assert.match(comment, /Backend Validation \(Python 3.13\).*⏳ In Progress/);
    assert.match(comment, /One or more checks failed or incomplete/);
    assert.ok(!comment.includes('All automated CI checks passed!'));
  });

  // 9. Unknown job only
  test('9. rejects when only unknown or arbitrary jobs are returned', () => {
    const jobs = [
      { name: 'Arbitrary Helper Job', conclusion: 'success' }
    ];
    const comment = generateCiSummaryComment({
      jobs,
      runUrl: 'https://github.com/owner/repo/actions/runs/12345',
      overallConclusion: 'success'
    });

    assert.match(comment, /One or more checks failed or incomplete/);
    assert.ok(!comment.includes('All automated CI checks passed!'));
  });

  // 10. Jobs API failure
  test('10. reports error message when jobs API query failed', () => {
    const comment = generateCiSummaryComment({
      jobs: [],
      runUrl: 'https://github.com/owner/repo/actions/runs/12345',
      overallConclusion: 'failure',
      errorMessage: 'GitHub API error fetching jobs (HTTP 500)'
    });

    assert.match(comment, /Error Retrieving CI Job Details:\*\* GitHub API error fetching jobs \(HTTP 500\)/);
    assert.match(comment, /Check run outcome could not be verified automatically/);
  });

  // 11. Comments API failure
  test('11. throws error and stops when comments listing API fails (does not duplicate comments)', async () => {
    const client = { owner: 'owner', repo: 'repo' };
    const event = {
      workflow_run: {
        id: 123,
        pull_requests: [{ number: 99 }]
      }
    };

    let postAttempted = false;

    const mockFetch = async (url, opts = {}) => {
      if (url.includes('/actions/runs/123/jobs')) {
        return { ok: true, json: async () => ({ jobs: makeAllFivePassingJobs() }) };
      }
      if (url.includes('/issues/99/comments') && !opts.method) {
        return { ok: false, status: 502 }; // Bad Gateway listing comments
      }
      if (opts.method === 'POST') {
        postAttempted = true;
        return { ok: true, json: async () => ({ id: 999 }) };
      }
      return { ok: false };
    };

    await assert.rejects(
      async () => handleWorkflowRunCompleted({ client, event, fetchFn: mockFetch }),
      /Failed to list comments for PR #99 \(HTTP 502\): cannot safely determine existing summary status/
    );
    assert.equal(postAttempted, false, 'Should never attempt creating comment when listing comments fails');
  });

  // 12. Comment update failure
  test('12. throws error when comment update API fails', async () => {
    const client = { owner: 'owner', repo: 'repo' };
    const event = {
      workflow_run: {
        id: 123,
        pull_requests: [{ number: 99 }]
      }
    };

    const mockFetch = async (url, opts = {}) => {
      if (url.includes('/actions/runs/123/jobs')) {
        return { ok: true, json: async () => ({ jobs: makeAllFivePassingJobs() }) };
      }
      if (url.includes('/issues/99/comments') && !opts.method) {
        return {
          ok: true,
          json: async () => [{ id: 456, user: { login: 'github-actions[bot]', type: 'Bot' }, body: MARKERS.PR_CI_SUMMARY }]
        };
      }
      if (opts.method === 'PATCH') {
        return { ok: false, status: 500 };
      }
      return { ok: false };
    };

    await assert.rejects(
      async () => handleWorkflowRunCompleted({ client, event, fetchFn: mockFetch }),
      /Failed to update PR summary comment #456: HTTP 500/
    );
  });

  // 13. Comment creation failure
  test('13. throws error when comment creation API fails', async () => {
    const client = { owner: 'owner', repo: 'repo' };
    const event = {
      workflow_run: {
        id: 123,
        pull_requests: [{ number: 99 }]
      }
    };

    const mockFetch = async (url, opts = {}) => {
      if (url.includes('/actions/runs/123/jobs')) {
        return { ok: true, json: async () => ({ jobs: makeAllFivePassingJobs() }) };
      }
      if (url.includes('/issues/99/comments') && !opts.method) {
        return { ok: true, json: async () => [] };
      }
      if (opts.method === 'POST') {
        return { ok: false, status: 403 };
      }
      return { ok: false };
    };

    await assert.rejects(
      async () => handleWorkflowRunCompleted({ client, event, fetchFn: mockFetch }),
      /Failed to create PR summary comment on #99: HTTP 403/
    );
  });

  // 14. Existing summary comment beyond the first API page
  test('14. correctly discovers existing summary comment on page 2 via pagination and updates it', async () => {
    const client = { owner: 'owner', repo: 'repo' };
    const event = {
      workflow_run: {
        id: 123,
        html_url: 'https://github.com/owner/repo/actions/runs/123',
        conclusion: 'success',
        pull_requests: [{ number: 99 }]
      }
    };

    const requestedPages = [];
    let updatedCommentId = null;
    let postCalled = false;

    const mockFetch = async (url, opts = {}) => {
      if (url.includes('/actions/runs/123/jobs')) {
        return {
          ok: true,
          json: async () => ({ jobs: makeAllFivePassingJobs() })
        };
      }
      if (url.includes('/issues/99/comments') && !opts.method) {
        const parsedUrl = new URL(url);
        const page = parseInt(parsedUrl.searchParams.get('page'), 10);
        requestedPages.push(page);

        if (page === 1) {
          // Page 1: 100 regular comments without the marker
          const page1Comments = Array.from({ length: 100 }, (_, i) => ({
            id: i + 1,
            body: `Regular comment #${i + 1}`
          }));
          return { ok: true, json: async () => page1Comments };
        } else if (page === 2) {
          // Page 2: Summary comment is present
          return {
            ok: true,
            json: async () => [
              { id: 777, user: { login: 'github-actions[bot]', type: 'Bot' }, body: `${MARKERS.PR_CI_SUMMARY}\nOld status on page 2` }
            ]
          };
        }
        return { ok: true, json: async () => [] };
      }
      if (url.includes('/issues/comments/777') && opts.method === 'PATCH') {
        updatedCommentId = 777;
        return { ok: true, json: async () => ({ id: 777 }) };
      }
      if (url.includes('/issues/99/comments') && opts.method === 'POST') {
        postCalled = true;
        return { ok: true, json: async () => ({ id: 888 }) };
      }
      return { ok: false, status: 404 };
    };

    const result = await handleWorkflowRunCompleted({ client, event, fetchFn: mockFetch });
    assert.equal(result.handled, true);
    assert.equal(result.action, 'comment_updated');
    assert.deepEqual(requestedPages, [1, 2]);
    assert.equal(updatedCommentId, 777);
    assert.equal(postCalled, false, 'Should not create duplicate comment when comment exists on page 2');
  });

  // 15. Five expected jobs plus additional successful unknown job
  test('15. rejects when five expected jobs are present plus an additional successful unknown job', () => {
    const jobs = [
      ...makeAllFivePassingJobs(),
      { name: 'Unexpected Extra Step', conclusion: 'success' }
    ];
    const comment = generateCiSummaryComment({
      jobs,
      runUrl: 'https://github.com/owner/repo/actions/runs/12345',
      overallConclusion: 'success'
    });

    assert.match(comment, /One or more checks failed or incomplete/);
    assert.ok(!comment.includes('All automated CI checks passed!'));
  });

  // 16. Five expected jobs plus additional failed unknown job
  test('16. rejects when five expected jobs are present plus an additional failed unknown job', () => {
    const jobs = [
      ...makeAllFivePassingJobs(),
      { name: 'Unexpected Extra Step', conclusion: 'failure' }
    ];
    const comment = generateCiSummaryComment({
      jobs,
      runUrl: 'https://github.com/owner/repo/actions/runs/12345',
      overallConclusion: 'failure'
    });

    assert.match(comment, /One or more checks failed or incomplete/);
    assert.ok(!comment.includes('All automated CI checks passed!'));
  });

  // 17. Empty job results
  test('17. rejects when jobs array is empty', () => {
    const comment = generateCiSummaryComment({
      jobs: [],
      runUrl: 'https://github.com/owner/repo/actions/runs/12345',
      overallConclusion: 'success'
    });

    assert.match(comment, /No Job Execution Records Available/);
    assert.match(comment, /Checks unverified/);
    assert.ok(!comment.includes('All automated CI checks passed!'));
  });

  // 18. Fork PR discovery when workflow_run.pull_requests is empty
  test('18. resolves fork PR safely via head_sha when workflow_run.pull_requests is empty', async () => {
    const client = { owner: 'KartikeyG-world', repo: 'pycode-intelligence-workbench' };
    const headSha = '1f1612762964ed8a7bd98c1360c84b44529766f4';
    const event = {
      workflow_run: {
        id: 46581806350,
        html_url: 'https://github.com/KartikeyG-world/pycode-intelligence-workbench/actions/runs/46581806350',
        conclusion: 'success',
        head_sha: headSha,
        head_branch: 'feat/53-json-export',
        head_repository: { full_name: 'AdityaxDeore/pycode-intelligence-workbench' },
        pull_requests: []
      }
    };

    let postedPr = null;
    const mockFetch = async (url, opts = {}) => {
      if (url.includes('/pulls?state=open&head=AdityaxDeore%3Afeat%2F53-json-export')) {
        return {
          ok: true,
          json: async () => [
            {
              number: 70,
              head: {
                sha: headSha,
                ref: 'feat/53-json-export',
                repo: { full_name: 'AdityaxDeore/pycode-intelligence-workbench' }
              }
            }
          ]
        };
      }
      if (url.includes('/actions/runs/46581806350/jobs')) {
        return { ok: true, json: async () => ({ jobs: makeAllFivePassingJobs() }) };
      }
      if (url.includes('/issues/70/comments') && !opts.method) {
        return { ok: true, json: async () => [] };
      }
      if (url.includes('/issues/70/comments') && opts.method === 'POST') {
        postedPr = 70;
        return { ok: true, json: async () => ({ id: 901 }) };
      }
      return { ok: false, status: 404 };
    };

    const result = await handleWorkflowRunCompleted({ client, event, fetchFn: mockFetch });
    assert.equal(result.handled, true);
    assert.equal(result.action, 'comment_created');
    assert.equal(result.prNumber, 70);
    assert.equal(postedPr, 70);
  });

  // 19. Unverified SHA mismatch skips safely without guessing
  test('19. skips safely without posting when discovered PR commit SHA mismatches workflow_run.head_sha', async () => {
    const client = { owner: 'KartikeyG-world', repo: 'pycode-intelligence-workbench' };
    const event = {
      workflow_run: {
        id: 555,
        head_sha: 'expected-sha-111',
        head_branch: 'fix/test',
        head_repository: { full_name: 'forkUser/repo' },
        pull_requests: []
      }
    };

    let commentMutated = false;
    const mockFetch = async (url, opts = {}) => {
      if (url.includes('/pulls?')) {
        return {
          ok: true,
          json: async () => [
            {
              number: 80,
              head: { sha: 'different-sha-999', ref: 'fix/test', repo: { full_name: 'forkUser/repo' } }
            }
          ]
        };
      }
      if (opts.method === 'POST' || opts.method === 'PATCH') {
        commentMutated = true;
      }
      return { ok: true, json: async () => [] };
    };

    const result = await handleWorkflowRunCompleted({ client, event, fetchFn: mockFetch });
    assert.equal(result.handled, false);
    assert.match(result.reason, /No pull request found matching workflow_run head_sha/);
    assert.equal(commentMutated, false);
  });

  // 20. Spoofed user summary marker does not hijack bot comment update
  test('20. ignores spoofed user summary marker and creates genuine bot summary comment', async () => {
    const client = { owner: 'owner', repo: 'repo' };
    const event = {
      workflow_run: {
        id: 123,
        html_url: 'https://github.com/owner/repo/actions/runs/123',
        conclusion: 'success',
        pull_requests: [{ number: 99 }]
      }
    };

    let patchAttempted = false;
    let postAttempted = false;
    const mockFetch = async (url, opts = {}) => {
      if (url.includes('/actions/runs/123/jobs')) {
        return { ok: true, json: async () => ({ jobs: makeAllFivePassingJobs() }) };
      }
      if (url.includes('/issues/99/comments') && !opts.method) {
        return {
          ok: true,
          json: async () => [
            { id: 321, user: { login: 'attackerUser', type: 'User' }, body: `${MARKERS.PR_CI_SUMMARY}\nFake passing summary` }
          ]
        };
      }
      if (opts.method === 'PATCH') {
        patchAttempted = true;
        return { ok: true, json: async () => ({ id: 321 }) };
      }
      if (opts.method === 'POST') {
        postAttempted = true;
        return { ok: true, json: async () => ({ id: 654 }) };
      }
      return { ok: false, status: 404 };
    };

    const result = await handleWorkflowRunCompleted({ client, event, fetchFn: mockFetch });
    assert.equal(result.handled, true);
    assert.equal(result.action, 'comment_created');
    assert.equal(patchAttempted, false, 'Must never PATCH non-bot user comment');
    assert.equal(postAttempted, true);
  });

  test('21. reconciles ambiguous POST failure by PATCHing persisted summary comment instead of duplicating', async () => {
    process.env.GITHUB_TOKEN = 'test-token';
    const client = { owner: 'owner', repo: 'repo' };
    const event = { workflow_run: { id: 901, conclusion: 'success', pull_requests: [{ number: 120 }] } };

    let listCalls = 0;
    let postCalls = 0;
    let patchCalls = 0;
    let serverPersisted = false;

    const mockFetch = async (url, opts = {}) => {
      if (url.includes('/actions/runs/901/jobs')) {
        return { ok: true, json: async () => ({ jobs: makeAllFivePassingJobs() }) };
      }
      if (url.includes('/issues/120/comments') && (!opts.method || opts.method === 'GET')) {
        listCalls++;
        if (!serverPersisted) {
          return { ok: true, json: async () => [] };
        }
        return {
          ok: true,
          json: async () => [{ id: 777, user: { login: 'github-actions[bot]', type: 'Bot' }, body: MARKERS.PR_CI_SUMMARY }]
        };
      }
      if (url.includes('/issues/120/comments') && opts.method === 'POST') {
        postCalls++;
        serverPersisted = true;
        throw new Error('ETIMEDOUT');
      }
      if (url.includes('/issues/comments/777') && opts.method === 'PATCH') {
        patchCalls++;
        return { ok: true, json: async () => ({ id: 777 }) };
      }
      return { ok: false, status: 404 };
    };

    const result = await handleWorkflowRunCompleted({ client, event, fetchFn: mockFetch });
    assert.equal(result.handled, true);
    assert.equal(result.action, 'comment_updated');
    assert.equal(result.reconciled, true);
    assert.equal(result.commentId, 777);
    assert.equal(postCalls, 1, 'Must never execute duplicate POST after reconciled persistence');
    assert.equal(patchCalls, 1, 'Should reconcile by PATCHing existing comment');
    assert.equal(listCalls, 2);
  });

  test('22. reconciles HTTP 502 on POST once when absent and updates existing comment reliably with idempotent PATCH retry', async () => {
    process.env.GITHUB_TOKEN = 'test-token';
    const client = { owner: 'owner', repo: 'repo' };
    const event = { workflow_run: { id: 902, conclusion: 'success', pull_requests: [{ number: 121 }] } };

    let postCalls = 0;
    let listCalls = 0;
    const mockFetch = async (url, opts = {}) => {
      if (url.includes('/actions/runs/902/jobs')) {
        return { ok: true, json: async () => ({ jobs: makeAllFivePassingJobs() }) };
      }
      if (url.includes('/issues/121/comments') && (!opts.method || opts.method === 'GET')) {
        listCalls++;
        return { ok: true, json: async () => [] };
      }
      if (url.includes('/issues/121/comments') && opts.method === 'POST') {
        postCalls++;
        if (postCalls === 1) {
          return { ok: false, status: 502, headers: new Headers() };
        }
        return { ok: true, json: async () => ({ id: 778 }) };
      }
      return { ok: false, status: 404 };
    };

    const result = await handleWorkflowRunCompleted({ client, event, fetchFn: mockFetch });
    assert.equal(result.handled, true);
    assert.equal(result.action, 'comment_created');
    assert.equal(result.reconciled, true);
    assert.equal(result.commentId, 778);
    assert.equal(listCalls, 2, 'Must re-list comments before issuing second POST after 502');
    assert.equal(postCalls, 2);
  });

  test('23. incomplete page-2 reconciliation lookup blocks recovery POST, and spoofed bot-like comments cannot suppress recovery', async () => {
    process.env.GITHUB_TOKEN = 'test-token';
    const client = { owner: 'owner', repo: 'repo' };
    const event = { workflow_run: { id: 903, conclusion: 'success', pull_requests: [{ number: 122 }] } };

    // 23a. Page 1 empty on initial lookup; reconciliation page 1 has 100 comments, page 2 fails -> NEVER issues second POST
    let postCalls = 0;
    let reconciliationPhase = false;
    const mockFetch = async (url, opts = {}) => {
      if (url.includes('/actions/runs/903/jobs')) {
        return { ok: true, json: async () => ({ jobs: makeAllFivePassingJobs() }) };
      }
      if (url.includes('/issues/122/comments') && (!opts.method || opts.method === 'GET')) {
        if (!reconciliationPhase) {
          return { ok: true, json: async () => [] };
        }
        const page = new URL(url).searchParams.get('page');
        if (page === '1') {
          return {
            ok: true,
            json: async () => Array.from({ length: 100 }, (_, i) => ({ id: i + 1, user: { login: 'u', type: 'User' }, body: 'x' }))
          };
        }
        return { ok: false, status: 502, headers: new Headers() };
      }
      if (url.includes('/issues/122/comments') && opts.method === 'POST') {
        postCalls++;
        reconciliationPhase = true;
        throw new Error('ETIMEDOUT');
      }
      return { ok: false, status: 404 };
    };

    await assert.rejects(
      () => handleWorkflowRunCompleted({ client, event, fetchFn: mockFetch }),
      /Failed to list comments for PR #122 \(HTTP 502\)/
    );
    assert.equal(postCalls, 1, 'Incomplete page-2 reconciliation lookup must block recovery POST');

    // 23b. Spoofed bot-like login ('github-actions-fake[bot]') ignored during reconciliation -> recovery POST succeeds
    let spoofPostCalls = 0;
    const spoofFetch = async (url, opts = {}) => {
      if (url.includes('/actions/runs/903/jobs')) {
        return { ok: true, json: async () => ({ jobs: makeAllFivePassingJobs() }) };
      }
      if (url.includes('/issues/122/comments') && (!opts.method || opts.method === 'GET')) {
        return {
          ok: true,
          json: async () => [{ id: 10, user: { login: 'github-actions-fake[bot]', type: 'Bot' }, body: MARKERS.PR_CI_SUMMARY }]
        };
      }
      if (url.includes('/issues/122/comments') && opts.method === 'POST') {
        spoofPostCalls++;
        if (spoofPostCalls === 1) throw new Error('ECONNRESET');
        return { ok: true, json: async () => ({ id: 779 }) };
      }
      return { ok: false, status: 404 };
    };
    const spoofRes = await handleWorkflowRunCompleted({ client, event, fetchFn: spoofFetch });
    assert.equal(spoofRes.handled, true);
    assert.equal(spoofRes.commentId, 779);
    assert.equal(spoofPostCalls, 2);
  });

  test('24. ambiguous recovery POST performs final reconciliation only and never issues a third POST', async () => {
    process.env.GITHUB_TOKEN = 'test-token';
    const client = { owner: 'owner', repo: 'repo' };
    const event = { workflow_run: { id: 904, conclusion: 'success', pull_requests: [{ number: 123 }] } };

    // 24a. Recovery POST persists comment before timing out -> reconciles with PATCH and total POSTs = 2
    let postCalls = 0;
    let patchCalls = 0;
    let persisted = false;
    const mockFetchPersisted = async (url, opts = {}) => {
      if (url.includes('/actions/runs/904/jobs')) {
        return { ok: true, json: async () => ({ jobs: makeAllFivePassingJobs() }) };
      }
      if (url.includes('/issues/123/comments') && (!opts.method || opts.method === 'GET')) {
        return {
          ok: true,
          json: async () => (persisted ? [{ id: 880, user: { login: 'github-actions[bot]', type: 'Bot' }, body: MARKERS.PR_CI_SUMMARY }] : [])
        };
      }
      if (url.includes('/issues/123/comments') && opts.method === 'POST') {
        postCalls++;
        if (postCalls === 2) {
          persisted = true;
        }
        throw new Error('ETIMEDOUT');
      }
      if (url.includes('/issues/comments/880') && opts.method === 'PATCH') {
        patchCalls++;
        return { ok: true, json: async () => ({ id: 880 }) };
      }
      return { ok: false, status: 404 };
    };

    const reconciledRes = await handleWorkflowRunCompleted({ client, event, fetchFn: mockFetchPersisted });
    assert.equal(reconciledRes.handled, true);
    assert.equal(reconciledRes.action, 'comment_updated');
    assert.equal(reconciledRes.reconciled, true);
    assert.equal(reconciledRes.commentId, 880);
    assert.equal(postCalls, 2, 'Must never issue a third POST after ambiguous recovery POST');
    assert.equal(patchCalls, 1);

    // 24b. Recovery POST still absent after final reconciliation -> throws cleanly without third POST
    let absentPostCalls = 0;
    const mockFetchAbsent = async (url, opts = {}) => {
      if (url.includes('/actions/runs/904/jobs')) {
        return { ok: true, json: async () => ({ jobs: makeAllFivePassingJobs() }) };
      }
      if (url.includes('/issues/123/comments') && (!opts.method || opts.method === 'GET')) {
        return { ok: true, json: async () => [] };
      }
      if (url.includes('/issues/123/comments') && opts.method === 'POST') {
        absentPostCalls++;
        return { ok: false, status: 503, headers: new Headers() };
      }
      return { ok: false, status: 404 };
    };
    await assert.rejects(
      () => handleWorkflowRunCompleted({ client, event, fetchFn: mockFetchAbsent }),
      /final reconciliation confirmed marker absent/
    );
    assert.equal(absentPostCalls, 2, 'Must stop at 2 POSTs total (1 initial + 1 recovery)');
  });
});
