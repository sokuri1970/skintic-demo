'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { SKIN_GOALS, CONCERN_GOALS } = require('../lib/skin-goals');
const { SCHEMA_VERSION, AI_CHOICE, QUESTIONS, analyzeSkinQuizV2 } = require('../lib/skin-quiz-v2');
const { analyzeSkinQuiz } = require('../lib/quiz-recommendation');

const analyze = (answers, details = {}) => analyzeSkinQuizV2({ schemaVersion: SCHEMA_VERSION, answers, ...details });

test('defines twelve stable questions and evaluates each of the seven goals', () => {
    assert.equal(QUESTIONS.length, 12);
    assert.equal(new Set(QUESTIONS.map(question => question.id)).size, 12);
    assert.deepEqual(QUESTIONS.map(question => question.id), [
        'dryness', 'oiliness', 'texture', 'redness', 'sensitivity', 'pores_blackheads',
        'breakouts', 'dark_spots', 'fine_lines', 'outdoor_exposure', 'safety_restrictions', 'primary_goal'
    ]);
    const answers = Object.fromEntries(QUESTIONS.slice(0, 9).map(question => [question.id, question.options[3].id]));
    const result = analyze(answers);
    assert.equal(result.scoringPurpose, 'non_clinical_self_report');
    assert.deepEqual(Object.keys(result.goals), Object.keys(SKIN_GOALS));
    assert.equal(Object.keys(result.goals).length, 7);
    assert.ok(Object.values(result.goals).every(goal => goal.score === 100 && goal.coverage === 1));
    assert.equal(CONCERN_GOALS.pores, 'oil_pores');
    assert.equal(CONCERN_GOALS.blackheads, 'oil_pores');
});

test('uses the question-specific 0–3 scales and normalizes Q1–Q9', () => {
    for (const question of QUESTIONS.slice(0, 9)) {
        assert.equal(question.options.length, 5);
        for (let score = 0; score <= 3; score++) {
            const result = analyze({ [question.id]: question.options[score].id });
            assert.equal(result.answers[question.id].rawScore, score);
            assert.equal(result.concerns[question.concern].score, (score / 3) * 100);
        }
    }
});

test('keeps texture, redness and breakouts independent', () => {
    const result = analyze({ texture: 'often', redness: 'sometimes', breakouts: 'almost_always' });
    assert.equal(result.goals.texture.score, (2 / 3) * 100);
    assert.equal(result.goals.redness_sensitivity.score, (1 / 3) * 100);
    assert.equal(result.goals.blemishes.score, 100);
    assert.equal(result.goals.redness_sensitivity.coverage, 0.5);
});

test('averages equally and preserves separate oil, pores, redness and sensitivity evidence', () => {
    const result = analyze({ oiliness: 'very', pores_blackheads: 'not_noticeable',
        redness: 'never', sensitivity: 'almost_always', dryness: 'very', breakouts: 'almost_always' });
    for (const goal of ['oil_pores', 'redness_sensitivity']) {
        assert.deepEqual(result.goals[goal], { questionCount: 2, answeredCount: 2, coverage: 1, score: 50 });
    }
    assert.equal(result.concerns.oiliness.score, 100);
    assert.equal(result.concerns.pores_blackheads.score, 0);
    assert.equal(result.concerns.redness.score, 0);
    assert.equal(result.concerns.sensitivity.score, 100);
    assert.equal(result.goals.hydration.score, result.goals.blemishes.score);
});

test('distinguishes zero, not sure, unanswered and invalid', () => {
    const result = analyze({ oiliness: 'none', pores_blackheads: 'not_sure', redness: 0 });
    assert.deepEqual([result.answers.oiliness.status, result.answers.pores_blackheads.status,
        result.answers.sensitivity.status, result.answers.redness.status],
    ['answered', 'not_sure', 'unanswered', 'invalid']);
    assert.equal(result.goals.oil_pores.score, 0);
    assert.equal(result.goals.oil_pores.coverage, 0.5);
    assert.equal(result.goals.redness_sensitivity.score, null);
});

test('stores daylight exposure separately from scored goals', () => {
    for (const { id } of QUESTIONS[9].options) {
        const result = analyze({ outdoor_exposure: id });
        assert.equal(result.environment.outdoorExposure.status, id === 'not_sure' ? 'not_sure' : 'answered');
        assert.deepEqual(result.goals, analyze({}).goals);
    }
});

test('validates safety selections and emits compatible restriction fields', () => {
    const selections = ['ingredient_avoidance', 'pregnancy_or_breastfeeding',
        'prescription_skin_treatment', 'previous_significant_reaction'];
    const result = analyze({ safety_restrictions: selections },
        { avoidedIngredients: [' Mock Ingredient ', 'mock ingredient'] });
    assert.deepEqual(result.safety.restrictions, {
        excludedIngredients: ['mock ingredient'], userRestrictions: selections.slice(1)
    });
    assert.equal(result.safety.uncertain, false);
    assert.deepEqual(result.goals, analyze({}).goals);
    for (const invalid of [['none', selections[0]], ['uncertain', selections[0]], ['none', 'uncertain'],
        ['none', 'none'], 'none', ['unknown']]) {
        assert.equal(analyze({ safety_restrictions: invalid }).safety.status, 'invalid');
    }
    assert.equal(analyze({ safety_restrictions: ['none'] }).safety.explicitlyNone, true);
});

