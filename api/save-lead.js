const { randomUUID } = require('node:crypto');
const { supabaseConfig } = require('./paypal-server');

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
        if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
            return res.status(400).json({ error: 'Valid email is required.' });
        }

        const record = {
            id: `lead-${Date.now()}-${randomUUID().slice(0, 8)}`,
            event_type: 'lead',
            name: body.name || null,
            email,
            gender: body.gender || null,
            age_group: body.age_group || null,
            skin_tone: body.skin_tone || null,
            skin_score: Number.isFinite(Number(body.skin_score)) ? Math.round(Number(body.skin_score)) : null,
            country: body.country || null,
            shipping_address: body.shipping_address || null,
            recommended_product: body.recommended_product || 'SKIN1004 Madagascar Centella Ampoule',
            total_usd: Number.isFinite(Number(body.total_usd)) ? Number(body.total_usd) : 0,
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
            body: JSON.stringify(record)
        });

        if (!response.ok) {
            return res.status(response.status).json({ error: 'Database insert failed.' });
        }

        return res.status(200).json({ success: true, id: record.id });
    } catch {
        return res.status(500).json({ error: 'Lead storage is unavailable.' });
    }
};
