/**
 * SocialMarkup tests - the hooks `SocialView` reads, locked in `index.html`.
 *
 * The view verifies its own contract at construction (`assertMarkup()`), but that check only runs in
 * a browser and only on the page that is served: a hook removed from the markup turns into a fatal
 * boot error at runtime, never into a failed build. These cases read the file instead, so a hook
 * that disappears breaks the run here first.
 *
 * Two regressions are pinned on purpose:
 *   - an action declared TWICE ("Proposer un échange" was, and both buttons opened the same dialog
 *     while the second one stole the layout of the action bar);
 *   - a tab that targets a panel which does not exist, which silently leaves the tab empty.
 */

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

const HTML = readFileSync(new URL('../../index.html', import.meta.url), 'utf8');

/**
 * Counts one attribute in the page.
 *
 * The match ends on whitespace, `>` or `=`, so a bare hook (`data-social-list`) and a valued one
 * (`data-social-tab="crew"`) both count, while a longer hook that starts the same way does not
 * (`data-social-detail-likes` is not a second `data-social-detail-like`).
 *
 * @param {string} hook - Attribute text, value included when it has one.
 * @returns {number} How many times it appears.
 */
function count(hook) {
  return HTML.match(new RegExp(`\\s${hook}(?=[\\s>=])`, 'g'))?.length ?? 0;
}

test('every hook of the social page is declared once', () => {
  const hooks = [
    'data-social-list',
    'data-social-empty',
    'data-social-search',
    'data-social-search-feedback',
    'data-social-feedback',
    'data-social-count',
    'data-social-detail-modal',
    'data-social-detail-title',
    'data-social-detail-card',
    'data-social-detail-stats',
    'data-social-detail-likes',
    'data-social-detail-friendship',
    'data-social-detail-like',
    'data-social-detail-collection',
    'data-social-detail-trade',
    'data-social-detail-unfollow',
    'data-social-crew-gallery',
    'data-social-crew-empty',
    'data-social-crew-feedback',
  ];
  for (const hook of hooks) {
    assert.equal(count(hook), 1, `${hook} must appear exactly once`);
  }
});

test('the Crew Gallery tab opens its own panel', () => {
  assert.equal(count('data-social-tab="crew"'), 1);
  assert.equal(count('aria-controls="social-panel-crew"'), 1);
  assert.equal(count('data-social-panel="crew"'), 1);
});

test('every social tab targets a panel that exists', () => {
  const tabs = [...HTML.matchAll(/data-social-tab="([a-z-]+)"/g)].map((match) => match[1]);
  assert.ok(tabs.length >= 3, 'the page declares the Follow List, the trades and the Crew Gallery');
  for (const tab of tabs) {
    assert.equal(count(`data-social-panel="${tab}"`), 1, `the tab "${tab}" has no panel`);
    assert.equal(
      count(`aria-controls="social-panel-${tab}"`),
      1,
      `the tab "${tab}" does not point at its panel`
    );
  }
});

test('the friend card sits in its clipping stage', () => {
  // The stage clips the empty margins the card leaves when it is scaled down; the card itself must
  // stay the tilt surface, so the two are one structure: a stage, then the card inside it.
  assert.match(
    HTML,
    /class="social__detail-stage"[^>]*>\s*<div class="social__detail-card"[^>]*data-social-detail-card>/,
    'the card host must be the direct child of the stage'
  );
});
