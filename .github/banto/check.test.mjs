import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, test } from 'node:test';
import { check, frontmatter, roleFiles } from './check.mjs';

let root;

function write(file, text) {
  mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
  writeFileSync(path.join(root, file), text);
}

const role = (name) => `---\nname: ${name}\ndescription: ${name}的简介\nemoji: 🧭\n---\n\n# ${name}\n`;

function setUp({ catalog = {}, listings, team } = {}) {
  write('marketing/marketing-writer.md', role('写手'));
  write('marketing/marketing-editor.md', role('编辑'));
  write('engineering/web/engineering-frontend.md', role('前端'));
  write('engineering/README.md', '# 工程\n');
  write('.github/banto/catalog.json', JSON.stringify({
    schemaVersion: 1,
    directories: { marketing: ['content'], engineering: ['development'] },
    files: {},
    exclude: {},
    ...catalog,
  }));
  write('.github/banto/listings.json', JSON.stringify(listings ?? {
    'marketing/marketing-writer.md': { name: 'Writer', summary: 'Writes.' },
    'marketing/marketing-editor.md': { name: 'Editor', summary: 'Edits.' },
    'engineering/web/engineering-frontend.md': { name: 'Frontend Developer', summary: 'Builds pages.' },
  }));
  if (team !== null) {
    write('.github/banto/teams/content-team/team.json', JSON.stringify(team ?? {
      name: '内容团',
      summary: '写手和编辑一起出稿。',
      en: { name: 'Content Team', summary: 'A writer and an editor.' },
      categories: ['content'],
      group: '内容团',
      members: ['marketing/marketing-writer.md', 'marketing/marketing-editor.md'],
      files: ['分工说明.md'],
    }));
    write('.github/banto/teams/content-team/files/分工说明.md', '# 分工\n');
  }
}

beforeEach(() => {
  root = mkdtempSync(path.join(tmpdir(), 'banto-check-'));
});

afterEach(() => {
  rmSync(root, { recursive: true, force: true });
});

describe('frontmatter', () => {
  test('reads plain, quoted and block values after a byte order mark', () => {
    assert.deepEqual(frontmatter('\uFEFF---\nname: "前端"\nemoji: 🧭\ndescription: |\n  第一行\n  第二行\n---\nbody'), {
      name: '前端', emoji: '🧭', description: '第一行\n第二行',
    });
  });

  test('is empty without frontmatter', () => {
    assert.deepEqual(frontmatter('# 标题\n'), {});
  });
});

describe('check', () => {
  test('passes consistent data and finds roles in nested directories', () => {
    setUp();
    assert.deepEqual(check(root), { errors: [], warnings: [] });
    assert.deepEqual(roleFiles(root, ['engineering', 'marketing']), [
      'engineering/web/engineering-frontend.md',
      'marketing/marketing-editor.md',
      'marketing/marketing-writer.md',
    ]);
  });

  test('fails a team whose member is missing or excluded', () => {
    setUp({ catalog: { exclude: { 'marketing/marketing-editor.md': '与官方伙伴重复' } } });
    write('.github/banto/teams/content-team/team.json', JSON.stringify({
      name: '内容团',
      summary: '写手和编辑一起出稿。',
      en: { name: 'Content Team', summary: 'A writer and an editor.' },
      categories: ['content'],
      group: '内容团',
      members: ['marketing/marketing-gone.md', 'marketing/marketing-editor.md'],
      files: ['分工说明.md'],
    }));
    assert.deepEqual(check(root).errors, [
      'teams/content-team/team.json: member marketing/marketing-gone.md is not a listed role file',
      'teams/content-team/team.json: member marketing/marketing-editor.md is excluded in catalog.json',
    ]);
  });

  test('fails unknown categories and team files that are not listed', () => {
    setUp({ catalog: { directories: { marketing: ['media'], engineering: ['development'] } } });
    write('.github/banto/teams/content-team/files/extra.md', '多余\n');
    const { errors } = check(root);
    assert.ok(errors.some((error) => error.startsWith('catalog.json: marketing needs one or two categories')));
    assert.ok(errors.includes('teams/content-team/files/extra.md: not listed in team.json'));
  });

  test('warns about roles without an English listing, unmapped directories and stale entries', () => {
    setUp({
      listings: {
        'marketing/marketing-writer.md': { name: 'Writer', summary: 'Writes.' },
        'marketing/marketing-gone.md': { name: 'Gone', summary: 'Removed upstream.' },
      },
      catalog: { files: { 'marketing/marketing-old.md': { categories: ['business'] } } },
      team: null,
    });
    write('legal/legal-reviewer.md', role('合同审查'));
    write('strategy/playbook.md', '# 打法\n');
    const { errors, warnings } = check(root);
    assert.deepEqual(errors, []);
    assert.deepEqual(warnings, [
      'catalog.json: marketing/marketing-old.md is not a role file any more',
      'catalog.json: legal/ has 1 roles but no Banto category, so they are not listed',
      'listings.json: marketing/marketing-gone.md is not a role file any more',
      'listings.json: no English listing for engineering/web/engineering-frontend.md, marketing/marketing-editor.md',
    ]);
  });

  test('fails a listing over the market limits', () => {
    setUp({ listings: { 'marketing/marketing-writer.md': { name: 'W'.repeat(65), summary: 'Writes.' } } });
    assert.ok(check(root).errors.includes('listings.json: marketing/marketing-writer.md needs a name of at most 64 and a summary of at most 200 characters'));
  });

  test('warns about roles the market sync leaves out', () => {
    setUp();
    write('sales/marketing-writer.md', role('另一个写手'));
    write('marketing/content-team.md', role('冒名团'));
    write('marketing/Bad Name.md', role('坏名字'));
    write('marketing/marketing-empty.md', '---\nname: 空\ndescription: 没有正文\n---\n\n');
    write('outside/secret.md', role('外部'));
    symlinkSync(path.join(root, 'outside/secret.md'), path.join(root, 'marketing/marketing-linked.md'));
    symlinkSync(path.join(root, 'outside'), path.join(root, 'linked'));
    write('.github/banto/catalog.json', JSON.stringify({ schemaVersion: 1, directories: { marketing: ['content'], sales: ['business'], engineering: ['development'], linked: ['content'] }, files: {}, exclude: {} }));
    const { errors, warnings } = check(root);
    assert.deepEqual(errors, []);
    for (const expected of [
      'marketing/marketing-linked.md: a symbolic link, which is never listed',
      'linked: a symbolic link, which is never listed',
      'marketing/Bad Name.md: the file name must be lowercase letters, digits and dashes, so it is not listed',
      'marketing/marketing-empty.md: the role has no text, so it is not listed',
      'marketing/content-team.md: teams/content-team already uses this name, so the role is not listed',
      'marketing/marketing-writer.md, sales/marketing-writer.md: share the file name marketing-writer.md, so only one of them is listed',
    ]) assert.ok(warnings.includes(expected), expected);
  });
});
