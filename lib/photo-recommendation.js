'use strict';

const { selectRecommendationPair } = require('./recommendation-pair');

const skinTypeConcerns = Object.freeze({
    Dry: 'dryness',
    Oily: 'oiliness',
    Combination: 'balance',
    Normal: 'maintenance'
});

function reading(value, max) {
    return Number.isFinite(value) && value >= 0 && value <= max ? value : null;
}

function binaryRegions(regions) {
    const observations = Object.values(regions ?? {}).map(entry => entry?.value).filter(value => value === 0 || value === 1);
    return observations.length ? Number(observations.includes(1)) : null;
}

function detections(regions) {
    return Array.isArray(regions) ? Number(regions.length > 0) : null;
}

function recommendFromPhoto({ metrics = {}, warnings = [], catalog = [], restrictions, allowSynthetic = false } = {}) {
    const skinType = Object.hasOwn(skinTypeConcerns, metrics?.skinType?.value) ? metrics.skinType.value : null;
    const evidence = {
        skinType,
        acne: detections(metrics?.acne),
        closedComedones: detections(metrics?.closed_comedones),
        pores: binaryRegions(metrics?.pores),
        blackhead: Number.isInteger(metrics?.blackhead?.value) ? reading(metrics.blackhead.value, 3) : null,
        spots: detections(metrics?.skin_spot),
        wrinkles: binaryRegions(metrics?.wrinkles),
        redness: {
            intensity: reading(metrics?.redness?.intensity, 100),
            area: reading(metrics?.redness?.area, 1)
        }
    };
    // Temporary test policy only. This ordering makes no claim about medical priority or severity.
    const concerns = [
        [evidence.redness.intensity > 0 || evidence.redness.area > 0, 'redness'],
        [evidence.acne === 1 || evidence.closedComedones === 1, 'blemishes'],
        [evidence.blackhead > 0, 'blackheads'],
        [evidence.pores === 1, 'pores'],
        [evidence.spots === 1, 'spots'],
        [evidence.wrinkles === 1, 'wrinkles'],
        [skinType !== null, skinTypeConcerns[skinType]]
    ].filter(([present]) => present).map(([, concern]) => concern);

    const context = { evidence, concerns };
    if (warnings.length) {
        return { ...context, status: 'photo_quality_warning', hero: null, option: null, exclusions: [], warnings: [...warnings] };
    }
    if (!concerns.length) {
        return { ...context, status: 'insufficient_evidence', hero: null, option: null, exclusions: [] };
    }
    return { ...context, ...selectRecommendationPair({ catalog, concerns, skinType, restrictions, allowSynthetic }) };
}

module.exports = { recommendFromPhoto };
