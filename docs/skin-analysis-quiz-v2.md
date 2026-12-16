# SKINTIC Skin Quiz V2

This contract uses the STEP 11-B1 specification and the STEP 11-A repository review. The master-plan PDF was unavailable in the repository.

## Management goals

| ID | Display name |
| --- | --- |
| `hydration` | Hydration & Barrier Care |
| `texture` | Texture Care |
| `redness_sensitivity` | Redness & Sensitivity |
| `oil_pores` | Oil & Pore Care |
| `blemishes` | Blemish Care |
| `dark_spots` | Dark Spots & Uneven Tone |
| `fine_lines` | Fine Lines & Wrinkles |

## Questions and answer IDs

| Number | ID | Question | Options in display order |
| --- | --- | --- | --- |
| 1 | `dryness` | How tight or dry does your skin feel after cleansing? | `none` · Not at all (0)<br>`slight` · Slightly (1)<br>`moderate` · Moderately (2)<br>`very` · Very (3)<br>`not_sure` · Not sure |
| 2 | `oiliness` | How oily or shiny does your skin become during the day? | `none` · Not at all (0)<br>`slight` · Slightly (1)<br>`moderate` · Moderately (2)<br>`very` · Very (3)<br>`not_sure` · Not sure |
| 3 | `texture` | How often does your skin feel rough or flaky? | `never` · Never (0)<br>`sometimes` · Sometimes (1)<br>`often` · Often (2)<br>`almost_always` · Almost always (3)<br>`not_sure` · Not sure |
| 4 | `redness` | How often do you notice facial redness? | `never` · Never (0)<br>`sometimes` · Sometimes (1)<br>`often` · Often (2)<br>`almost_always` · Almost always (3)<br>`not_sure` · Not sure |
| 5 | `sensitivity` | How often does your skin sting or react to skincare products? | `never` · Never (0)<br>`sometimes` · Sometimes (1)<br>`often` · Often (2)<br>`almost_always` · Almost always (3)<br>`not_sure` · Not sure |
| 6 | `pores_blackheads` | How noticeable are your pores or blackheads? | `not_noticeable` · Not noticeable (0)<br>`slightly_noticeable` · Slightly noticeable (1)<br>`moderately_noticeable` · Moderately noticeable (2)<br>`very_noticeable` · Very noticeable (3)<br>`not_sure` · Not sure |
| 7 | `breakouts` | How often do you experience breakouts or clogged bumps? | `never` · Never (0)<br>`sometimes` · Sometimes (1)<br>`often` · Often (2)<br>`almost_always` · Almost always (3)<br>`not_sure` · Not sure |
| 8 | `dark_spots` | How noticeable are your dark spots or uneven skin tone? | `not_noticeable` · Not noticeable (0)<br>`slightly_noticeable` · Slightly noticeable (1)<br>`moderately_noticeable` · Moderately noticeable (2)<br>`very_noticeable` · Very noticeable (3)<br>`not_sure` · Not sure |
| 9 | `fine_lines` | How noticeable are your fine lines or wrinkles? | `not_noticeable` · Not noticeable (0)<br>`slightly_noticeable` · Slightly noticeable (1)<br>`moderately_noticeable` · Moderately noticeable (2)<br>`very_noticeable` · Very noticeable (3)<br>`not_sure` · Not sure |
| 10 | `outdoor_exposure` | How much time do you usually spend outdoors during daylight? | `under_30_minutes` · Less than 30 minutes<br>`minutes_30_to_60` · 30 to under 60 minutes<br>`hours_1_to_3` · 1–3 hours<br>`over_3_hours` · More than 3 hours<br>`not_sure` · Not sure |
| 11 | `safety_restrictions` | Do any of these skincare precautions apply to you? | `ingredient_avoidance` · Known ingredient allergies or ingredients to avoid<br>`pregnancy_or_breastfeeding` · Pregnant or breastfeeding<br>`prescription_skin_treatment` · Using prescription skin treatments<br>`previous_significant_reaction` · Previous significant skincare reactions<br>`none` · None of these<br>`uncertain` · Not sure / Prefer not to answer |
| 12 | `primary_goal` | What is your top skincare concern? | `hydration` · Dryness & Tightness<br>`texture` · Rough Texture & Flaking<br>`redness_sensitivity` · Redness & Sensitivity<br>`oil_pores` · Oil & Visible Pores<br>`blemishes` · Blemishes & Breakouts<br>`dark_spots` · Dark Spots & Uneven Tone<br>`fine_lines` · Fine Lines & Wrinkles<br>`let_ai_decide` · Let AI Decide |

