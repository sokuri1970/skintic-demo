'use strict';

const assert = require('node:assert/strict');
const { test } = require('node:test');
const { recommendFromPhoto } = require('../lib/photo-recommendation');
const { recommendFromQuiz } = require('../lib/quiz-recommendation');
const { buildPhasedCarePlan } = require('../lib/phased-care-plan');
const catalog = require('./fixtures/photo-products');

const settings = { catalog, allowSynthetic: true };
const photo = metrics => recommendFromPhoto({ metrics, ...settings });
const quiz = responses => recommendFromQuiz({ responses, ...settings });
const plan = (photoResult, quizResult, options = {}) =>
    buildPhasedCarePlan({ photoResult, quizResult, ...settings, ...options });
const red = photo({ redness: { area: 0.2 } });
const dry = quiz({ q0: 3, q7: 3 });
const product = id => catalog.find(item => item.productId === id);

test('merges a shared A/B goal into one phase with both sources', () => {
    const result = plan(photo({ skinType: { value: 'Dry' } }), dry);
    assert.equal(result.status, 'recommended');
    assert.equal(result.now.goal, 'dryness');
    assert.deepEqual(result.now.sources, ['A', 'B']);
    assert.equal(result.next, null);
});

test('waits for consumer choice when goals disagree and reverses NOW/NEXT when choice changes', () => {
    const pending = plan(red, dry);
    assert.equal(pending.status, 'choice_required');
    assert.equal(pending.suggestedPath, 'B');
    assert.deepEqual(pending.paths.map(({ label }) => label),
        ['Start with what you see.', 'Start with what you feel.']);
    assert.equal(pending.now, null);
    for (const [choice, now, next] of [['A', 'redness', 'dryness'], ['B', 'dryness', 'redness']]) {
        const result = plan(red, dry, { choice });
        assert.equal(result.status, 'recommended');
        assert.equal(result.now.phase, 'NOW');
        assert.equal(result.now.goal, now);
        assert.equal(result.next.phase, 'NEXT');
        assert.equal(result.next.goal, next);
        assert.equal(result.next.provisional, true);
        assert.equal(result.next.addToCart, false);
    }
    assert.equal(plan(red, dry, { choice: 'C' }).status, 'invalid_choice');
});

test('keeps single-source plans single and ignores a photo with a quality warning', () => {
    const warned = recommendFromPhoto({ warnings: ['imporper_headpose'], ...settings });
    for (const [a, b, path] of [[red, undefined, 'A'], [undefined, dry, 'B'], [warned, dry, 'B']]) {
        const result = plan(a, b);
        assert.equal(result.selectedPath, path);
        assert.equal(result.status, 'recommended');
        assert.equal(result.next, null);
    }
    assert.equal(plan(warned, undefined).status, 'insufficient_evidence');
});

test('uses stable Quiz ranks for multiple highest answers and prioritizes an explicit supported concern', () => {
    const a = photo({ redness: { area: 0.2 }, blackhead: { value: 1 } });
    const b = quiz({ q0: 3, q7: 3, q4: 3, q6: 3 });
    assert.deepEqual(b.analysis.rankedConcerns, ['dryness', 'pores', 'wrinkles']);
    assert.equal(plan(a, b).paths[1].goal, 'dryness');
    assert.equal(plan(a, b, { primaryConcern: 'pores', choice: 'B' }).now.goal, 'pores');
    const prioritized = plan(a, b, { primaryConcern: 'blackheads', choice: 'B' });
    assert.equal(prioritized.suggestedPath, 'A');
    assert.equal(prioritized.now.goal, 'dryness');
    assert.equal(prioritized.next.goal, 'blackheads');
});

test('uses the full catalog and prefers an eligible immediate next step', () => {
    const result = plan(red);
    assert.equal(result.now.hero.step, 2);
    assert.equal(result.now.option.step, 3);
    assert.notEqual(result.now.option.productId, red.option.productId);
    const laterHeroStep = { ...product('test-photo-2-1'), eligibleSteps: [1, 2] };
    const option = product('test-photo-3-1');
    const alternate = plan(red, undefined, { catalog: [laterHeroStep, option] });
    assert.equal(alternate.now.hero.step, 2);
    assert.equal(alternate.now.option.step, 3);
});

