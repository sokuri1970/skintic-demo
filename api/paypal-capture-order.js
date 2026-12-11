const {
    evaluatePaypalOrder,
    readCapture,
    validateShipping,
    optionalProfile,
    isPaypalOrderId,
    orderRecordId
} = require('./paypal-catalog');
const { accessToken, paypalFetch, supabaseConfig, CHECKOUT_ENABLED } = require('./paypal-server');

const capturesInFlight = new Set();

function supabaseHeaders(key, extra = {}) {
    return {
        apikey: key,
        Authorization: `Bearer ${key}`,
        ...extra
    };
}

async function readStoredOrder(orderId) {
    const { supabaseUrl, supabaseKey } = supabaseConfig();
    const id = orderRecordId(orderId);
    const response = await fetch(
        `${supabaseUrl}/rest/v1/skintic_leads?id=eq.${encodeURIComponent(id)}&select=id,event_type,order_details,total_usd`,
        { headers: supabaseHeaders(supabaseKey), signal: AbortSignal.timeout(20000) }
    );
    if (!response.ok) {
        const error = new Error('The order record could not be checked.');
        error.status = 502;
        error.publicMessage = error.message;
        throw error;
    }
    const rows = await response.json().catch(() => []);
    return Array.isArray(rows) && rows.length > 0 ? rows[0] : null;
}

async function insertStoredOrder(record) {
    const { supabaseUrl, supabaseKey } = supabaseConfig();
    const response = await fetch(`${supabaseUrl}/rest/v1/skintic_leads`, {
        method: 'POST',
        headers: supabaseHeaders(supabaseKey, {
            'Content-Type': 'application/json',
            Prefer: 'return=representation'
        }),
        body: JSON.stringify(record),
        signal: AbortSignal.timeout(20000)
    });
    const data = await response.json().catch(() => ({}));
    return { response, data };
}

function storedCaptureId(row) {
    const details = row && row.order_details;
    return details && typeof details.paypal_capture_id === 'string' ? details.paypal_capture_id : '';
}

function successBody(orderId, capture) {
    return {
        status: 'COMPLETED',
        saved: true,
        orderId,
        captureId: capture.captureId,
        currency: capture.currency,
        amount: capture.amount,
        recordId: orderRecordId(orderId)
    };
}

async function saveCompletedOrder({ orderId, capture, priced, shipping, profile }) {
    const existing = await readStoredOrder(orderId);
    if (existing) {
        if (existing.event_type === 'order' && storedCaptureId(existing) === capture.captureId) {
            return successBody(orderId, capture);
        }
        const error = new Error('This PayPal order is already recorded.');
        error.status = 409;
        error.publicMessage = error.message;
        throw error;
    }

    const record = {
        id: orderRecordId(orderId),
        event_type: 'order',
        name: shipping.name,
        email: shipping.email,
        gender: profile.gender,
        age_group: profile.age_group,
        skin_tone: profile.skin_tone,
        skin_score: profile.skin_score,
        country: shipping.country,
        shipping_address: {
            address: shipping.address,
            country: shipping.country,
            phone: shipping.phone
        },
        recommended_product: priced.items.map(item => `${item.quantity} x ${item.name}`).join(' + '),
        total_usd: Number(capture.amount),
        order_details: {
            paypal_order_id: orderId,
            paypal_capture_id: capture.captureId,
            currency: capture.currency,
            amount: capture.amount,
            status: 'COMPLETED',
            items: priced.items
        }
    };

    const { response } = await insertStoredOrder(record);
    if (response.status === 409) {
        const raced = await readStoredOrder(orderId);
        if (raced && storedCaptureId(raced) === capture.captureId) {
            return successBody(orderId, capture);
        }
    }
    if (!response.ok) {
        const error = new Error('Payment was captured but the order record could not be saved.');
        error.status = 500;
        error.publicMessage = error.message;
        error.captureId = capture.captureId;
        error.orderId = orderId;
        throw error;
    }
    return successBody(orderId, capture);
}

