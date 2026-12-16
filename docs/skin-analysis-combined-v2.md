# SKINTIC Combined Recommendation V2

`buildCombinedRecommendationV2({ photo, quiz, photoSafety, catalog, allowSynthetic })` is the internal STEP 11-B2 entry point. Pass the normalized Advanced response as `photo: { metrics, warnings }`. A failed analysis can be represented by a photo object with a failure `status`, such as `timeout`. Pass the original versioned Quiz V2 request as `quiz`. The function runs `analyzeSkinQuizV2()` and preserves its result. Photo-only callers may supply `photoSafety` in the Quiz V2 safety shape. When a Quiz is supplied, its safety assessment takes precedence even if it is incomplete. The existing V1 recommendation and phased-plan entry points retain their input contracts and goal-selection behavior.

## Evidence and decisions

Engine A reuses the existing photo evaluator and maps its positive concerns with the common goal IDs. Dry skin type is an indirect hydration signal. Oily skin type, visible pores, and blackheads map to oil and pore care. Acne and closed comedones map to blemishes. Spots map to dark spots, wrinkles map to fine lines, and redness maps to the redness component of redness and sensitivity. Texture stays unmeasured in photos. The result retains normalized observations and confidence separately from concern ranks. Mole, dark-circle, skin-color, and skin-age observations do not contribute to goal ranking. Photo quality warnings keep the observations available for review and exclude that source from ranking.

The V2 policy evaluates source validity, honors a supported explicit preference, then compares shared positive support and best ordinal rank in either source. Engine B ranks by normalized goal score and coverage within Quiz only. Equally scored and equally covered Quiz goals share a rank. Conflicting equal source support and rank return `uncertain`. An explicit unsupported preference returns `preference_evidence_gap`; the original preference remains available. `ai_requested`, `unanswered`, and `invalid` stay distinct in the output. Neither source scale is summed with the other.

## Safety and product eligibility

Goal evidence may be displayed while product selection is on hold. Missing, invalid, uncertain or incomplete safety returns `review_required`. A maximum individual sensitivity response returns `limited_review` when safety declarations are complete. This is a provisional product review rule tied to the highest answer choice. It makes no diagnosis. Verified product suitability is needed before automating selection in that case. Other complete declarations are passed to the existing eligibility, ingredient and compatibility checks. An explicit None requires empty restriction lists. Ingredient avoidance without ingredient names always requires review.

The selector uses the current goal's supported detailed concerns and the canonical goal tag, plus current product metadata. Catalog price and margin do not affect decisions. The shared catalog's actual products still lack verified suitability data. Synthetic candidates require explicit opt-in. STEP 11-C1 will document product identity, ingredients and precautions for about 30 actual STYLEKOREAN products. STEP 11-C2 will apply and verify product-specific safety rules in recommendations. A catalog listing does not establish a supply agreement.

## Result contract

| Field | Meaning |
| --- | --- |
| `schemaVersion` | Number, currently 2 |
| `route` | `photo_only`, `quiz_only`, `combined`, or `none` based on usable goal evidence |
| `analyses.A`, `analyses.B` | Photo validity and evidence, and Quiz V2 result including coverage, environment and safety |
| `goals` | Supported goal records with source detail and ordinal comparison values |
| `preference`, `decision` | Consumer preference, decision status, nullable goal ID and reason |
| `safety`, `products` | Safety review and restrictions, and current eligibility outcome, selected pair or exclusion reasons |
| `now`, `next` | Current goal and optional uniquely supported distinct follow-up goal |
| `reassessment`, `safetyGuidance` | Shared SKINTIC schedule and usage guidance |

Photo-only, Quiz-only and combined routes can all select NOW and NEXT when the evidence supports distinct goals. NEXT is provisional, requires reassessment and carries `addToCart: false`. Only NOW is considered for product selection. A missing, tied or duplicate follow-up goal leaves NEXT empty. SKINTIC schedules an early check-in at 4–5 weeks and reassessment at 5–12 weeks, with a default of 12 weeks. Current care may continue after week 12. Follow product directions and evidence. This schedule applies to operations; scientific reference durations retain their original values. Actual UI and cart enforcement belong to later integration.

## STEP 11-B3 photo flow

1. After Self-Camera capture, show **Photo Preview**.
2. Offer **Retake Photo** and **Submit for AI Analysis**. Retake Photo returns to capture. Submit for AI Analysis starts the Advanced API request.
3. After successful photo analysis, offer **Final Submit** and **Continue to Quiz** with **12 questions for a more personalized analysis.**
4. Before starting the Quiz, tell the consumer it has 12 questions. Show progress from **1/12** through **12/12** on the individual question screens. Offer **Final Submit** on question **12/12** for both Quiz-only and combined analysis.
5. **Final Submit** opens the analysis and recommendation results directly from the photo success screen or question **12/12**. For combined results, reuse the successful analysis for the currently submitted photo. Final submission makes no additional Advanced API request.

