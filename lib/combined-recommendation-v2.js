'use strict';

const { SKIN_GOALS, CONCERN_GOALS } = require('./skin-goals');
const { analyzeSkinQuizV2 } = require('./skin-quiz-v2');
const { recommendFromPhoto } = require('./photo-recommendation');
const { selectRecommendationPair } = require('./recommendation-pair');
const { createReassessment, SAFETY_GUIDANCE } = require('./phased-care-plan');

const PHOTO_FIELDS = [
    'skinType', 'pores', 'wrinkles', 'blackhead', 'acne', 'closed_comedones',
    'skin_spot', 'mole', 'redness', 'skinAge', 'darkCircle', 'skinColor'
];

function analyzePhoto(photo) {
    if (!photo || (photo.status && !['ok', 'analyzed'].includes(photo.status))) {
        return { status: photo?.status ?? 'not_available', goals: [], concerns: [] };
    }
    const observations = Object.fromEntries(PHOTO_FIELDS.filter(field => Object.hasOwn(photo.metrics ?? {}, field))
        .map(field => [field, structuredClone(photo.metrics[field])]));
    const warnings = Array.isArray(photo.warnings) ? [...photo.warnings] : [];
    const analysis = recommendFromPhoto({ metrics: observations, warnings });
    const concerns = warnings.length ? [] : analysis.concerns.filter(key => Object.hasOwn(CONCERN_GOALS, key));
    return {
        status: concerns.length ? 'analyzed' : warnings.length ? 'photo_quality_warning' : 'insufficient_evidence',
        goals: [...new Set(concerns.map(key => CONCERN_GOALS[key]))],
        concerns,
        evidence: analysis.evidence,
        observations,
        warnings,
        textureStatus: 'unmeasured'
    };
}

function compareQuiz(a, b) {
    return b.score - a.score || b.coverage - a.coverage;
}

function compareEvidence(a, b) {
    return b.sourceCount - a.sourceCount || a.bestRank - b.bestRank;
}

function chooseGoal(goals, preference) {
    if (preference.status === 'explicit') {
        return goals.some(goal => goal.id === preference.goalId)
            ? { status: 'selected', goalId: preference.goalId, reason: 'explicit_supported_preference' }
            : { status: 'preference_evidence_gap', goalId: null, reason: 'unsupported_explicit_goal' };
    }
    const [first, second] = goals;
    if (!first) return { status: 'insufficient_evidence', goalId: null, reason: 'no_positive_supported_goal' };
    if (second && compareEvidence(first, second) === 0) {
        return { status: 'uncertain', goalId: null, reason: 'equal_source_support_and_rank' };
    }
    return { status: 'selected', goalId: first.id,
        reason: first.sourceCount === 2 ? 'shared_source_support' : 'highest_source_rank' };
}

const isTextArray = values => Array.isArray(values) &&
    Array.from(values).every(value => typeof value === 'string' && value.trim());

function assessSafety(safety, sensitivity) {
    const { excludedIngredients, userRestrictions } = safety?.restrictions ?? {};
    const validRestrictions = isTextArray(excludedIngredients) && isTextArray(userRestrictions);
    const explicitNone = safety?.explicitlyNone === true;
    const ingredientAvoidance = Array.isArray(safety?.selections) && safety.selections.includes('ingredient_avoidance');
    const complete = safety?.status === 'answered' && safety.uncertain === false &&
        safety.ingredientDetailsNeeded === false && validRestrictions &&
        (!ingredientAvoidance || excludedIngredients.length > 0) &&
        (explicitNone ? !excludedIngredients.length && !userRestrictions.length
            : Boolean(excludedIngredients.length || userRestrictions.length));
    // A maximum self-report is held for review until verified product suitability exists.
    const highestSensitivityResponse = sensitivity?.score === 100;
    const status = !complete ? 'review_required' : highestSensitivityResponse ? 'limited_review'
        : explicitNone ? 'no_restrictions_reported' : 'restrictions_reported';
    return {
        status, highestSensitivityResponse, assessment: safety ? structuredClone(safety) : null,
        canSelect: complete && !highestSensitivityResponse,
        restrictions: validRestrictions ? { excludedIngredients: [...excludedIngredients], userRestrictions: [...userRestrictions] } : null
    };
}

function buildCombinedRecommendationV2({ photo, quiz, photoSafety, catalog = [], allowSynthetic = false } = {}) {
    const A = analyzePhoto(photo);
    const B = quiz == null ? { status: 'not_available' } : analyzeSkinQuizV2(quiz);
    const preference = B.preference ?? { status: 'unanswered', goalId: null };
    const quizGoals = Object.entries(B.goals ?? {}).filter(([, goal]) => goal.score > 0)
        .sort(([, a], [, b]) => compareQuiz(a, b));
    const goals = Object.keys(SKIN_GOALS).flatMap(id => {
        const photoRank = A.goals.indexOf(id);
        const quizIndex = quizGoals.findIndex(([goalId]) => goalId === id);
        const quizGoal = quizGoals[quizIndex]?.[1];
        if (photoRank < 0 && !quizGoal) return [];
        // Equally scored and equally covered Quiz goals share their source rank.
        const quizRank = quizGoal ? quizGoals.findIndex(([, goal]) => compareQuiz(goal, quizGoal) === 0) : -1;
        const sources = {
            A: photoRank < 0 ? null : { rank: photoRank, concerns: A.concerns.filter(key => CONCERN_GOALS[key] === id) },
            B: quizRank < 0 ? null : { rank: quizRank, ...quizGoal }
        };
        return [{ id, sources, sourceCount: Number(photoRank >= 0) + Number(quizRank >= 0),
            bestRank: Math.min(photoRank < 0 ? Infinity : photoRank, quizRank < 0 ? Infinity : quizRank) }];
    }).sort(compareEvidence);

    const route = A.status === 'analyzed' && B.status === 'analyzed' ? 'combined'
        : A.status === 'analyzed' ? 'photo_only' : B.status === 'analyzed' ? 'quiz_only' : 'none';
    const safety = assessSafety(quiz == null ? photoSafety : B.safety, B.concerns?.sensitivity);
    const decision = chooseGoal(goals, preference);
    const nextDecision = decision.goalId
        ? chooseGoal(goals.filter(goal => goal.id !== decision.goalId), { status: 'unanswered' }) : null;

    const now = decision.goalId ? { goalId: decision.goalId, reason: decision.reason } : null;
    const next = nextDecision?.goalId ? {
        goalId: nextDecision.goalId, provisional: true, requiresReassessment: true, addToCart: false
    } : null;

    let products = { status: decision.status, allowed: false, hero: null, option: null, exclusions: [] };
    if (!safety.canSelect) products.status = safety.status;
    if (now && safety.canSelect) {
        const evidenceTags = [
            ...A.concerns.filter(key => CONCERN_GOALS[key] === now.goalId),
            ...Object.keys(B.concerns ?? {}).filter(key => B.concerns[key].goalId === now.goalId && B.concerns[key].score > 0)
        ];
        const selected = selectRecommendationPair({
            catalog, concerns: [...new Set([...evidenceTags, now.goalId])],
            skinType: A.status === 'analyzed' ? A.evidence.skinType : null,
            restrictions: safety.restrictions, preferNextStep: true, allowSynthetic
        });
        products = { ...selected, allowed: selected.status === 'recommended' };
    }
    return {
        schemaVersion: 2, route, analyses: { A, B }, goals, preference, decision,
        safety, now, next, products, reassessment: createReassessment(), safetyGuidance: SAFETY_GUIDANCE
    };
}

module.exports = { buildCombinedRecommendationV2 };
