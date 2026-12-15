'use strict';

const assert = require('node:assert/strict');
const { test } = require('node:test');
const { recommendFromPhoto } = require('../lib/photo-recommendation');
const { recommendFromQuiz } = require('../lib/quiz-recommendation');
const { combineRecommendations } = require('../lib/combined-recommendation');
const catalog = require('./fixtures/photo-products');

const settings = { catalog, allowSynthetic: true };
const photo = metrics => recommendFromPhoto({ metrics, ...settings });
const quiz = responses => recommendFromQuiz({ responses, ...settings });
const combine = (photoResult, quizResult, options = {}) =>
    combineRecommendations({ photoResult, quizResult, ...settings, ...options });
const ids = result => [result.heroId, result.optionId];
const aDry = photo({ skinType: { value: 'Dry' } });
const bDry = quiz({ q0: 3, q7: 3 });
const aRed = photo({ redness: { intensity: 1 } });
const bSpots = quiz({ q5: 3, q10: 3 });

test('preserves both origins when the sources select identical products', () => {
    const result = combine(aDry, bDry);
    assert.equal(result.status, 'recommended');
    assert.equal(result.recommendationMode, 'combined');
    assert.equal(result.candidates.length, 2);
    assert.deepEqual(ids(result), [aDry.hero.productId, aDry.option.productId]);
    assert.deepEqual(result.hero.provenance.map(({ source, reason }) => [source, reason]),
        [['A', 'dryness'], ['B', 'dryness']]);
    assert.deepEqual(result.option.provenance.map(({ source }) => source), ['A', 'B']);
});

test('compares a maximum of four source candidates and selects a complementary concern', () => {
    const result = combine(aRed, bSpots);
    assert.ok(result.candidates.length <= 4);
    assert.equal(result.hero.reason, 'spots');
    assert.equal(result.hero.productId, bSpots.hero.productId);
    assert.equal(result.option.reason, 'redness');
    assert.equal(result.option.productId, aRed.hero.productId);
    assert.notEqual(result.hero.step, result.option.step);
});

test('uses shared concern before a source-only concern and keeps different roles and reasons per SKU', () => {
    const a = photo({ skinType: { value: 'Dry' }, redness: { area: 0.01 } });
    const b = quiz({ q0: 3, q7: 3, q3: 2 });
    const result = combine(a, b);
    assert.deepEqual(result.comparedConcerns, ['dryness', 'redness']);
    assert.equal(result.hero.reason, 'dryness');
    assert.deepEqual(result.hero.provenance.map(({ source, role, reason }) => [source, role, reason]),
        [['A', 'option', 'dryness'], ['B', 'hero', 'dryness']]);
});

test('revalidates photo-only and quiz-only pairs without swapping original roles', () => {
    for (const [a, b, mode, pair] of [
        [aDry, undefined, 'photo_only', aDry],
        [undefined, bDry, 'quiz_only', bDry],
        [recommendFromPhoto({ warnings: ['imporper_headpose'] }), bDry, 'quiz_only', bDry]
    ]) {
        const result = combine(a, b);
        assert.equal(result.recommendationMode, mode);
        assert.deepEqual(ids(result), [pair.hero.productId, pair.option.productId]);
    }
    const dualRole = photo({ skinType: { value: 'Dry' }, redness: { area: 0.01 } });
    const result = combine(dualRole, undefined, { restrictions: { excludedProductIds: [dualRole.hero.productId] } });
    assert.equal(result.status, 'insufficient_candidates');
    assert.deepEqual(ids(result), [null, null]);
    assert.ok(result.exclusions.some(entry => entry.reason === 'user_restriction'));
});

test('revalidates ingredients and keeps both picks from one source when appropriate', () => {
    const result = combine(aRed, bSpots, { restrictions: { excludedIngredients: [' MOCK-INGREDIENT-2-1 '] } });
    assert.equal(result.status, 'recommended');
    assert.deepEqual(ids(result), [bSpots.hero.productId, bSpots.option.productId]);
    assert.ok(result.exclusions.some(entry => entry.productId === aRed.hero.productId && entry.reason === 'user_restriction'));
});

