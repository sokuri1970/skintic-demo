# STEP 8-B-1 product catalog notes

The shared catalog follows the six existing server product IDs. All six entries are demo samples. Steps and usage times come from the existing demo routine. Brand names come from existing product names, where present. A null field means the information has not been verified. In particular, null for ingredients, restrictions, or compatibility does not establish safety or suitability.

| Item | Open issue |
| --- | --- |
| Anua Heartleaf 77 Clear Pad | The advisor can name it, but it has no checkout SKU. It is outside the six-item catalog. |
| Beauty of Joseon Glow Deep Serum | The advisor can name it, but it has no checkout SKU. It is outside the six-item catalog. |
| Beauty of Joseon Relief Sun | The advisor uses “Rice + Niacinamide” and the server uses “Rice + Probiotics.” The shared demo entry uses the existing server name and SKU. The exact variant is unverified. |
| Lightweight Balancing Emulsion | The actual product, brand, and supplier are unverified. The existing server ID identifies a demo entry. |

Supplier, exact variants, pack sizes, markets, ingredients, suitability, and label directions require confirmation before using them in recommendation or supply decisions. The validator checks the structure of supply metadata. It does not authenticate a supplier or verify that the metadata is true.

The recommendation data omits pricing. Server-owned checkout pricing remains in `api/paypal-catalog.js`. No consumer screen or API imports the shared catalog in this step.

Run the offline tests from the repository root with `node --test tests/product-catalog.test.js`.
