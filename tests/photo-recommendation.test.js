'use strict';

const assert = require('node:assert/strict');
const { test } = require('node:test');
const { recommendFromPhoto } = require('../lib/photo-recommendation');
const { PRODUCT_CATALOG } = require('../lib/product-catalog');
const { PRODUCTS } = require('../api/paypal-catalog');
const fixture = require('./fixtures/photo-products');

const dry = { skinType: { value: 'Dry' } };
const recommend = (metrics, options = {}) => recommendFromPhoto({
    metrics, catalog: fixture, allowSynthetic: true, ...options
});
const product = id => fixture.find(item => item.productId === id);

test('keeps four fictional products per step outside the checkout and shared sample catalogs', () => {
    assert.equal(fixture.length, 24);
    assert.equal(new Set(fixture.map(item => item.productId)).size, 24);
    for (let step = 1; step <= 6; step++) {
        assert.equal(fixture.filter(item => item.eligibleSteps.includes(step)).length, 4);
    }
    assert.ok(fixture.every(item => item.productId.startsWith('test-') &&
        item.catalogStatus === 'synthetic' && !Object.hasOwn(PRODUCTS, item.productId) &&
        !PRODUCT_CATALOG.some(product => item.productId === product.productId)));
    assert.equal(recommendFromPhoto({ metrics: dry, catalog: fixture }).status, 'insufficient_candidates');
});

test('recommends a compatible pair for each reported skin type', () => {
    for (const [value, concern] of [['Dry', 'dryness'], ['Oily', 'oiliness'],
        ['Normal', 'maintenance'], ['Combination', 'balance']]) {
        const result = recommend({ skinType: { value } });
        assert.equal(result.status, 'recommended');
        assert.equal(result.hero.reason, concern);
        assert.equal(result.option.reason, 'routine-support');
        assert.notEqual(result.hero.step, result.option.step);
        assert.notEqual(result.hero.productId, result.option.productId);
    }
});

test('uses multiple observations and ignores confidence, Quiz, skin color, and prices in ranking', () => {
    const metrics = { ...dry, redness: { intensity: 0.001, area: 0 },
        acne: [{}], closed_comedones: [], blackhead: { value: 3, confidence: 1 },
        pores: { forehead: { value: 1, confidence: 0 } }, skin_spot: [{}],
        wrinkles: { crows_feet: { value: 1 } } };
    const result = recommend(metrics);
    assert.deepEqual(result.concerns, ['redness', 'blemishes', 'blackheads', 'pores', 'spots', 'wrinkles', 'dryness']);
    assert.deepEqual(result.hero, { productId: 'test-photo-2-1', step: 2, reason: 'redness' });
    assert.deepEqual(result.option, { productId: 'test-photo-1-3', step: 1, reason: 'blemishes' });
    assert.deepEqual(recommend({ ...metrics, skinColor: { value: 4 },
        blackhead: { value: 3, confidence: 0 }, pores: { forehead: { value: 1, confidence: 1 } } }, {
        quiz: { concern: 'oiliness' },
        catalog: fixture.map((item, index) => ({ ...item, price: 100 - index, margin: index }))
    }), result);
});

test('retains partial observations and distinguishes valid zero from missing values', () => {
    const partial = recommend({ pores: { cheek: { value: 1 } }, closed_comedones: [{}] });
    assert.equal(partial.evidence.skinType, null);
    assert.equal(partial.evidence.blackhead, null);
    assert.equal(partial.evidence.acne, null);
    assert.deepEqual(partial.concerns, ['blemishes', 'pores']);
    assert.equal(partial.status, 'recommended');

    const zero = recommend({ blackhead: { value: 0 }, pores: { cheek: { value: 0 } },
        acne: [], redness: { intensity: 0 } });
    assert.equal(zero.status, 'insufficient_evidence');
    assert.equal(zero.evidence.blackhead, 0);
    assert.equal(zero.evidence.pores, 0);
    assert.equal(zero.evidence.acne, 0);
    assert.deepEqual(zero.evidence.redness, { intensity: 0, area: null });
    assert.deepEqual(zero.concerns, []);
});