## Input and scoring

Call `analyzeSkinQuizV2({ schemaVersion: 2, answers, avoidedIngredients })`. The answers object uses stable question IDs and option IDs. Display order comes from the question array. Q11 takes an array of option IDs. The optional `avoidedIngredients` array accepts ingredient names separately from the 12 questions. V1 continues to use `analyzeSkinQuiz()` and its positional keys. V2 rejects missing or unsupported schema versions and ignores positional keys inside a V2 answer object.

Each answered Q1–Q9 question counts equally within its goal. The concern score is `rawScore / 3 × 100`. The goal score is the mean of valid normalized concern scores. Goal coverage is the number of valid responses divided by the number of assigned questions. Valid zero counts toward coverage and the mean. Not sure, unanswered, and invalid answers retain distinct states and contribute no score. Unmeasured goals have a null score. Redness and sensitivity, and oiliness and the combined pore/blackhead question, retain separate concern scores and coverage. The scores describe self-reported concerns and carry no clinical diagnostic meaning. Skin color and skin age have no scoring fields.

`hasAssessableData` identifies any valid scored answer. `hasPositiveConcern` identifies any goal score above zero. An all-zero or unanswered assessment returns `insufficient_evidence` without assigning a default goal. Q10–Q12 contribute no points.

An omitted or null `answers` value represents unanswered questions. An answer dictionary must be a plain object or have a null prototype. Other values return `{ schemaVersion: 2, status: 'invalid_answers' }` before scoring. Schema version validation runs first.

## Environment, safety and preference

- Q10 uses four non-overlapping daylight ranges in minutes. Less than 30 is `[0, 30)`, 30 to under 60 is `[30, 60)`, 1–3 hours is `[60, 180]`, and more than 3 hours is `(180, ∞)`. Each Q10 option exposes `rangeMinutes: { min, max, minInclusive, maxInclusive }`. A null maximum means the range has no upper bound. Not sure has `rangeMinutes: null`. Submit an option ID for Q10. Exposure is context and supports no diagnosis of UV damage or skin disease.
- Q11 accepts multiple precaution selections. None and Not sure / Prefer not to answer each require a selection of their own. Duplicate or unknown selections are invalid. Missing, uncertain, or invalid safety answers return null restrictions and an uncertainty flag. When ingredient avoidance is selected, the engine normalizes supplied names and flags missing or invalid detail. Downstream code must consider the uncertainty flag before using restrictions. An explicit None has its own flag.
- The Q11 contract uses the existing selector's `excludedIngredients` and `userRestrictions` fields. Precaution option IDs other than ingredient avoidance and None are passed as restriction tokens. Catalog restrictions will need matching tokens and verified product metadata before the filter is connected.
- Q12 returns an explicit goal ID or the `ai_requested` state for `let_ai_decide`. An unanswered or invalid preference remains separate. This module records preference without assigning a recommended goal or product.

## Follow-up requirements

STEP 11-B2 and STEP 11-C1 will implement product filtering. Engine C and product selection must consider `uncertain`, `ingredientDetailsNeeded`, `explicitlyNone`, `restrictions.excludedIngredients`, and `restrictions.userRestrictions` together. Missing allergen names require clarification before automatic product eligibility. An empty ingredient list alone provides no clearance.

Build a Product Master for testing with approximately 30 STYLEKOREAN-based products. Record verifiable product identity, ingredient sources, and applicable restriction tokens before using entries to test eligibility.

The contract and tests operate on local data. UI integration, final goal selection, and product filtering are outside STEP 11-B1.
