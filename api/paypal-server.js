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

function isLegacyServiceRoleKey(key) {
    const jwt = /^([A-Za-z0-9_-]+)\.([A-Za-z0-9_-]+)\.[A-Za-z0-9_-]{43}$/.exec(key);
    if (!jwt || jwt[0] !== key) return false;

    try {
        const header = JSON.parse(Buffer.from(jwt[1], 'base64url').toString('utf8'));
        const payload = JSON.parse(Buffer.from(jwt[2], 'base64url').toString('utf8'));
        // Supabase verifies the signature and project binding on receipt.
        return header?.alg === 'HS256' && payload?.role === 'service_role';
    } catch {
        return false;
    }
}

function supabaseProjectOrigin(value) {
    let url;
    try {
        url = new URL(value);
    } catch {
        throw publicError(503, 'Supabase URL is not valid.');
    }

    const { origin, protocol, hostname } = url;
    // Check the original spelling as well: URL normalizes dot paths and empty delimiters.
    const allowed = [origin, `${origin}/`, `${origin}:443`, `${origin}:443/`];
    if (protocol !== 'https:' || !/^[a-z0-9]{20}\.supabase\.co$/.test(hostname)
        || url.port || !allowed.includes(value.toLowerCase())) {
        throw publicError(503, 'Supabase URL is not valid.');
    }

    return origin;
}

function supabaseConfig() {
    const supabaseUrl = process.env.SUPABASE_URL;
    const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
    if (!supabaseUrl || !key) {
        throw publicError(503, 'Order storage is not configured.');
    }

    const headers = { apikey: key };
    if (isLegacyServiceRoleKey(key)) {
        headers.Authorization = `Bearer ${key}`;
    } else if (!key.startsWith('sb_secret_') || !/^[A-Za-z0-9_-]{20,}$/.test(key.slice('sb_secret_'.length))
        || /\s/.test(key)) {
        throw publicError(503, 'Order storage is not configured.');
    }

    return { supabaseUrl: supabaseProjectOrigin(supabaseUrl), headers };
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
