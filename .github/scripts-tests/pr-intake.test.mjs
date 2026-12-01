import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { handlePullRequestIntake } from '../scripts/pr-intake.mjs';
import { createGitHubClient } from '../scripts/issue-command.mjs';
import { handleWorkflowRunCompleted } from '../scripts/pr-summary.mjs';
import { WHATSAPP_GROUP_URL, MARKERS } from '../scripts/lib/constants.mjs';

function createMockClient(initialState = {}) {
  const state = {
    prs: initialState.prs || new Map(),
    allPrs: initialState.allPrs || null,
    comments: initialState.comments || new Map(),
    createdComments: [],
    errors: initialState.errors || {}
  };

  return {
    owner: initialState.owner || 'KartikeyG-world',
    repo: initialState.repo || 'pycode-intelligence-workbench',
    state,
    async getPullRequest(prNumber) {
      if (state.errors.getPullRequest) {
        throw new Error(state.errors.getPullRequest);
      }
      const pr = state.prs.get(prNumber);
      if (!pr) throw new Error(`PR #${prNumber} not found`);
      return JSON.parse(JSON.stringify(pr));
    },
    async listPullRequests({ state: prState = 'all' } = {}) {
      if (state.errors.listPullRequests) {
        throw new Error(state.errors.listPullRequests);
      }
      if (state.allPrs) {
        return [...state.allPrs];
      }
      return [...state.prs.values()];
    },
    async listIssueComments(prNumber) {
      if (state.errors.listIssueComments) {
        throw new Error(state.errors.listIssueComments);
      }
      return [...(state.comments.get(prNumber) || [])];
    },
    async createComment(prNumber, body) {
      if (state.errors.createComment) {
        throw new Error(state.errors.createComment);
      }
      const commentObj = { id: Date.now() + state.createdComments.length, user: { login: 'github-actions[bot]', type: 'Bot' }, body };
      state.createdComments.push({ prNumber, body });
      const current = state.comments.get(prNumber) || [];
      current.push(commentObj);
      state.comments.set(prNumber, current);
      return commentObj;
    }
  };
}

