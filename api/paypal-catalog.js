// Server-owned prices. The browser can send only product ids and quantities.
// Prices below are the existing routine-card prices. Advisor products with no
// price in the current app are intentionally absent and cannot be purchased.

const PRODUCTS = Object.freeze({
    'boj-green-plum-cleanser': Object.freeze({
        name: 'Beauty of Joseon Green Plum Refreshing Cleanser',
        unitAmount: '14.00'
    }),
    'anua-heartleaf-toner': Object.freeze({
        name: 'Anua Heartleaf 77% Soothing Toner',
        unitAmount: '16.00'
    }),
    'skin1004-centella-ampoule': Object.freeze({
        name: 'SKIN1004 Madagascar Centella Ampoule',
        unitAmount: '22.00'
    }),
    'balancing-emulsion': Object.freeze({
        name: 'Lightweight Balancing Emulsion',
        unitAmount: '18.00'
    }),
    'anua-ceramide-cream': Object.freeze({
        name: 'Anua 3 Ceramide Panthenol Moisture Barrier Cream',
        unitAmount: '21.00'
    }),
    'boj-relief-sun-probiotics': Object.freeze({
        name: 'Beauty of Joseon Relief Sun: Rice + Probiotics',
        unitAmount: '17.00'
    })
});

const MAX_LINES = 6;
const MAX_QUANTITY = 2;
const CURRENCY = 'USD';
const ALLOWED_COUNTRIES = new Set(['US', 'UK', 'EU', 'SEA']);
const ORDER_ID_PATTERN = /^[A-Z0-9]{10,20}$/;

function centsFromAmount(value) {
    if (typeof value !== 'string' || !/^\d{1,6}\.\d{2}$/.test(value)) return null;
    const [dollars, cents] = value.split('.');
    const total = (Number(dollars) * 100) + Number(cents);
    return Number.isSafeInteger(total) ? total : null;
}

function amountFromCents(cents) {
    return `${Math.trunc(cents / 100)}.${String(cents % 100).padStart(2, '0')}`;
}

function sameMoney(actual, expected) {
    const actualCents = centsFromAmount(typeof actual === 'string' ? normalizeMoney(actual) : '');
    const expectedCents = centsFromAmount(expected);
    return actualCents !== null && actualCents === expectedCents;
}

function normalizeMoney(value) {
    if (typeof value !== 'string') return '';
    if (/^\d{1,6}$/.test(value)) return `${value}.00`;
    if (/^\d{1,6}\.\d$/.test(value)) return `${value}0`;
    return value;
}

function normalizeOrderItems(raw) {
    if (!Array.isArray(raw) || raw.length < 1 || raw.length > MAX_LINES) {
        return { ok: false, error: 'Select between 1 and 6 products.' };
    }

    const seen = new Set();
    const items = [];
    let totalCents = 0;

    for (const line of raw) {
        if (!line || typeof line !== 'object' || Array.isArray(line)) {
            return { ok: false, error: 'Each item must include a product id and quantity.' };
        }
        const id = line.id;
        const quantity = line.quantity;
        if (typeof id !== 'string' || !Object.hasOwn(PRODUCTS, id)) {
            return { ok: false, error: 'One or more products are not available for checkout.' };
        }
        if (!Number.isInteger(quantity) || quantity < 1 || quantity > MAX_QUANTITY) {
            return { ok: false, error: 'Quantity must be a whole number from 1 to 2.' };
        }
        if (seen.has(id)) {
            return { ok: false, error: 'Each product can appear only once. Send one line with its quantity.' };
        }
        seen.add(id);
        const product = PRODUCTS[id];
        const unitCents = centsFromAmount(product.unitAmount);
        const lineCents = unitCents * quantity;
        totalCents += lineCents;
        items.push({
            id,
            name: product.name,
            quantity,
            unitAmount: product.unitAmount,
            lineAmount: amountFromCents(lineCents)
        });
    }

    return {
        ok: true,
        items,
        totalCents,
        totalAmount: amountFromCents(totalCents),
        currency: CURRENCY
    };
}

