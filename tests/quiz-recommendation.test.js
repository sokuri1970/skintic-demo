'use strict';

const assert = require('node:assert/strict');
const { test } = require('node:test');
const { analyzeSkinQuiz, recommendFromQuiz } = require('../lib/quiz-recommendation');
const { PRODUCT_CATALOG } = require('../lib/product-catalog');
const fixture = require('./fixtures/photo-products');

const recommend = (responses, options = {}) => recommendFromQuiz({
    responses, catalog: fixture, allowSynthetic: true, ...options
});
const product = id => fixture.find(item => item.productId === id);

test('normalizes concerns equally across different question counts', () => {
    const result = analyzeSkinQuiz({ q0: '2', q7: 2, q4: 2 });
    assert.equal(result.concerns.dryness.score, 50);
    assert.equal(result.concerns.pores.score, 50);
    assert.equal(result.concerns.dryness.total, 2);
    assert.equal(result.concerns.pores.total, 1);
    assert.deepEqual(result.rankedConcerns, ['dryness', 'pores']);
});

test('retains raw answers, skip, unanswered, invalid, and partial coverage', () => {
    const result = analyzeSkinQuiz({ q0: '3', q7: '0', q4: null, q1: true, q8: '03' });
    assert.deepEqual(result.answers.q0, { concern: 'dryness', rawResponse: '3', status: 'answered', value: 3 });
    assert.equal(result.answers.q7.rawResponse, '0');
    assert.equal(result.answers.q7.status, 'skipped');
    assert.equal(result.answers.q4.status, 'unanswered');
    assert.equal(result.answers.q3.status, 'unanswered');
    assert.equal(result.answers.q1.status, 'invalid');
    assert.equal(result.concerns.oiliness.invalid, 2);
    assert.deepEqual(result.concerns.dryness, {
        total: 2, answered: 1, skipped: 1, unanswered: 0, invalid: 0, score: 100, coverage: 0.5
    });
});

test('distinguishes all Skip from valid lowest answers without assigning a concern', () => {
    const all = value => Object.fromEntries(Array.from({ length: 12 }, (_, i) => ['q' + i, value]));
    const skipped = recommend(all(0));
    const lowest = recommend(all(1));
    assert.equal(skipped.status, 'insufficient_evidence');
    assert.equal(lowest.status, 'insufficient_evidence');
    assert.equal(skipped.analysis.concerns.redness.score, null);
    assert.equal(lowest.analysis.concerns.redness.score, 0);
    assert.equal(lowest.analysis.concerns.redness.coverage, 1);
    assert.equal(lowest.hero, null);
    assert.equal(lowest.option, null);
});

test('uses coverage and stable concern keys for ties regardless of answer or checkbox order', () => {
    const responses = { q0: 3, q4: 3, q1: 3 };
    const first = recommend(responses, { profile: { concerns: ['dryness', 'pores'] } });
    const second = recommend(Object.fromEntries(Object.entries(responses).reverse()), {
        profile: { concerns: ['pores', 'dryness'] }
    });
    assert.deepEqual(first, second);
    assert.deepEqual(first.analysis.rankedConcerns, ['pores', 'dryness', 'oiliness']);
    assert.equal(first.hero.reason, 'pores');
});

test('separates redness, sensitivity and breakouts and treats outdoor exposure as context', () => {
    const analysis = analyzeSkinQuiz({ q2: 3, q3: 2, q9: 1, q11: '3' });
    assert.equal(analysis.concerns.blemishes.score, 100);
    assert.equal(analysis.concerns.redness.score, 50);
    assert.equal(analysis.concerns.sensitivity.score, 0);
    assert.deepEqual(analysis.environment.outdoorExposure, { status: 'answered', level: 3 });
    assert.deepEqual(analysis.rankedConcerns, ['blemishes', 'redness']);
    assert.equal(recommend({ q11: 3 }).status, 'insufficient_evidence');
});

test('selects primary Hero and complementary Option without photo, skin color, or commerce data', () => {
    const responses = { q0: 3, q7: 3, q3: 2 };
    const result = recommend(responses);
    assert.equal(result.status, 'recommended');
    assert.deepEqual(result.hero, { productId: 'test-photo-5-1', step: 5, reason: 'dryness' });
    assert.deepEqual(result.option, { productId: 'test-photo-2-1', step: 2, reason: 'redness' });
    assert.deepEqual(recommend(responses, {
        photo: { skinType: { value: 'Oily' } }, skinColor: 3,
        catalog: fixture.map((item, index) => ({ ...item, price: index, margin: 10 - index }))
    }), result);
});

