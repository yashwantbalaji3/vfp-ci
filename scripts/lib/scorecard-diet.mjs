// The "diet-confirmed" rule the Boston scorecard counts, as one SQL boolean expression for a dish id. LOCAL ONLY.
//
// Same rule as the review queue (docs/94 three review dimensions; src/contracts/review-queue.ts dietDimension):
//   * the restaurant's own "yes" for vegetarian or vegan, found on the saved page, with the menu item, a price and that
//     diet label each source-reviewed by the founder (staging.tester_meal_checks 'stated' and 'reviewed'; a source review
//     is a transcription confirmation or a 'verified' fact), or
//   * a current documented staff answer "suitable" (docs/89),
// and never while a current staff answer says "not suitable" (a conflict stays open).
//
// Before 5 Dec 2026 the scorecard counted only facts with status 'verified'. The founder's source reviews are recorded
// as transcription confirmations, so the scorecard showed 0 diet-confirmed meals while the review queue showed them.
/** @param {string} dish SQL expression for the dish id, for example "d.id". */
export const dietConfirmedSql = (dish) => `(
  not exists (select 1 from staging.diet_confirmations x where x.dish_id = ${dish} and x.answer = 'not_suitable' and staging.diet_confirmation_state(x) = 'current')
  and (coalesce((select (c ->> 'stated')::boolean and (c ->> 'reviewed')::boolean from staging.tester_meal_checks(${dish}) c), false)
       or exists (select 1 from staging.diet_confirmations x where x.dish_id = ${dish} and x.answer = 'suitable' and staging.diet_confirmation_state(x) = 'current')))`;
