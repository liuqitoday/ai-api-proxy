// Body handling: the bounded capture used for every upstream exchange and the
// truncation markers stored in request records. One implementation, so logs,
// detail payloads and replay all agree on what "truncated" means.
const { SCHEMA } = require('../config');

const DEFAULT_MAX_CAPTURE_BYTES = SCHEMA.maxCaptureBytes.default;

// Wraps an oversized body in an explicit marker instead of storing a silently
// shortened payload that would look complete.
function truncateBody(body, maxBytes = DEFAULT_MAX_CAPTURE_BYTES) {
  if (body == null) return { value: body, truncated: false };

  const str = typeof body === 'string' ? body : JSON.stringify(body);
  if (!str) return { value: body, truncated: false };

  const bytes = Buffer.from(str, 'utf8');
  if (bytes.length <= maxBytes) return { value: body, truncated: false };

  return {
    value: {
      _truncated: true,
      _originalSizeBytes: bytes.length,
      preview: bytes.subarray(0, maxBytes).toString('utf8') + '...',
    },
    truncated: true,
  };
}

// A capture buffer accumulates upstream bytes up to a bound, while always
// counting the real total so truncation is reported accurately.
function createCapture(maxBytes = DEFAULT_MAX_CAPTURE_BYTES) {
  const state = {
    chunks: [],
    capturedBytes: 0,
    totalBytes: 0,
    truncated: false,
  };

  return {
    append(chunk) {
      const bytes = Buffer.from(chunk);
      state.totalBytes += bytes.length;
      if (state.capturedBytes >= maxBytes) {
        state.truncated = true;
        return;
      }
      const remaining = maxBytes - state.capturedBytes;
      const captured = bytes.subarray(0, remaining);
      state.chunks.push(captured);
      state.capturedBytes += captured.length;
      if (captured.length < bytes.length) state.truncated = true;
    },
    get truncated() {
      return state.truncated;
    },
    get totalBytes() {
      return state.totalBytes;
    },
    toString() {
      return Buffer.concat(state.chunks).toString('utf8');
    },
  };
}

/**
 * Turns the captured bytes of an upstream response into the body stored on the
 * record. Streaming bodies are assembled by the route's protocol assembler when
 * the capture is complete; anything the assembler cannot understand is kept as
 * raw bytes rather than flattened into an empty result.
 */
function assembleResponseBody({ raw, isStream, assembler, truncated, totalBytes }) {
  if (isStream) {
    const assembled = !truncated && assembler ? assembler(raw) : null;
    if (assembled) return assembled;
    return {
      _raw_stream: raw,
      ...(truncated ? { _truncated: true, _originalSizeBytes: totalBytes } : {}),
    };
  }

  if (truncated) {
    return { _truncated: true, _originalSizeBytes: totalBytes, preview: raw + '...' };
  }

  // An empty non-stream body has always been recorded as the empty string.
  if (!raw) return raw;
  try {
    return JSON.parse(raw);
  } catch {
    return raw;
  }
}

module.exports = {
  DEFAULT_MAX_CAPTURE_BYTES,
  truncateBody,
  createCapture,
  assembleResponseBody,
};
