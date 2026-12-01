/**
 * Safe pull request discovery for GitHub Actions workflow_run events.
 * Supports same-repository PRs (workflow_run.pull_requests) and fork PRs
 * (where GitHub leaves workflow_run.pull_requests empty) by querying trusted
 * GitHub REST API metadata and strictly verifying commit SHA alignment.
 */

import { fetchWithRetry } from './retry.mjs';

/**
 * Checks whether a candidate PR object matches the workflow run's head commit SHA
 * and repository/branch metadata when present.
 *
 * @param {object} pr
 * @param {object} run
 * @returns {boolean}
 */
function matchesWorkflowRunSha(pr, run) {
  if (!pr || !pr.number) return false;
  if (!run?.head_sha) return true;
  if (pr.head?.sha !== run.head_sha) return false;

  if (run.head_repository?.full_name && pr.head?.repo?.full_name) {
    if (pr.head.repo.full_name !== run.head_repository.full_name) {
      return false;
    }
  }

  if (run.head_branch && pr.head?.ref) {
    if (pr.head.ref !== run.head_branch) {
      return false;
    }
  }

  return true;
}

/**
 * Fetches JSON from GitHub REST API with bounded retries on transient errors.
 *
 * @param {typeof fetch} fetchFn
 * @param {string} url
 * @param {string} token
 * @returns {Promise<{ ok: boolean, status: number, data: any }>}
 */
async function githubGetJson(fetchFn, url, token) {
  const res = await fetchWithRetry(fetchFn, url, {
    headers: {
      'Accept': 'application/vnd.github+json',
      'Authorization': `Bearer ${token}`,
      'X-GitHub-Api-Version': '2022-11-28',
      'User-Agent': 'pycode-maintainer-automation'
    }
  });

  if (!res) {
    throw new Error(`No response received from GitHub API (${url})`);
  }

  if (!res.ok) {
    const errBody = await res.json?.().catch(() => null);
    const err = new Error(`GitHub API error HTTP ${res.status} querying ${url}${errBody ? `: ${JSON.stringify(errBody)}` : ''}`);
    err.status = res.status;
    throw err;
  }

  const data = await res.json();
  return { ok: true, status: res.status, data };
}

/**
 * Resolves and verifies the pull request associated with a workflow_run event.
 * Never guesses a PR number when the SHA correlation cannot be established.
 *
 * @param {object} params
 * @param {object} params.client - GitHub API client ({ owner, repo, getPullRequest?, listPullRequests? })
 * @param {object} params.run - event.workflow_run object
 * @param {typeof fetch} [params.fetchFn] - Fetch function for REST calls
 * @param {string} [params.token] - GitHub token fallback if client lacks REST methods
 * @returns {Promise<{ verified: boolean, prNumber?: number, pr?: object, reason?: string }>}
 */