function evaluatePaypalOrder(order) {
    if (!order || typeof order !== 'object') {
        return { ok: false, error: 'PayPal did not return the order.' };
    }
    if (order.intent !== 'CAPTURE') {
        return { ok: false, error: 'The PayPal order is not a capture order.' };
    }
    const units = order.purchase_units;
    if (!Array.isArray(units) || units.length !== 1) {
        return { ok: false, error: 'The PayPal order format is not valid.' };
    }

    const unit = units[0];
    const paypalItems = unit.items;
    if (!Array.isArray(paypalItems) || paypalItems.length < 1 || paypalItems.length > MAX_LINES) {
        return { ok: false, error: 'The PayPal order items do not match the catalog.' };
    }

    const seen = new Set();
    const items = [];
    let totalCents = 0;

    for (const item of paypalItems) {
        const id = item && item.sku;
        if (typeof id !== 'string' || !Object.hasOwn(PRODUCTS, id) || seen.has(id)) {
            return { ok: false, error: 'The PayPal order contains a product that was not priced by the server.' };
        }
        seen.add(id);
        const product = PRODUCTS[id];
        const quantity = Number(item.quantity);
        if (!Number.isInteger(quantity) || quantity < 1 || quantity > MAX_QUANTITY) {
            return { ok: false, error: 'The PayPal order quantity does not match the catalog.' };
        }
        if (item.name !== product.name) {
            return { ok: false, error: 'The PayPal order product name does not match the catalog.' };
        }
        const unitAmount = item.unit_amount;
        if (!unitAmount || unitAmount.currency_code !== CURRENCY || !sameMoney(unitAmount.value, product.unitAmount)) {
            return { ok: false, error: 'The PayPal order unit price does not match the catalog.' };
        }
        const unitCents = centsFromAmount(product.unitAmount);
        totalCents += unitCents * quantity;
        items.push({
            id,
            name: product.name,
            quantity,
            unitAmount: product.unitAmount
        });
    }

    const totalAmount = amountFromCents(totalCents);
    const amount = unit.amount;
    if (!amount || amount.currency_code !== CURRENCY || !sameMoney(amount.value, totalAmount)) {
        return { ok: false, error: 'The PayPal order total does not match the catalog price.' };
    }
    const itemTotal = amount.breakdown && amount.breakdown.item_total;
    if (!itemTotal || itemTotal.currency_code !== CURRENCY || !sameMoney(itemTotal.value, totalAmount)) {
        return { ok: false, error: 'The PayPal item total does not match the catalog price.' };
    }

    const breakdown = amount.breakdown || {};
    for (const key of ['shipping', 'tax_total', 'discount', 'handling', 'insurance', 'shipping_discount']) {
        if (breakdown[key] && breakdown[key].value && !sameMoney(breakdown[key].value, '0.00')) {
            return { ok: false, error: 'The PayPal order includes an unexpected charge.' };
        }
    }

    return { ok: true, items, totalCents, totalAmount, currency: CURRENCY };
}

function readCapture(order, expectedAmount) {
    const captures = order?.purchase_units?.[0]?.payments?.captures;
    if (!Array.isArray(captures) || captures.length !== 1) {
        return { ok: false, error: 'PayPal returned an unexpected capture.' };
    }
    const capture = captures[0];
    if (!capture || capture.status !== 'COMPLETED') {
        return { ok: false, error: 'The PayPal capture is not completed.' };
    }
    if (!capture.amount || capture.amount.currency_code !== CURRENCY || !sameMoney(capture.amount.value, expectedAmount)) {
        return { ok: false, error: 'The captured amount does not match the catalog price.' };
    }
    if (typeof capture.id !== 'string' || !/^[A-Z0-9]{8,30}$/.test(capture.id)) {
        return { ok: false, error: 'PayPal did not return a capture id.' };
    }
    return {
        ok: true,
        captureId: capture.id,
        amount: amountFromCents(centsFromAmount(normalizeMoney(capture.amount.value))),
        currency: CURRENCY
    };
}

function validateShipping(input) {
    const source = input && typeof input === 'object' ? input : {};
    const name = typeof source.name === 'string' ? source.name.trim() : '';
    const email = typeof source.email === 'string' ? source.email.trim().toLowerCase() : '';
    const country = typeof source.country === 'string' ? source.country.trim() : '';
    const address = typeof source.address === 'string' ? source.address.trim() : '';
    const phone = typeof source.phone === 'string' ? source.phone.trim() : '';

    if (name.length < 2 || name.length > 80 || /[\u0000-\u001F]/.test(name)) {
        return { ok: false, error: 'Enter the recipient name.' };
    }
    if (email.length > 120 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
        return { ok: false, error: 'Enter a valid email address.' };
    }
    if (!ALLOWED_COUNTRIES.has(country)) {
        return { ok: false, error: 'Select a shipping country.' };
    }
    if (address.length < 5 || address.length > 200 || /[\u0000-\u001F]/.test(address)) {
        return { ok: false, error: 'Enter the shipping address.' };
    }
    const digits = phone.replace(/\D/g, '');
    if (phone.length > 24 || digits.length < 7 || digits.length > 15) {
        return { ok: false, error: 'Enter a phone number for delivery.' };
    }

    return { ok: true, shipping: { name, email, phone, country, address } };
}

function optionalProfile(input) {
    const profile = input && typeof input === 'object' ? input : {};
    const text = (value, max) => (
        typeof value === 'string' && value.trim() && value.trim().length <= max
            ? value.trim()
            : null
    );
    const score = Number(profile.skinScore);
    return {
        gender: text(profile.gender, 40),
        age_group: text(profile.ageGroup, 40),
        skin_tone: text(profile.skinTone, 40),
        skin_score: Number.isFinite(score) && score >= 0 && score <= 100 ? Math.round(score) : null
    };
}

function isPaypalOrderId(value) {
    return typeof value === 'string' && ORDER_ID_PATTERN.test(value);
}

function orderRecordId(orderId) {
    return `order-${orderId}`;
}

module.exports = {
    PRODUCTS,
    CURRENCY,
    MAX_QUANTITY,
    normalizeOrderItems,
    evaluatePaypalOrder,
    readCapture,
    validateShipping,
    optionalProfile,
    isPaypalOrderId,
    orderRecordId,
    centsFromAmount,
    amountFromCents
};
