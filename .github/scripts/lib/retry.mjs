/**
 * Shared method-aware bounded retry/backoff helpers for GitHub REST API calls.
 *
 * Retry policy:
 * - Safe read methods (GET, HEAD): bounded retries allowed on transient network errors,
 *   408 Request Timeout, 429 Too Many Requests, and 5xx responses.
 * - Mutating methods (POST, PATCH, PUT, DELETE): NEVER retried automatically by default.
 *   Specific demonstrably idempotent writes (e.g., additive label application or exact
 *   comment-body replacement) must opt in explicitly via `{ idempotent: true }`.
 * - Permanent client/authorization errors (401, 403, 404, 422, etc.) are never retried.
 */

const TRANSIENT_STATUS_CODES = new Set([408, 429]);
const SAFE_READ_METHODS = new Set(['GET', 'HEAD']);

/**
 * Determines whether an HTTP status code is transient and eligible for bounded retry.
 *
 * @param {number} status
 * @returns {boolean}
 */
export function isTransientHttpStatus(status) {
  return TRANSIENT_STATUS_CODES.has(status) || (status >= 500 && status <= 599);
}

/**
 * Determines whether an HTTP request method is eligible for automatic retry under the given options.
 * Safe read methods (GET, HEAD) retry by default unless `idempotent: false`.
 * Mutating methods (POST, PATCH, PUT, DELETE) require explicit `idempotent: true`.
 *
 * @param {string} [method='GET']
 * @param {object} [retryOptions]
 * @param {boolean} [retryOptions.idempotent]
 * @returns {boolean}
 */
export function isMethodRetryAllowed(method = 'GET', retryOptions = {}) {
  const normalizedMethod = String(method || 'GET').toUpperCase();
  if (SAFE_READ_METHODS.has(normalizedMethod)) {
    return retryOptions.idempotent !== false;
  }
  return retryOptions.idempotent === true;
}

/**
 * Determines whether an error thrown during a marker-guarded write represents an ambiguous
 * network/timeout failure or transient server/rate-limit response (where server state
 * may or may not have persisted), vs. a permanent 4xx client/authorization failure.
 *
 * @param {any} err
 * @returns {boolean}
 */
export function isAmbiguousOrTransientWriteError(err) {
  if (!err) return false;
  if (typeof err.status === 'number') {
    return isTransientHttpStatus(err.status);
  }
  const msg = String(err.message || err);
  const statusMatch = msg.match(/\b(?:HTTP|GitHub API error|status[:=]?)\s*(\d{3})\b/i);
  if (statusMatch) {
    const parsedStatus = parseInt(statusMatch[1], 10);
    return isTransientHttpStatus(parsedStatus);
  }
  return true;
}

/**
 * Checks whether fetch input and options can be cleanly reused across retry attempts.
 * Streams and pre-constructed Request instances cannot be safely replayed after consumption.
 *
 * @param {string | Request} url
 * @param {RequestInit} [fetchOptions]
 * @returns {boolean}
 */
function hasReusableRequestResources(url, fetchOptions = {}) {
  if (typeof url !== 'string') {
    return false;
  }
  const body = fetchOptions?.body;
  if (body === undefined || body === null) {
    return true;
  }
  if (typeof body === 'string' || body instanceof URLSearchParams || ArrayBuffer.isView(body) || body instanceof ArrayBuffer) {
    return true;
  }
  return false;
}

/**
 * Clones shallow request options per attempt so fetch implementations cannot mutate headers/state across retries.
 *
 * @param {RequestInit} [fetchOptions]
 * @returns {RequestInit}
 */
function cloneAttemptOptions(fetchOptions = {}) {
  if (!fetchOptions || typeof fetchOptions !== 'object') {
    return {};
  }
  const cloned = { ...fetchOptions };
  if (fetchOptions.headers && !(fetchOptions.headers instanceof Headers)) {
    cloned.headers = { ...fetchOptions.headers };
  }
  return cloned;
}

/**
 * Sleeps for the specified number of milliseconds.
 *
 * @param {number} ms
 * @returns {Promise<void>}
 */
function delay(ms) {
  if (!ms || ms <= 0) {
    return Promise.resolve();
  }
  return new Promise(resolve => setTimeout(resolve, ms));
}

/**
 * Computes bounded retry delay, respecting Retry-After header when present.
 *
 * @param {Response | null} res
 * @param {number} attempt - 1-based attempt number that just failed
 * @param {number} baseDelayMs
 * @param {number} maxDelayMs
 * @returns {number}
 */
function computeRetryDelayMs(res, attempt, baseDelayMs, maxDelayMs) {
  if (baseDelayMs <= 0) {
    return 0;
  }

  const retryAfterHeader = res?.headers?.get?.('retry-after');
  if (retryAfterHeader) {
    const seconds = Number(retryAfterHeader);
    if (!Number.isNaN(seconds) && seconds >= 0) {
      return Math.min(seconds * 1000, maxDelayMs);
    }
  }

  return Math.min(baseDelayMs * (2 ** (attempt - 1)), maxDelayMs);
}

/**
 * Executes a fetch call with method-aware bounded retry/backoff.
 * Non-idempotent writes (e.g., POST comment, POST dispatchWorkflow, DELETE assignees)
 * execute strictly once unless `retryOptions.idempotent === true` is passed explicitly.
 *
 * @param {typeof fetch} fetchFn
 * @param {string} url
 * @param {RequestInit} [fetchOptions]
 * @param {object} [retryOptions]
 * @param {number} [retryOptions.maxAttempts=3]
 * @param {number} [retryOptions.baseDelayMs]
 * @param {number} [retryOptions.maxDelayMs=5000]
 * @param {boolean} [retryOptions.idempotent]
 * @returns {Promise<Response>}
 */
