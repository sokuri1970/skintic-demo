const { PRODUCTS, CURRENCY } = require('./paypal-catalog');
const { assertSandbox, CHECKOUT_ENABLED } = require('./paypal-server');

module.exports = async function handler(req, res) {
    res.setHeader('Cache-Control', 'no-store');
    if (req.method !== 'GET') {
        res.setHeader('Allow', 'GET');
        return res.status(405).json({ error: 'Method Not Allowed' });
    }

    try {
        assertSandbox();
        const clientId = process.env.PAYPAL_CLIENT_ID;
        if (!clientId) {
            return res.status(503).json({ error: 'PayPal sandbox is not configured.' });
        }

        const products = Object.entries(PRODUCTS).map(([id, product]) => ({
            id,
            name: product.name,
            unitAmount: product.unitAmount
        }));

        return res.status(200).json({
            enabled: CHECKOUT_ENABLED,
            env: 'sandbox',
            clientId,
            currency: CURRENCY,
            products
        });
    } catch (error) {
        return res.status(error.status || 500).json({
            error: error.publicMessage || 'PayPal sandbox is not configured.'
        });
    }
};
