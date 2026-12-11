const SANDBOX_API = 'https://api-m.sandbox.paypal.com';
// Phase 1 ships with outbound checkout disabled, including Sandbox.
const CHECKOUT_ENABLED = false;

function publicError(status, message) {
    const error = new Error(message);
    error.status = status;
    error.publicMessage = message;
    return error;
}

function assertSandbox() {
    if (process.env.PAYPAL_ENV !== 'sandbox') {
        throw publicError(503, 'PayPal sandbox is not configured.');
    }
    return SANDBOX_API;
}

function credentials() {
    assertSandbox();
    const clientId = process.env.PAYPAL_CLIENT_ID;
    const secret = process.env.PAYPAL_CLIENT_SECRET;
    if (!clientId || !secret) {
        throw publicError(503, 'PayPal sandbox is not configured.');
    }
    return { clientId, secret };
}

async function paypalFetch(path, options = {}) {
    const base = assertSandbox();
    const response = await fetch(`${base}${path}`, {
        ...options,
        signal: AbortSignal.timeout(20000)
    });
    const data = await response.json().catch(() => ({}));
    return { response, data };
}

async function accessToken() {
    const { clientId, secret } = credentials();
    const { response, data } = await paypalFetch('/v1/oauth2/token', {
        method: 'POST',
        headers: {
            Authorization: `Basic ${Buffer.from(`${clientId}:${secret}`).toString('base64')}`,
            'Content-Type': 'application/x-www-form-urlencoded'
        },
        body: 'grant_type=client_credentials'
    });
    if (!response.ok || typeof data.access_token !== 'string') {
        throw publicError(502, 'PayPal could not be reached.');
    }
    return data.access_token;
}

function supabaseConfig() {
    const supabaseUrl = process.env.SUPABASE_URL;
    const supabaseKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
    if (!supabaseUrl || !supabaseKey) {
        throw publicError(503, 'Order storage is not configured.');
    }
    return {
        supabaseUrl: supabaseUrl.replace(/\/$/, ''),
        supabaseKey
    };
}

module.exports = {
    CHECKOUT_ENABLED,
    assertSandbox,
    credentials,
    accessToken,
    paypalFetch,
    supabaseConfig,
    publicError
};
