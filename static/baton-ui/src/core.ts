// Pure logic shared with the backend (src/core has no Forge imports), so the UI and the resolvers agree
// on what a review means and how it is counted.

export { applyReviewChanges, effectiveReview, emptyReview, reviewableItems } from '../../../src/core/review';
export type { EffectiveItem, ReviewState, ReviewTotals } from '../../../src/core/review';
export { GATHER_STEPS, REASONS, SECTIONS, firstName } from '../../../src/core/handoff';
export type { PackItem, Risk, SectionId, Suggestion } from '../../../src/core/handoff';
export { exposureText, RADAR_STEPS, SHADOW_LABEL, shadowAdf } from '../../../src/core/busfactor';

