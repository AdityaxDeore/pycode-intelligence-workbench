import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { handleIssueOpened } from '../scripts/issue-intake.mjs';
import { MARKERS } from '../scripts/lib/constants.mjs';

function createMockClient({ comments = [], errors = {} } = {}) {
  const state = {
    comments: [...comments],
    createdComments: [],
    errors
  };

  return {
    owner: 'KartikeyG-world',
    repo: 'pycode-intelligence-workbench',
    state,
    async listIssueComments() {
      if (state.errors.listIssueComments) {
        throw new Error(state.errors.listIssueComments);
      }
      return [...state.comments];
    },
    async createComment(issueNumber, body) {
      if (state.errors.createComment) {
        throw new Error(state.errors.createComment);
      }
      const comment = { id: Date.now(), user: { login: 'github-actions[bot]', type: 'Bot' }, body };
      state.comments.push(comment);
      state.createdComments.push({ issueNumber, body });
      return comment;
    }
  };
}

describe('Issue Intake Automation Tests', () => {
  test('posts welcome comment for newly opened human issue', async () => {
    const client = createMockClient();
    const res = await handleIssueOpened({
      client,
      event: { action: 'opened', issue: { number: 12, user: { login: 'alice', type: 'User' } } }
    });
    assert.equal(res.handled, true);
    assert.equal(res.action, 'welcome_posted');
    assert.equal(client.state.createdComments.length, 1);
    assert.ok(client.state.createdComments[0].body.includes(MARKERS.ISSUE_INTAKE));
  });

  test('ignores spoofed user marker and prevents duplicate trusted bot comment', async () => {
    const spoofClient = createMockClient({
      comments: [{ id: 1, user: { login: 'attacker', type: 'User' }, body: MARKERS.ISSUE_INTAKE }]
    });
    const spoofRes = await handleIssueOpened({
      client: spoofClient,
      event: { action: 'opened', issue: { number: 12, user: { login: 'alice', type: 'User' } } }
    });
    assert.equal(spoofRes.handled, true);

    const botClient = createMockClient({
      comments: [{ id: 2, user: { login: 'github-actions[bot]', type: 'Bot' }, body: MARKERS.ISSUE_INTAKE }]
    });
    const botRes = await handleIssueOpened({
      client: botClient,
      event: { action: 'opened', issue: { number: 12, user: { login: 'alice', type: 'User' } } }
    });
    assert.equal(botRes.handled, false);
    assert.equal(botRes.reason, 'Welcome message already posted');
  });

  test('fails visibly when listing comments fails', async () => {
    const client = createMockClient({ errors: { listIssueComments: 'HTTP 502 Bad Gateway' } });
    await assert.rejects(
      async () => handleIssueOpened({
        client,
        event: { action: 'opened', issue: { number: 12, user: { login: 'alice', type: 'User' } } }
      }),
      /502 Bad Gateway/
    );
  });

  test('reconciles persisted welcome comment after ambiguous createComment error without duplicating', async () => {
    let createCalls = 0;
    let listCalls = 0;
    const commentsOnServer = [];
    const client = {
      owner: 'KartikeyG-world',
      repo: 'pycode-intelligence-workbench',
      async listIssueComments() {
        listCalls++;
        return [...commentsOnServer];
      },
      async createComment(issueNumber, body) {
        createCalls++;
        commentsOnServer.push({ id: 501, user: { login: 'github-actions[bot]', type: 'Bot' }, body });
        throw new Error('ETIMEDOUT');
      }
    };

    const res = await handleIssueOpened({
      client,
      event: { action: 'opened', issue: { number: 15, user: { login: 'alice', type: 'User' } } }
    });
    assert.equal(res.handled, true);
    assert.equal(res.action, 'welcome_posted');
    assert.equal(res.reconciled, true);
    assert.equal(commentsOnServer.length, 1);
    assert.equal(commentsOnServer[0].id, 501);
    assert.equal(createCalls, 1);
    assert.equal(listCalls, 2);
  });

  test('failed lookup blocks recovery POST and ambiguous recovery POST reconciles without third POST', async () => {
    let lookupFailPosts = 0;
    let lists = 0;
    const lookupFailClient = {
      owner: 'KartikeyG-world',
      repo: 'pycode-intelligence-workbench',
      async listIssueComments() {
        lists++;
        if (lists === 1) return [];
        throw new Error('HTTP 503 Unavailable');
      },
      async createComment() {
        lookupFailPosts++;
        throw new Error('ETIMEDOUT');
      }
    };
    await assert.rejects(
      () => handleIssueOpened({
        client: lookupFailClient,
        event: { action: 'opened', issue: { number: 16, user: { login: 'alice', type: 'User' } } }
      }),
      /aborting without duplicate POST/
    );
    assert.equal(lookupFailPosts, 1);

    let postCalls = 0;
    const serverComments = [];
    const recoveryTimeoutClient = {
      owner: 'KartikeyG-world',
      repo: 'pycode-intelligence-workbench',
      async listIssueComments() {
        return [...serverComments];
      },
      async createComment(issueNumber, body) {
        postCalls++;
        if (postCalls === 2) {
          serverComments.push({ id: 502, user: { login: 'github-actions[bot]', type: 'Bot' }, body });
        }
        throw new Error('ETIMEDOUT');
      }
    };
    const res = await handleIssueOpened({
      client: recoveryTimeoutClient,
      event: { action: 'opened', issue: { number: 17, user: { login: 'alice', type: 'User' } } }
    });
    assert.equal(res.handled, true);
    assert.equal(res.reconciled, true);
    assert.equal(postCalls, 2, 'Must reconcile after ambiguous recovery POST without issuing a third POST');
  });
});
