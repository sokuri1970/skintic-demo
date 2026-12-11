const { CURRENCY, normalizeOrderItems } = require('./paypal-catalog');
const { accessToken, paypalFetch, CHECKOUT_ENABLED } = require('./paypal-server');

module.exports = async function handler(req, res) {
    res.setHeader('Cache-Control', 'no-store');
    if (req.method !== 'POST') {
        res.setHeader('Allow', 'POST');
        return res.status(405).json({ error: 'Method Not Allowed' });
    }

    const body = req.body && typeof req.body === 'object' ? req.body : {};
    const priced = normalizeOrderItems(body.items);
    if (!priced.ok) {
        return res.status(400).json({ error: priced.error });
    }

    if (!CHECKOUT_ENABLED) {
        return res.status(503).json({ code: 'CHECKOUT_DISABLED', error: 'PayPal checkout is disabled.' });
    }

    try {
        const token = await accessToken();
        const { response, data } = await paypalFetch('/v2/checkout/orders', {
            method: 'POST',
            headers: {
                Authorization: `Bearer ${token}`,
                'Content-Type': 'application/json'
            },
            body: JSON.stringify({
                intent: 'CAPTURE',
                purchase_units: [{
                    reference_id: 'skintic-routine',
                    amount: {
                        currency_code: CURRENCY,
                        value: priced.totalAmount,
                        breakdown: {
                            item_total: {
                                currency_code: CURRENCY,
                                value: priced.totalAmount
                            }
                        }
                    },
                    items: priced.items.map(item => ({
                        name: item.name,
                        sku: item.id,
                        quantity: String(item.quantity),
                        unit_amount: {
                            currency_code: CURRENCY,
                            value: item.unitAmount
                        }
                    }))
                }],
                application_context: {
                    brand_name: 'Skintic',
                    shipping_preference: 'NO_SHIPPING',
                    user_action: 'PAY_NOW'
                }
            })
        });

        if (!response.ok || data.status !== 'CREATED' || typeof data.id !== 'string') {
            return res.status(502).json({ error: 'PayPal could not create the order.' });
        }

        return res.status(200).json({
            id: data.id,
            currency: CURRENCY,
            amount: priced.totalAmount
        });
    } catch (error) {
        return res.status(error.status || 502).json({
            error: error.publicMessage || 'PayPal could not create the order.'
        });
    }
};
