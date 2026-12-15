'use strict';

const { selectRecommendationPair } = require('./recommendation-pair');

// Keys match the existing displayed questions. Higher responses indicate more
// of the stated concern in every scored question, so none is reverse scored.
const QUESTION_CONCERNS = Object.freeze({
    q0: 'dryness', q1: 'oiliness', q2: 'blemishes', q3: 'redness',
    q4: 'pores', q5: 'spots', q6: 'wrinkles', q7: 'dryness',
    q8: 'oiliness', q9: 'sensitivity', q10: 'spots', q11: null
});
const RESPONSE_VALUES = new Map([[0, 0], [1, 1], [2, 2], [3, 3], ['0', 0], ['1', 1], ['2', 2], ['3', 3]]);

function analyzeSkinQuiz(responses) {
    const answers = {};
    const scores = {};
    for (const [id, concern] of Object.entries(QUESTION_CONCERNS)) {
        const present = responses != null && Object.hasOwn(responses, id);
        const rawResponse = present ? responses[id] : undefined;
        const value = RESPONSE_VALUES.get(rawResponse);
        const status = !present || rawResponse == null ? 'unanswered'
            : value === 0 ? 'skipped' : value === undefined ? 'invalid' : 'answered';
        answers[id] = { concern, rawResponse, status, value: status === 'answered' ? value : null };
        if (concern === null) continue;
        const tally = scores[concern] ??= { total: 0, answered: 0, skipped: 0, unanswered: 0, invalid: 0, sum: 0 };
        tally.total++;
        tally[status]++;
        if (status === 'answered') tally.sum += value;
    }

    const concerns = Object.fromEntries(Object.entries(scores).map(([key, { sum, ...counts }]) => [
        key,
        {
            ...counts,
            score: counts.answered ? ((sum - counts.answered) / (2 * counts.answered)) * 100 : null,
            coverage: counts.answered / counts.total
        }
    ]));
    // Tie-breaking is a product policy, not a medical priority.
    const rankedConcerns = Object.keys(concerns).filter(key => concerns[key].score > 0)
        .sort((a, b) => concerns[b].score - concerns[a].score ||
            concerns[b].coverage - concerns[a].coverage || (a < b ? -1 : Number(a > b)));
    return {
        status: rankedConcerns.length ? 'analyzed' : 'insufficient_evidence',
        answers,
        concerns,
        rankedConcerns,
        environment: { outdoorExposure: { status: answers.q11.status, level: answers.q11.value } }
    };
}

function recommendFromQuiz({ responses, catalog = [], restrictions, allowSynthetic = false } = {}) {
    const analysis = analyzeSkinQuiz(responses);
    if (analysis.status === 'insufficient_evidence') {
        return { analysis, status: analysis.status, hero: null, option: null, exclusions: [] };
    }
    // This questionnaire does not establish a skin type. Only products that
    // explicitly support all skin types are eligible under the shared selector.
    const selection = selectRecommendationPair({
        catalog, concerns: analysis.rankedConcerns, skinType: null, restrictions, allowSynthetic
    });
    return { analysis, ...selection };
}

module.exports = { analyzeSkinQuiz, recommendFromQuiz };
