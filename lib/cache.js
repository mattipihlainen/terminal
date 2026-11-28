// Small cache for optional data sources (alerts, school buses, ...).
// The screen must never wait long for these, and a failing source must not
// take the screen down: on error or timeout we return the last good value.

export function cachedSource({ name, ttlMs, load, fallback = null, timeoutMs = 4000 }) {
  let value = fallback;
  let fetchedAt = 0;
  let hasValue = false;
  let inFlight = null;
  let lastError = null;

  function refresh(...args) {
    if (!inFlight) {
      inFlight = Promise.resolve()
        .then(() => load(...args))
        .then((result) => {
          value = result;
          fetchedAt = Date.now();
          hasValue = true;
          lastError = null;
          return result;
        })
        .catch((error) => {
          lastError = error?.message || String(error);
          console.error(`${name} refresh failed:`, lastError);
          // Back off for a minute before trying again.
          fetchedAt = Date.now() - ttlMs + 60 * 1000;
          throw error;
        })
        .finally(() => {
          inFlight = null;
        });
    }
    return inFlight;
  }

  async function get(...args) {
    if (hasValue && Date.now() - fetchedAt < ttlMs) return value;
    if (!hasValue && fetchedAt && Date.now() - fetchedAt < ttlMs) return value;

    const pending = refresh(...args);
    pending.catch(() => {});
    let timer;
    const timeout = new Promise((resolve) => {
      timer = setTimeout(() => resolve(undefined), timeoutMs);
      if (typeof timer.unref === "function") timer.unref();
    });
    try {
      const result = await Promise.race([pending.catch(() => undefined), timeout]);
      return result === undefined ? value : result;
    } finally {
      clearTimeout(timer);
    }
  }

  return {
    get,
    status: () => ({ has_value: hasValue, age_seconds: hasValue ? Math.round((Date.now() - fetchedAt) / 1000) : null, last_error: lastError }),
    reset: () => {
      value = fallback;
      fetchedAt = 0;
      hasValue = false;
      inFlight = null;
      lastError = null;
    }
  };
}

export async function fetchWithTimeout(url, options = {}, timeoutMs = 10000) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, { ...options, signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}
