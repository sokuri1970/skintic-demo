'use strict';

const assert = require('node:assert/strict');
const { test } = require('node:test');
const { buildCombinedRecommendationV2 } = require('../lib/combined-recommendation-v2');
const { analyzeSkinQuizV2, QUESTIONS } = require('../lib/skin-quiz-v2');
const catalog = require('./fixtures/photo-products');

const quiz = answers => ({ schemaVersion: 2, answers: { safety_restrictions: ['none'], ...answers } });
const dry = { metrics: { skinType: { value: 'Dry', confidence: 0.9 } } };
const oily = { metrics: { skinType: { value: 'Oily' } } };
const run = options => buildCombinedRecommendationV2({ catalog, allowSynthetic: true, ...options });

test('1 photo-only decides the goal but requires safety before products', () => {
    const result = run({ photo: dry });
    assert.equal(result.route, 'photo_only');
    assert.equal(result.now.goalId, 'hydration');
    assert.equal(result.products.status, 'review_required');
    const verified = run({ photo: dry, photoSafety: analyzeSkinQuizV2(quiz()).safety });
    assert.equal(verified.products.allowed, true);
});

test('2 Quiz V2 alone selects a goal and eligible products', () => {
    const result = run({ quiz: quiz({ dryness: 'very', texture: 'sometimes' }) });
    assert.equal(result.route, 'quiz_only');
    assert.equal(result.now.goalId, 'hydration');
    assert.equal(result.products.hero.productId, 'test-photo-5-1');
});

test('3 common goal precedes a higher single-source goal', () => {
    const result = run({ photo: dry, quiz: quiz({ dryness: 'slight', oiliness: 'very' }) });
    assert.equal(result.route, 'combined');
    assert.equal(result.now.goalId, 'hydration');
    assert.equal(result.decision.reason, 'shared_source_support');
    assert.equal(result.goals[0].sourceCount, 2);
});

test('4 conflicting equal source ranks return uncertainty', () => {
    const result = run({ photo: oily, quiz: quiz({ dryness: 'very' }) });
    assert.equal(result.decision.status, 'uncertain');
    assert.equal(result.now, null);
    assert.equal(result.products.allowed, false);
});

test('5 supported explicit preference takes precedence over shared goal', () => {
    const result = run({ photo: dry, quiz: quiz({ dryness: 'very', oiliness: 'slight', primary_goal: 'oil_pores' }) });
    assert.equal(result.now.goalId, 'oil_pores');
    assert.equal(result.decision.reason, 'explicit_supported_preference');
});

test('6 unsupported preference is preserved without inventing evidence', () => {
    const result = run({ photo: dry, quiz: quiz({ primary_goal: 'texture' }) });
    assert.equal(result.preference.goalId, 'texture');
    assert.equal(result.decision.status, 'preference_evidence_gap');
    assert.equal(result.products.allowed, false);
});

test('7 all scored answers zero do not support an explicit goal', () => {
    const zero = Object.fromEntries(QUESTIONS.slice(0, 9).map(question => [question.id, question.options[0].id]));
    const result = run({ quiz: quiz({ ...zero, primary_goal: 'hydration' }) });
    assert.equal(result.analyses.B.status, 'insufficient_evidence');
    assert.equal(result.preference.goalId, 'hydration');
    assert.deepEqual(result.goals, []);
    assert.equal(result.products.allowed, false);
});

test('8 distinguishes AI delegation from unanswered preference', () => {
    for (const [primary_goal, expected] of [['let_ai_decide', 'ai_requested'], [undefined, 'unanswered']]) {
        const result = run({ photo: dry, quiz: quiz({ primary_goal }) });
        assert.equal(result.preference.status, expected);
        assert.equal(result.now.goalId, 'hydration');
    }
});

test('9 invalid goal ID remains invalid and does not become a goal', () => {
    const result = run({ quiz: quiz({ primary_goal: 'unknown' }) });
    assert.deepEqual(result.preference, { status: 'invalid', goalId: null });
    assert.equal(result.now, null);
});

test('10 failed or warned photo can fall back to Quiz without photo-derived goals', () => {
    for (const photo of [{ status: 'timeout', ...dry }, { ...dry, warnings: ['imporper_headpose'] }]) {
        const result = run({ photo, quiz: quiz({ oiliness: 'very' }) });
        assert.equal(result.route, 'quiz_only');
        assert.equal(result.now.goalId, 'oil_pores');
        assert.equal(result.next, null);
    }
});

test('11 missing evidence does not coerce zero or invalid answers into a goal', () => {
    const result = run({ photo: { metrics: { blackhead: { value: 0 }, acne: [] } },
        quiz: { schemaVersion: 2, answers: [] } });
    assert.equal(result.analyses.A.evidence.blackhead, 0);
    assert.equal(result.analyses.A.evidence.acne, 0);
    assert.equal(result.analyses.A.evidence.pores, null);
    assert.equal(result.analyses.B.status, 'invalid_answers');
    assert.equal(result.decision.status, 'insufficient_evidence');
});

test('12 preserves distinct redness and sensitivity and holds maximum sensitivity for review', () => {
    const result = run({ photo: { metrics: { redness: { intensity: 1, area: 0 } } },
        quiz: quiz({ redness: 'never', sensitivity: 'almost_always' }) });
    assert.equal(result.analyses.B.goals.redness_sensitivity.score, 50);
    assert.equal(result.analyses.B.concerns.sensitivity.score, 100);
    assert.deepEqual(result.goals[0].sources.A.concerns, ['redness']);
    assert.equal(result.products.status, 'limited_review');
});

