'use strict';

const { SKIN_GOALS, CONCERN_GOALS } = require('./skin-goals');

const SCHEMA_VERSION = 2;
const AI_CHOICE = 'let_ai_decide';

function options(labels) {
    return Object.freeze(Object.entries(labels).map(([id, label]) => Object.freeze({ id, label })));
}

function scale(ids, labels) {
    return Object.freeze([
        ...labels.map((label, score) => Object.freeze({ id: ids[score], label, score })),
        Object.freeze({ id: 'not_sure', label: 'Not sure', score: null })
    ]);
}

const intensity = scale(['none', 'slight', 'moderate', 'very'],
    ['Not at all', 'Slightly', 'Moderately', 'Very']);
const frequency = scale(['never', 'sometimes', 'often', 'almost_always'],
    ['Never', 'Sometimes', 'Often', 'Almost always']);
const appearance = scale(['not_noticeable', 'slightly_noticeable', 'moderately_noticeable', 'very_noticeable'],
    ['Not noticeable', 'Slightly noticeable', 'Moderately noticeable', 'Very noticeable']);

function outdoorRange(id, label, min, max, minInclusive, maxInclusive) {
    return Object.freeze({
        id, label,
        rangeMinutes: Object.freeze({ min, max, minInclusive, maxInclusive })
    });
}

function scored(id, prompt, concern, choices) {
    return { id, prompt, concern, kind: 'scored', options: choices };
}

// Array order controls presentation. Stored answers use the stable IDs.
const QUESTIONS = Object.freeze([
    scored('dryness', 'How tight or dry does your skin feel after cleansing?', 'dryness', intensity),
    scored('oiliness', 'How oily or shiny does your skin become during the day?', 'oiliness', intensity),
    scored('texture', 'How often does your skin feel rough or flaky?', 'texture', frequency),
    scored('redness', 'How often do you notice facial redness?', 'redness', frequency),
    scored('sensitivity', 'How often does your skin sting or react to skincare products?', 'sensitivity', frequency),
    scored('pores_blackheads', 'How noticeable are your pores or blackheads?', 'pores_blackheads', appearance),
    scored('breakouts', 'How often do you experience breakouts or clogged bumps?', 'blemishes', frequency),
    scored('dark_spots', 'How noticeable are your dark spots or uneven skin tone?', 'spots', appearance),
    scored('fine_lines', 'How noticeable are your fine lines or wrinkles?', 'wrinkles', appearance),
    {
        id: 'outdoor_exposure', kind: 'environment',
        prompt: 'How much time do you usually spend outdoors during daylight?',
        options: Object.freeze([
            outdoorRange('under_30_minutes', 'Less than 30 minutes', 0, 30, true, false),
            outdoorRange('minutes_30_to_60', '30 to under 60 minutes', 30, 60, true, false),
            outdoorRange('hours_1_to_3', '1–3 hours', 60, 180, true, true),
            outdoorRange('over_3_hours', 'More than 3 hours', 180, null, false, false),
            Object.freeze({ id: 'not_sure', label: 'Not sure', rangeMinutes: null })
        ])
    },
    {
        id: 'safety_restrictions', kind: 'multiple',
        prompt: 'Do any of these skincare precautions apply to you?',
        options: options({
            ingredient_avoidance: 'Known ingredient allergies or ingredients to avoid',
            pregnancy_or_breastfeeding: 'Pregnant or breastfeeding',
            prescription_skin_treatment: 'Using prescription skin treatments',
            previous_significant_reaction: 'Previous significant skincare reactions',
            none: 'None of these',
            uncertain: 'Not sure / Prefer not to answer'
        })
    },
    {
        id: 'primary_goal', kind: 'preference',
        prompt: 'What is your top skincare concern?',
        options: options({
            hydration: 'Dryness & Tightness', texture: 'Rough Texture & Flaking',
            redness_sensitivity: 'Redness & Sensitivity', oil_pores: 'Oil & Visible Pores',
            blemishes: 'Blemishes & Breakouts', dark_spots: 'Dark Spots & Uneven Tone',
            fine_lines: 'Fine Lines & Wrinkles', [AI_CHOICE]: 'Let AI Decide'
        })
    }
].map(Object.freeze));