async function loadPaypalOrder(orderId, token) {
    const { response, data } = await paypalFetch(`/v2/checkout/orders/${orderId}`, {
        headers: { Authorization: `Bearer ${token}` }
    });
    if (response.status === 404) {
        const error = new Error('The PayPal order was not found.');
        error.status = 404;
        error.publicMessage = error.message;
        throw error;
    }
    if (!response.ok) {
        const error = new Error('PayPal could not be reached.');
        error.status = 502;
        error.publicMessage = error.message;
        throw error;
    }
    return data;
}

function captureIssue(data) {
    const details = Array.isArray(data && data.details) ? data.details : [];
    return details.some(detail => detail && detail.issue === 'ORDER_ALREADY_CAPTURED');
}

module.exports = async function handler(req, res) {
    res.setHeader('Cache-Control', 'no-store');
    if (req.method !== 'POST') {
        res.setHeader('Allow', 'POST');
        return res.status(405).json({ error: 'Method Not Allowed' });
    }

    const body = req.body && typeof req.body === 'object' ? req.body : {};
    const orderId = body.orderId;
    if (!isPaypalOrderId(orderId)) {
        return res.status(400).json({ error: 'A valid PayPal order id is required.' });
    }

    const shippingResult = validateShipping(body);
    if (!shippingResult.ok) {
        return res.status(400).json({ error: shippingResult.error });
    }

    if (!CHECKOUT_ENABLED) {
        return res.status(503).json({ code: 'CHECKOUT_DISABLED', error: 'PayPal checkout is disabled.' });
    }

    if (capturesInFlight.has(orderId)) {
        return res.status(409).json({
            error: 'This payment is already being confirmed. Do not start another payment.',
            code: 'IN_PROGRESS'
        });
    }
    capturesInFlight.add(orderId);

    try {
        const token = await accessToken();
        let paypalOrder = await loadPaypalOrder(orderId, token);
        let priced = evaluatePaypalOrder(paypalOrder);
        if (!priced.ok) {
            return res.status(400).json({ error: priced.error });
        }

        if (paypalOrder.status === 'COMPLETED') {
            const capture = readCapture(paypalOrder, priced.totalAmount);
            if (!capture.ok) return res.status(400).json({ error: capture.error });
            const saved = await saveCompletedOrder({
                orderId,
                capture,
                priced,
                shipping: shippingResult.shipping,
                profile: optionalProfile(body.profile)
            });
            return res.status(200).json(saved);
        }

        if (paypalOrder.status !== 'APPROVED') {
            return res.status(409).json({
                code: 'PAYMENT_NOT_APPROVED',
                error: 'The PayPal order is not approved for capture.'
            });
        }

        const captureCall = await paypalFetch(`/v2/checkout/orders/${orderId}/capture`, {
            method: 'POST',
            headers: {
                Authorization: `Bearer ${token}`,
                'Content-Type': 'application/json',
                'PayPal-Request-Id': `skintic-${orderId}`,
                Prefer: 'return=representation'
            }
        });

        paypalOrder = captureCall.data;
        if (!captureCall.response.ok) {
            if (!captureIssue(captureCall.data)) {
                return res.status(502).json({ error: 'PayPal could not capture the payment.' });
            }
            paypalOrder = await loadPaypalOrder(orderId, token);
        }

        if (paypalOrder.status !== 'COMPLETED') {
            return res.status(409).json({ error: 'PayPal did not complete the payment.' });
        }

        priced = evaluatePaypalOrder(paypalOrder);
        if (!priced.ok) return res.status(400).json({ error: priced.error });
        const capture = readCapture(paypalOrder, priced.totalAmount);
        if (!capture.ok) return res.status(400).json({ error: capture.error });

        const saved = await saveCompletedOrder({
            orderId,
            capture,
            priced,
            shipping: shippingResult.shipping,
            profile: optionalProfile(body.profile)
        });
        return res.status(200).json(saved);
    } catch (error) {
        const payload = { error: error.publicMessage || 'The payment could not be confirmed.' };
        if (error.captureId) {
            payload.saved = false;
            payload.captureId = error.captureId;
            payload.orderId = error.orderId;
            payload.code = 'SAVE_FAILED';
        }
        return res.status(error.status || 502).json(payload);
    } finally {
        capturesInFlight.delete(orderId);
    }
};
