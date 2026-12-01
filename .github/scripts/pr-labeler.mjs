/**
 * Automatic pull request labeling script.
 * Classifies changed files via .github/labeler.yml and safely propagates
 * allowlisted labels (including 'wocs') from a verified linked issue.
 *
 * Governance & safety guarantees:
 * - Additive & idempotent: never overwrites or removes manually applied labels.
 * - Maintainer-controlled difficulty: never infers or modifies level 1 / level 2 / level 3.
 * - Taxonomy-aware: checks existing repository labels first and idempotently bootstraps
 *   missing configured category labels without overwriting existing label definitions.
 * - Fails loudly on GitHub API authorization, rate-limit, or server failures, and never
 *   silently reports success if configured labels remain unapplied.
 */

import { extractAllLinkedIssueNumbers } from './lib/command-parser.mjs';
import {
  loadLabelerConfig,
  classifyChangedFiles,
  PROPAGATABLE_ISSUE_LABELS,
  DIFFICULTY_LEVEL_LABELS,
  CATEGORY_LABEL_DEFINITIONS
} from './lib/labeler-config.mjs';

const MALFORMED_ISSUE_REF_PATTERN = /(?:close|closes|closed|fix|fixes|fixed|resolve|resolves|resolved)[:\s]+#(?!\d+\b)(?!<!--)/i;

/**
 * Normalizes a GitHub label object or string to its name.
 *
 * @param {string | { name?: string }} label
 * @returns {string}
 */
function labelNameOf(label) {
  return typeof label === 'string' ? label : (label?.name || '');
}

/**
 * Checks whether an error represents an HTTP 404 Not Found response.
 *
 * @param {any} err
 * @returns {boolean}
 */
function isNotFoundError(err) {
  return err?.status === 404 || /\b404\b|not found/i.test(err?.message || '');
}

/**
 * Checks whether an error represents an HTTP 422 Unprocessable Entity (e.g. concurrent already_exists).
 *
 * @param {any} err
 * @returns {boolean}
 */
function isAlreadyExistsOrValidationError(err) {
  return err?.status === 422 || /\b422\b|already_exists/i.test(err?.message || '');
}

/**
 * Builds a case-insensitive lookup map from lowercase label name -> authoritative repo label name.
 *
 * @param {Array<string | { name?: string }>} repoLabels
 * @returns {Map<string, string>}
 */
function indexRepositoryLabels(repoLabels) {
  const byLower = new Map();
  for (const lbl of repoLabels || []) {
    const name = labelNameOf(lbl);
    if (name) {
      byLower.set(name.toLowerCase(), name);
    }
  }
  return byLower;
}

/**
 * Executes automatic PR labeling from pull_request_target or workflow_dispatch/call context.
 *
 * @param {object} params
 * @param {object} params.client - GitHub API client
 * @param {object} [params.event] - GitHub Actions event payload
 * @param {number|string} [params.dispatchPrNumber] - Explicit PR number override
 * @param {Record<string, string[]>} [params.rules] - Optional preloaded labeler rules
 * @param {string} [params.labelerConfigPath] - Optional path to .github/labeler.yml
 * @returns {Promise<object>} Structured labeling result
 */
