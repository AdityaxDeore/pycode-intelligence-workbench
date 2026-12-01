import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { handlePullRequestLabeling } from '../scripts/pr-labeler.mjs';
import { handleIssueComment, createGitHubClient } from '../scripts/issue-command.mjs';
import { loadLabelerConfig, parseLabelerConfig, globToRegExp } from '../scripts/lib/labeler-config.mjs';

const FULL_REPO_LABELS = [
  'accessibility',
  'analyzer',
  'automation',
  'backend',
  'bug',
  'dependencies',
  'documentation',
  'duplicate',
  'enhancement',
  'frontend',
  'good first issue',
  'good-pr',
  'help wanted',
  'invalid',
  'level 1',
  'level 2',
  'level 3',
  'question',
  'security',
  'tests',
  'wocs',
  'wontfix'
];

function createMockLabelerClient({
  pr,
  files = [],
  issues = new Map(),
  repoLabels = FULL_REPO_LABELS,
  errors = {}
} = {}) {
  const defaultPr = {
    number: 101,
    body: '## Description\nNo issue linked.',
    user: { login: 'contributorA', type: 'User' },
    labels: [],
    base: { ref: 'main' },
    ...(pr || {})
  };

  const state = {
    pr: JSON.parse(JSON.stringify(defaultPr)),
    files: files.map(f => (typeof f === 'string' ? { filename: f } : f)),
    issues,
    repoLabels: repoLabels.map(l => (typeof l === 'string' ? { name: l } : l)),
    addLabelsCalls: [],
    removeLabelCalls: [],
    comments: [],
    workflowDispatches: [],
    errors
  };

  return {
    owner: 'KartikeyG-world',
    repo: 'pycode-intelligence-workbench',
    state,
    async getPullRequest(prNumber) {
      if (state.errors.getPullRequest) {
        throw state.errors.getPullRequest;
      }
      return JSON.parse(JSON.stringify({ ...state.pr, number: prNumber }));
    },
    async listPullRequestFiles(prNumber) {
      if (state.errors.listPullRequestFiles) {
        throw state.errors.listPullRequestFiles;
      }
      return [...state.files];
    },
    async getIssue(issueNumber) {
      if (state.errors.getIssue) {
        throw state.errors.getIssue;
      }
      const found = state.issues.get(issueNumber);
      if (!found) {
        const err = new Error(`Not Found: issue #${issueNumber}`);
        err.status = 404;
        throw err;
      }
      return JSON.parse(JSON.stringify(found));
    },
    async listRepositoryLabels() {
      if (state.errors.listRepositoryLabels) {
        throw state.errors.listRepositoryLabels;
      }
      return [...state.repoLabels];
    },
    async addLabels(prNumber, labels) {
      if (state.errors.addLabels) {
        throw state.errors.addLabels;
      }
      state.addLabelsCalls.push({ prNumber, labels: [...labels] });
      const existingNames = new Set(state.pr.labels.map(l => (typeof l === 'string' ? l : l.name)));
      for (const lbl of labels) {
        if (!existingNames.has(lbl)) {
          state.pr.labels.push({ name: lbl });
          existingNames.add(lbl);
        }
      }
      return state.pr.labels;
    },
    async removeLabel(prNumber, labelName) {
      state.removeLabelCalls.push({ prNumber, labelName });
      state.pr.labels = state.pr.labels.filter(l => (typeof l === 'string' ? l : l.name) !== labelName);
      return null;
    },
    async getCollaboratorPermission() {
      return 'maintain';
    },
    async createComment(issueNumber, body) {
      const comment = { id: state.comments.length + 1, issueNumber, body };
      state.comments.push(comment);
      return comment;
    },
    async dispatchWorkflow(workflowId, ref, inputs) {
      state.workflowDispatches.push({ workflowId, ref, inputs });
      return null;
    }
  };
}

