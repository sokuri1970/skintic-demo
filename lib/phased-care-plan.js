'use strict';

const { selectRecommendationPair } = require('./recommendation-pair');

const COPY = Object.freeze({
    title: 'Two perspectives. Your choice.',
    A: 'Start with what you see.',
    B: 'Start with what you feel.',
    patience: 'Great skin takes time.',
    review: 'Check in before switching.'
});

const SAFETY_GUIDANCE = Object.freeze({
    reviewTiming: 'This is a SKINTIC check-in schedule. Follow the directions and evidence for each product.',
    continuedCare: 'You may need to keep your current routine beyond 12 weeks.',
    introduceOneAtATime: 'Introduce new products with strong active ingredients one at a time.',
    stopAndSeekAdvice: 'If you notice irritation or your skin gets worse, stop using the new product. Ask a dermatologist if needed.'
});

function createReassessment() {
    return {
        earlyCheckInWeeks: [4, 5],
        windowWeeks: [5, 12],
        defaultWeek: 12,
        decisions: ['maintain', 'adjust', 'proceed_to_next']
    };
}

function buildPhasedCarePlan({
    photoResult, quizResult, primaryConcern, choice, catalog = [],
    restrictions, allowSynthetic = false
} = {}) {
    const photoUsable = photoResult?.status === 'recommended' || photoResult?.status === 'insufficient_candidates';
    const quizUsable = quizResult?.analysis?.status === 'analyzed';
    const photoGoals = photoUsable ? photoResult.concerns : [];
    const quizGoals = quizUsable ? quizResult.analysis.rankedConcerns : [];
    const goal = list => list.includes(primaryConcern) ? primaryConcern : list[0];
    const paths = [
        { id: 'A', goal: goal(photoGoals), label: COPY.A },
        { id: 'B', goal: goal(quizGoals), label: COPY.B }
    ].filter(path => path.goal !== undefined);

    const agreed = paths.length === 2 && paths[0].goal === paths[1].goal;
    // Suggest a supported explicit concern, then the highest ranked Quiz goal.
    // An explicit path choice always overrides the suggestion.
    const suggestedPath = paths.find(path => path.goal === primaryConcern)?.id ??
        paths.find(path => path.id === 'B')?.id ?? paths[0]?.id ?? null;
    const context = {
        paths,
        suggestedPath,
        copy: COPY,
        safetyGuidance: SAFETY_GUIDANCE,
        reassessment: createReassessment()
    };
    if (!paths.length) return { ...context, status: 'insufficient_evidence', now: null, next: null };

    const selected = choice == null
        ? (paths.length === 1 || agreed ? paths.find(path => path.id === suggestedPath) : null)
        : paths.find(path => path.id === choice);
    if (!selected) {
        return { ...context, status: choice == null ? 'choice_required' : 'invalid_choice', now: null, next: null };
    }

    const planFor = (path, phase) => ({
        goal: path.goal,
        sources: paths.filter(item => item.goal === path.goal).map(item => item.id),
        ...selectRecommendationPair({
            catalog,
            concerns: [path.goal],
            skinType: photoUsable ? photoResult.evidence?.skinType ?? null : null,
            restrictions,
            allowSynthetic,
            preferNextStep: true
        }),
        phase
    });
    const now = planFor(selected, 'NOW');
    const future = paths.find(path => path.goal !== selected.goal);
    const next = future ? {
        ...planFor(future, 'NEXT'),
        provisional: true,
        requiresReassessment: true,
        addToCart: false
    } : null;

    if (next) {
        const currentIds = new Set([now.hero?.productId, now.option?.productId]);
        const futureIds = [next.hero?.productId, next.option?.productId].filter(Boolean);
        next.retainedProductIds = futureIds.filter(id => currentIds.has(id));
        next.newProductIds = futureIds.filter(id => !currentIds.has(id));
    }
    return { ...context, status: now.status, selectedPath: selected.id, now, next };
}

module.exports = { buildPhasedCarePlan, createReassessment, SAFETY_GUIDANCE };
