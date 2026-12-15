'use strict';

const token = value => value.trim().toLowerCase();
const text = value => typeof value === 'string' && token(value) !== '';
const list = value => Array.isArray(value) && Array.from(value).every(text);
const compareId = (a, b) => a.productId < b.productId ? -1 : Number(a.productId > b.productId);

function conflicts(rules, other) {
    return rules.some(rule => {
        const target = rule.slice(rule.indexOf(':') + 1);
        return rule.startsWith('avoid-product:')
            ? target === other.productId
            : other.ingredientList.some(value => token(value) === token(target));
    });
}

function exclusion(product, skinType, limits, allowSynthetic) {
    const synthetic = product.catalogStatus === 'synthetic' && product.productId.startsWith('test-');
    const verified = product.catalogStatus === 'verifiedSupply' && !product.productId.startsWith('test-') &&
        text(product.supplierSku) && /^\d{4}-\d{2}-\d{2}$/.test(product.verifiedAt ?? '') &&
        Number.isFinite(Date.parse(product.verifiedAt)) &&
        new Date(product.verifiedAt).toISOString().slice(0, 10) === product.verifiedAt;
    if (!verified && !(allowSynthetic && synthetic)) return 'unverified_product';
    if (!['skinTypes', 'concernTags', 'ingredientList', 'restrictions', 'compatibilityRules', 'roleEligibility']
        .every(field => list(product[field])) || !product.ingredientList.length || !text(product.ingredientSource) ||
        !product.compatibilityRules.every(rule => /^avoid-(product|ingredient):\S(?:.*\S)?$/.test(rule))) {
        return 'unverified_product_metadata';
    }
    if (!Array.isArray(product.eligibleSteps) || !product.eligibleSteps.length ||
        !Array.from(product.eligibleSteps).every(step => Number.isInteger(step) && step >= 1 && step <= 6)) {
        return 'invalid_routine_step';
    }
    if (limits.excludedProductIds.includes(product.productId) ||
        product.ingredientList.some(value => limits.excludedIngredients.includes(token(value))) ||
        product.restrictions.some(value => limits.userRestrictions.includes(token(value)))) {
        return 'user_restriction';
    }
    if (!product.skinTypes.includes('All') && !product.skinTypes.includes(skinType)) return 'skin_type_mismatch';
    return null;
}

// Concerns arrive in policy order. Their source and measurement scales are handled by the caller.
function selectRecommendationPair({ catalog, concerns, skinType, restrictions = {}, allowSynthetic = false, preferNextStep = false }) {
    const limitFields = ['excludedProductIds', 'excludedIngredients', 'userRestrictions'];
    if (!restrictions || typeof restrictions !== 'object' || Array.isArray(restrictions) ||
        !limitFields.every(field => !Object.hasOwn(restrictions, field) || list(restrictions[field]))) {
        return { status: 'invalid_restrictions', hero: null, option: null, exclusions: [] };
    }
    const limits = Object.fromEntries(limitFields.map(field => [field,
        Array.from(restrictions[field] ?? [], field === 'excludedProductIds' ? value => value.trim() : token)]));
    const exclusions = [];
    const products = catalog.filter(item => text(item?.productId)).sort(compareId);
    const counts = new Map();
    for (const product of products) counts.set(product.productId, (counts.get(product.productId) ?? 0) + 1);
    const eligible = products.filter(product => {
        const reason = counts.get(product.productId) > 1
            ? 'duplicate_product_id'
            : exclusion(product, skinType, limits, allowSynthetic === true);
        if (reason && !exclusions.some(entry => entry.productId === product.productId)) {
            exclusions.push({ productId: product.productId, reason });
        }
        return !reason;
    });

    let fallback = null;
    for (const concern of concerns) {
        for (const hero of eligible.filter(product => product.roleEligibility.includes('hero') &&
            product.concernTags.includes(concern))) {
            const optionConcerns = [...concerns.filter(value => value !== concern), 'routine-support'];
            if (preferNextStep) optionConcerns.push(null);
            for (const complement of optionConcerns) {
                for (const option of eligible.filter(product => product.roleEligibility.includes('option') &&
                    (complement === null
                        ? !optionConcerns.some(tag => product.concernTags.includes(tag))
                        : product.concernTags.includes(complement)))) {
                    if (hero.productId === option.productId || conflicts(hero.compatibilityRules, option) ||
                        conflicts(option.compatibilityRules, hero)) {
                        exclusions.push({ heroId: hero.productId, optionId: option.productId,
                            reason: hero.productId === option.productId ? 'same_product' : 'incompatible_products' });
                        continue;
                    }

                    const heroSteps = [...hero.eligibleSteps].sort((a, b) => a - b);
                    const optionSteps = [...option.eligibleSteps].sort((a, b) => a - b);
                    for (const heroStep of heroSteps) {
                        const adjacent = preferNextStep && optionSteps.includes(heroStep + 1);
                        const optionStep = adjacent ? heroStep + 1 : optionSteps.find(step => step !== heroStep);
                        if (optionStep === undefined) continue;
                        const selection = {
                            status: 'recommended',
                            hero: { productId: hero.productId, step: heroStep, reason: concern },
                            option: { productId: option.productId, step: optionStep, reason: complement ?? 'compatible-option' },
                            exclusions
                        };
                        if (!preferNextStep || adjacent) return selection;
                        fallback ??= selection;
                    }
                    if (!heroSteps.some(step => optionSteps.some(other => other !== step))) {
                        exclusions.push({ heroId: hero.productId, optionId: option.productId, reason: 'step_conflict' });
                    }
                }
            }
        }
    }
    return fallback ?? { status: 'insufficient_candidates', hero: null, option: null, exclusions };
}

module.exports = { selectRecommendationPair };