test('falls back to a compatible different step and prevents duplicate SKU and step conflicts', () => {
    const hero = { ...product('test-photo-2-1'), concernTags: ['redness', 'routine-support'] };
    const sameStep = product('test-photo-2-4');
    const fallback = product('test-photo-1-4');
    const result = plan(red, undefined, { catalog: [hero, sameStep, fallback, fallback] });
    assert.equal(result.status, 'insufficient_candidates');
    for (const reason of ['same_product', 'step_conflict', 'duplicate_product_id']) {
        assert.ok(result.now.exclusions.some(entry => entry.reason === reason));
    }
    const recovered = plan(red, undefined, { catalog: [hero, sameStep, fallback] });
    assert.equal(recovered.now.option.productId, fallback.productId);
    assert.notEqual(recovered.now.hero.productId, recovered.now.option.productId);
});

test('filters restricted and incompatible candidates before preferring adjacent steps', () => {
    const hero = product('test-photo-2-1');
    const adjacent = product('test-photo-3-1');
    const fallback = product('test-photo-1-4');
    for (const options of [
        { catalog: [hero, adjacent, fallback], restrictions: { excludedIngredients: ['mock-ingredient-3-1'] } },
        { catalog: [{ ...hero, compatibilityRules: ['avoid-product:' + adjacent.productId] }, adjacent, fallback] },
        { catalog: [hero, { ...adjacent, ingredientList: null }, fallback] }
    ]) {
        assert.equal(plan(red, undefined, options).now.option.productId, fallback.productId);
    }
});

test('retains shared products in NEXT without duplicating the new-product list', () => {
    const a = photo({ blackhead: { value: 1 } });
    const b = quiz({ q2: 3 });
    const result = plan(a, b, { choice: 'A' });
    assert.deepEqual(result.next.retainedProductIds, [result.now.option.productId]);
    assert.deepEqual(result.next.newProductIds, [result.next.hero.productId]);
    assert.equal(result.next.addToCart, false);
});

test('exposes check-in schedule and preserves input objects', () => {
    const input = structuredClone({ photoResult: red, quizResult: dry, choice: 'B', ...settings });
    const before = structuredClone(input);
    const result = buildPhasedCarePlan(input);
    assert.deepEqual(input, before);
    assert.deepEqual(result.reassessment, {
        earlyCheckInWeeks: [4, 5], windowWeeks: [5, 12], defaultWeek: 12,
        decisions: ['maintain', 'adjust', 'proceed_to_next']
    });
    assert.equal(result.copy.title, 'Two perspectives. Your choice.');
    assert.equal(result.copy.patience, 'Great skin takes time.');
    assert.equal(result.copy.review, 'Check in before switching.');
});

test('keeps reassessment advisory and includes early-stop and product-specific guidance', () => {
    const result = plan(red, dry, { choice: 'A' });
    assert.equal(result.next.requiresReassessment, true);
    assert.equal(result.next.addToCart, false);
    assert.match(result.safetyGuidance.reviewTiming, /SKINTIC.*directions and evidence/);
    assert.match(result.safetyGuidance.continuedCare, /beyond 12 weeks/);
    assert.match(result.safetyGuidance.introduceOneAtATime, /one at a time/);
    assert.match(result.safetyGuidance.stopAndSeekAdvice, /irritation.*gets worse.*stop.*dermatologist/);
});

test('ingredient rules block an adjacent option regardless of ingredient letter case', () => {
    const hero = { ...product('test-photo-2-1'), compatibilityRules: ['avoid-ingredient:MOCK-INGREDIENT-3-1'] };
    const option = product('test-photo-3-1');
    const fallback = product('test-photo-1-4');
    const result = plan(red, undefined, { catalog: [hero, option, fallback] });
    assert.equal(result.now.option.productId, fallback.productId);
    assert.ok(result.now.exclusions.some(entry => entry.optionId === option.productId &&
        entry.reason === 'incompatible_products'));
});
