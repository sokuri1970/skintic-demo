'use strict';

const { selectRecommendationPair } = require('./recommendation-pair');

function source(result, concerns) {
    const picks = result?.status === 'recommended' && result.hero?.productId && result.option?.productId
        ? ['hero', 'option'].map(role => ({
            role,
            productId: result[role].productId,
            reason: result[role].reason,
            step: result[role].step
        }))
        : [];
    return { status: result?.status ?? 'not_available', concerns: [...concerns], picks };
}

function combineConcerns(photo, quiz, quizScores) {
    const ranked = new Set([...photo, ...quiz]);
    const position = (list, concern) => list.includes(concern) ? list.indexOf(concern) : Infinity;
    const shared = concern => Number(photo.includes(concern) && quiz.includes(concern));
    const bestPosition = concern => Math.min(position(photo, concern), position(quiz, concern));
    const coverage = concern => quiz.includes(concern) ? quizScores?.[concern]?.coverage ?? 0 : 0;
    // Product policy: agreement, best source rank, Quiz coverage, then stable key.
    return [...ranked].sort((a, b) => shared(b) - shared(a) ||
        bestPosition(a) - bestPosition(b) || coverage(b) - coverage(a) || (a < b ? -1 : Number(a > b)));
}

function combineRecommendations({ photoResult, quizResult, catalog = [], restrictions, allowSynthetic = false } = {}) {
    const photo = source(photoResult, photoResult?.concerns ?? []);
    const quiz = source(quizResult, quizResult?.analysis?.rankedConcerns ?? []);
    const sources = { A: photo, B: quiz };
    const active = Object.entries(sources).filter(([, entry]) => entry.picks.length);
    const recommendationMode = active.length === 2 ? 'combined'
        : active[0]?.[0] === 'A' ? 'photo_only' : active.length ? 'quiz_only' : 'none';

    const origins = new Map();
    for (const [origin, entry] of active) {
        for (const { productId, ...pick } of entry.picks) {
            if (!origins.has(productId)) origins.set(productId, []);
            origins.get(productId).push({ source: origin, ...pick });
        }
    }
    const candidates = [...origins].map(([productId, provenance]) => ({ productId, provenance }));
    const context = { recommendationMode, sources, candidates };
    if (!active.length) {
        const states = [photo.status, quiz.status];
        const status = states.includes('invalid_restrictions') ? 'invalid_restrictions'
            : states.includes('insufficient_candidates') ? 'insufficient_candidates' : 'insufficient_evidence';
        return { ...context, status, heroId: null, optionId: null,
            hero: null, option: null, exclusions: [...(photoResult?.exclusions ?? []), ...(quizResult?.exclusions ?? [])] };
    }

    const solo = active.length === 1 ? active[0][1] : null;
    const comparedConcerns = solo
        ? [...new Set(solo.picks.map(pick => pick.reason).filter(reason => reason !== 'routine-support'))]
        : combineConcerns(photo.concerns, quiz.concerns, quizResult.analysis?.concerns);
    const available = catalog.filter(item => origins.has(item?.productId));
    const missing = candidates.filter(candidate => !available.some(item => item.productId === candidate.productId))
        .map(({ productId }) => ({ productId, reason: 'missing_from_catalog' }));
    // Single-source mode revalidates the original roles against current metadata.
    const eligibleCatalog = solo ? available.map(item => ({
        ...item,
        roleEligibility: Array.isArray(item.roleEligibility) &&
            Array.from(item.roleEligibility).every(role => typeof role === 'string' && role.trim())
            ? item.roleEligibility.filter(role => origins.get(item.productId).some(pick => pick.role === role))
            : item.roleEligibility
    })) : available;

    const selected = selectRecommendationPair({
        catalog: eligibleCatalog,
        concerns: comparedConcerns,
        skinType: photo.picks.length ? photoResult.evidence?.skinType ?? null : null,
        restrictions,
        allowSynthetic
    });
    const withOrigin = pick => pick && { ...pick, provenance: origins.get(pick.productId) };
    return {
        ...context,
        comparedConcerns,
        status: selected.status,
        heroId: selected.hero?.productId ?? null,
        optionId: selected.option?.productId ?? null,
        hero: withOrigin(selected.hero),
        option: withOrigin(selected.option),
        exclusions: [...missing, ...selected.exclusions]
    };
}

module.exports = { combineRecommendations };