export async function handlePullRequestLabeling({
  client,
  event = {},
  dispatchPrNumber,
  rules,
  labelerConfigPath
}) {
  const rawPrNumber = event?.pull_request?.number || dispatchPrNumber || event?.inputs?.pr_number;
  if (!rawPrNumber) {
    return {
      handled: false,
      action: 'skipped_missing_pr',
      reason: 'No pull request number found in event payload or dispatch inputs'
    };
  }

  const prNumber = parseInt(String(rawPrNumber), 10);
  if (isNaN(prNumber) || prNumber <= 0) {
    throw new Error(`Invalid pull request number: ${rawPrNumber}`);
  }

  // Always refresh authoritative PR details from GitHub REST API
  let pr;
  try {
    pr = await client.getPullRequest(prNumber);
  } catch (err) {
    throw new Error(`Failed to retrieve PR #${prNumber} details: ${err.message}`);
  }

  const existingLabels = (pr.labels || []).map(labelNameOf).filter(Boolean);
  const existingSet = new Set(existingLabels);
  const warnings = [];

  // Observe existing maintainer difficulty labels (never overwrite or add)
  const existingDifficultyLevels = existingLabels.filter(l => DIFFICULTY_LEVEL_LABELS.has(l));
  if (existingDifficultyLevels.length > 1) {
    warnings.push(
      `PR #${prNumber} already carries conflicting difficulty labels (${existingDifficultyLevels.join(', ')}); leaving maintainer resolution via /level.`
    );
  }

  // 1. Classify changed files using .github/labeler.yml rules
  const activeRules = rules || loadLabelerConfig(labelerConfigPath);
  let changedFiles;
  try {
    changedFiles = await client.listPullRequestFiles(prNumber);
  } catch (err) {
    throw new Error(`Failed to list changed files for PR #${prNumber}: ${err.message}`);
  }

  const categoryLabels = classifyChangedFiles(changedFiles, activeRules)
    .filter(l => !DIFFICULTY_LEVEL_LABELS.has(l));

  // 2. Inspect linked issue reference for allowlisted propagation (including wocs)
  const prBody = pr.body || '';
  const linkedNumbers = extractAllLinkedIssueNumbers(prBody);
  const propagatedLabels = [];
  let linkedIssueStatus = 'none';

  if (linkedNumbers.length === 0) {
    if (MALFORMED_ISSUE_REF_PATTERN.test(prBody)) {
      linkedIssueStatus = 'malformed';
      warnings.push(`PR #${prNumber} contains a malformed closing issue reference; skipping linked-issue label propagation.`);
    }
  } else if (linkedNumbers.length > 1) {
    linkedIssueStatus = 'ambiguous_multiple';
    warnings.push(
      `PR #${prNumber} links multiple issues (#${linkedNumbers.join(', #')}); skipping automatic linked-issue label propagation to avoid ambiguity.`
    );
  } else {
    const linkedIssueNum = linkedNumbers[0];
    let linkedIssue = null;
    try {
      linkedIssue = await client.getIssue(linkedIssueNum);
    } catch (err) {
      if (isNotFoundError(err)) {
        linkedIssueStatus = 'not_found';
        warnings.push(`Linked issue #${linkedIssueNum} does not exist or could not be found (404); skipping linked-issue label propagation.`);
      } else {
        throw new Error(`Failed to fetch linked issue #${linkedIssueNum} for PR #${prNumber}: ${err.message}`);
      }
    }

    if (linkedIssue) {
      if (linkedIssue.pull_request) {
        linkedIssueStatus = 'referenced_is_pr';
        warnings.push(`Linked reference #${linkedIssueNum} is a pull request rather than an issue; skipping linked-issue label propagation.`);
      } else {
        linkedIssueStatus = 'verified';
        const issueLabels = (linkedIssue.labels || []).map(labelNameOf).filter(Boolean);
        for (const lbl of issueLabels) {
          if (PROPAGATABLE_ISSUE_LABELS.has(lbl) && !DIFFICULTY_LEVEL_LABELS.has(lbl)) {
            propagatedLabels.push(lbl);
          }
        }
      }
    }
  }

  // Deduplicate candidate labels while preserving deterministic order
  const candidateLabels = [];
  for (const lbl of [...categoryLabels, ...propagatedLabels]) {
    if (!candidateLabels.includes(lbl)) {
      candidateLabels.push(lbl);
    }
  }

  const missingCandidates = candidateLabels.filter(lbl => !existingSet.has(lbl));
  const alreadyPresentLabels = candidateLabels.filter(lbl => existingSet.has(lbl));

  // 3. Validate against actual repository label taxonomy and idempotently bootstrap missing category labels
  let labelsToApply = missingCandidates;
  const missingRepositoryLabels = [];
  const bootstrappedLabels = [];

  if (missingCandidates.length > 0 && typeof client.listRepositoryLabels === 'function') {
    let repoLabels;
    try {
      repoLabels = await client.listRepositoryLabels();
    } catch (err) {
      throw new Error(`Failed to query repository labels for taxonomy verification: ${err.message}`);
    }

    let repoLabelsByLower = indexRepositoryLabels(repoLabels);

    // Bootstrap missing category labels that have canonical metadata definitions
    if (typeof client.createLabel === 'function') {
      for (const lbl of missingCandidates) {
        if (repoLabelsByLower.has(lbl.toLowerCase())) {
          continue;
        }
        const def = CATEGORY_LABEL_DEFINITIONS[lbl];
        if (!def) {
          continue;
        }

        try {
          const created = await client.createLabel(def);
          const createdName = labelNameOf(created) || def.name;
          repoLabelsByLower.set(createdName.toLowerCase(), createdName);
          bootstrappedLabels.push(createdName);
        } catch (createErr) {
          if (isAlreadyExistsOrValidationError(createErr)) {
            // Concurrent workflow run may have created the label first; re-fetch and verify
            let refreshed;
            try {
              refreshed = await client.listRepositoryLabels();
            } catch (refreshErr) {
              throw new Error(
                `Concurrent label creation returned 422 for '${lbl}' and re-verification failed: ${refreshErr.message}`
              );
            }
            repoLabelsByLower = indexRepositoryLabels(refreshed);
            if (!repoLabelsByLower.has(lbl.toLowerCase())) {
              throw new Error(
                `GitHub rejected creation of configured label '${lbl}' (${createErr.message}) and label is still absent`
              );
            }
          } else {
            throw new Error(`Failed to create missing repository label '${lbl}': ${createErr.message}`);
          }
        }
      }
    }

    labelsToApply = [];
    for (const lbl of missingCandidates) {
      const canonicalExisting = repoLabelsByLower.get(lbl.toLowerCase());
      if (canonicalExisting) {
        labelsToApply.push(canonicalExisting);
      } else {
        missingRepositoryLabels.push(lbl);
        warnings.push(
          `Configured label '${lbl}' does not exist in repository label taxonomy and was skipped.`
        );
      }
    }
  }

  // 4. Apply verified missing labels additively
  if (labelsToApply.length > 0) {
    try {
      await client.addLabels(prNumber, labelsToApply);
    } catch (err) {
      throw new Error(`Failed to apply labels [${labelsToApply.join(', ')}] to PR #${prNumber}: ${err.message}`);
    }
  }

  const partial = missingRepositoryLabels.length > 0;
  let action;
  if (partial) {
    action = labelsToApply.length > 0 ? 'partial_labels_applied' : 'missing_labels_skipped';
  } else {
    action = labelsToApply.length > 0 ? 'labels_applied' : 'no_new_labels_needed';
  }

  return {
    handled: !partial,
    partial,
    prNumber,
    action,
    categoryLabels,
    propagatedLabels,
    bootstrappedLabels,
    appliedLabels: labelsToApply,
    alreadyPresentLabels,
    missingRepositoryLabels,
    linkedIssueStatus,
    warnings
  };
}

// CLI runner for GitHub Actions workflow
if (process.env.GITHUB_EVENT_PATH && process.argv[1]?.endsWith('pr-labeler.mjs')) {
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
      const result = await handlePullRequestLabeling({
        client,
        event,
        dispatchPrNumber: process.env.DISPATCH_PR_NUMBER
      });

      if (result.warnings?.length > 0) {
        for (const warning of result.warnings) {
          console.warn(`::warning::${warning}`);
        }
      }

      console.log('PR Labeler Result:', JSON.stringify(result));
      if (result.missingRepositoryLabels?.length > 0) {
        console.error(
          `::error::Configured repository labels missing and could not be applied: ${result.missingRepositoryLabels.join(', ')}`
        );
        process.exit(1);
      }
      process.exit(0);
    } catch (error) {
      console.error('Fatal error during pull request labeling:', error?.message || error);
      process.exit(1);
    }
  });
}