test('13 preserves unmeasured texture and auxiliary photo observations and confidence', () => {
    const result = run({ photo: { metrics: { ...dry.metrics, mole: [], darkCircle: { value: 0 } } } });
    assert.equal(result.analyses.A.textureStatus, 'unmeasured');
    assert.deepEqual(result.analyses.A.observations.mole, []);
    assert.equal(result.analyses.A.observations.darkCircle.value, 0);
    assert.equal(result.analyses.A.observations.skinType.confidence, 0.9);
});

test('14 incomplete ingredient restrictions require review', () => {
    const result = run({ quiz: quiz({ dryness: 'very', safety_restrictions: ['ingredient_avoidance'] }) });
    assert.equal(result.safety.assessment.ingredientDetailsNeeded, true);
    assert.equal(result.products.status, 'review_required');
});

test('15 unanswered, uncertain and invalid Q11 cannot authorize products', () => {
    for (const value of [undefined, ['uncertain'], ['none', 'pregnancy_or_breastfeeding']]) {
        const result = run({ quiz: quiz({ dryness: 'very', safety_restrictions: value }) });
        assert.equal(result.products.status, 'review_required');
        assert.equal(result.products.allowed, false);
    }
});

test('16 confirmed ingredient conflicts and precaution tokens are applied', () => {
    const result = run({ quiz: { ...quiz({ dryness: 'very',
        safety_restrictions: ['ingredient_avoidance', 'pregnancy_or_breastfeeding'] }),
    avoidedIngredients: ['mock-ingredient-5-1'] } });
    assert.deepEqual(result.safety.restrictions.userRestrictions, ['pregnancy_or_breastfeeding']);
    assert.equal(result.products.hero.productId, 'test-photo-5-2');
    assert.ok(result.products.exclusions.some(item => item.productId === 'test-photo-5-1' && item.reason === 'user_restriction'));
});

test('17 eligible product shortage keeps the goal but never manufactures a product', () => {
    const result = run({ quiz: quiz({ dryness: 'very' }), catalog: [] });
    assert.equal(result.now.goalId, 'hydration');
    assert.equal(result.products.status, 'insufficient_candidates');
    assert.equal(result.products.hero, null);
});

test('18–20 next goal is distinct, provisional, and excluded from current purchasing', () => {
    const same = run({ photo: dry, quiz: quiz({ dryness: 'very' }) });
    assert.equal(same.next, null);
    const distinct = run({ photo: dry, quiz: quiz({ dryness: 'very', oiliness: 'slight' }) });
    assert.deepEqual(distinct.next, { goalId: 'oil_pores', provisional: true, requiresReassessment: true, addToCart: false });
});

test('21 uses the shared 4–5 / 5–12 / 12 week policy', () => {
    const { reassessment, safetyGuidance } = run({});
    assert.deepEqual(reassessment.earlyCheckInWeeks, [4, 5]);
    assert.deepEqual(reassessment.windowWeeks, [5, 12]);
    assert.equal(reassessment.defaultWeek, 12);
    assert.match(safetyGuidance.continuedCare, /beyond 12 weeks/);
});

test('22 ignores commerce fields and photo color or age in ranking', () => {
    const initial = run({ photo: dry, quiz: quiz({ dryness: 'very' }) });
    const changed = run({ photo: { metrics: { ...dry.metrics, skinColor: { value: 4 }, skinAge: 90 } },
        quiz: quiz({ dryness: 'very' }), catalog: catalog.map(item => ({ ...item, price: 9, margin: 99 })) });
    assert.deepEqual(changed.goals, initial.goals);
    assert.deepEqual(changed.products, initial.products);
});

test('23 rejects legacy Quiz input without conversion', () => {
    const result = run({ quiz: { q0: 3 } });
    assert.equal(result.analyses.B.status, 'unsupported_schema_version');
    assert.equal(result.now, null);
});

test('does not clear an ingredient-avoidance selection with contradictory photo-only safety data', () => {
    const result = run({ photo: dry, photoSafety: {
        status: 'answered', selections: ['ingredient_avoidance', 'pregnancy_or_breastfeeding'],
        uncertain: false, ingredientDetailsNeeded: false, explicitlyNone: false,
        restrictions: { excludedIngredients: [], userRestrictions: ['pregnancy_or_breastfeeding'] }
    } });
    assert.equal(result.now.goalId, 'hydration');
    assert.equal(result.products.status, 'review_required');
});

test('photo-only can plan a distinct NEXT goal while product selection is on hold', () => {
    const result = run({ photo: { metrics: { ...dry.metrics, redness: { intensity: 1 } } } });
    assert.equal(result.route, 'photo_only');
    assert.equal(result.now.goalId, 'redness_sensitivity');
    assert.equal(result.products.status, 'review_required');
    assert.deepEqual(result.next, {
        goalId: 'hydration', provisional: true, requiresReassessment: true, addToCart: false
    });
});

test('Quiz-only can plan NEXT and selects products only for NOW', () => {
    const result = run({ quiz: quiz({ dryness: 'very', oiliness: 'moderate' }) });
    assert.equal(result.route, 'quiz_only');
    assert.equal(result.now.goalId, 'hydration');
    assert.equal(result.products.hero.productId, 'test-photo-5-1');
    assert.deepEqual(result.next, {
        goalId: 'oil_pores', provisional: true, requiresReassessment: true, addToCart: false
    });
});
