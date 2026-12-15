'use strict';

const assert = require('node:assert/strict');
const { test } = require('node:test');
const { PRODUCT_CATALOG, validateProductCatalog } = require('../lib/product-catalog');
const { PRODUCTS } = require('../api/paypal-catalog');

const sample = PRODUCT_CATALOG[0];
const hasError = (result, code, field) =>
    result.errors.some(error => error.code === code && (field === undefined || error.field === field));

test('matches all six existing server IDs and names without copying prices', () => {
    assert.deepEqual(Object.fromEntries(PRODUCT_CATALOG.map(({ productId, name }) => [productId, name])),
        Object.fromEntries(Object.entries(PRODUCTS).map(([id, { name }]) => [id, name])));
    assert.equal(PRODUCT_CATALOG.length, 6);
    assert.deepEqual(PRODUCT_CATALOG.flatMap(product => product.eligibleSteps), [1, 2, 3, 4, 5, 6]);
    assert.ok(PRODUCT_CATALOG.every(product => !Object.hasOwn(product, 'unitAmount')));
});

test('keeps the six samples valid while warning about every unverified supply', () => {
    const result = validateProductCatalog(PRODUCT_CATALOG);
    assert.equal(result.ok, true);
    assert.deepEqual(result.errors, []);
    assert.deepEqual(result.warnings, PRODUCT_CATALOG.map((_, index) => ({ index, code: 'unverified_supply' })));
    for (const product of PRODUCT_CATALOG) {
        assert.equal(product.catalogStatus, 'sample');
        for (const field of ['variant', 'market', 'frequency', 'roleEligibility', 'skinTypes', 'concernTags',
            'ingredientList', 'ingredientSource', 'restrictions', 'compatibilityRules', 'supplierSku', 'verifiedAt']) {
            assert.equal(product[field], null);
        }
    }
});

test('reports duplicate product IDs and missing required fields including nullable fields', () => {
    const { ingredientSource, ...incomplete } = sample;
    const result = validateProductCatalog([sample, incomplete]);
    assert.equal(result.ok, false);
    assert.ok(hasError(result, 'duplicate_product_id'));
    assert.ok(hasError(result, 'missing_field', 'ingredientSource'));
});

test('rejects noninteger, repeated, out-of-range, and absent routine steps', () => {
    for (const eligibleSteps of [[], [, 1], [0], [7], [3.5], ['3'], [1, 1], null]) {
        assert.ok(hasError(validateProductCatalog([{ ...sample, eligibleSteps }]), 'invalid_field', 'eligibleSteps'));
    }
});

test('rejects invalid shapes and commerce fields', () => {
    for (const invalid of [null, {}, [], Array(1)]) {
        assert.equal(validateProductCatalog(invalid).ok, false);
    }
    const result = validateProductCatalog([{ ...sample, price: 22, roleEligibility: ['upsell'], ingredientList: 'unknown' }]);
    assert.ok(hasError(result, 'commerce_field'));
    assert.ok(hasError(result, 'invalid_field', 'roleEligibility'));
    assert.ok(hasError(result, 'invalid_field', 'ingredientList'));
});

test('requires a supplier SKU and valid date for verified supply', () => {
    const verified = { ...sample, catalogStatus: 'verifiedSupply', supplierSku: 'MOCK-123', verifiedAt: '2024-02-29' };
    assert.deepEqual(validateProductCatalog([verified]), { ok: true, errors: [], warnings: [] });
    for (const invalid of [{ ...verified, supplierSku: null }, { ...verified, verifiedAt: '2026-02-29' }]) {
        assert.ok(hasError(validateProductCatalog([invalid]), 'missing_supply_verification'));
    }
    assert.ok(hasError(validateProductCatalog([{ ...sample, supplierSku: 'MOCK-123' }]), 'sample_supply_metadata'));
    assert.ok(hasError(validateProductCatalog([{ ...sample, catalogStatus: 'unknown' }]), 'invalid_field', 'catalogStatus'));
});

test('does not mutate input and returns repeatable results', () => {
    const catalog = structuredClone(PRODUCT_CATALOG);
    const before = structuredClone(catalog);
    assert.deepEqual(validateProductCatalog(catalog), validateProductCatalog(catalog));
    assert.deepEqual(catalog, before);
});
