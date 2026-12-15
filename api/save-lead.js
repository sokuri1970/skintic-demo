const { randomUUID } = require('node:crypto');
const { supabaseConfig } = require('./paypal-server');

const GENDERS = new Set(['Female', 'Male', 'Non-binary']);
const AGE_GROUPS = new Set(['10s', '20s', '30s', '40s', '50s', '60s+']);
const SKIN_TONES = new Set(['Light', 'Medium', 'Deep']);
const COUNTRIES = new Set(['US', 'UK', 'EU', 'SEA']);

function trimmedText(value, maxLength) {
    return typeof value === 'string' ? value.trim().slice(0, maxLength) || null : null;
}

function selectedValue(value, allowed) {
    const choice = typeof value === 'string' ? value.trim() : null;
    return allowed.has(choice) ? choice : null;
}

module.exports = async function handler(req, res) {
    res.setHeader('Cache-Control', 'no-store');
    if (req.method !== 'POST') {
        return res.status(405).json({ error: 'Method Not Allowed' });
    }

    try {
        const { supabaseUrl, headers } = supabaseConfig();
        const body = req.body || {};
        if (String(body.event_type || '').trim().toLowerCase() === 'order') {
            return res.status(403).json({ error: 'Orders must be saved by the payment server.' });
        }
        const email = typeof body.email === 'string' ? body.email.trim().toLowerCase() : '';
        if (!email || email.length > 120 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
            return res.status(400).json({ error: 'Valid email is required.' });
        }

        const score = body.skin_score;
        const skinScore = Number.isFinite(score) && score >= 0 && score <= 100 ? Math.round(score) : null;
        const record = {
            id: `lead-${Date.now()}-${randomUUID().slice(0, 8)}`,
            event_type: 'lead',
            name: trimmedText(body.name, 100),
            email,
            gender: selectedValue(body.gender, GENDERS),
            age_group: selectedValue(body.age_group, AGE_GROUPS),
            skin_tone: selectedValue(body.skin_tone, SKIN_TONES),
            skin_score: skinScore,
            country: selectedValue(body.country, COUNTRIES),
            shipping_address: null,
            recommended_product: trimmedText(body.recommended_product, 300) || 'SKIN1004 Madagascar Centella Ampoule',
            total_usd: 0,
            order_details: null
        };

        const response = await fetch(`${supabaseUrl}/rest/v1/skintic_leads`, {
            method: 'POST',
            redirect: 'error',
            headers: {
                ...headers,
                'Content-Type': 'application/json',
                'Prefer': 'return=representation'
            },
            body: JSON.stringify(record),
            signal: AbortSignal.timeout(10000)
        });

        if (!response.ok) {
            return res.status(response.status).json({ error: 'Database insert failed.' });
        }

        return res.status(200).json({ success: true, id: record.id });
    } catch (error) {
        if (error?.name === 'TimeoutError') {
            return res.status(504).json({ error: 'Lead storage timed out.' });
        }
        return res.status(500).json({ error: 'Lead storage is unavailable.' });
    }
};