function analyzeAnswer(question, raw) {
    const unanswered = raw == null || (question.kind === 'multiple' && Array.isArray(raw) && !raw.length);
    const option = question.options.find(choice => choice.id === raw);
    let status = unanswered ? 'unanswered' : option && question.kind !== 'multiple' ? 'answered' : 'invalid';
    if (option?.id === 'not_sure') status = 'not_sure';
    if (!unanswered && question.kind === 'multiple' && Array.isArray(raw)) {
        const unique = new Set(raw);
        const exclusive = unique.has('none') || unique.has('uncertain');
        const valid = unique.size === raw.length && (!exclusive || raw.length === 1) &&
            Array.from(raw).every(id => question.options.some(choice => choice.id === id));
        if (valid) status = unique.has('uncertain') ? 'not_sure' : 'answered';
    }
    return {
        status,
        raw: Array.isArray(raw) ? [...raw] : raw ?? null,
        rawScore: option?.score ?? null,
        normalizedScore: option?.score == null ? null : (option.score / 3) * 100
    };
}

function readSafety(answer, ingredients) {
    const selections = answer.status === 'answered' ? [...answer.raw] : [];
    const ingredientAvoidance = selections.includes('ingredient_avoidance');
    const validIngredients = Array.isArray(ingredients) &&
        Array.from(ingredients).every(value => typeof value === 'string' && value.trim());
    const excludedIngredients = ingredientAvoidance && validIngredients
        ? [...new Set(ingredients.map(value => value.trim().toLowerCase()))] : [];
    return {
        status: answer.status,
        selections,
        ingredientDetailsNeeded: ingredientAvoidance && excludedIngredients.length === 0,
        uncertain: answer.status !== 'answered' || (ingredientAvoidance && excludedIngredients.length === 0),
        explicitlyNone: selections.includes('none'),
        restrictions: answer.status === 'answered'
            ? { excludedIngredients, userRestrictions: selections.filter(id => id !== 'none' && id !== 'ingredient_avoidance') }
            : null
    };
}

function analyzeSkinQuizV2(input) {
    if (input?.schemaVersion !== SCHEMA_VERSION) {
        return { schemaVersion: SCHEMA_VERSION, status: 'unsupported_schema_version' };
    }
    const { answers: responses, avoidedIngredients } = input;
    if (responses != null) {
        const isObject = typeof responses === 'object' && !Array.isArray(responses);
        const prototype = isObject ? Object.getPrototypeOf(responses) : undefined;
        if (prototype !== Object.prototype && prototype !== null) {
            return { schemaVersion: SCHEMA_VERSION, status: 'invalid_answers' };
        }
    }
    const answers = {};
    const concerns = {};
    const goals = Object.fromEntries(Object.keys(SKIN_GOALS).map(id => [id, {
        questionCount: 0, answeredCount: 0, coverage: 0, score: null
    }]));

    for (const question of QUESTIONS) {
        const raw = responses && Object.hasOwn(responses, question.id) ? responses[question.id] : undefined;
        const answer = analyzeAnswer(question, raw);
        answers[question.id] = answer;
        if (question.kind !== 'scored') continue;
        const goalId = CONCERN_GOALS[question.concern];
        concerns[question.concern] = {
            goalId, status: answer.status, score: answer.normalizedScore,
            coverage: Number(answer.status === 'answered')
        };
        goals[goalId].questionCount++;
        if (answer.status === 'answered') {
            goals[goalId].answeredCount++;
            goals[goalId].score = (goals[goalId].score ?? 0) + answer.rawScore;
        }
    }
    for (const goal of Object.values(goals)) {
        goal.coverage = goal.answeredCount / goal.questionCount;
        if (goal.answeredCount) goal.score = (goal.score / (3 * goal.answeredCount)) * 100;
    }

    const exposure = answers.outdoor_exposure;
    const preference = answers.primary_goal;
    const hasAssessableData = Object.values(goals).some(goal => goal.answeredCount > 0);
    const hasPositiveConcern = Object.values(goals).some(goal => goal.score > 0);
    return {
        schemaVersion: SCHEMA_VERSION,
        scoringPurpose: 'non_clinical_self_report',
        status: hasPositiveConcern ? 'analyzed' : 'insufficient_evidence',
        hasAssessableData,
        hasPositiveConcern,
        answers,
        concerns,
        goals,
        environment: { outdoorExposure: { status: exposure.status, value: exposure.status === 'answered' ? exposure.raw : null } },
        safety: readSafety(answers.safety_restrictions, avoidedIngredients),
        preference: {
            status: preference.status !== 'answered' ? preference.status
                : preference.raw === AI_CHOICE ? 'ai_requested' : 'explicit',
            goalId: preference.status === 'answered' && preference.raw !== AI_CHOICE ? preference.raw : null
        }
    };
}

module.exports = { SCHEMA_VERSION, AI_CHOICE, QUESTIONS, analyzeSkinQuizV2 };
