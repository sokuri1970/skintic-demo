'use strict';

// Fictional products, ingredients, and compatibility metadata for tests only.
const categories = [
    ['Cleanser', ['oiliness', 'blackheads', 'blemishes', 'routine-support']],
    ['Toner', ['redness', 'pores', 'balance', 'routine-support']],
    ['Serum & Ampoule', ['spots', 'wrinkles', 'blemishes', 'blackheads']],
    ['Lotion', ['balance', 'maintenance', 'redness', 'routine-support']],
    ['Cream', ['dryness', 'dryness', 'wrinkles', 'routine-support']],
    ['Sunscreen', ['maintenance', 'spots', 'routine-support', 'routine-support']]
];

module.exports = categories.flatMap(([category, tags], categoryIndex) =>
    tags.map((tag, index) => {
        const step = categoryIndex + 1;
        const slot = index + 1;
        return {
            productId: `test-photo-${step}-${slot}`,
            name: `Fictional ${category} ${slot}`,
            brand: 'Fictional test catalog',
            variant: null,
            market: null,
            eligibleSteps: [step],
            usageTime: step === 6 ? 'amLast' : 'amPm',
            frequency: null,
            roleEligibility: tag === 'routine-support' ? ['option'] : ['hero', 'option'],
            skinTypes: ['All'],
            concernTags: [tag],
            ingredientList: [`mock-ingredient-${step}-${slot}`],
            ingredientSource: 'Synthetic fixture',
            restrictions: [],
            compatibilityRules: [],
            catalogStatus: 'synthetic',
            supplierSku: null,
            verifiedAt: null
        };
    })
);
