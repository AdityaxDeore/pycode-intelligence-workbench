/**
 * Issue intake automation script.
 * Sends a welcome response with claiming instructions and WOCS policy
 * when an issue is opened, avoiding duplicate comments.
 */

import { MARKERS, welcomeIssue } from './lib/response-templates.mjs';
import { isTrustedBotComment } from './lib/constants.mjs';
import { createCommentWithMarkerReconciliation } from './lib/retry.mjs';

/**
 * Handles newly opened issue event.
 *
 * @param {object} params
 * @param {object} params.client - GitHub API client
 * @param {object} params.event - Webhook event payload
 * @returns {Promise<{ handled: boolean, action?: string, reason?: string }>}
 */
export async function handleIssueOpened({ client, event }) {
  const { action, issue } = event;

  if (action !== 'opened') {
    return { handled: false, reason: `Ignored action: ${action}` };
  }

  // Do not process pull requests
  if (issue.pull_request) {
    return { handled: false, reason: 'Ignored pull request' };
  }

  const author = issue.user;
  if (!author || author.type === 'Bot' || author.login.endsWith('[bot]')) {
    return { handled: false, reason: 'Ignored bot author' };
  }

  const issueNumber = issue.number;

  // Check for existing trusted bot welcome comments across all pages to prevent duplicates
  const comments = await client.listIssueComments(issueNumber);
  if (!Array.isArray(comments)) {
    throw new Error(`Failed to check existing comments on issue #${issueNumber}: malformed comments payload`);
  }
  const alreadyWelcomed = comments.some(
    c => isTrustedBotComment(c) && c.body && c.body.includes(MARKERS.ISSUE_INTAKE)
  );
  if (alreadyWelcomed) {
    return { handled: false, reason: 'Welcome message already posted' };
  }

  // Post welcome comment with marker-reconciliation recovery on ambiguous failures
  const welcomeBody = welcomeIssue(author.login, client.owner, client.repo);
  const writeResult = await createCommentWithMarkerReconciliation({
    client,
    issueNumber,
    body: welcomeBody,
    marker: MARKERS.ISSUE_INTAKE,
    isTrustedComment: isTrustedBotComment
  });

  if (writeResult.reconciled) {
    return { handled: true, action: 'welcome_posted', reconciled: true };
  }

  return { handled: true, action: 'welcome_posted' };
}

// CLI runner
if (process.env.GITHUB_EVENT_PATH && process.argv[1]?.endsWith('issue-intake.mjs')) {
  import('node:fs').then(async fs => {
    try {
      const { createGitHubClient } = await import('./issue-command.mjs');
      const eventPath = process.env.GITHUB_EVENT_PATH;
      const event = JSON.parse(fs.readFileSync(eventPath, 'utf8'));
      const token = process.env.GITHUB_TOKEN;
      const repo = process.env.GITHUB_REPOSITORY;

      if (!token || !repo) {
        console.error('Missing GITHUB_TOKEN or GITHUB_REPOSITORY');
        process.exit(1);
      }

      const client = createGitHubClient(token, repo);
      const result = await handleIssueOpened({ client, event });
      console.log('Result:', JSON.stringify(result));
    } catch (error) {
      console.error('Fatal error during issue intake:', error);
      process.exit(1);
    }
  });
}
