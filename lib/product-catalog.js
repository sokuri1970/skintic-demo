'use strict';

// Step and time values reproduce the demo routine, not verified label directions.
function sampleProduct(productId, name, brand, step, usageTime) {
    return Object.freeze({
        productId,
        name,
        brand,
        variant: null,
        market: null,
        eligibleSteps: Object.freeze([step]),
        usageTime,
        frequency: null,
        roleEligibility: null,
        skinTypes: null,
        concernTags: null,
        ingredientList: null,
        ingredientSource: null,
        restrictions: null,
        compatibilityRules: null,
        catalogStatus: 'sample',
        supplierSku: null,
        verifiedAt: null
    });
}

const PRODUCT_CATALOG = Object.freeze([
    sampleProduct('boj-green-plum-cleanser', 'Beauty of Joseon Green Plum Refreshing Cleanser', 'Beauty of Joseon', 1, 'amPm'),
    sampleProduct('anua-heartleaf-toner', 'Anua Heartleaf 77% Soothing Toner', 'Anua', 2, 'amPm'),
    sampleProduct('skin1004-centella-ampoule', 'SKIN1004 Madagascar Centella Ampoule', 'SKIN1004', 3, 'amPm'),
    sampleProduct('balancing-emulsion', 'Lightweight Balancing Emulsion', null, 4, 'amPm'),
    sampleProduct('anua-ceramide-cream', 'Anua 3 Ceramide Panthenol Moisture Barrier Cream', 'Anua', 5, 'pmAmOptional'),
    sampleProduct('boj-relief-sun-probiotics', 'Beauty of Joseon Relief Sun: Rice + Probiotics', 'Beauty of Joseon', 6, 'amLast')
]);

const text = value => typeof value === 'string' && value.trim().length > 0;
const nullableText = value => value === null || text(value);
const nullableList = value => value === null || (Array.isArray(value) && Array.from(value).every(text));
const date = value => {
    if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
    const parsed = new Date(value);
    return Number.isFinite(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value;
};

const fields = {
    productId: value => text(value) && /^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(value),
    name: text,
    brand: nullableText,
    variant: nullableText,
    market: nullableText,
    eligibleSteps: value => Array.isArray(value) && value.length > 0 &&
        Array.from(value).every(step => Number.isInteger(step) && step >= 1 && step <= 6) &&
        new Set(value).size === value.length,
    usageTime: value => ['amPm', 'pmAmOptional', 'amLast'].includes(value),
    frequency: nullableText,
    roleEligibility: value => nullableList(value) &&
        (value === null || value.every(role => ['hero', 'option'].includes(role)) && new Set(value).size === value.length),
    skinTypes: nullableList,
    concernTags: nullableList,
    ingredientList: nullableList,
    ingredientSource: nullableText,
    restrictions: nullableList,
    compatibilityRules: nullableList,
    catalogStatus: value => ['sample', 'verifiedSupply'].includes(value),
    supplierSku: nullableText,
    verifiedAt: value => value === null || date(value)
};

// Errors describe invalid records. Warnings identify valid samples without verified supply.
function validateProductCatalog(catalog) {
    const errors = [];
    const warnings = [];
    if (!Array.isArray(catalog) || catalog.length === 0) {
        return { ok: false, errors: [{ code: 'invalid_catalog' }], warnings };
    }

    const seenIds = new Set();
    for (const [index, product] of catalog.entries()) {
        if (!product || typeof product !== 'object' || Array.isArray(product)) {
            errors.push({ index, code: 'invalid_product' });
            continue;
        }

        for (const [field, validate] of Object.entries(fields)) {
            if (!Object.hasOwn(product, field)) {
                errors.push({ index, code: 'missing_field', field });
            } else if (!validate(product[field])) {
                errors.push({ index, code: 'invalid_field', field });
            }
        }

        if (fields.productId(product.productId)) {
            if (seenIds.has(product.productId)) errors.push({ index, code: 'duplicate_product_id' });
            seenIds.add(product.productId);
        }

        if (['price', 'unitAmount', 'margin'].some(field => Object.hasOwn(product, field))) {
            errors.push({ index, code: 'commerce_field' });
        }

        if (product.catalogStatus === 'sample') {
            warnings.push({ index, code: 'unverified_supply' });
            if (product.supplierSku != null || product.verifiedAt != null) {
                errors.push({ index, code: 'sample_supply_metadata' });
            }
        } else if (product.catalogStatus === 'verifiedSupply' &&
            (!text(product.supplierSku) || !date(product.verifiedAt))) {
            errors.push({ index, code: 'missing_supply_verification' });
        }
    }
    return { ok: errors.length === 0, errors, warnings };
}

module.exports = { PRODUCT_CATALOG, validateProductCatalog };