test('returns insufficient evidence for absent or out-of-range observations', () => {
    for (const metrics of [null, {}, { skinColor: { value: 3 } },
        { blackhead: { value: '3' }, redness: { intensity: 101, area: -1 } }]) {
        const result = recommend(metrics);
        assert.equal(result.status, 'insufficient_evidence');
        assert.equal(result.hero, null);
        assert.equal(result.option, null);
    }
});

test('defers recommendations when the photo carries a quality warning', () => {
    const result = recommend(dry, { warnings: ['imporper_headpose'] });
    assert.equal(result.status, 'photo_quality_warning');
    assert.equal(result.evidence.skinType, 'Dry');
    assert.equal(result.hero, null);
});

test('applies explicit user, ingredient, and product restrictions before ranking', () => {
    const baseline = product('test-photo-5-1');
    const catalog = fixture.map(item => item === baseline ? { ...item, restrictions: ['mock-limit'] } : item);
    for (const restrictions of [{ userRestrictions: ['Mock-Limit'] },
        { excludedIngredients: [' MOCK-INGREDIENT-5-1 '] }, { excludedProductIds: [baseline.productId] }]) {
        const result = recommend(dry, { catalog, restrictions });
        assert.equal(result.hero.productId, 'test-photo-5-2');
        assert.ok(result.exclusions.some(entry => entry.productId === baseline.productId && entry.reason === 'user_restriction'));
    }
    assert.equal(recommend(dry, { restrictions: { excludedIngredients: 'mock-ingredient-5-1' } }).status, 'invalid_restrictions');
});

test('excludes sample products, unconfirmed metadata, and skin-type mismatches', () => {
    const catalog = [...PRODUCT_CATALOG, ...fixture.map(item => {
        if (item.productId === 'test-photo-5-1') return { ...item, restrictions: null };
        if (item.productId === 'test-photo-5-2') return { ...item, skinTypes: ['Oily'] };
        return item;
    })];
    const result = recommend(dry, { catalog });
    assert.equal(result.status, 'insufficient_candidates');
    assert.equal(result.exclusions.filter(entry => entry.reason === 'unverified_product').length, 6);
    assert.ok(result.exclusions.some(entry => entry.reason === 'unverified_product_metadata'));
    assert.ok(result.exclusions.some(entry => entry.reason === 'skin_type_mismatch'));
});

test('rejects duplicate IDs, identical pair products, and same-step pairs', () => {
    const hero = { ...product('test-photo-5-1'), concernTags: ['dryness', 'routine-support'] };
    const conflict = product('test-photo-5-4');
    const support = product('test-photo-6-3');
    const result = recommend(dry, { catalog: [hero, conflict, support, fixture[0], fixture[0]] });
    assert.equal(result.option.productId, support.productId);
    for (const reason of ['duplicate_product_id', 'same_product', 'step_conflict']) {
        assert.ok(result.exclusions.some(entry => entry.reason === reason));
    }
    assert.equal(recommend(dry, { catalog: [hero, conflict] }).status, 'insufficient_candidates');
});

test('checks ingredient and product compatibility in both directions before selecting a pair', () => {
    const hero = product('test-photo-5-1');
    const option = product('test-photo-1-4');
    for (const pair of [
        [{ ...hero, compatibilityRules: ['avoid-ingredient:mock-ingredient-1-4'] }, option],
        [hero, { ...option, compatibilityRules: ['avoid-product:test-photo-5-1'] }]
    ]) {
        const result = recommend(dry, { catalog: pair });
        assert.equal(result.status, 'insufficient_candidates');
        assert.ok(result.exclusions.some(entry => entry.reason === 'incompatible_products'));
    }
});

test('uses an alternate valid step and ranks ties independently of catalog order', () => {
    const catalog = [
        { ...product('test-photo-5-1'), eligibleSteps: [6, 5] },
        product('test-photo-5-4')
    ];
    assert.equal(recommend(dry, { catalog }).hero.step, 6);
    const baseline = recommend(dry);
    assert.equal(baseline.hero.productId, 'test-photo-5-1');
    assert.deepEqual(recommend(dry, { catalog: [...fixture].reverse() }), baseline);
});

test('leaves input objects unchanged', () => {
    const input = structuredClone({ metrics: dry, warnings: [], catalog: fixture,
        restrictions: { excludedIngredients: ['Mock-Ingredient-5-1'] }, allowSynthetic: true });
    const before = structuredClone(input);
    recommendFromPhoto(input);
    assert.deepEqual(input, before);
});