test('rechecks current step conflicts and product compatibility without expanding candidates', () => {
    const shifted = catalog.map(item => ({ ...item, eligibleSteps: [3] }));
    const clash = combine(aRed, bSpots, { catalog: shifted });
    assert.equal(clash.status, 'insufficient_candidates');
    assert.ok(clash.exclusions.some(entry => entry.reason === 'step_conflict'));
    const rule = catalog.map(item => item.productId === aDry.hero.productId
        ? { ...item, compatibilityRules: ['avoid-product:' + aDry.option.productId] } : item);
    const blocked = combine(aDry, bDry, { catalog: rule });
    assert.equal(blocked.status, 'insufficient_candidates');
    assert.ok(blocked.exclusions.some(entry => entry.reason === 'incompatible_products'));
});

test('reports unavailable and unverified candidates with no replacements', () => {
    const available = catalog.filter(item => item.productId !== bDry.option.productId)
        .map(item => item.productId === bDry.hero.productId ? { ...item, ingredientList: null } : item);
    const result = combine(undefined, bDry, { catalog: available });
    assert.equal(result.status, 'insufficient_candidates');
    assert.ok(result.exclusions.some(entry => entry.reason === 'missing_from_catalog'));
    assert.ok(result.exclusions.some(entry => entry.reason === 'unverified_product_metadata'));
    assert.deepEqual(ids(result), [null, null]);
});

test('does not substitute an unmeasured result or confuse a candidate shortage with missing evidence', () => {
    const result = combine(photo({ redness: { intensity: 0 } }), quiz({ q11: 3 }));
    assert.equal(result.status, 'insufficient_evidence');
    assert.equal(result.recommendationMode, 'none');
    const shortage = combine(undefined, quiz({ q9: 3 }));
    assert.equal(shortage.status, 'insufficient_candidates');
    assert.equal(shortage.sources.B.status, 'insufficient_candidates');
});

test('ties are stable under catalog reordering and cosmetic and commerce fields do not affect ranking', () => {
    const a = photo({ skinType: { value: 'Dry' }, skinColor: { value: 4 } });
    const b = quiz({ q5: 3, q10: 0 });
    const result = combine(a, b);
    assert.deepEqual(result.comparedConcerns, ['spots', 'dryness']);
    assert.deepEqual(combine(a, b, { catalog: [...catalog].reverse().map((item, index) =>
        ({ ...item, price: index, margin: 100 - index })) }), result);
    const uncovered = { ...b, analysis: { ...b.analysis, concerns: { spots: { coverage: 0, score: 100 } } } };
    assert.deepEqual(combine(a, uncovered).comparedConcerns, ['dryness', 'spots']);
});

test('does not mutate input results, catalog or restrictions', () => {
    const input = structuredClone({ photoResult: aRed, quizResult: bSpots, ...settings,
        restrictions: { excludedIngredients: ['mock-ingredient-2-1'] } });
    const before = structuredClone(input);
    combineRecommendations(input);
    assert.deepEqual(input, before);
});

test('compares four distinct SKUs and never admits an unrelated catalog product', () => {
    const a = photo({ redness: { area: 0.1 }, skin_spot: [{}] });
    const b = quiz({ q0: 3, q7: 3, q4: 2 });
    const result = combine(a, b);
    const expected = [a.hero.productId, a.option.productId, b.hero.productId, b.option.productId];
    assert.equal(result.status, 'recommended');
    assert.equal(new Set(expected).size, 4);
    assert.deepEqual(result.candidates.map(candidate => candidate.productId), expected);
    assert.ok(ids(result).every(id => expected.includes(id)));
});

test('single-source role pinning does not mask malformed current role metadata', () => {
    const malformed = catalog.map(item => item.productId === aDry.hero.productId
        ? { ...item, roleEligibility: ['hero', null] } : item);
    const result = combine(aDry, undefined, { catalog: malformed });
    assert.equal(result.status, 'insufficient_candidates');
    assert.ok(result.exclusions.some(entry => entry.reason === 'unverified_product_metadata'));
});