describe('Phase 6.E — Pull Request Intake & Contributor Onboarding Tests', () => {
  test('1. Human contributor opens PR: posts welcome comment with WhatsApp invitation, guidelines, and independent CI notice', async () => {
    const client = createMockClient();
    const event = {
      action: 'opened',
      pull_request: {
        number: 45,
        user: { login: 'contributorAlice', type: 'User' }
      }
    };

    const result = await handlePullRequestIntake({ client, event });

    assert.equal(result.handled, true);
    assert.equal(result.action, 'pr_intake_welcome_posted');
    assert.equal(client.state.createdComments.length, 1);

    const comment = client.state.createdComments[0].body;
    assert.match(comment, /<!-- pycode-pr-intake:v1 -->/);
    assert.match(comment, /@contributorAlice/);
    assert.match(comment, /PR #45/);
    assert.match(comment, /Python Code Intelligence & Performance Workbench/);
    assert.doesNotMatch(comment, /ci checks have completed/i);
    assert.match(comment, /run independently/i);
    assert.match(comment, /CONTRIBUTING\.md/);
    assert.match(comment, /maintainer or mentor will review/i);
    assert.match(comment, new RegExp(WHATSAPP_GROUP_URL.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')));
    assert.match(comment, /join the group immediately/i);
  });

  test('2. Workflow_run fallback event with associated PR posts onboarding comment correctly', async () => {
    const prData = {
      number: 88,
      user: { login: 'devBob', type: 'User' }
    };
    const prsMap = new Map();
    prsMap.set(88, prData);

    const client = createMockClient({ prs: prsMap });
    const event = {
      workflow_run: {
        pull_requests: [{ number: 88 }]
      }
    };

    const result = await handlePullRequestIntake({ client, event });

    assert.equal(result.handled, true);
    assert.equal(result.action, 'pr_intake_welcome_posted');
    assert.equal(client.state.createdComments.length, 1);
    assert.match(client.state.createdComments[0].body, /@devBob/);
    assert.match(client.state.createdComments[0].body, /PR #88/);
  });

  test('3. Ignores bot-authored pull requests', async () => {
    const client = createMockClient();
    const event = {
      action: 'opened',
      pull_request: {
        number: 10,
        user: { login: 'dependabot[bot]', type: 'Bot' }
      }
    };

    const result = await handlePullRequestIntake({ client, event });

    assert.equal(result.handled, false);
    assert.equal(result.reason, 'Ignored bot author');
    assert.equal(client.state.createdComments.length, 0);
  });

  test('4. Ignores unsupported PR actions (synchronize, closed, edited)', async () => {
    const client = createMockClient();
    for (const action of ['synchronize', 'closed', 'edited']) {
      const event = {
        action,
        pull_request: {
          number: 12,
          user: { login: 'user1', type: 'User' }
        }
      };

      const result = await handlePullRequestIntake({ client, event });
      assert.equal(result.handled, false);
      assert.match(result.reason, /Ignored pull request action/);
      assert.equal(client.state.createdComments.length, 0);
    }
  });

  test('5. Idempotent: detects existing trusted bot intake comment and prevents duplicate comments', async () => {
    const commentsMap = new Map();
    commentsMap.set(45, [
      { id: 1, user: { login: 'github-actions[bot]', type: 'Bot' }, body: `${MARKERS.PR_INTAKE}\nExisting welcome message.` }
    ]);

    const client = createMockClient({ comments: commentsMap });
    const event = {
      action: 'opened',
      pull_request: {
        number: 45,
        user: { login: 'contributorAlice', type: 'User' }
      }
    };

    const result = await handlePullRequestIntake({ client, event });

    assert.equal(result.handled, false);
    assert.equal(result.reason, 'PR intake comment already posted');
    assert.equal(client.state.createdComments.length, 0);
  });

  test('6. Duplicate workflow execution (re-run) does not create duplicate comments', async () => {
    const client = createMockClient();
    const event = {
      action: 'opened',
      pull_request: {
        number: 55,
        user: { login: 'carol', type: 'User' }
      }
    };

    const res1 = await handlePullRequestIntake({ client, event });
    assert.equal(res1.handled, true);
    assert.equal(client.state.createdComments.length, 1);

    const res2 = await handlePullRequestIntake({ client, event });
    assert.equal(res2.handled, false);
    assert.equal(res2.reason, 'PR intake comment already posted');
    assert.equal(client.state.createdComments.length, 1);
  });

  test('7. Missing PR in event payload handled safely without throwing', async () => {
    const client = createMockClient();
    const event = {};

    const result = await handlePullRequestIntake({ client, event });

    assert.equal(result.handled, false);
    assert.equal(result.reason, 'No pull request found in event payload');
  });

  test('8. API failure retrieving PR in workflow_run handled gracefully', async () => {
    const client = createMockClient();
    client.state.errors.getPullRequest = 'Rate limit exceeded';

    const event = {
      workflow_run: {
        pull_requests: [{ number: 99 }]
      }
    };

    const result = await handlePullRequestIntake({ client, event });

    assert.equal(result.handled, false);
    assert.match(result.reason, /Failed to retrieve pull request details/);
  });

  test('9. Contributor attempts to spoof the marker: does NOT suppress official onboarding comment', async () => {
    const commentsMap = new Map();
    commentsMap.set(45, [
      { id: 1, user: { login: 'malicious-contributor', type: 'User' }, body: `${MARKERS.PR_INTAKE}\nUser spoofed marker.` }
    ]);

    const client = createMockClient({ comments: commentsMap });
    const event = {
      action: 'opened',
      pull_request: {
        number: 45,
        user: { login: 'contributorAlice', type: 'User' }
      }
    };

    const result = await handlePullRequestIntake({ client, event });

    assert.equal(result.handled, true);
    assert.equal(result.action, 'pr_intake_welcome_posted');
    assert.equal(client.state.createdComments.length, 1);
  });

  test('10. Comment creation API failure propagates error visibly', async () => {
    const client = createMockClient({ errors: { createComment: 'HTTP 403 Forbidden' } });
    const event = {
      action: 'opened',
      pull_request: {
        number: 60,
        user: { login: 'contributorAlice', type: 'User' }
      }
    };

    await assert.rejects(
      async () => handlePullRequestIntake({ client, event }),
      /HTTP 403 Forbidden/
    );
  });

  test('11. Comment retrieval API failure propagates error visibly and never posts duplicate', async () => {
    const client = createMockClient({ errors: { listIssueComments: 'HTTP 502 Bad Gateway' } });
    const event = {
      action: 'opened',
      pull_request: {
        number: 61,
        user: { login: 'contributorAlice', type: 'User' }
      }
    };

    await assert.rejects(
      async () => handlePullRequestIntake({ client, event }),
      /Failed to check existing comments on PR #61: HTTP 502 Bad Gateway/
    );
    assert.equal(client.state.createdComments.length, 0);
  });

  test('12. Pagination across multiple comment pages detects welcome marker on page 2', async () => {
    const page1 = Array.from({ length: 100 }, (_, i) => ({
      id: i + 1,
      user: { login: 'reviewer', type: 'User' },
      body: `Review comment #${i + 1}`
    }));
    const page2 = [
      { id: 201, user: { login: 'github-actions[bot]', type: 'Bot' }, body: `${MARKERS.PR_INTAKE}\nWelcome on page 2` }
    ];
    const client = createMockClient({
      comments: new Map([[62, [...page1, ...page2]]])
    });

    const event = {
      action: 'reopened',
      pull_request: {
        number: 62,
        user: { login: 'contributorAlice', type: 'User' }
      }
    };

    const result = await handlePullRequestIntake({ client, event });
    assert.equal(result.handled, false);
    assert.equal(result.reason, 'PR intake comment already posted');
    assert.equal(client.state.createdComments.length, 0);
  });

  test('13. Reopened PR recovery posts welcome comment when earlier onboarding failed', async () => {
    const client = createMockClient();
    const event = {
      action: 'reopened',
      pull_request: {
        number: 63,
        user: { login: 'contributorAlice', type: 'User' }
      }
    };

    const result = await handlePullRequestIntake({ client, event });
    assert.equal(result.handled, true);
    assert.equal(result.action, 'pr_intake_welcome_posted');
    assert.equal(client.state.createdComments.length, 1);
    assert.match(client.state.createdComments[0].body, /@contributorAlice/);
  });

  test('14. Fork-originated PR posts onboarding comment both on direct opened event and SHA-verified workflow_run fallback', async () => {
    const clientDirect = createMockClient();
    const forkEvent = {
      action: 'opened',
      pull_request: {
        number: 73,
        user: { login: 'forkContributor', type: 'User' },
        head: {
          sha: 'abc123def456',
          ref: 'fix/15-history-limit',
          repo: { full_name: 'forkContributor/pycode-intelligence-workbench', fork: true }
        }
      }
    };
    const directRes = await handlePullRequestIntake({ client: clientDirect, event: forkEvent });
    assert.equal(directRes.handled, true);
    assert.equal(clientDirect.state.createdComments.length, 1);

    // Also test workflow_run fallback with empty pull_requests array (standard GitHub fork behavior)
    const forkPr = {
      number: 74,
      user: { login: 'forkContributor2', type: 'User' },
      head: {
        sha: 'def999aaa111',
        ref: 'feat/fork-branch',
        repo: { full_name: 'forkContributor2/pycode-intelligence-workbench', fork: true }
      }
    };
    const clientWorkflowRun = createMockClient({ allPrs: [forkPr] });
    const runEvent = {
      workflow_run: {
        id: 5001,
        head_sha: 'def999aaa111',
        head_branch: 'feat/fork-branch',
        head_repository: { full_name: 'forkContributor2/pycode-intelligence-workbench' },
        pull_requests: []
      }
    };
    const runRes = await handlePullRequestIntake({ client: clientWorkflowRun, event: runEvent });
    assert.equal(runRes.handled, true);
    assert.equal(clientWorkflowRun.state.createdComments.length, 1);
    assert.match(clientWorkflowRun.state.createdComments[0].body, /PR #74/);
  });

  test('15. Invalid event payload and missing workflow_run PR association skip cleanly without crashing', async () => {
    const client = createMockClient({ allPrs: [] });

    const invalidDispatch = await handlePullRequestIntake({
      client,
      event: {},
      dispatchPrNumber: 'not-a-number'
    });
    assert.equal(invalidDispatch.handled, false);
    assert.match(invalidDispatch.reason, /Invalid dispatch PR number/);

    const missingRunAssoc = await handlePullRequestIntake({
      client,
      event: {
        workflow_run: {
          id: 9001,
          head_sha: '0000000000000000000000000000000000000000',
          pull_requests: []
        }
      }
    });
    assert.equal(missingRunAssoc.handled, false);
    assert.match(missingRunAssoc.reason, /No pull request found matching workflow_run head_sha/);
  });

  test('16. Concurrent or repeated intake executions on same PR remain strictly single-comment', async () => {
    const client = createMockClient();
    const event = {
      action: 'opened',
      pull_request: {
        number: 77,
        user: { login: 'concurrentUser', type: 'User' }
      }
    };

    // Simulate sequential replay and workflow_dispatch replay after failure recovery
    const first = await handlePullRequestIntake({ client, event });
    const second = await handlePullRequestIntake({
      client: {
        ...client,
        getPullRequest: async () => ({ number: 77, user: { login: 'concurrentUser', type: 'User' } })
      },
      event: {},
      dispatchPrNumber: 77
    });

    assert.equal(first.handled, true);
    assert.equal(second.handled, false);
    assert.equal(second.reason, 'PR intake comment already posted');
    assert.equal(client.state.createdComments.length, 1);
  });

  test('17. CI-summary failure does not prevent PR onboarding (architectural decoupling & runtime isolation)', async () => {
    const intakeWorkflow = fs.readFileSync('.github/workflows/pull-request-intake.yml', 'utf8');
    const summaryWorkflow = fs.readFileSync('.github/workflows/pull-request-summary.yml', 'utf8');

    assert.ok(intakeWorkflow.includes('node .github/scripts/pr-intake.mjs'));
    assert.ok(!summaryWorkflow.includes('pr-intake.mjs'), 'pull-request-summary.yml must not couple onboarding to CI summary');

    // Simulate pr-summary failing on comment creation
    const summaryClient = { owner: 'KartikeyG-world', repo: 'pycode-intelligence-workbench' };
    const failingFetch = async (url) => {
      if (url.includes('/actions/runs/')) return { ok: false, status: 500 };
      if (url.includes('/comments')) return { ok: false, status: 500 };
      return { ok: false, status: 500 };
    };
    await assert.rejects(
      async () => handleWorkflowRunCompleted({
        client: summaryClient,
        event: { workflow_run: { id: 1, pull_requests: [{ number: 78 }] } },
        fetchFn: failingFetch
      })
    );

    // Independent PR onboarding still succeeds cleanly on the same PR
    const intakeClient = createMockClient();
    const intakeRes = await handlePullRequestIntake({
      client: intakeClient,
      event: { action: 'opened', pull_request: { number: 78, user: { login: 'resilientUser', type: 'User' } } }
    });
    assert.equal(intakeRes.handled, true);
    assert.equal(intakeClient.state.createdComments.length, 1);
  });

  test('18. reconciles existing bot comment after ambiguous ETIMEDOUT on POST without creating duplicate', async () => {
    let createCalls = 0;
    let listCalls = 0;
    const persistedComment = {
      id: 888,
      user: { login: 'github-actions[bot]', type: 'Bot' },
      body: `${MARKERS.PR_INTAKE}\nWelcome!`
    };
    const commentsOnServer = [];

    const client = {
      owner: 'KartikeyG-world',
      repo: 'pycode-intelligence-workbench',
      async getPullRequest(prNumber) {
        return { number: prNumber, user: { login: 'alice', type: 'User' } };
      },
      async listIssueComments() {
        listCalls++;
        return [...commentsOnServer];
      },
      async createComment() {
        createCalls++;
        // Simulate comment actually created on GitHub before socket timeout hit client
        commentsOnServer.push(persistedComment);
        throw new Error('ETIMEDOUT while waiting for GitHub response');
      }
    };

    const res = await handlePullRequestIntake({
      client,
      event: { action: 'opened', pull_request: { number: 88, user: { login: 'alice', type: 'User' } } }
    });
    assert.equal(res.handled, true);
    assert.equal(res.action, 'pr_intake_welcome_posted');
    assert.equal(res.reconciled, true);
    assert.equal(commentsOnServer.length, 1);
    assert.equal(commentsOnServer[0].id, 888);
    assert.equal(createCalls, 1, 'Must reconcile after ambiguous failure instead of issuing a second POST');
    assert.equal(listCalls, 2, 'Should list once initially and once to reconcile after ambiguous POST failure');
  });

  test('19. issues single recovery POST after ambiguous failure only when reconciliation confirms comment absent', async () => {
    let createCalls = 0;
    let listCalls = 0;
    const callOrder = [];

    const client = {
      owner: 'KartikeyG-world',
      repo: 'pycode-intelligence-workbench',
      async getPullRequest(prNumber) {
        return { number: prNumber, user: { login: 'alice', type: 'User' } };
      },
      async listIssueComments() {
        listCalls++;
        callOrder.push(`list#${listCalls}`);
        return [];
      },
      async createComment(prNumber, body) {
        createCalls++;
        callOrder.push(`post#${createCalls}`);
        if (createCalls === 1) {
          throw new Error('ECONNRESET');
        }
        return { id: 889, body };
      }
    };

    const res = await handlePullRequestIntake({
      client,
      event: { action: 'opened', pull_request: { number: 89, user: { login: 'alice', type: 'User' } } }
    });
    assert.equal(res.handled, true);
    assert.equal(res.action, 'pr_intake_welcome_posted');
    assert.equal(res.reconciled, true);
    assert.equal(createCalls, 2);
    assert.deepEqual(callOrder, ['list#1', 'post#1', 'list#2', 'post#2']);
  });

  test('20. failed or incomplete reconciliation lookup never issues a recovery POST, and spoofed bot-like comments cannot suppress recovery', async () => {
    // 20a. Lookup error during reconciliation blocks recovery POST
    let lookupFailPosts = 0;
    let listAttempt = 0;
    const lookupFailClient = {
      owner: 'KartikeyG-world',
      repo: 'pycode-intelligence-workbench',
      async getPullRequest(prNumber) {
        return { number: prNumber, user: { login: 'alice', type: 'User' } };
      },
      async listIssueComments() {
        listAttempt++;
        if (listAttempt === 1) return [];
        throw new Error('page 2 failed: HTTP 502 Bad Gateway');
      },
      async createComment() {
        lookupFailPosts++;
        throw new Error('ETIMEDOUT');
      }
    };
    await assert.rejects(
      () => handlePullRequestIntake({
        client: lookupFailClient,
        event: { action: 'opened', pull_request: { number: 90, user: { login: 'alice', type: 'User' } } }
      }),
      /aborting without duplicate POST/
    );
    assert.equal(lookupFailPosts, 1, 'Incomplete/failed reconciliation lookup must NEVER issue recovery POST');

    // 20b. Spoofed bot-like login ('github-actions-helper[bot]') cannot satisfy trusted marker check during reconciliation
    let spoofPosts = 0;
    const spoofedRecoveryClient = {
      owner: 'KartikeyG-world',
      repo: 'pycode-intelligence-workbench',
      async getPullRequest(prNumber) {
        return { number: prNumber, user: { login: 'alice', type: 'User' } };
      },
      async listIssueComments() {
        return [{ id: 10, user: { login: 'github-actions-helper[bot]', type: 'Bot' }, body: MARKERS.PR_INTAKE }];
      },
      async createComment(prNumber, body) {
        spoofPosts++;
        if (spoofPosts === 1) throw new Error('ECONNRESET');
        return { id: 901, body };
      }
    };
    const spoofRes = await handlePullRequestIntake({
      client: spoofedRecoveryClient,
      event: { action: 'opened', pull_request: { number: 91, user: { login: 'alice', type: 'User' } } }
    });
    assert.equal(spoofRes.handled, true);
    assert.equal(spoofPosts, 2);
  });

  test('21. ambiguous recovery POST performs final reconciliation only and never issues a third POST', async () => {
    // 21a. Recovery POST persists comment on server before timing out -> reconciles cleanly with total 2 POSTs
    let postCalls = 0;
    const serverComments = [];
    const persistedOnRecoveryClient = {
      owner: 'KartikeyG-world',
      repo: 'pycode-intelligence-workbench',
      async getPullRequest(prNumber) {
        return { number: prNumber, user: { login: 'alice', type: 'User' } };
      },
      async listIssueComments() {
        return [...serverComments];
      },
      async createComment(prNumber, body) {
        postCalls++;
        if (postCalls === 1) {
          throw new Error('ECONNRESET');
        }
        serverComments.push({ id: 902, user: { login: 'github-actions[bot]', type: 'Bot' }, body });
        throw new Error('ETIMEDOUT');
      }
    };
    const res = await handlePullRequestIntake({
      client: persistedOnRecoveryClient,
      event: { action: 'opened', pull_request: { number: 92, user: { login: 'alice', type: 'User' } } }
    });
    assert.equal(res.handled, true);
    assert.equal(res.reconciled, true);
    assert.equal(postCalls, 2, 'Must never issue a third POST after ambiguous recovery POST');

    // 21b. Recovery POST fails ambiguously and still absent -> throws cleanly without issuing a third POST
    let failedRecoveryPosts = 0;
    const absentAfterRecoveryClient = {
      owner: 'KartikeyG-world',
      repo: 'pycode-intelligence-workbench',
      async getPullRequest(prNumber) {
        return { number: prNumber, user: { login: 'alice', type: 'User' } };
      },
      async listIssueComments() {
        return [];
      },
      async createComment() {
        failedRecoveryPosts++;
        throw new Error('ETIMEDOUT');
      }
    };
    await assert.rejects(
      () => handlePullRequestIntake({
        client: absentAfterRecoveryClient,
        event: { action: 'opened', pull_request: { number: 93, user: { login: 'alice', type: 'User' } } }
      }),
      /aborting without additional POST/
    );
    assert.equal(failedRecoveryPosts, 2, 'Must abort after final reconciliation without a third POST');
  });

  test('22. real createGitHubClient partial page-2 comments (malformed/failed) during reconciliation never concludes marker absent or issues recovery POST', async () => {
    let postCalls = 0;
    let commentListPhase = 0;

    const client = createGitHubClient('token', 'KartikeyG-world/pycode-intelligence-workbench', async (url, opts = {}) => {
      if (url.includes('/pulls/94') && (!opts.method || opts.method === 'GET')) {
        return { ok: true, status: 200, json: async () => ({ number: 94, user: { login: 'alice', type: 'User' } }) };
      }
      if (url.includes('/issues/94/comments') && (!opts.method || opts.method === 'GET')) {
        const page = new URL(url).searchParams.get('page');
        if (commentListPhase === 0) {
          // Initial check: empty comments -> proceed to initial POST
          return { ok: true, status: 200, json: async () => [] };
        }
        // Reconciliation check: page 1 returns 100 unrelated comments, page 2 returns non-array payload
        if (page === '1') {
          return {
            ok: true,
            status: 200,
            json: async () => Array.from({ length: 100 }, (_, i) => ({ id: i + 1, user: { login: 'u', type: 'User' }, body: 'hi' }))
          };
        }
        return { ok: true, status: 200, json: async () => ({ malformed: 'not-an-array' }) };
      }
      if (url.includes('/issues/94/comments') && opts.method === 'POST') {
        postCalls++;
        commentListPhase = 1;
        throw new Error('ETIMEDOUT');
      }
      return { ok: false, status: 404, json: async () => ({}) };
    }, { baseDelayMs: 0 });

    await assert.rejects(
      () => handlePullRequestIntake({
        client,
        event: { action: 'opened', pull_request: { number: 94, user: { login: 'alice', type: 'User' } } }
      }),
      /reconciliation lookup failed.*page 2.*expected array/
    );
    assert.equal(postCalls, 1, 'Incomplete/malformed page 2 during reconciliation must NEVER trigger recovery POST');
  });
});
