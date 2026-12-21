// Preserve recorded calculation payloads while distinguishing the required human review.
export const rosterReview = 'Roster completeness is not automatically verified.'
export const sealBlockers = checks => checks.filter(check => check !== rosterReview)
