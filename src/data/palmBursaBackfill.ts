/**
 * Bursa palm back-history, Malaysian ringgit per tonne.
 * Columns: date,open,high,low,close. Dates are YYYY-MM-DD.
 * The daily job merges these rows. A day already stored from the IG snapshot is not replaced.
 * The same file can be posted to /api/history/import/palm-bursa with header x-palm-import-key.
 */
export const PALM_BACKFILL_CSV = "date,open,high,low,close\n";
