/**
 * `data/daily-quests` - the lint rule of `settings/dailyquest.json`.
 *
 * The manager drops an unusable entry with a console warning, so the file looks fine while the
 * player receives fewer than three daily quests. These tests run the REAL rule on a fixture and pin
 * every refusal: unknown or duplicated type, invalid `BlacklistedQuest`, reversed or non-integer
 * range, requirement below 1, reward that pays nothing, and a `CustomWebsiteOpen` without an
 * http(s) URL. A valid pool must stay silent.
 *
 * The fixture is serialized the way the shipped file is written, so the line numbers the rule
 * reports can be checked too.
 */

import assert from 'node:assert/strict';
import test from 'node:test';

import dataRules from '../lint/rules/data.mjs';

const RULE = dataRules.find((rule) => rule.id === 'data/daily-quests');

/** One `Values` block the manager accepts. */
const VALUES = () => ({
  XP: { Min: 1, Max: 2 },
  Sparks: { Min: 1, Max: 2 },
  Requirements: { Min: 1, Max: 1 },
});

/**
 * Builds one `ListPossibleQuest` entry.
 *
 * @param {string} quest - Quest type.
 * @param {object} [values=VALUES()] - `Values` block.
 * @returns {object} The entry.
 */
function entry(quest, values = VALUES()) {
  return { Quest: quest, Values: values };
}

/**
 * Builds a whole file.
 *
 * @param {object[]} quests - `ListPossibleQuest` entries.
 * @param {unknown} [blacklist=[]] - `BlacklistedQuest` value.
 * @returns {object} The file.
 */
function pool(quests, blacklist = []) {
  return { ListPossibleQuest: quests, BlacklistedQuest: blacklist };
}

/**
 * Runs the real rule on a fixture.
 *
 * @param {object} root - File content.
 * @returns {{reports: object[], text: string}} The findings and the serialized file.
 */
function check(root) {
  const text = JSON.stringify(root, null, 2);
  const reports = [];
  RULE.run({
    readText: () => text,
    readJsonValue: () => JSON.parse(text),
    report: (finding) => reports.push(finding),
  });
  return { reports, text };
}

test('the rule exists and a valid pool passes', () => {
  assert.equal(RULE.id, 'data/daily-quests');
  const { reports } = check(
    pool(
      [
        entry('ShareBinder'),
        entry('MineBlock'),
        {
          Quest: 'CustomWebsiteOpen',
          Values: VALUES(),
          Label: { Fr: 'Soutenir', En: 'Support' },
          UrlButtonGo: 'https://example.org/help',
        },
      ],
      ['ChangeSelectedTitle']
    )
  );
  assert.deepEqual(reports, []);
});

test('an unknown quest type is reported', () => {
  const { reports } = check(pool([entry('Nope')]));
  assert.equal(reports.length, 1);
  assert.match(reports[0].message, /not a known quest type/);
});

test('a type listed twice is reported on the second entry', () => {
  const { reports, text } = check(pool([entry('MineBlock'), entry('MineBlock')]));
  assert.equal(reports.length, 1);
  assert.match(reports[0].message, /listed twice/);
  const expectedLine = text.slice(0, text.lastIndexOf('"Quest": "MineBlock"')).split('\n').length;
  assert.equal(reports[0].line, expectedLine);
});

test('an invalid BlacklistedQuest is reported', () => {
  const notArray = check(pool([entry('MineBlock')], 'MineBlock')).reports;
  assert.equal(notArray.length, 1);
  assert.match(notArray[0].message, /must be an array/);

  const unknown = check(pool([entry('MineBlock')], ['Nope'])).reports;
  assert.equal(unknown.length, 1);
  assert.match(unknown[0].message, /not a known quest type/);

  const duplicate = check(pool([entry('MineBlock')], ['MineBlock', 'MineBlock'])).reports;
  assert.equal(duplicate.length, 1);
  assert.match(duplicate[0].message, /blacklisted twice/);

  const notString = check(pool([entry('MineBlock')], [42])).reports;
  assert.equal(notString.length, 1);
  assert.match(notString[0].message, /not a non-empty type/);
});

test('a reversed, non-integer or negative range is reported', () => {
  const reversed = check(
    pool([entry('MineBlock', { ...VALUES(), Requirements: { Min: 3, Max: 1 } })])
  ).reports;
  assert.equal(reversed.length, 1);
  assert.match(reversed[0].message, /greater than Max/);

  const decimal = check(
    pool([entry('MineBlock', { ...VALUES(), Sparks: { Min: '1', Max: 3 } })])
  ).reports;
  assert.equal(decimal.length, 1);
  assert.match(decimal[0].message, /integer Min and Max/);

  const negative = check(
    pool([entry('MineBlock', { ...VALUES(), XP: { Min: -1, Max: 2 } })])
  ).reports;
  assert.equal(negative.length, 1);
  assert.match(negative[0].message, /negative Min/);
});

test('a requirement below 1 is reported', () => {
  const { reports } = check(
    pool([entry('MineBlock', { ...VALUES(), Requirements: { Min: 0, Max: 0 } })])
  );
  assert.equal(reports.length, 1);
  assert.match(reports[0].message, /must reach at least 1/);
});

test('a reward that pays nothing is reported', () => {
  const { reports } = check(
    pool([entry('MineBlock', { ...VALUES(), Sparks: { Min: 0, Max: 0 }, XP: { Min: 0, Max: 0 } })])
  );
  assert.equal(reports.length, 1);
  assert.match(reports[0].message, /grants no Sparks and no XP/);
});

test('a CustomWebsiteOpen without an http(s) URL is reported', () => {
  const missing = check(pool([entry('CustomWebsiteOpen')])).reports;
  assert.equal(missing.length, 1);
  assert.match(missing[0].message, /UrlButtonGo/);

  const unsafe = check(
    pool([
      {
        Quest: 'CustomWebsiteOpen',
        Values: VALUES(),
        Label: { Fr: 'Soutenir' },
        UrlButtonGo: 'javascript:alert(1)',
      },
    ])
  ).reports;
  assert.equal(unsafe.length, 1);
  assert.match(unsafe[0].message, /UrlButtonGo/);
});
