// Record projections: the shapes the management API returns. The stored record
// is never mutated — these functions only read it, so a list query cannot
// corrupt what a later detail query returns.
const SUMMARY_FIELDS = [
  'id',
  'timestamp',
  'route',
  'model',
  'responseStatus',
  'latencyMs',
  'tokenUsage',
  'costUsd',
  'requestPreview',
  'responsePreview',
  'isStream',
  'error',
  'replayed',
  'requestBodyTruncated',
  'responseBodyTruncated',
];

const DETAIL_BODY_LIMIT_BYTES = 100 * 1024;

/** The list projection: exactly the fields a dashboard card renders. */
function toSummary(record) {
  const summary = {};
  for (const field of SUMMARY_FIELDS) summary[field] = record[field];
  // Historical list marker, kept because it was part of the response shape.
  summary._hasDetail = true;
  return summary;
}

/**
 * Replace an oversized stored body with a bounded preview for the detail
 * response, marking the projection so the client can tell them apart.
 */
function projectBody(record, field, maxBytes) {
  const value = record[field];
  const truncatedFlag = record[`${field}Truncated`];

  if (truncatedFlag) {
    // The stored value is already a marker object; expose its readable preview.
    // This mirrors the historical shape: a preview, no detail-truncation flag
    // (the capture flag already tells consumers what happened).
    const preview = value && (value.preview || value._raw_stream || JSON.stringify(value));
    return { [`${field}Preview`]: preview, drop: true };
  }

  if (value == null) return { drop: false };

  const serialized = typeof value === 'string' ? value : JSON.stringify(value);
  const bytes = Buffer.from(serialized, 'utf8');
  if (bytes.length <= maxBytes) return { [field]: value, drop: false };

  return {
    [`${field}Preview`]: bytes.subarray(0, maxBytes).toString('utf8') + '...',
    [`${field}DetailTruncated`]: true,
    drop: true,
  };
}

/** The detail projection: the summary plus bodies, bounded for transport. */
function toDetail(record, { maxBodyBytes = DETAIL_BODY_LIMIT_BYTES } = {}) {
  const detail = { ...toSummary(record), method: record.method, requestHeaders: record.requestHeaders };
  detail.requestBody = record.requestBody;
  detail.responseBody = record.responseBody;

  for (const field of ['requestBody', 'responseBody']) {
    const projected = projectBody(record, field, maxBodyBytes);
    if (projected.drop) delete detail[field];
    for (const [key, value] of Object.entries(projected)) {
      if (key !== 'drop') detail[key] = value;
    }
  }

  return detail;
}

/** Parse the `limit` query parameter with a bounded, predictable range. */
function parseLimit(raw, { fallback = 100, min = 1, max = 1000 } = {}) {
  const parsed = Number.parseInt(raw, 10);
  const limit = Number.isFinite(parsed) ? parsed : fallback;
  return Math.max(min, Math.min(limit, max));
}

module.exports = {
  SUMMARY_FIELDS,
  toSummary,
  toDetail,
  parseLimit,
};
