import "server-only";

// Fail fast rather than boot a half-configured production process: a missing NODE_ENV, or a dev
// sign-in plugin left enabled on a public deployment, is an authentication bypass — not a warning.

function assertEnv(): void {
  const url = process.env.BETTER_AUTH_URL ?? "";
  const looksPublic = url.startsWith("https://");
  const problems: string[] = [];

  if (looksPublic && process.env.NODE_ENV !== "production") {
    problems.push('BETTER_AUTH_URL is https but NODE_ENV is not "production"');
  }
  // `next build` sets NODE_ENV=production locally too, so the https URL — not NODE_ENV — is the
  // signal of a real public deployment; a passwordless dev sign-in must never be enabled on one.
  if (process.env.ENABLE_DEV_LOGIN === "1" && looksPublic) {
    problems.push("ENABLE_DEV_LOGIN must never be set on a public (https) deployment");
  }
  if (process.env.NODE_ENV === "production") {
    for (const key of ["DATABASE_URL", "BETTER_AUTH_SECRET", "BETTER_AUTH_URL", "STORAGE_DIR", "SEAL_PRIVATE_KEY"]) {
      if (!process.env[key]) problems.push(`${key} is not set`);
    }
  }
  if (problems.length) throw new Error(`Refusing to start:\n- ${problems.join("\n- ")}`);
}

assertEnv();
