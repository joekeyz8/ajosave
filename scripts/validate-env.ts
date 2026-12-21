#!/usr/bin/env tsx
/**
 * CI validation script for environment variables.
 *
 * Loads `.env.example` from the repository root, identifies variables that are
 * marked as required, and verifies that each one is present and non-empty in
 * the current environment (e.g. the CI environment). Exits non-zero with a
 * clear list of missing variables when any required variable is absent.
 *
 * Usage:
 *   tsx scripts/validate-env.ts
 *   tsx scripts/validate-env.ts --example .env.example
 *
 * A variable is considered "required" when it is declared in `.env.example`
 * without a default/example value (i.e. `VAR=` with an empty value) or when
 * it is explicitly annotated with a `# required` comment on the same line or
 * on the line directly above it.
 */

import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';

interface EnvVarEntry {
  name: string;
  required: boolean;
  line: number;
}

const DEFAULT_EXAMPLE_PATH = '.env.example';

function parseArgs(argv: string[]): { examplePath: string } {
  let examplePath = DEFAULT_EXAMPLE_PATH;

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--example' || arg === '-e') {
      const next = argv[i + 1];
      if (!next) {
        console.error('Error: --example requires a file path argument.');
        process.exit(2);
      }
      examplePath = next;
      i += 1;
    } else if (arg.startsWith('--example=')) {
      examplePath = arg.slice('--example='.length);
    } else if (arg === '--help' || arg === '-h') {
      console.log('Usage: tsx scripts/validate-env.ts [--example <path>]');
      process.exit(0);
    } else {
      console.error(`Error: unknown argument "${arg}".`);
      console.error('Usage: tsx scripts/validate-env.ts [--example <path>]');
      process.exit(2);
    }
  }

  return { examplePath };
}

function parseEnvExample(content: string): EnvVarEntry[] {
  const entries: EnvVarEntry[] = [];
  const lines = content.split(/\r?\n/);

  let pendingRequired = false;

  for (let i = 0; i < lines.length; i += 1) {
    const rawLine = lines[i];
    const lineNumber = i + 1;
    const trimmed = rawLine.trim();

    if (trimmed === '') {
      pendingRequired = false;
      continue;
    }

    // Standalone comment line: check for a "required" annotation that applies
    // to the variable declared on the next non-empty line.
    if (trimmed.startsWith('#')) {
      if (/\brequired\b/i.test(trimmed)) {
        pendingRequired = true;
      }
      continue;
    }

    // Split the declaration from any trailing inline comment.
    const commentIndex = findInlineCommentIndex(rawLine);
    const declaration = (commentIndex === -1 ? rawLine : rawLine.slice(0, commentIndex)).trim();
    const inlineComment = commentIndex === -1 ? '' : rawLine.slice(commentIndex + 1);

    const match = /^(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=(.*)$/.exec(declaration);
    if (!match) {
      pendingRequired = false;
      continue;
    }

    const name = match[1];
    const rawValue = match[2].trim();
    const value = stripQuotes(rawValue);

    const annotatedRequired = pendingRequired || /\brequired\b/i.test(inlineComment);
    // A variable with no example value is treated as required by default.
    const required = annotatedRequired || value === '';

    entries.push({ name, required, line: lineNumber });
    pendingRequired = false;
  }

  return entries;
}

function findInlineCommentIndex(line: string): number {
  let quote: '"' | "'" | null = null;

  for (let i = 0; i < line.length; i += 1) {
    const char = line[i];

    if (quote) {
      if (char === '\\' && quote === '"') {
        i += 1;
        continue;
      }
      if (char === quote) {
        quote = null;
      }
      continue;
    }

    if (char === '"' || char === "'") {
      quote = char;
      continue;
    }

    if (char === '#') {
      return i;
    }
  }

  return -1;
}

function stripQuotes(value: string): string {
  if (value.length >= 2) {
    const first = value[0];
    const last = value[value.length - 1];
    if ((first === '"' && last === '"') || (first === "'" && last === "'")) {
      return value.slice(1, -1);
    }
  }
  return value;
}

function main(): void {
  const { examplePath } = parseArgs(process.argv.slice(2));
  const resolvedPath = resolve(process.cwd(), examplePath);

  if (!existsSync(resolvedPath)) {
    console.error(`Error: environment example file not found at "${resolvedPath}".`);
    console.error('Create a .env.example file in the repository root listing all environment variables.');
    process.exit(1);
  }

  const content = readFileSync(resolvedPath, 'utf8');
  const entries = parseEnvExample(content);

  if (entries.length === 0) {
    console.error(`Error: no environment variables found in "${examplePath}".`);
    process.exit(1);
  }

  const requiredEntries = entries.filter((entry) => entry.required);
  const missing: EnvVarEntry[] = [];

  for (const entry of requiredEntries) {
    const value = process.env[entry.name];
    if (value === undefined || value.trim() === '') {
      missing.push(entry);
    }
  }

  if (missing.length > 0) {
    console.error('');
    console.error('Environment validation failed. The following required environment variables are missing or empty:');
    console.error('');
    for (const entry of missing) {
      console.error(`  - ${entry.name} (declared in ${examplePath} at line ${entry.line})`);
    }
    console.error('');
    console.error('See docs/environment-variables.md for descriptions and example values.');
    console.error('');
    process.exit(1);
  }

  console.log(
    `Environment validation passed: ${requiredEntries.length} required variable(s) present ` +
      `(${entries.length} total declared in ${examplePath}).`,
  );
}

main();