### D06 · Photo failure and Quiz fallback

| Failure | Recovery guidance |
| --- | --- |
| Lighting or photo quality | Retake the photo in bright, even light with a clear view of the face. |
| Face angle | Retake with the face looking straight at the camera. |
| Camera access | Check camera permissions or choose the Quiz. |
| API error or timeout | Offer a retry when appropriate or let the consumer continue without waiting. |
| Insufficient usable analysis data | Offer a retake with a clearer photo or continue with the Quiz. |
| Free analysis limit reached | Explain the limit and offer the Quiz. |

Every failure screen offers **Skip to Quiz** with **12 questions · No photo required**. Show **Retake Photo** when a new photo can address the failure. For camera permissions, analysis limits, service errors, and timeouts, give guidance specific to the cause. When a new photo is submitted, clear any prior result from the active analysis state and associate responses with the current attempt. A failed current attempt supplies no photo evidence. Discard late results from superseded attempts, even if they succeed. Selecting **Skip to Quiz** starts the Quiz-only Engine B route and preserves the consumer's profile and safety information. STEP 11-B3 implements and verifies these screen and session transitions.

### D07 · Photo analysis overlay

- While the Advanced API request is in progress, open one centered popup over a darkened background. Size it for mobile screens.
- Show **Skintic AI is analyzing your skin** at the top, the photo the consumer actually submitted in the center, and **Checking visible skin characteristics...** below it.
- Use CSS animation and keyframes to move a horizontal purple scan line repeatedly up and down over the photo. The line is decorative and conveys neither the location being analyzed nor analysis progress.
- Run the animation only during the active API request. Stop it and close the popup on success, failure, cancellation, or timeout. Prevent duplicate popups and duplicate API requests.
- Respect `prefers-reduced-motion` by suppressing the moving line while retaining the photo and status text. Use native CSS without an external library.

### Integration verification

Test a successful photo analysis followed by a new submission that fails and a switch to Quiz-only results. Clear the previous active result when a new photo is submitted, discard late responses from superseded requests, and preserve the consumer's profile and safety information. Reuse a successful result for the current submitted photo.

Verify product-specific precaution filtering in STEP 11-C1/C2 and enforce the NEXT cart exclusion in STEP 11-E.

## Consumer safety and product information

Keep the Quiz V2 Q11 contract and defer expansion of the Safety Filters screen. Consumers can report known restrictions using plain language. Product Master will carry verified ingredients and precautions, and missing safety information remains unresolved. Apply confirmed consumer restrictions when selecting products.

STEP 11-C1 covers verified ingredients and precautions for about 30 actual STYLEKOREAN products. STEP 11-C2 covers product-specific recommendation safety rules. STEP 11-E covers shopping and purchase verification. Show key precautions below each product name and provide Ingredients & Precautions on the product detail page. Label official manufacturer precautions separately from SKINTIC guidance and record a verifiable source for each.

## D08 · Scroll navigation

On the home and analysis results views, place a circular down-arrow button in a centered row below the scrollable content. Display it only when more content is below the current viewport. Move down roughly one viewport on activation. Hide it at the bottom and show it again on upward scroll when more content becomes available. Keep it hidden while the camera, photo preview, analysis popup, Quiz, or another modal is open. The dedicated row keeps the button clear of purchasing controls. Use a native button with a descriptive accessible name and respect reduced motion. STEP 11-E will extend the behavior to shopping and other long content views.

Verify a short view with no arrow, downward movement and end-of-content hiding, visibility on upward scroll, modal suppression, keyboard activation, and mobile control clearance. Use mocked browser routes for the photo and Quiz flow tests.

## STEP 11-B3 local verification

The browser uses the committed `assets/skin-engine.js` bundle generated from the existing CommonJS source. Run `node scripts/build-skin-engine.js` after changing those modules and `node scripts/build-skin-engine.js --check` to check that the bundle matches. Run `node --test tests/*.test.js` for the engine suite and `node --test tests/skin-analysis-ui.browser.cjs` with local Playwright and Chromium for the mocked browser flow.

### STEP 11-B3 failure overlay regression

A new photo submission clears the active result, hides both report sections, resets the report's product selections and returns the view to Home before the request. A failed submission keeps Home behind the failure dialog. The profile, safety answers, and saved plan history are retained. Request revision checks discard superseded responses.

The Chromium regression covers success followed by a new submission and failure, removal of the previous report and checkout selection, Quiz-only results, preservation of profile and safety data and saved history, and cancellation with a late response. A 390 × 720 mock capture confirmed that Home replaces the previous result behind the failure dialog.

On physical devices, verify iOS Safari and Android Chrome camera permissions, photo orientation and retakes, changes in available height when the address bar or keyboard moves, analysis dialog clipping, and D08 arrow placement.
