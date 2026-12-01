/**
 * Configuration-driven parser and glob classifier for .github/labeler.yml.
 * Keeps path classification in declarative configuration without duplicating conditionals.
 */

import fs from 'node:fs';
import path from 'node:path';

/**
 * Explicit allowlist of labels permitted to propagate from a valid linked issue to a PR.
 * Difficulty labels (level 1/2/3) and administrative labels (wontfix, duplicate, invalid,
 * good first issue, help wanted, question, good-pr) are intentionally excluded.
 */
export const PROPAGATABLE_ISSUE_LABELS = new Set([
  'wocs',
  'bug',
  'enhancement',
  'documentation',
  'accessibility'
]);

/**
 * Maintainer-controlled WOCS difficulty labels.
 */
export const DIFFICULTY_LEVEL_LABELS = new Set([
  'level 1',
  'level 2',
  'level 3'
]);

/**
 * Canonical definitions for configured category labels in `.github/labeler.yml`.
 * Used strictly for idempotent bootstrap when missing from the repository; existing
 * repository label colors and descriptions are never overwritten.
 */
export const CATEGORY_LABEL_DEFINITIONS = {
  frontend: {
    name: 'frontend',
    color: '1d76db',
    description: 'Changes to the Next.js/TypeScript frontend UI'
  },
  backend: {
    name: 'backend',
    color: '0e8a16',
    description: 'Changes to the Python/FastAPI backend service'
  },
  analyzer: {
    name: 'analyzer',
    color: '5319e7',
    description: 'Changes to Python static and AST complexity analyzers'
  },
  tests: {
    name: 'tests',
    color: 'fbca04',
    description: 'Additions or updates to test suites and validators'
  },
  documentation: {
    name: 'documentation',
    color: '0075ca',
    description: 'Improvements or additions to documentation'
  },
  automation: {
    name: 'automation',
    color: 'c5def5',
    description: 'GitHub Actions workflows, automation scripts, and templates'
  },
  dependencies: {
    name: 'dependencies',
    color: '0366d6',
    description: 'Dependency manifests, lockfiles, and runtime version pins'
  },
  security: {
    name: 'security',
    color: 'b60205',
    description: 'Changes affecting security boundaries, permissions, or parsers'
  }
};

/**
 * Parses declarative `.github/labeler.yml` content into a map of label -> glob patterns[].
 * Supports the standard actions/labeler structure:
 *   labelName:
 *     - changed-files:
 *         - any-glob-to-any-file:
 *             - "pattern/**"
 *
 * @param {string} yamlContent
 * @returns {Record<string, string[]>}
 */
export function parseLabelerConfig(yamlContent) {
  if (!yamlContent || typeof yamlContent !== 'string') {
    throw new Error('Labeler configuration content must be a non-empty string');
  }

  const rules = {};
  const lines = yamlContent.split(/\r?\n/);
  let currentLabel = null;
  let inGlobs = false;

  for (const rawLine of lines) {
    // Strip inline comments only outside quotes (simple leading comment check is sufficient here)
    const trimmed = rawLine.trim();
    if (!trimmed || trimmed.startsWith('#')) {
      continue;
    }

    // Top-level label key (no leading whitespace, ends with ':')
    if (/^[^\s][^:]*:\s*$/.test(rawLine)) {
      currentLabel = trimmed.slice(0, -1).trim().replace(/^['"]|['"]$/g, '');
      if (!rules[currentLabel]) {
        rules[currentLabel] = [];
      }
      inGlobs = false;
      continue;
    }

    if (!currentLabel) {
      continue;
    }

    if (/^-?\s*any-glob-to-any-file:\s*$/.test(trimmed)) {
      inGlobs = true;
      continue;
    }

    if (/^-?\s*changed-files:\s*$/.test(trimmed)) {
      inGlobs = false;
      continue;
    }

    if (inGlobs && trimmed.startsWith('-')) {
      const pattern = trimmed
        .slice(1)
        .trim()
        .replace(/^['"]|['"]$/g, '');
      if (pattern) {
        rules[currentLabel].push(pattern);
      }
    }
  }

  return rules;
}

/**
 * Loads and parses `.github/labeler.yml` from disk.
 *
 * @param {string} [configPath]
 * @returns {Record<string, string[]>}
 */
export function loadLabelerConfig(configPath = path.resolve(process.cwd(), '.github/labeler.yml')) {
  const content = fs.readFileSync(configPath, 'utf8');
  return parseLabelerConfig(content);
}

/**
 * Converts a POSIX path glob (supporting `**`, `*`, `?`, and root-relative paths) to an anchored RegExp.
 *
 * @param {string} glob
 * @returns {RegExp}
 */
export function globToRegExp(glob) {
  const normalized = glob.replace(/\\/g, '/').replace(/^\/+/, '');
  let regexStr = '^';
  let i = 0;

  while (i < normalized.length) {
    const ch = normalized[i];

    if (ch === '*') {
      if (normalized[i + 1] === '*') {
        // '**/' matches zero or more directory prefixes
        if (normalized[i + 2] === '/') {
          regexStr += '(?:.*/)?';
          i += 3;
          continue;
        }
        // Trailing '**' or bare '**'
        regexStr += '.*';
        i += 2;
        continue;
      }
      regexStr += '[^/]*';
      i += 1;
      continue;
    }

    if (ch === '?') {
      regexStr += '[^/]';
      i += 1;
      continue;
    }

    // Escape regex special characters
    regexStr += ch.replace(/[.+^${}()|[\]\\]/g, '\\$&');
    i += 1;
  }

  regexStr += '$';
  return new RegExp(regexStr);
}

/**
 * Checks whether a repository-relative file path matches any glob in the provided list.
 *
 * @param {string} filePath
 * @param {string[]} globs
 * @returns {boolean}
 */
export function matchesAnyGlob(filePath, globs) {
  if (!filePath || !Array.isArray(globs) || globs.length === 0) {
    return false;
  }
  const normalizedPath = filePath.replace(/\\/g, '/').replace(/^\/+/, '');
  return globs.some(glob => globToRegExp(glob).test(normalizedPath));
}

/**
 * Classifies changed PR files against parsed labeler rules.
 *
 * @param {Array<string | { filename: string }>} files
 * @param {Record<string, string[]>} rules
 * @returns {string[]} Matched category label names in rule order
 */
export function classifyChangedFiles(files, rules) {
  if (!Array.isArray(files) || files.length === 0 || !rules || typeof rules !== 'object') {
    return [];
  }

  const filePaths = files
    .map(f => (typeof f === 'string' ? f : f?.filename))
    .filter(Boolean);

  const matched = [];
  for (const [labelName, globs] of Object.entries(rules)) {
    if (filePaths.some(fp => matchesAnyGlob(fp, globs))) {
      matched.push(labelName);
    }
  }

  return matched;
}
