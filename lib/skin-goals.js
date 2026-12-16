'use strict';

const SKIN_GOALS = Object.freeze({
    hydration: 'Hydration & Barrier Care',
    texture: 'Texture Care',
    redness_sensitivity: 'Redness & Sensitivity',
    oil_pores: 'Oil & Pore Care',
    blemishes: 'Blemish Care',
    dark_spots: 'Dark Spots & Uneven Tone',
    fine_lines: 'Fine Lines & Wrinkles'
});

const CONCERN_GOALS = Object.freeze({
    dryness: 'hydration',
    texture: 'texture',
    redness: 'redness_sensitivity',
    sensitivity: 'redness_sensitivity',
    oiliness: 'oil_pores',
    pores: 'oil_pores',
    blackheads: 'oil_pores',
    pores_blackheads: 'oil_pores',
    blemishes: 'blemishes',
    spots: 'dark_spots',
    wrinkles: 'fine_lines'
});

module.exports = { SKIN_GOALS, CONCERN_GOALS };