export async function fetchWithRetry(fetchFn, url, fetchOptions = {}, retryOptions = {}) {
  const method = String(fetchOptions?.method || 'GET').toUpperCase();
  const reusable = hasReusableRequestResources(url, fetchOptions);
  const allowRetry = reusable && isMethodRetryAllowed(method, retryOptions);
  const maxAttempts = allowRetry ? Math.max(1, retryOptions.maxAttempts ?? 3) : 1;
  const defaultDelay = fetchFn === globalThis.fetch ? 500 : 0;
  const baseDelayMs = retryOptions.baseDelayMs ?? defaultDelay;
  const maxDelayMs = retryOptions.maxDelayMs ?? 5000;
  const sleepFn = typeof retryOptions.sleepFn === 'function' ? retryOptions.sleepFn : delay;

  let lastError = null;

  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    try {
      const res = await fetchFn(url, cloneAttemptOptions(fetchOptions));
      if (allowRetry && res && !res.ok && isTransientHttpStatus(res.status) && attempt < maxAttempts) {
        const waitMs = computeRetryDelayMs(res, attempt, baseDelayMs, maxDelayMs);
        await sleepFn(waitMs);
        continue;
      }
      return res;
    } catch (err) {
      lastError = err;
      if (!allowRetry) {
        throw err;
      }
      // Do not retry errors that carry an explicit permanent HTTP status
      if (err?.status && !isTransientHttpStatus(err.status)) {
        throw err;
      }
      if (attempt < maxAttempts) {
        const waitMs = computeRetryDelayMs(null, attempt, baseDelayMs, maxDelayMs);
        await sleepFn(waitMs);
        continue;
      }
    }
  }

  throw lastError;
}

/**
 * Safely lists and validates paginated comments for marker reconciliation.
 */
async function findTrustedMarkerComment({ client, issueNumber, marker, isTrustedComment, initialErr }) {
  if (typeof client?.listIssueComments !== 'function') {
    throw new Error(
      `Comment POST failed (${initialErr.message}) and client lacks listIssueComments for reconciliation`
    );
  }

  let refreshedComments;
  try {
    refreshedComments = await client.listIssueComments(issueNumber);
  } catch (lookupErr) {
    throw new Error(
      `Comment POST failed (${initialErr.message}) and reconciliation lookup failed (${lookupErr.message}); aborting without duplicate POST`
    );
  }

  if (!Array.isArray(refreshedComments)) {
    throw new Error(
      `Comment POST failed (${initialErr.message}) and reconciliation lookup returned malformed comments payload; aborting without duplicate POST`
    );
  }

  return (
    refreshedComments.find(
      c => isTrustedComment(c) && typeof c.body === 'string' && c.body.includes(marker)
    ) || null
  );
}

/**
 * Creates a marker-guarded comment safely, reconciling with existing comments before retrying
 * if the initial POST fails with an ambiguous network error or transient HTTP status.
 * Issues at most one recovery POST, and only when complete comment lookup confirms absence.
 * If the recovery POST also fails ambiguously, performs reconciliation only (no third POST).
 *
 * @param {object} params
 * @param {object} params.client - GitHub API client supporting createComment & listIssueComments
 * @param {number} params.issueNumber - Issue or PR number
 * @param {string} params.body - Comment markdown body containing marker
 * @param {string} params.marker - Expected marker substring
 * @param {(comment: object) => boolean} params.isTrustedComment - Trusted bot authorship predicate
 * @returns {Promise<{ created: boolean, reconciled: boolean, comment?: object }>}
 */
export async function createCommentWithMarkerReconciliation({
  client,
  issueNumber,
  body,
  marker,
  isTrustedComment
}) {
  try {
    const comment = await client.createComment(issueNumber, body);
    return { created: true, reconciled: false, comment };
  } catch (createErr) {
    if (!isAmbiguousOrTransientWriteError(createErr)) {
      throw createErr;
    }

    // Reconcile server state before considering a single recovery POST
    const existingAfterFirst = await findTrustedMarkerComment({
      client,
      issueNumber,
      marker,
      isTrustedComment,
      initialErr: createErr
    });
    if (existingAfterFirst) {
      return { created: false, reconciled: true, comment: existingAfterFirst };
    }

    // Marker confirmed absent on server -> at most one recovery POST attempt
    try {
      const retriedComment = await client.createComment(issueNumber, body);
      return { created: true, reconciled: true, comment: retriedComment };
    } catch (recoveryErr) {
      if (!isAmbiguousOrTransientWriteError(recoveryErr)) {
        throw recoveryErr;
      }

      // Ambiguous recovery POST: perform reconciliation only, never issue a third POST
      const existingAfterSecond = await findTrustedMarkerComment({
        client,
        issueNumber,
        marker,
        isTrustedComment,
        initialErr: recoveryErr
      });
      if (existingAfterSecond) {
        return { created: false, reconciled: true, comment: existingAfterSecond };
      }

      throw new Error(
        `Recovery comment POST failed (${recoveryErr.message}) and final reconciliation confirmed marker absent; aborting without additional POST`
      );
    }
  }
}