test('uses routine support for a single concern and excludes duplicate SKUs and step conflicts', () => {
    const hero = { ...product('test-photo-5-1'), concernTags: ['dryness', 'routine-support'] };
    const duplicate = product('test-photo-5-2');
    const result = recommend({ q0: 3 }, {
        catalog: [hero, duplicate, duplicate, product('test-photo-5-4'), product('test-photo-6-3')]
    });
    assert.equal(result.option.productId, 'test-photo-6-3');
    assert.equal(result.option.reason, 'routine-support');
    for (const reason of ['duplicate_product_id', 'same_product', 'step_conflict']) {
        assert.ok(result.exclusions.some(entry => entry.reason === reason));
    }
});

test('applies user restrictions, ingredient exclusions and compatibility via shared selection', () => {
    const hero = product('test-photo-5-1');
    const option = product('test-photo-1-4');
    const result = recommend({ q0: 3 }, { restrictions: { excludedIngredients: [' MOCK-INGREDIENT-5-1 '] } });
    assert.equal(result.hero.productId, 'test-photo-5-2');
    assert.ok(result.exclusions.some(entry => entry.reason === 'user_restriction'));
    const incompatible = recommend({ q0: 3 }, {
        catalog: [hero, { ...option, compatibilityRules: ['avoid-product:test-photo-5-1'] }]
    });
    assert.equal(incompatible.status, 'insufficient_candidates');
    assert.ok(incompatible.exclusions.some(entry => entry.reason === 'incompatible_products'));
});

test('reports candidate shortage for unmatched or unverified products and blocks synthetic defaults', () => {
    const sensitivity = recommend({ q9: 3 });
    assert.deepEqual(sensitivity.analysis.rankedConcerns, ['sensitivity']);
    assert.equal(sensitivity.status, 'insufficient_candidates');
    assert.equal(recommend({ q0: 3 }, { catalog: PRODUCT_CATALOG }).status, 'insufficient_candidates');
    assert.equal(recommendFromQuiz({ responses: { q0: 3 }, catalog: fixture }).status, 'insufficient_candidates');
    const hero = product('test-photo-5-1');
    for (const candidate of [{ ...hero, restrictions: null }, { ...hero, skinTypes: ['Dry'] }]) {
        assert.equal(recommend({ q0: 3 }, {
            catalog: [candidate, product('test-photo-1-4')]
        }).status, 'insufficient_candidates');
    }
});

test('does not mutate answers, restrictions, or catalog', () => {
    const input = structuredClone({ responses: { q0: 3, q7: 0 }, catalog: fixture,
        restrictions: { excludedProductIds: ['test-photo-5-1'] }, allowSynthetic: true });
    const before = structuredClone(input);
    recommendFromQuiz(input);
    assert.deepEqual(input, before);
});

test('recommends a sensitivity Hero when a compatible synthetic candidate exists', () => {
    const sensitivityHero = {
        ...product('test-photo-2-1'),
        productId: 'test-quiz-sensitivity-toner',
        name: 'Fictional Sensitivity Toner',
        concernTags: ['sensitivity']
    };
    const result = recommend({ q9: '3' }, { catalog: [...fixture, sensitivityHero] });
    assert.equal(result.status, 'recommended');
    assert.deepEqual(result.hero, {
        productId: 'test-quiz-sensitivity-toner', step: 2, reason: 'sensitivity'
    });
    assert.deepEqual(result.option, {
        productId: 'test-photo-1-4', step: 1, reason: 'routine-support'
    });
});

test('makeup question Skip does not lower the remaining oiliness score', () => {
    const result = analyzeSkinQuiz({ q1: '3', q8: '0' });
    assert.deepEqual(result.answers.q8, {
        concern: 'oiliness', rawResponse: '0', status: 'skipped', value: null
    });
    assert.deepEqual(result.concerns.oiliness, {
        total: 2, answered: 1, skipped: 1, unanswered: 0, invalid: 0, score: 100, coverage: 0.5
    });
    assert.equal(analyzeSkinQuiz({ q8: '0' }).concerns.oiliness.score, null);
});