describe('Configuration-Driven Labeler Parser & Glob Matching', () => {
  test('parses .github/labeler.yml accurately and matches root and nested paths', () => {
    const rules = loadLabelerConfig(path.resolve(process.cwd(), '.github/labeler.yml'));
    assert.ok(Array.isArray(rules.frontend) && rules.frontend.length > 0);
    assert.ok(Array.isArray(rules.backend) && rules.backend.length > 0);
    assert.ok(Array.isArray(rules.analyzer) && rules.analyzer.length > 0);
    assert.ok(Array.isArray(rules.tests) && rules.tests.length > 0);
    assert.ok(Array.isArray(rules.documentation) && rules.documentation.length > 0);
    assert.ok(Array.isArray(rules.automation) && rules.automation.length > 0);
    assert.ok(Array.isArray(rules.dependencies) && rules.dependencies.length > 0);
    assert.ok(Array.isArray(rules.security) && rules.security.length > 0);

    // Root markdown and nested docs both match **/*.md
    assert.ok(globToRegExp('**/*.md').test('CONTRIBUTING.md'));
    assert.ok(globToRegExp('**/*.md').test('docs/architecture/system-overview.md'));
    assert.ok(!globToRegExp('**/*.md').test('docs/architecture/system-overview.py'));
  });

  test('rejects invalid empty configuration', () => {
    assert.throws(() => parseLabelerConfig(''), /non-empty string/);
  });
});

