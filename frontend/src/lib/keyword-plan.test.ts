import assert from 'node:assert/strict';
import { test } from 'node:test';
import { runPlan, validatePlan } from './ai-plan';
import { keywordPlan } from './keyword-plan';

test('decade, place and genre come out of a plain sentence', () => {
  const plan = keywordPlan('gritty early 80s UK punk');
  assert.deepEqual([plan.active_from, plan.active_to], [1980, 1984]);
  assert.deepEqual(plan.countries, ['GB']);
  assert.ok(plan.genres.includes('punk'));
});

test('a genre containing a place word stays a genre', () => {
  const plan = keywordPlan('uk garage');
  assert.ok(plan.genres.includes('uk-garage'));
  assert.deepEqual(plan.countries, []);
});

test('full years and four-digit decades', () => {
  assert.deepEqual([keywordPlan('jazz from the 1950s').active_from, keywordPlan('jazz from the 1950s').active_to], [1950, 1959]);
  assert.deepEqual([keywordPlan('punk 1977').active_from, keywordPlan('punk 1977').active_to], [1977, 1977]);
});

test('scandinavian means the nordic countries', () => {
  assert.deepEqual(keywordPlan('Scandinavian black metal').countries.sort(), ['DK', 'FI', 'IS', 'NO', 'SE']);
});

test('keyword plans pass validation untouched and find real artists', () => {
  const { plan, ignored } = validatePlan(keywordPlan('mellow jazz from the 1950s'));
  assert.deepEqual(ignored, []);
  assert.ok(runPlan(plan).length > 0);
});

test('nothing recognisable gives an empty plan', () => {
  const plan = keywordPlan('asdf qwerty');
  assert.equal(plan.genres.length + plan.tags.length + plan.countries.length, 0);
});
