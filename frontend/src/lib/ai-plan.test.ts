// npm test. Covers everything in AI search except the Claude call itself.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { runPlan, validatePlan, vocabularyText, type Plan } from './ai-plan';

const empty: Plan = { summary: '', genres: [], tags: [], countries: [], active_from: null, active_to: null };

test('invented genres, tags and countries are dropped and reported', () => {
  const { plan, ignored } = validatePlan({
    ...empty,
    genres: ['punk-rock', 'moon-polka'],
    tags: ['Punk', 'sad robot'],
    countries: ['gb', 'XX'],
  });
  assert.deepEqual(plan.genres, ['punk-rock']);
  assert.deepEqual(plan.tags, ['punk']);
  assert.deepEqual(plan.countries, ['GB']);
  assert.deepEqual(ignored, ['moon-polka', 'sad robot', 'XX']);
});

test('reversed or impossible years are repaired', () => {
  assert.deepEqual(validatePlan({ ...empty, active_from: 1989, active_to: 1980 }).plan.active_from, 1980);
  assert.equal(validatePlan({ ...empty, active_from: 30000, active_to: null }).plan.active_from, null);
});

test('UK punk from the early 80s returns only matching artists', () => {
  const plan = { ...empty, genres: ['punk-rock'], countries: ['GB'], active_from: 1980, active_to: 1984 };
  const results = runPlan(plan);
  assert.ok(results.length > 0);
  for (const { artist, reasons } of results) {
    assert.equal(artist.country, 'GB');
    assert.ok(artist.genres.includes('punk-rock'));
    assert.ok(artist.from! <= 1984 && (artist.to ?? 9999) >= 1980);
    assert.ok(reasons.length >= 3);
  }
});

test('more matching terms rank higher', () => {
  const results = runPlan({ ...empty, genres: ['jazz'], tags: ['bebop', 'hard bop'] });
  for (let i = 1; i < results.length; i++) assert.ok(results[i - 1].score >= results[i].score);
});

test('an empty plan returns nothing rather than the whole catalog', () => {
  assert.equal(runPlan(empty).length, 0);
});

test('the vocabulary given to Claude lists genres with their paths', () => {
  assert.match(vocabularyText(), /punk-rock = Punk > Punk Rock/);
});
