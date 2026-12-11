#!/usr/bin/env node
// Checks the Banto listing data in .github/banto/: catalog.json (which
// role directories are listed, their Banto categories, per-file overrides and
// exclusions), listings.json (English names and summaries) and teams/<slug>/
// (community companion teams). tianzecn/banto-official-plugins reads this data
// at a pinned commit and publishes the roles and teams to the Banto companion
// market, so a broken reference here would hold the market sync back.
//
// Usage: node .github/banto/check.mjs [repository root]
import { existsSync, lstatSync, readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

export const CATEGORIES = new Set(['business', 'content', 'development', 'finance', 'operations', 'lifestyle']);
const NOT_ROLES = new Set(['integrations', 'examples', 'scripts', 'node_modules', 'docs', 'strategy', 'evals', 'skills', 'workflows']);
const TEAM_SLUG = /^[a-z0-9][a-z0-9-]{0,40}$/;
const ROLE_NAME = /^[a-z0-9][a-z0-9-]{0,56}$/;
const TEAM_FILE = /^[^/\\\0-\x1f]{1,100}\.(md|txt)$/;
const TEAM_FIELDS = new Set(['name', 'summary', 'en', 'categories', 'group', 'members', 'files']);
const LIMITS = { name: 64, summary: 200, group: 40, members: 10, files: 5, fileBytes: 128 * 1024 };

/**
 * The fields of a Markdown file's YAML frontmatter, read the way tianzecn/banto-official-plugins reads them: plain,
 * quoted and block (`|`, `>`) scalars; `{}` without frontmatter.
 */
export function frontmatter(text) {
  const match = /^\uFEFF?---\r?\n([\s\S]*?)\r?\n---[ \t]*(?:\r?\n|$)/.exec(text);
  if (!match) return {};
  const fields = {};
  const lines = match[1].split(/\r?\n/);
  for (let index = 0; index < lines.length; index += 1) {
    const field = /^([A-Za-z_][\w-]*):(?:[ \t]+(.*))?$/.exec(lines[index]);
    if (!field) continue;
    let value = (field[2] ?? '').trim();
    if (/^[|>][-+]?$/.test(value)) {
      const block = [];
      while (index + 1 < lines.length && (lines[index + 1].trim() === '' || /^[ \t]/.test(lines[index + 1]))) {
        index += 1;
        block.push(lines[index].trim());
      }
      value = block.filter(Boolean).join(value.startsWith('|') ? '\n' : ' ');
    } else if (/^"(?:[^"\\]|\\.)*"$/.test(value)) {
      value = value.slice(1, -1).replace(/\\(.)/g, (_, character) => ({ n: '\n', t: '\t', '"': '"', '\\': '\\' })[character] ?? character);
    } else if (/^'(?:[^']|'')*'$/.test(value)) {
      value = value.slice(1, -1).replace(/''/g, "'");
    }
    fields[field[1]] = value;
  }
  return fields;
}

/** The text after a Markdown file's frontmatter. */
function bodyOf(text) {
  const match = /^\uFEFF?---\r?\n[\s\S]*?\r?\n---[ \t]*(?:\r?\n|$)/.exec(text);
  return match ? text.slice(match[0].length) : text;
}

function markdownFiles(root, directory, links) {
  const files = [];
  for (const name of readdirSync(path.join(root, directory)).sort()) {
    if (name.startsWith('.')) continue;
    const relative = `${directory}/${name}`;
    const stat = lstatSync(path.join(root, relative));
    if (stat.isSymbolicLink()) links.push(relative);
    else if (stat.isDirectory()) files.push(...markdownFiles(root, relative, links));
    else if (stat.isFile() && name.endsWith('.md')) files.push(relative);
  }
  return files;
}

/**
 * The role files of `directories`: Markdown files whose frontmatter names the role and describes it. Symbolic links
 * are never read; their paths are added to `links`.
 */
