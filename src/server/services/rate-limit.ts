import "server-only";

// Fixed-window limiter for server actions that call Better Auth directly (direct `auth.api`
// calls bypass Better Auth's HTTP rate limiter). In-memory: suitable for the single-instance
// local deployment; replace with a shared store before running several instances.

const buckets = new Map<string, { count: number; resetAt: number }>();
// Public keys are client IPs, so the map must not grow without bound in a long-lived process.
const MAX_KEYS = 50_000;

function sweep(now: number): void {
  for (const [key, bucket] of buckets) if (bucket.resetAt <= now) buckets.delete(key);
}

export function rateLimit(key: string, max: number, windowMs: number): boolean {
  const now = Date.now();
  const bucket = buckets.get(key);
  if (!bucket || bucket.resetAt <= now) {
    if (buckets.size >= MAX_KEYS) {
      sweep(now);
      // Still full: every window is live, i.e. a genuine flood. Dropping all of them restarts the
      // windows (the same effect as a process restart) and beats refusing every new caller.
      if (buckets.size >= MAX_KEYS) buckets.clear();
    }
    buckets.set(key, { count: 1, resetAt: now + windowMs });
    return true;
  }
  bucket.count += 1;
  return bucket.count <= max;
}