test('preserves unknown safety and flags incomplete ingredient details', () => {
    for (const raw of [undefined, [], ['uncertain'], ['invalid']]) {
        const { safety } = analyze({ safety_restrictions: raw });
        assert.equal(safety.uncertain, true);
        assert.equal(safety.explicitlyNone, false);
        assert.equal(safety.restrictions, null);
    }
    const { safety } = analyze({ safety_restrictions: ['ingredient_avoidance'] });
    assert.equal(safety.ingredientDetailsNeeded, true);
    assert.equal(safety.uncertain, true);
});

test('distinguishes explicit goal, AI request, unanswered and invalid without scoring preference', () => {
    for (const goal of Object.keys(SKIN_GOALS)) {
        const result = analyze({ primary_goal: goal });
        assert.deepEqual(result.preference, { status: 'explicit', goalId: goal });
        assert.deepEqual(result.goals, analyze({}).goals);
    }
    assert.deepEqual(analyze({ primary_goal: AI_CHOICE }).preference, { status: 'ai_requested', goalId: null });
    assert.equal(analyze({}).preference.status, 'unanswered');
    assert.equal(analyze({ primary_goal: ['texture', 'hydration'] }).preference.status, 'invalid');
});

test('does not force a concern with absent or all-zero scores', () => {
    const zeros = Object.fromEntries(QUESTIONS.slice(0, 9).map(question => [question.id, question.options[0].id]));
    assert.equal(analyze({}).hasAssessableData, false);
    assert.equal(analyze(zeros).hasAssessableData, true);
    for (const responses of [{}, zeros]) {
        const result = analyze(responses);
        assert.equal(result.status, 'insufficient_evidence');
        assert.equal(result.hasPositiveConcern, false);
        assert.equal(result.preference.goalId, null);
    }
});

test('requires version 2, preserves legacy semantics and does not map positional answers', () => {
    for (const input of [{ q0: 3 }, { schemaVersion: 1, answers: { q0: 3 } }, { schemaVersion: '2' }]) {
        assert.equal(analyzeSkinQuizV2(input).status, 'unsupported_schema_version');
    }
    assert.equal(analyze({ q0: 3, q9: 3 }).hasAssessableData, false);
    assert.equal(analyzeSkinQuiz({ q0: 3 }).concerns.dryness.score, 100);
});

test('rejects malformed answer containers and preserves missing-answer semantics', () => {
    for (const invalid of ['', 'answers', 0, 2, false, true, [], ['dryness'], new Date(0), new Map()]) {
        assert.deepEqual(analyze(invalid), { schemaVersion: 2, status: 'invalid_answers' });
    }
    for (const unanswered of [undefined, null, {}]) {
        assert.equal(analyze(unanswered).status, 'insufficient_evidence');
        assert.equal(analyze(unanswered).answers.dryness.status, 'unanswered');
    }
    const dictionary = Object.assign(Object.create(null), { dryness: 'very' });
    assert.equal(analyze(dictionary).concerns.dryness.score, 100);
});

test('daylight option metadata assigns each boundary to exactly one range', () => {
    const choices = QUESTIONS.find(question => question.id === 'outdoor_exposure').options;
    assert.deepEqual(choices.map(option => option.label), [
        'Less than 30 minutes', '30 to under 60 minutes', '1–3 hours', 'More than 3 hours', 'Not sure'
    ]);
    assert.equal(choices.at(-1).rangeMinutes, null);
    for (const [minutes, expected] of [
        [0, 'under_30_minutes'], [29.99, 'under_30_minutes'], [30, 'minutes_30_to_60'],
        [59.99, 'minutes_30_to_60'], [60, 'hours_1_to_3'], [180, 'hours_1_to_3'],
        [180.01, 'over_3_hours']
    ]) {
        const matching = choices.filter(({ rangeMinutes: range }) => range &&
            (range.minInclusive ? minutes >= range.min : minutes > range.min) &&
            (range.max === null || (range.maxInclusive ? minutes <= range.max : minutes < range.max)));
        assert.deepEqual(matching.map(option => option.id), [expected]);
        assert.equal(analyze({ outdoor_exposure: minutes }).environment.outdoorExposure.status, 'invalid');
    }
});

for (const [label, responses, expectedScore] of [
    ['all valid zero', Object.fromEntries(QUESTIONS.slice(0, 9).map(q => [q.id, q.options[0].id])), 0],
    ['all unanswered', {}, null]
]) {
    test(`preserves explicit Q12 preference with ${label} concern responses`, () => {
        const result = analyze({ ...responses, primary_goal: 'texture' });
        assert.equal(result.status, 'insufficient_evidence');
        assert.equal(result.hasPositiveConcern, false);
        assert.deepEqual(result.preference, { status: 'explicit', goalId: 'texture' });
        assert.ok(Object.values(result.goals).every(goal => goal.score === expectedScore));
        for (const key of ['recommendation', 'recommendedGoal', 'hero', 'option']) {
            assert.equal(Object.hasOwn(result, key), false);
        }
    });
}