describe('Phase 4 & Phase 8 — Automatic PR Labeling Tests (All 20 Scenarios)', () => {
  const rules = loadLabelerConfig(path.resolve(process.cwd(), '.github/labeler.yml'));

  test('1. Frontend-only PR receives frontend label only', async () => {
    const client = createMockLabelerClient({
      files: ['frontend/components/Navbar.tsx', 'frontend/app/globals.css']
    });
    const res = await handlePullRequestLabeling({ client, event: { pull_request: { number: 101 } }, rules });
    assert.deepEqual(res.appliedLabels, ['frontend']);
    assert.equal(res.action, 'labels_applied');
  });

  test('2. Backend-only PR receives backend label only', async () => {
    const client = createMockLabelerClient({
      files: ['backend/app/api/routes/history.py', 'backend/app/services/analysis_service.py']
    });
    const res = await handlePullRequestLabeling({ client, event: { pull_request: { number: 101 } }, rules });
    assert.deepEqual(res.appliedLabels, ['backend']);
  });

  test('3. Documentation-only PR receives documentation label (without duplicate docs label)', async () => {
    const client = createMockLabelerClient({
      files: ['docs/architecture/system-overview.md', 'CONTRIBUTING.md']
    });
    const res = await handlePullRequestLabeling({ client, event: { pull_request: { number: 101 } }, rules });
    assert.deepEqual(res.appliedLabels, ['documentation']);
    assert.ok(!res.appliedLabels.includes('docs'));
  });

  test('4. Test-only PR receives tests label only', async () => {
    const client = createMockLabelerClient({
      files: ['backend/tests/test_api.py', '.github/scripts-tests/pr-policy.test.mjs']
    });
    const res = await handlePullRequestLabeling({ client, event: { pull_request: { number: 101 } }, rules });
    assert.deepEqual(res.appliedLabels, ['tests']);
  });

  test('5. Routine workflow changes receive automation only; security-boundary workflows/core files receive security', async () => {
    const clientTemplateOnly = createMockLabelerClient({
      files: ['.github/pull_request_template.md', '.github/ISSUE_TEMPLATE/bug_report.yml']
    });
    const resTemplate = await handlePullRequestLabeling({ client: clientTemplateOnly, event: { pull_request: { number: 101 } }, rules });
    assert.deepEqual(resTemplate.appliedLabels, ['automation']);

    const clientRoutineWorkflow = createMockLabelerClient({
      files: [
        '.github/workflows/pull-request-ci.yml',
        '.github/workflows/pull-request-labeler.yml',
        '.github/workflows/pull-request-summary.yml',
        '.github/workflows/issue-intake.yml'
      ]
    });
    const resRoutineWorkflow = await handlePullRequestLabeling({ client: clientRoutineWorkflow, event: { pull_request: { number: 101 } }, rules });
    assert.deepEqual(resRoutineWorkflow.appliedLabels, ['automation']);
    assert.ok(!resRoutineWorkflow.appliedLabels.includes('security'), 'Routine workflow edits must NOT receive security label');

    const clientWorkflow = createMockLabelerClient({
      files: ['.github/workflows/pull-request-policy.yml']
    });
    const resWorkflow = await handlePullRequestLabeling({ client: clientWorkflow, event: { pull_request: { number: 101 } }, rules });
    assert.deepEqual(resWorkflow.appliedLabels, ['automation', 'security']);
  });

  test('6. Multiple-category PR receives all matching category labels cleanly', async () => {
    const client = createMockLabelerClient({
      files: [
        'frontend/package.json',
        'backend/app/analyzers/loop_analyzer.py',
        'backend/tests/test_complexity_analyzer.py',
        'docs/api/ANALYZE_API.md'
      ]
    });
    const res = await handlePullRequestLabeling({ client, event: { pull_request: { number: 101 } }, rules });
    assert.deepEqual(res.appliedLabels, ['frontend', 'backend', 'analyzer', 'tests', 'documentation', 'dependencies']);
  });

  test('7. WOCS-linked PR propagates allowlisted labels including wocs but NEVER difficulty level', async () => {
    const issues = new Map([
      [15, {
        number: 15,
        state: 'open',
        labels: [{ name: 'wocs' }, { name: 'bug' }, { name: 'level 2' }, { name: 'good first issue' }]
      }]
    ]);
    const client = createMockLabelerClient({
      pr: { number: 73, body: 'Closes #15' },
      files: ['backend/app/api/routes/history.py'],
      issues
    });

    const res = await handlePullRequestLabeling({ client, event: { pull_request: { number: 73 } }, rules });
    assert.equal(res.linkedIssueStatus, 'verified');
    assert.deepEqual(res.propagatedLabels, ['wocs', 'bug']);
    assert.deepEqual(res.appliedLabels, ['backend', 'wocs', 'bug']);
    assert.ok(!res.appliedLabels.includes('level 2'), 'Difficulty level must remain maintainer-controlled via /level');
    assert.ok(!res.appliedLabels.includes('good first issue'), 'Non-allowlisted issue labels must not propagate');
  });

  test('8. Non-WOCS-linked PR propagates allowlisted type label without fabricating wocs', async () => {
    const issues = new Map([
      [22, {
        number: 22,
        state: 'open',
        labels: [{ name: 'enhancement' }, { name: 'help wanted' }]
      }]
    ]);
    const client = createMockLabelerClient({
      pr: { number: 102, body: 'Fixes #22' },
      files: ['frontend/components/CodeEditor.tsx'],
      issues
    });

    const res = await handlePullRequestLabeling({ client, event: { pull_request: { number: 102 } }, rules });
    assert.deepEqual(res.appliedLabels, ['frontend', 'enhancement']);
    assert.ok(!res.appliedLabels.includes('wocs'));
  });

  test('9. PR without a linked issue applies category labels only and does not add wocs', async () => {
    const client = createMockLabelerClient({
      pr: { number: 103, body: 'Maintenance update without linked issue.' },
      files: ['docs/README.md']
    });

    const res = await handlePullRequestLabeling({ client, event: { pull_request: { number: 103 } }, rules });
    assert.equal(res.linkedIssueStatus, 'none');
    assert.deepEqual(res.appliedLabels, ['documentation']);
    assert.ok(!res.appliedLabels.includes('wocs'));
  });

  test('10. Invalid linked issue (404, malformed, and ambiguous multiple references) handled explicitly without adding wocs', async () => {
    // 10a. Non-existent linked issue (404)
    const client404 = createMockLabelerClient({
      pr: { number: 104, body: 'Closes #9999' },
      files: ['backend/app/main.py']
    });
    const res404 = await handlePullRequestLabeling({ client: client404, event: { pull_request: { number: 104 } }, rules });
    assert.equal(res404.linkedIssueStatus, 'not_found');
    assert.deepEqual(res404.appliedLabels, ['backend']);
    assert.ok(res404.warnings.some(w => /does not exist/i.test(w)));

    // 10b. Malformed reference
    const clientMalformed = createMockLabelerClient({
      pr: { number: 105, body: 'Closes #abc' },
      files: ['backend/app/main.py']
    });
    const resMalformed = await handlePullRequestLabeling({ client: clientMalformed, event: { pull_request: { number: 105 } }, rules });
    assert.equal(resMalformed.linkedIssueStatus, 'malformed');
    assert.deepEqual(resMalformed.appliedLabels, ['backend']);

    // 10c. Ambiguous multiple linked issues
    const issues = new Map([
      [15, { number: 15, labels: [{ name: 'wocs' }] }],
      [16, { number: 16, labels: [{ name: 'bug' }] }]
    ]);
    const clientAmbiguous = createMockLabelerClient({
      pr: { number: 106, body: 'Closes #15 and Fixes #16' },
      files: ['backend/app/main.py'],
      issues
    });
    const resAmbiguous = await handlePullRequestLabeling({ client: clientAmbiguous, event: { pull_request: { number: 106 } }, rules });
    assert.equal(resAmbiguous.linkedIssueStatus, 'ambiguous_multiple');
    assert.deepEqual(resAmbiguous.appliedLabels, ['backend']);
    assert.ok(!resAmbiguous.appliedLabels.includes('wocs'));
  });

  test('11. PR incorrectly referenced instead of an issue is rejected safely for label propagation', async () => {
    const issues = new Map([
      [50, {
        number: 50,
        state: 'open',
        pull_request: { url: 'https://api.github.com/repos/x/y/pulls/50' },
        labels: [{ name: 'wocs' }, { name: 'enhancement' }]
      }]
    ]);
    const client = createMockLabelerClient({
      pr: { number: 107, body: 'Resolves #50' },
      files: ['frontend/app/page.tsx'],
      issues
    });

    const res = await handlePullRequestLabeling({ client, event: { pull_request: { number: 107 } }, rules });
    assert.equal(res.linkedIssueStatus, 'referenced_is_pr');
    assert.deepEqual(res.appliedLabels, ['frontend']);
    assert.ok(!res.appliedLabels.includes('wocs'));
  });

  test('12. Existing manual labels (e.g. good-pr, help wanted) are preserved additively', async () => {
    const client = createMockLabelerClient({
      pr: {
        number: 108,
        labels: [{ name: 'good-pr' }, { name: 'help wanted' }]
      },
      files: ['docs/development/testing.md']
    });

    const res = await handlePullRequestLabeling({ client, event: { pull_request: { number: 108 } }, rules });
    assert.deepEqual(res.appliedLabels, ['documentation']);
    assert.equal(client.state.removeLabelCalls.length, 0);
    const finalLabels = client.state.pr.labels.map(l => l.name);
    assert.ok(finalLabels.includes('good-pr'));
    assert.ok(finalLabels.includes('help wanted'));
    assert.ok(finalLabels.includes('documentation'));
  });

  test('13. Existing single difficulty label on PR is preserved untouched and never overwritten', async () => {
    const issues = new Map([
      [15, { number: 15, labels: [{ name: 'wocs' }, { name: 'level 1' }] }]
    ]);
    const client = createMockLabelerClient({
      pr: {
        number: 109,
        body: 'Closes #15',
        labels: [{ name: 'wocs' }, { name: 'level 3' }]
      },
      files: ['backend/app/main.py'],
      issues
    });

    const res = await handlePullRequestLabeling({ client, event: { pull_request: { number: 109 } }, rules });
    assert.deepEqual(res.appliedLabels, ['backend']);
    assert.equal(client.state.removeLabelCalls.length, 0);
    const finalLabels = client.state.pr.labels.map(l => l.name);
    assert.ok(finalLabels.includes('level 3'));
    assert.ok(!finalLabels.includes('level 1'));
  });

  test('14. Multiple conflicting difficulty labels already on PR trigger warning and labeler never adds another level', async () => {
    const client = createMockLabelerClient({
      pr: {
        number: 110,
        labels: [{ name: 'wocs' }, { name: 'level 1' }, { name: 'level 3' }]
      },
      files: ['frontend/components/Navbar.tsx']
    });

    const res = await handlePullRequestLabeling({ client, event: { pull_request: { number: 110 } }, rules });
    assert.deepEqual(res.appliedLabels, ['frontend']);
    assert.ok(res.warnings.some(w => /conflicting difficulty labels/i.test(w)));
  });

  test('15. Maintainer /level command cleanly replaces conflicting difficulty label while preserving auto-labels', async () => {
    const issues = new Map([
      [15, {
        number: 15,
        state: 'open',
        assignees: [{ login: 'prAuthor' }],
        labels: [{ name: 'wocs' }, { name: 'level 2' }]
      }]
    ]);
    const client = createMockLabelerClient({
      pr: {
        number: 111,
        body: 'Closes #15',
        user: { login: 'prAuthor' },
        labels: [{ name: 'level 1' }],
        base: { ref: 'main' }
      },
      files: ['backend/app/analyzers/complexity_analyzer.py'],
      issues
    });

    // Step 1: auto-label applies backend, analyzer, wocs
    const labelRes = await handlePullRequestLabeling({ client, event: { pull_request: { number: 111 } }, rules });
    assert.deepEqual(labelRes.appliedLabels, ['backend', 'analyzer', 'wocs']);

    // Step 2: Maintainer runs /level 3
    const cmdRes = await handleIssueComment({
      client,
      event: {
        action: 'created',
        issue: { number: 111, pull_request: { url: '...' } },
        comment: { body: '/level 3', user: { login: 'KartikeyG-world', type: 'User' } }
      }
    });

    assert.equal(cmdRes.handled, true);
    assert.equal(cmdRes.action, 'level_3_applied');
    const finalLabels = client.state.pr.labels.map(l => l.name);
    assert.ok(finalLabels.includes('backend'));
    assert.ok(finalLabels.includes('analyzer'));
    assert.ok(finalLabels.includes('wocs'));
    assert.ok(finalLabels.includes('level 3'));
    assert.ok(!finalLabels.includes('level 1'));
  });

  test('16. Repeated labeling execution is idempotent (zero redundant addLabels calls)', async () => {
    const client = createMockLabelerClient({
      files: ['frontend/components/ReportModal.tsx']
    });

    const first = await handlePullRequestLabeling({ client, event: { pull_request: { number: 101 } }, rules });
    assert.equal(first.action, 'labels_applied');
    assert.equal(client.state.addLabelsCalls.length, 1);

    const second = await handlePullRequestLabeling({ client, event: { pull_request: { number: 101 } }, rules });
    assert.equal(second.action, 'no_new_labels_needed');
    assert.deepEqual(second.appliedLabels, []);
    assert.deepEqual(second.alreadyPresentLabels, ['frontend']);
    assert.equal(client.state.addLabelsCalls.length, 1);
  });

  test('17. Updated PR with newly changed file categories adds new labels while preserving prior ones', async () => {
    const client = createMockLabelerClient({
      files: ['frontend/components/ReportModal.tsx']
    });
    await handlePullRequestLabeling({ client, event: { pull_request: { number: 101 } }, rules });

    // Contributor pushes tests & docs updates on synchronize
    client.state.files.push({ filename: 'docs/architecture/phase-1c-frontend-integration.md' });
    client.state.files.push({ filename: '.github/scripts-tests/pr-intake.test.mjs' });

    const second = await handlePullRequestLabeling({ client, event: { pull_request: { number: 101 } }, rules });
    assert.equal(second.action, 'labels_applied');
    assert.deepEqual(second.appliedLabels, ['tests', 'documentation']);
    const finalLabels = client.state.pr.labels.map(l => l.name);
    assert.deepEqual(finalLabels, ['frontend', 'tests', 'documentation']);
  });

  test('18. GitHub API rate-limit (429): transient 429 recovers via bounded retry; persistent 429 fails loudly', async () => {
    // 18a. Transient 429 recovers on attempt 2 via createGitHubClient
    let attempts = 0;
    const transientFetch = async (url, opts = {}) => {
      if (url.includes('/pulls/120/files')) {
        attempts++;
        if (attempts === 1) {
          return { ok: false, status: 429, headers: new Map([['retry-after', '0']]), json: async () => ({ message: 'API rate limit exceeded' }) };
        }
        return { ok: true, status: 200, json: async () => [{ filename: 'docs/README.md' }] };
      }
      if (url.includes('/pulls/120')) {
        return { ok: true, status: 200, json: async () => ({ number: 120, body: '', labels: [] }) };
      }
      if (url.includes('/labels?')) {
        return { ok: true, status: 200, json: async () => [{ name: 'documentation' }] };
      }
      if (url.includes('/issues/120/labels') && opts.method === 'POST') {
        return { ok: true, status: 200, json: async () => [{ name: 'documentation' }] };
      }
      return { ok: false, status: 404, json: async () => ({}) };
    };

    const retryClient = createGitHubClient('fake-token', 'KartikeyG-world/pycode-intelligence-workbench', transientFetch);
    const recovered = await handlePullRequestLabeling({ client: retryClient, dispatchPrNumber: 120, rules });
    assert.equal(attempts, 2);
    assert.deepEqual(recovered.appliedLabels, ['documentation']);

    // 18b. Persistent 429 fails loudly (never claims success)
    const persistent429Fetch = async () => ({
      ok: false,
      status: 429,
      json: async () => ({ message: 'rate limit exceeded' })
    });
    const failingClient = createGitHubClient('fake-token', 'KartikeyG-world/pycode-intelligence-workbench', persistent429Fetch);
    await assert.rejects(
      async () => handlePullRequestLabeling({ client: failingClient, dispatchPrNumber: 120, rules }),
      /429/
    );
  });

  test('19. GitHub API authorization failure (403) fails immediately without retrying or hiding failure', async () => {
    let postAttempts = 0;
    const authFailFetch = async (url, opts = {}) => {
      if (url.includes('/pulls/121/files')) {
        return { ok: true, status: 200, json: async () => [{ filename: 'docs/README.md' }] };
      }
      if (url.includes('/pulls/121')) {
        return { ok: true, status: 200, json: async () => ({ number: 121, body: '', labels: [] }) };
      }
      if (url.includes('/labels?')) {
        return { ok: true, status: 200, json: async () => [{ name: 'documentation' }] };
      }
      if (url.includes('/issues/121/labels') && opts.method === 'POST') {
        postAttempts++;
        return { ok: false, status: 403, json: async () => ({ message: 'Resource not accessible by integration' }) };
      }
      return { ok: false, status: 404, json: async () => ({}) };
    };

    const client = createGitHubClient('fake-token', 'KartikeyG-world/pycode-intelligence-workbench', authFailFetch);
    await assert.rejects(
      async () => handlePullRequestLabeling({ client, dispatchPrNumber: 121, rules }),
      /Failed to apply labels \[documentation\] to PR #121.*403/
    );
    assert.equal(postAttempts, 1, 'Permanent 403 authorization error must never be retried');
  });

  test('20. Missing category labels are idempotently bootstrapped, concurrent 422 races reconcile safely, and unresolvable missing labels report partial explicitly', async () => {
    // 20a. Idempotent bootstrap creates missing category labels without overwriting existing labels
    const repoLabels = [
      { name: 'documentation', color: '0075ca', description: 'Existing custom desc' },
      { name: 'wocs', color: '902319', description: '' }
    ];
    const createdLabelPayloads = [];
    const addedLabels = [];

    const bootstrapFetch = async (url, opts = {}) => {
      if (url.includes('/pulls/201/files')) {
        return { ok: true, status: 200, json: async () => [{ filename: 'frontend/app/page.tsx' }, { filename: 'docs/README.md' }] };
      }
      if (url.includes('/pulls/201')) {
        return { ok: true, status: 200, json: async () => ({ number: 201, body: '', labels: [] }) };
      }
      if (url.includes('/repos/KartikeyG-world/pycode-intelligence-workbench/labels') && (!opts.method || opts.method === 'GET')) {
        return { ok: true, status: 200, json: async () => [...repoLabels] };
      }
      if (url.includes('/repos/KartikeyG-world/pycode-intelligence-workbench/labels') && opts.method === 'POST') {
        const body = JSON.parse(opts.body);
        createdLabelPayloads.push(body);
        repoLabels.push(body);
        return { ok: true, status: 201, json: async () => body };
      }
      if (url.includes('/issues/201/labels') && opts.method === 'POST') {
        addedLabels.push(...JSON.parse(opts.body).labels);
        return { ok: true, status: 200, json: async () => addedLabels.map(name => ({ name })) };
      }
      return { ok: false, status: 404, json: async () => ({}) };
    };

    const bootstrapClient = createGitHubClient('token', 'KartikeyG-world/pycode-intelligence-workbench', bootstrapFetch);
    const bootstrapRes = await handlePullRequestLabeling({ client: bootstrapClient, dispatchPrNumber: 201, rules });
    assert.equal(bootstrapRes.handled, true);
    assert.equal(bootstrapRes.partial, false);
    assert.deepEqual(bootstrapRes.bootstrappedLabels, ['frontend']);
    assert.deepEqual(bootstrapRes.appliedLabels, ['frontend', 'documentation']);
    assert.equal(createdLabelPayloads.length, 1, 'Must only bootstrap missing frontend label, never existing documentation label');
    assert.equal(createdLabelPayloads[0].name, 'frontend');
    assert.ok(createdLabelPayloads[0].color && createdLabelPayloads[0].description);

    // 20b. Concurrent label creation (422 already_exists) reconciles cleanly via listRepositoryLabels
    const raceRepoLabels = [{ name: 'wocs' }];
    let createRaceAttempts = 0;
    const raceFetch = async (url, opts = {}) => {
      if (url.includes('/pulls/202/files')) {
        return { ok: true, status: 200, json: async () => [{ filename: 'backend/app/main.py' }] };
      }
      if (url.includes('/pulls/202')) {
        return { ok: true, status: 200, json: async () => ({ number: 202, body: '', labels: [] }) };
      }
      if (url.includes('/repos/KartikeyG-world/pycode-intelligence-workbench/labels') && (!opts.method || opts.method === 'GET')) {
        return { ok: true, status: 200, json: async () => [...raceRepoLabels] };
      }
      if (url.includes('/repos/KartikeyG-world/pycode-intelligence-workbench/labels') && opts.method === 'POST') {
        createRaceAttempts++;
        // Another parallel run created 'backend' right before our POST arrived
        raceRepoLabels.push({ name: 'backend', color: '0e8a16' });
        return {
          ok: false,
          status: 422,
          json: async () => ({ message: 'Validation Failed', errors: [{ code: 'already_exists' }] })
        };
      }
      if (url.includes('/issues/202/labels') && opts.method === 'POST') {
        return { ok: true, status: 200, json: async () => [{ name: 'backend' }] };
      }
      return { ok: false, status: 404, json: async () => ({}) };
    };
    const raceClient = createGitHubClient('token', 'KartikeyG-world/pycode-intelligence-workbench', raceFetch);
    const raceRes = await handlePullRequestLabeling({ client: raceClient, dispatchPrNumber: 202, rules });
    assert.equal(createRaceAttempts, 1);
    assert.equal(raceRes.handled, true);
    assert.deepEqual(raceRes.appliedLabels, ['backend']);

    // 20c. When a configured label remains unresolvable (e.g. client cannot bootstrap), partial result reports explicitly
    const minimalRepoLabels = ['documentation'];
    const skipClient = createMockLabelerClient({
      files: ['frontend/app/page.tsx', 'docs/README.md'],
      repoLabels: minimalRepoLabels
    });
    const partialRes = await handlePullRequestLabeling({ client: skipClient, event: { pull_request: { number: 101 } }, rules });
    assert.equal(partialRes.handled, false);
    assert.equal(partialRes.partial, true);
    assert.equal(partialRes.action, 'partial_labels_applied');
    assert.deepEqual(partialRes.appliedLabels, ['documentation']);
    assert.deepEqual(partialRes.missingRepositoryLabels, ['frontend']);
    assert.ok(partialRes.warnings.some(w => w.includes("'frontend'")));
  });

  test('21. Partial/malformed page-2 PR files or repository labels fail closed and never apply labels or create partial taxonomy', async () => {
    // 21a. Page 2 of listPullRequestFiles returns malformed non-array -> rejects loudly and never calls addLabels
    let addLabelsCalledFilesCase = false;
    const partialFilesFetch = async (url, opts = {}) => {
      if (url.includes('/pulls/301/files')) {
        const page = new URL(url).searchParams.get('page');
        if (page === '1') {
          return {
            ok: true,
            status: 200,
            json: async () => Array.from({ length: 100 }, (_, i) => ({ filename: `backend/file_${i}.py` }))
          };
        }
        return { ok: true, status: 200, json: async () => ({ unexpected: true }) };
      }
      if (url.includes('/pulls/301')) {
        return { ok: true, status: 200, json: async () => ({ number: 301, body: '', labels: [] }) };
      }
      if (url.includes('/issues/301/labels') && opts.method === 'POST') {
        addLabelsCalledFilesCase = true;
      }
      return { ok: false, status: 404, json: async () => ({}) };
    };
    const partialFilesClient = createGitHubClient('token', 'KartikeyG-world/pycode-intelligence-workbench', partialFilesFetch, { baseDelayMs: 0 });
    await assert.rejects(
      () => handlePullRequestLabeling({ client: partialFilesClient, dispatchPrNumber: 301, rules }),
      /Failed to list changed files for PR #301.*page 2.*expected array/
    );
    assert.equal(addLabelsCalledFilesCase, false, 'Must NEVER apply partial changed-file classification');

    // 21b. Page 2 of listRepositoryLabels fails/returns invalid JSON -> rejects loudly and never creates or adds labels
    let createLabelCalledRepoCase = false;
    let addLabelsCalledRepoCase = false;
    const partialLabelsFetch = async (url, opts = {}) => {
      if (url.includes('/pulls/302/files')) {
        return { ok: true, status: 200, json: async () => [{ filename: 'frontend/app/page.tsx' }] };
      }
      if (url.includes('/pulls/302')) {
        return { ok: true, status: 200, json: async () => ({ number: 302, body: '', labels: [] }) };
      }
      if (url.includes('/repos/KartikeyG-world/pycode-intelligence-workbench/labels') && (!opts.method || opts.method === 'GET')) {
        const page = new URL(url).searchParams.get('page');
        if (page === '1') {
          return {
            ok: true,
            status: 200,
            json: async () => Array.from({ length: 100 }, (_, i) => ({ name: `existing_${i}` }))
          };
        }
        return { ok: false, status: 500, json: async () => ({ message: 'API error' }) };
      }
      if (url.includes('/repos/KartikeyG-world/pycode-intelligence-workbench/labels') && opts.method === 'POST') {
        createLabelCalledRepoCase = true;
      }
      if (url.includes('/issues/302/labels') && opts.method === 'POST') {
        addLabelsCalledRepoCase = true;
      }
      return { ok: false, status: 404, json: async () => ({}) };
    };
    const partialLabelsClient = createGitHubClient('token', 'KartikeyG-world/pycode-intelligence-workbench', partialLabelsFetch, { baseDelayMs: 0 });
    await assert.rejects(
      () => handlePullRequestLabeling({ client: partialLabelsClient, dispatchPrNumber: 302, rules }),
      /Failed to query repository labels for taxonomy verification.*page 2/
    );
    assert.equal(createLabelCalledRepoCase, false, 'Must NEVER bootstrap labels on incomplete taxonomy lookup');
    assert.equal(addLabelsCalledRepoCase, false, 'Must NEVER apply labels on incomplete taxonomy lookup');
  });
});