export async function resolvePullRequestFromWorkflowRun({
  client,
  run,
  fetchFn = globalThis.fetch,
  token = process.env.GITHUB_TOKEN
}) {
  if (!run || typeof run !== 'object') {
    return { verified: false, reason: 'No workflow_run metadata found in event payload' };
  }

  const pullRequests = Array.isArray(run.pull_requests) ? run.pull_requests : [];
  const headSha = run.head_sha || null;

  // 1. Verify pull_requests metadata supplied directly in workflow_run payload
  if (pullRequests.length > 0) {
    const candidate = pullRequests[0];
    if (!candidate?.number) {
      return { verified: false, reason: 'workflow_run.pull_requests entry missing PR number' };
    }

    // Legacy / minimal mock payloads without head_sha preserve direct resolution
    if (!headSha) {
      return { verified: true, prNumber: candidate.number, pr: candidate };
    }

    // Fast path when webhook payload already includes head.sha
    if (candidate.head?.sha) {
      if (candidate.head.sha === headSha) {
        return { verified: true, prNumber: candidate.number, pr: candidate };
      }
      // SHA mismatch on candidate; fall through to API verification / discovery
    } else {
      // Fetch PR details via API to verify commit SHA before trusting association
      let fetchedPr = null;
      if (typeof client?.getPullRequest === 'function') {
        fetchedPr = await client.getPullRequest(candidate.number);
      } else if (client?.owner && client?.repo && fetchFn) {
        const res = await githubGetJson(
          fetchFn,
          `https://api.github.com/repos/${client.owner}/${client.repo}/pulls/${candidate.number}`,
          token
        );
        fetchedPr = res.data;
      }

      if (fetchedPr && fetchedPr.head?.sha === headSha) {
        return { verified: true, prNumber: fetchedPr.number || candidate.number, pr: fetchedPr };
      }
      if (fetchedPr) {
        return {
          verified: false,
          reason: `Pull request #${candidate.number} head SHA (${fetchedPr.head?.sha || 'unknown'}) does not match workflow_run head_sha (${headSha})`
        };
      }
    }
  }

  // 2. Fallback discovery for fork PRs (where workflow_run.pull_requests is empty)
  if (!headSha) {
    return { verified: false, reason: 'No associated pull request found in workflow_run metadata and workflow_run.head_sha is missing' };
  }

  const owner = client?.owner;
  const repo = client?.repo;

  // 2a. Targeted head query using fork owner + branch if available
  const headRepoFull = run.head_repository?.full_name || '';
  const headOwner = run.head_repository?.owner?.login || (headRepoFull.includes('/') ? headRepoFull.split('/')[0] : '');
  const headBranch = run.head_branch || '';

  if (headOwner && headBranch) {
    const headParam = `${headOwner}:${headBranch}`;
    let data = null;
    if (typeof client?.listPullRequests === 'function') {
      data = await client.listPullRequests({ state: 'open', head: headParam });
    } else if (owner && repo && fetchFn) {
      const url = `https://api.github.com/repos/${owner}/${repo}/pulls?state=open&head=${encodeURIComponent(headParam)}&per_page=100`;
      const res = await githubGetJson(fetchFn, url, token);
      data = res.data;
    }

    if (!Array.isArray(data)) {
      throw new Error(`Malformed pull requests payload for head ${headParam}: expected array`);
    }

    const exactMatches = data.filter(pr => matchesWorkflowRunSha(pr, run));
    if (exactMatches.length === 1) {
      return { verified: true, prNumber: exactMatches[0].number, pr: exactMatches[0] };
    }
    if (exactMatches.length > 1) {
      return {
        verified: false,
        reason: `Ambiguous pull request association: ${exactMatches.length} open PRs matched head ${headParam} at SHA ${headSha}`
      };
    }
  }

  // 2b. Paginated search through open PRs (and recently closed PRs if not open) for exact SHA match
  if (typeof client?.listPullRequests === 'function') {
    const allPrs = await client.listPullRequests({ state: 'all' });
    if (!Array.isArray(allPrs)) {
      throw new Error('Malformed pull requests payload returned by listPullRequests: expected array');
    }
    const exactMatches = allPrs.filter(pr => matchesWorkflowRunSha(pr, run));
    if (exactMatches.length === 1) {
      return { verified: true, prNumber: exactMatches[0].number, pr: exactMatches[0] };
    }
    if (exactMatches.length > 1) {
      return {
        verified: false,
        reason: `Ambiguous pull request association: ${exactMatches.length} PRs matched workflow_run head_sha ${headSha}`
      };
    }
    return {
      verified: false,
      reason: `No pull request found matching workflow_run head_sha ${headSha}`
    };
  }

  if (owner && repo && fetchFn) {
    for (const state of ['open', 'closed']) {
      let page = 1;
      const perPage = 100;
      const maxPages = state === 'open' ? 10 : 2;
      const matches = [];

      while (page <= maxPages) {
        const url = `https://api.github.com/repos/${owner}/${repo}/pulls?state=${state}&per_page=${perPage}&page=${page}`;
        const { data } = await githubGetJson(fetchFn, url, token);
        if (!Array.isArray(data)) {
          throw new Error(`Malformed pull requests payload on page ${page} (state=${state}): expected array`);
        }
        if (data.length === 0) {
          break;
        }
        for (const pr of data) {
          if (matchesWorkflowRunSha(pr, run)) {
            matches.push(pr);
          }
        }
        if (data.length < perPage) {
          break;
        }
        page++;
      }

      if (matches.length === 1) {
        return { verified: true, prNumber: matches[0].number, pr: matches[0] };
      }
      if (matches.length > 1) {
        return {
          verified: false,
          reason: `Ambiguous pull request association: ${matches.length} ${state} PRs matched workflow_run head_sha ${headSha}`
        };
      }
    }
  }

  return {
    verified: false,
    reason: `No pull request found matching workflow_run head_sha ${headSha}`
  };
}
