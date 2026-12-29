/**
 * `data/daily-quests` - the lint rule of `settings/dailyquest.json`.
 *
 * The manager drops an unusable entry with a console warning, so the file looks fine while the
 * player receives fewer than three daily quests. These tests run the REAL rule on a fixture and pin
 * every refusal: unknown or duplicated type, invalid `BlacklistedQuest`, reversed or non-integer
 * range, requirement below 1, reward that pays nothing, a `CustomWebsiteOpen` without an http(s)
 * URL or without a `Label`, two `CustomWebsiteOpen` entries with the same title, and a pool with
 * fewer than three usable entries. A valid pool must stay silent.
 *
 * The fixture is serialized the way the shipped file is written, so the line numbers the rule
 * reports can be checked too.
 */

import assert from 'node:assert/strict';
import test from 'node:test';

import dataRules from '../lint/rules/data.mjs';

const RULE = dataRules.find((rule) => rule.id === 'data/daily-quests');

/** One `Values` block the manager accepts. */
const VALUES = {
  XP: { Min: 1, Max: 2 },
  Sparks: { Min: 1, Max: 2 },
  Requirements: { Min: 1, Max: 1 },
};

/**
 * Builds one `ListPossibleQuest` entry.
 *
 * @param {string} quest - Quest type.
 * @param {object} [values=VALUES] - `Values` block.
 * @returns {object} The entry.
 */
function entry(quest, values = VALUES) {
  return { Quest: quest, Values: values };
}

/**
 * Valid entries appended to a fixture, so the three-quest minimum stays satisfied unless a test
 * asks for a short pool.
 */
const FILLERS = [entry('OpenChangelog'), entry('DownloadProfilCard'), entry('MinePickCards')];

/**
 * Builds a whole file.
 *
 * @param {object[]} quests - `ListPossibleQuest` entries.
 * @param {unknown} [blacklist=[]] - `BlacklistedQuest` value.
 * @param {object} [options] - Fixture options.
 * @param {boolean} [options.fillers=true] - Append the three valid fillers.
 * @returns {object} The file.
 */
function pool(quests, blacklist = [], { fillers = true } = {}) {
  return {
    ListPossibleQuest: fillers ? [...quests, ...FILLERS] : quests,
    BlacklistedQuest: blacklist,
  };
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

/**
 * Asserts that a fixture produces exactly one finding, and returns it.
 *
 * @param {object} root - File content.
 * @param {RegExp} pattern - Expected message.
 * @returns {void}
 */
function only(root, pattern) {
  const { reports } = check(root);
  assert.equal(reports.length, 1, `expected one finding, got ${reports.length}`);
  assert.match(reports[0].message, pattern);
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
          Values: VALUES,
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
  only(pool([entry('Nope')]), /not a known quest type/);
});

test('a type listed twice is reported on the second entry', () => {
  const { reports, text } = check(pool([entry('MineBlock'), entry('MineBlock')]));
  assert.equal(reports.length, 1);
  assert.match(reports[0].message, /listed twice/);
  const expectedLine = text.slice(0, text.lastIndexOf('"Quest": "MineBlock"')).split('\n').length;
  assert.equal(reports[0].line, expectedLine);
});

test('an invalid BlacklistedQuest is reported', () => {
  only(pool([entry('MineBlock')], 'MineBlock'), /must be an array/);
  only(pool([entry('MineBlock')], ['Nope']), /not a known quest type/);
  only(pool([entry('MineBlock')], ['MineBlock', 'MineBlock']), /blacklisted twice/);
  only(pool([entry('MineBlock')], [42]), /not a non-empty type/);
});

test('a reversed, non-integer or negative range is reported', () => {
  only(
    pool([entry('MineBlock', { ...VALUES, Requirements: { Min: 3, Max: 1 } })]),
    /greater than Max/
  );
  only(
    pool([entry('MineBlock', { ...VALUES, Sparks: { Min: '1', Max: 3 } })]),
    /integer Min and Max/
  );
  only(pool([entry('MineBlock', { ...VALUES, XP: { Min: -1, Max: 2 } })]), /negative Min/);
});

test('a requirement below 1 is reported', () => {
  only(
    pool([entry('MineBlock', { ...VALUES, Requirements: { Min: 0, Max: 0 } })]),
    /must reach at least 1/
  );
});

test('a reward that pays nothing is reported', () => {
  only(
    pool([entry('MineBlock', { ...VALUES, Sparks: { Min: 0, Max: 0 }, XP: { Min: 0, Max: 0 } })]),
    /grants no Sparks and no XP/
  );
});

test('a pool with fewer than three usable quests is reported', () => {
  only(
    pool([entry('MineBlock'), entry('SellCard')], [], { fillers: false }),
    /at least 3 are required/
  );
  // A blacklisted type cannot be drawn, so it does not count as usable.
  only(
    pool(
      [entry('MineBlock'), entry('SellCard'), entry('OpenChangelog')],
      ['SellCard'],
      { fillers: false }
    ),
    /at least 3 are required/
  );
});

test('a CustomWebsiteOpen without an http(s) URL is reported', () => {
  only(
    pool([
      {
        Quest: 'CustomWebsiteOpen',
        Values: VALUES,
        Label: { Fr: 'Soutenir' },
      },
    ]),
    /UrlButtonGo/
  );
  only(
    pool([
      {
        Quest: 'CustomWebsiteOpen',
        Values: VALUES,
        Label: { Fr: 'Soutenir' },
        UrlButtonGo: 'javascript:alert(1)',
      },
    ]),
    /UrlButtonGo/
  );
});

test('several CustomWebsiteOpen entries with different labels are accepted', () => {
  const { reports } = check(
    pool([
      {
        Quest: 'CustomWebsiteOpen',
        Values: VALUES,
        Label: { Fr: 'Soutenir', En: 'Support' },
        UrlButtonGo: 'https://example.org/help',
      },
      {
        Quest: 'CustomWebsiteOpen',
        Values: VALUES,
        Label: { Fr: 'Rejoindre', En: 'Join' },
        UrlButtonGo: 'https://example.org/join',
      },
    ])
  );
  assert.deepEqual(reports, []);
});

test('a CustomWebsiteOpen without a Label is reported', () => {
  only(
    pool([
      {
        Quest: 'CustomWebsiteOpen',
        Values: VALUES,
        UrlButtonGo: 'https://example.org/help',
      },
    ]),
    /no Label/
  );
  only(
    pool([
      {
        Quest: 'CustomWebsiteOpen',
        Values: VALUES,
        Label: { Fr: '   ' },
        UrlButtonGo: 'https://example.org/help',
      },
    ]),
    /no Label/
  );
});

test('two CustomWebsiteOpen entries with the same Label are duplicates', () => {
  const { reports, text } = check(
    pool([
      {
        Quest: 'CustomWebsiteOpen',
        Values: VALUES,
        Label: { Fr: 'Soutenir', En: 'Support' },
        UrlButtonGo: 'https://example.org/one',
      },
      {
        Quest: 'CustomWebsiteOpen',
        Values: VALUES,
        Label: { En: ' support ', Fr: 'soutenir' },
        UrlButtonGo: 'https://example.org/two',
      },
    ])
  );
  assert.equal(reports.length, 1);
  assert.match(reports[0].message, /same Label/);
  const expectedLine = text
    .slice(0, text.lastIndexOf('"Quest": "CustomWebsiteOpen"'))
    .split('\n').length;
  assert.equal(reports[0].line, expectedLine);
});
