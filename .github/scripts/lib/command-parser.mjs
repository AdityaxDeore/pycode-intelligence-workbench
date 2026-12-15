/**
 * Strict command parser for issue and pull-request comments.
 * Adheres to repository security guidelines: prevents execution of commands
 * embedded in ordinary text, blockquotes, or markdown code blocks.
 */

const KNOWN_COMMANDS = ['claim', 'assign', 'unclaim', 'help', 'status', 'level'];

/**
 * Parses a comment body and extracts any valid, standalone command directive.
 *
 * Supports Markdown fenced code blocks using backticks or tildes.
 * Closing fences must use the same character and be at least as long
 * as the opening fence.
 *
 * @param {string} body - Raw comment markdown text
 * @returns {{ command: string, args: string[], rawLine: string } | null}
 */
export function parseCommand(body) {
  if (!body || typeof body !== 'string') {
    return null;
  }

  const lines = body.split(/\r?\n/);
  let activeFence = null;

  for (const rawLine of lines) {
    // Detect fenced code block delimiters with up to three leading spaces.
    const fenceMatch = rawLine.match(/^ {0,3}(`{3,}|~{3,})(.*)$/);

    if (activeFence) {
      // A closing fence must:
      // 1. Use the same character as the opening fence.
      // 2. Have at least the same number of characters.
      // 3. Contain only optional trailing whitespace.
      const closingMatch = rawLine.match(/^ {0,3}(`+|~+)[ \t]*$/);

      if (
        closingMatch &&
        closingMatch[1][0] === activeFence.char &&
        closingMatch[1].length >= activeFence.length
      ) {
        activeFence = null;
      }

      // Ignore everything inside an active fenced code block.
      continue;
    }

    if (fenceMatch) {
      const fence = fenceMatch[1];
      const infoString = fenceMatch[2];

      // Backtick fences cannot contain backticks in their info string.
      // Fail closed rather than risk interpreting subsequent content.
      if (fence[0] === '`' && infoString.includes('`')) {
        return null;
      }

      activeFence = {
        char: fence[0],
        length: fence.length
      };

      continue;
    }

    const trimmed = rawLine.trim();

    // Ignore blockquotes and empty lines.
    if (trimmed.startsWith('>') || trimmed.length === 0) {
      continue;
    }

    // Ignore inline code formatting that wraps a command.
    if (
      trimmed.startsWith('`') &&
      trimmed.endsWith('`') &&
      trimmed.length > 2
    ) {
      continue;
    }

    // Commands must start with '/' as the first non-whitespace character.
    const match = trimmed.match(/^\/([a-zA-Z0-9_-]+)(?:\s+(.*))?$/);

    if (!match) {
      continue;
    }

    const cmdName = match[1].toLowerCase();

    if (!KNOWN_COMMANDS.includes(cmdName)) {
      continue;
    }

    const rawArgs = match[2] ? match[2].trim() : '';
    const args = rawArgs.length > 0 ? rawArgs.split(/\s+/) : [];

    return {
      command: cmdName,
      args,
      rawLine: trimmed
    };
  }

  // If a fence was never closed, no command inside it is executed.
  return null;
}

/**
 * Extracts all unique linked issue numbers from pull request body.
 * Matches standard GitHub keywords: Closes #123, Fixes #123, Resolves #123, etc.
 * Supports multiple closing keywords across the body, e.g. "Closes #10, Fixes #20".
 *
 * @param {string} body - Pull request markdown body
 * @returns {number[]} Array of unique issue numbers linked
 */
export function extractAllLinkedIssueNumbers(body) {
  if (!body || typeof body !== 'string') {
    return [];
  }

  // Support Closes #123, Fixes #123, Resolves #123 (case-insensitive).
  // Also supports Closes: #123 or Fix: #123, across multiple occurrences.
  const pattern = /(?:close|closes|closed|fix|fixes|fixed|resolve|resolves|resolved)[:\s]+#(\d+)\b/gi;
  const matches = [...body.matchAll(pattern)];
  const issueNumbers = [];

  for (const match of matches) {
    const num = parseInt(match[1], 10);

    if (!isNaN(num) && num > 0 && !issueNumbers.includes(num)) {
      issueNumbers.push(num);
    }
  }

  return issueNumbers;
}

/**
 * Extracts the first linked issue number from pull request body.
 * Matches standard GitHub keywords: Closes #123, Fixes #123, Resolves #123, etc.
 *
 * @param {string} body - Pull request markdown body
 * @returns {number | null} First issue number if found, or null
 */
export function extractLinkedIssueNumber(body) {
  const all = extractAllLinkedIssueNumbers(body);
  return all.length > 0 ? all[0] : null;
}