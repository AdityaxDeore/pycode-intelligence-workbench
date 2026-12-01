/**
 * Pull request intake automation script.
 * Sends a welcoming contributor onboarding comment with contribution guidelines,
 * next steps, and official WhatsApp group invitation when a human contributor
 * opens or reopens a pull request, avoiding duplicate comments.
 */

import { MARKERS, isTrustedBotComment } from './lib/constants.mjs';
import * as templates from './lib/response-templates.mjs';
import { createCommentWithMarkerReconciliation } from './lib/retry.mjs';
import { resolvePullRequestFromWorkflowRun } from './lib/workflow-run-pr.mjs';

const SUPPORTED_PR_ACTIONS = new Set(['opened', 'reopened']);

/**
 * Handles pull request intake event.
 * Primary path: direct pull_request_target / pull_request (opened, reopened) and workflow_dispatch.
 * Fallback path: workflow_run events with SHA-verified PR resolution.
 *
 * @param {object} params
 * @param {object} params.client - GitHub API client
 * @param {object} params.event - Webhook event payload
 * @param {number|string} [params.dispatchPrNumber] - Optional workflow_dispatch PR number override
 * @returns {Promise<{ handled: boolean, action?: string, reason?: string }>}
 */
export async function handlePullRequestIntake({ client, event = {}, dispatchPrNumber }) {
  let pr = event?.pull_request;

  // Support workflow_dispatch via explicit PR number
  const dispatchNum = dispatchPrNumber || event?.inputs?.pr_number;
  if (!pr && dispatchNum) {
    const num = parseInt(String(dispatchNum), 10);
    if (isNaN(num) || num <= 0) {
      return { handled: false, reason: `Invalid dispatch PR number: ${dispatchNum}` };
    }
    try {
      pr = await client.getPullRequest(num);
    } catch (err) {
      throw new Error(`Failed to retrieve pull request details for PR #${num}: ${err.message}`);
    }
  }

  // Fallback support for workflow_run events (resolves fork PRs via API & SHA verification)
  if (!pr && event?.workflow_run) {
    const resolution = await resolvePullRequestFromWorkflowRun({
      client,
      run: event.workflow_run
    });

    if (!resolution.verified || !resolution.prNumber) {
      return {
        handled: false,
        reason: resolution.reason || 'No associated pull request found in workflow_run metadata'
      };
    }

    if (resolution.pr?.user) {
      pr = resolution.pr;
    } else {
      try {
        pr = await client.getPullRequest(resolution.prNumber);
      } catch (err) {
        return {
          handled: false,
          reason: `Failed to retrieve pull request details for PR #${resolution.prNumber}: ${err.message}`
        };
      }
    }
  }

  if (!pr) {
    return { handled: false, reason: 'No pull request found in event payload' };
  }

  // Filter: Ignore unsupported direct PR actions (e.g. synchronize, closed, edited)
  if (event.action && !event.workflow_run && !SUPPORTED_PR_ACTIONS.has(event.action)) {
    return { handled: false, reason: `Ignored pull request action: ${event.action}` };
  }

  // Filter: Ignore bot authors
  const author = pr.user;
  if (!author || author.type === 'Bot' || author.login?.endsWith('[bot]')) {
    return { handled: false, reason: 'Ignored bot author' };
  }

  const prNumber = pr.number;
  if (!prNumber) {
    return { handled: false, reason: 'Pull request payload missing number' };
  }

  // Paged search through existing comments to ensure idempotency and prevent duplicate comments.
  // Strictly verifies comment authorship so user-posted spoofed markers cannot suppress onboarding.
  let comments;
  try {
    comments = await client.listIssueComments(prNumber);
  } catch (err) {
    throw new Error(`Failed to check existing comments on PR #${prNumber}: ${err.message}`);
  }

  const alreadyWelcomed = Array.isArray(comments) && comments.some(
    c => isTrustedBotComment(c) && c.body && c.body.includes(MARKERS.PR_INTAKE)
  );
  if (!Array.isArray(comments)) {
    throw new Error(`Failed to check existing comments on PR #${prNumber}: malformed comments payload`);
  }
  if (alreadyWelcomed) {
    return { handled: false, reason: 'PR intake comment already posted' };
  }

  // Post onboarding welcome comment with marker-reconciliation recovery on ambiguous failures
  const welcomeBody = templates.welcomePullRequest(
    author.login,
    prNumber,
    client?.owner,
    client?.repo
  );
  const writeResult = await createCommentWithMarkerReconciliation({
    client,
    issueNumber: prNumber,
    body: welcomeBody,
    marker: MARKERS.PR_INTAKE,
    isTrustedComment: isTrustedBotComment
  });

  if (writeResult.reconciled) {
    return { handled: true, action: 'pr_intake_welcome_posted', reconciled: true };
  }

  return { handled: true, action: 'pr_intake_welcome_posted' };
}

// CLI runner for GitHub Actions workflow
if (process.env.GITHUB_EVENT_PATH && process.argv[1]?.endsWith('pr-intake.mjs')) {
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
      const result = await handlePullRequestIntake({
        client,
        event,
        dispatchPrNumber: process.env.DISPATCH_PR_NUMBER
      });
      console.log('PR Intake Result:', JSON.stringify(result));
      process.exit(0);
    } catch (error) {
      console.error('Fatal error during pull request intake execution:', error);
      process.exit(1);
    }
  });
}