export function roleFiles(root, directories, links = []) {
  return directories
    .filter((directory) => existsSync(path.join(root, directory)))
    .filter((directory) => {
      if (lstatSync(path.join(root, directory)).isDirectory()) return true;
      links.push(directory);
      return false;
    })
    .flatMap((directory) => markdownFiles(root, directory, links))
    .filter((file) => {
      const fields = frontmatter(readFileSync(path.join(root, file), 'utf8'));
      return Boolean(fields.name && fields.description);
    });
}

function readJson(file, errors) {
  try {
    return JSON.parse(readFileSync(file, 'utf8'));
  } catch (error) {
    errors.push(`${file}: ${error.message}`);
    return null;
  }
}

const isText = (value, max) => typeof value === 'string' && value.trim().length > 0 && value.length <= max;
const categoriesValid = (list) => Array.isArray(list) && list.length >= 1 && list.length <= 2
  && new Set(list).size === list.length && list.every((category) => CATEGORIES.has(category));

/** `{ errors, warnings }` of the Banto data under `root`; errors would break the market sync, warnings would not. */
export function check(root) {
  const errors = [];
  const warnings = [];
  const base = path.join(root, '.github', 'banto');
  const catalog = readJson(path.join(base, 'catalog.json'), errors);
  const listings = readJson(path.join(base, 'listings.json'), errors) ?? {};
  if (!catalog) return { errors, warnings };

  if (catalog.schemaVersion !== 1) errors.push('catalog.json: schemaVersion must be 1');
  const directories = Object.keys(catalog.directories ?? {});
  for (const [directory, categories] of Object.entries(catalog.directories ?? {})) {
    if (!existsSync(path.join(root, directory))) warnings.push(`catalog.json: directory ${directory} no longer exists`);
    if (!categoriesValid(categories)) errors.push(`catalog.json: ${directory} needs one or two categories of ${[...CATEGORIES].join(', ')}`);
  }
  const links = [];
  const roles = new Set(roleFiles(root, directories, links));
  for (const link of links) warnings.push(`${link}: a symbolic link, which is never listed`);
  const excluded = new Set(Object.keys(catalog.exclude ?? {}));
  for (const [file, reason] of Object.entries(catalog.exclude ?? {})) {
    if (!isText(reason, 200)) errors.push(`catalog.json: exclude ${file} needs a reason`);
    if (!roles.has(file)) warnings.push(`catalog.json: excluded ${file} is not a role file any more`);
  }
  for (const [file, override] of Object.entries(catalog.files ?? {})) {
    if (!roles.has(file)) warnings.push(`catalog.json: ${file} is not a role file any more`);
    if (!override || typeof override !== 'object' || Object.keys(override).some((key) => key !== 'categories')) {
      errors.push(`catalog.json: files.${file} may only set categories`);
    } else if (!categoriesValid(override.categories)) {
      errors.push(`catalog.json: files.${file} needs one or two categories of ${[...CATEGORIES].join(', ')}`);
    }
  }

  for (const name of readdirSync(root).sort()) {
    if (name.startsWith('.') || NOT_ROLES.has(name) || directories.includes(name)) continue;
    if (!statSync(path.join(root, name)).isDirectory()) continue;
    const unmapped = roleFiles(root, [name]);
    if (unmapped.length > 0) warnings.push(`catalog.json: ${name}/ has ${unmapped.length} roles but no Banto category, so they are not listed`);
  }

  for (const [file, entry] of Object.entries(listings)) {
    if (!roles.has(file)) warnings.push(`listings.json: ${file} is not a role file any more`);
    if (!entry || !isText(entry.name, LIMITS.name) || !isText(entry.summary, LIMITS.summary)
      || Object.keys(entry).some((key) => key !== 'name' && key !== 'summary')) {
      errors.push(`listings.json: ${file} needs a name of at most ${LIMITS.name} and a summary of at most ${LIMITS.summary} characters`);
    }
  }
  const listed = [...roles].sort().filter((file) => !excluded.has(file));
  const untranslated = listed.filter((file) => !listings[file]);
  if (untranslated.length > 0) warnings.push(`listings.json: no English listing for ${untranslated.join(', ')}`);

  const teamsDirectory = path.join(base, 'teams');
  const teams = existsSync(teamsDirectory) ? readdirSync(teamsDirectory).filter((name) => !name.startsWith('.')).sort() : [];
  const byName = new Map();
  for (const file of listed) {
    const name = path.posix.basename(file, '.md');
    if (!ROLE_NAME.test(name)) warnings.push(`${file}: the file name must be lowercase letters, digits and dashes, so it is not listed`);
    if (!bodyOf(readFileSync(path.join(root, file), 'utf8')).trim()) warnings.push(`${file}: the role has no text, so it is not listed`);
    if (teams.includes(name)) warnings.push(`${file}: teams/${name} already uses this name, so the role is not listed`);
    byName.set(name, [...(byName.get(name) ?? []), file]);
  }
  for (const [name, files] of byName) {
    if (files.length > 1) warnings.push(`${files.join(', ')}: share the file name ${name}.md, so only one of them is listed`);
  }
  for (const slug of teams) {
    const where = `teams/${slug}`;
    if (!TEAM_SLUG.test(slug)) errors.push(`${where}: the directory name must be lowercase letters, digits and dashes`);
    const team = readJson(path.join(teamsDirectory, slug, 'team.json'), errors);
    if (!team) continue;
    for (const key of Object.keys(team)) if (!TEAM_FIELDS.has(key)) errors.push(`${where}/team.json: unknown field ${key}`);
    if (!isText(team.name, LIMITS.name)) errors.push(`${where}/team.json: name must be 1 to ${LIMITS.name} characters`);
    if (!isText(team.summary, LIMITS.summary)) errors.push(`${where}/team.json: summary must be 1 to ${LIMITS.summary} characters`);
    if (!team.en || !isText(team.en.name, LIMITS.name) || !isText(team.en.summary, LIMITS.summary)
      || Object.keys(team.en).some((key) => key !== 'name' && key !== 'summary')) {
      errors.push(`${where}/team.json: en needs a name of at most ${LIMITS.name} and a summary of at most ${LIMITS.summary} characters`);
    }
    if (!categoriesValid(team.categories)) errors.push(`${where}/team.json: categories needs one or two of ${[...CATEGORIES].join(', ')}`);
    if (!isText(team.group, LIMITS.group)) errors.push(`${where}/team.json: group must be 1 to ${LIMITS.group} characters`);
    const members = team.members;
    if (!Array.isArray(members) || members.length < 2 || members.length > LIMITS.members || new Set(members).size !== members.length) {
      errors.push(`${where}/team.json: members must list 2 to ${LIMITS.members} different role files`);
    } else {
      for (const member of members) {
        if (!roles.has(member)) errors.push(`${where}/team.json: member ${member} is not a listed role file`);
        else if (excluded.has(member)) errors.push(`${where}/team.json: member ${member} is excluded in catalog.json`);
      }
    }
    const files = team.files ?? [];
    if (!Array.isArray(files) || files.length > LIMITS.files || new Set(files).size !== files.length || !files.every((name) => TEAM_FILE.test(name))) {
      errors.push(`${where}/team.json: files must list at most ${LIMITS.files} different .md or .txt names`);
      continue;
    }
    for (const name of files) {
      const file = path.join(teamsDirectory, slug, 'files', name);
      if (!existsSync(file)) errors.push(`${where}/files/${name}: listed in team.json but missing`);
      else if (!lstatSync(file).isFile()) errors.push(`${where}/files/${name}: must be a plain file`);
      else if (statSync(file).size > LIMITS.fileBytes) errors.push(`${where}/files/${name}: larger than ${LIMITS.fileBytes} bytes`);
    }
    const present = existsSync(path.join(teamsDirectory, slug, 'files')) ? readdirSync(path.join(teamsDirectory, slug, 'files')) : [];
    for (const name of present) if (!files.includes(name)) errors.push(`${where}/files/${name}: not listed in team.json`);
  }
  return { errors, warnings };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const root = path.resolve(process.argv[2] ?? path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..'));
  const { errors, warnings } = check(root);
  for (const warning of warnings) console.log(`::warning::${warning}`);
  for (const error of errors) console.log(`::error::${error}`);
  if (errors.length > 0) process.exit(1);
  console.log('Banto listing data is consistent.');
}
