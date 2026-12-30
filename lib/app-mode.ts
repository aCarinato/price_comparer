// Next inlines this value in both the server render and the hydrated client.
export const pilotMode = process.env.NEXT_PUBLIC_APP_MODE === "pilot";

export function isVercel(env: NodeJS.ProcessEnv = process.env) {
  return Boolean(env.VERCEL || env.VERCEL_ENV || env.VERCEL_URL || env.VERCEL_REGION ||
    env.VERCEL_TARGET_ENV || env.VERCEL_DEPLOYMENT_ID || env.NEXT_PUBLIC_VERCEL_ENV);
}

export function validateAppMode(env: NodeJS.ProcessEnv = process.env) {
  const mode = env.NEXT_PUBLIC_APP_MODE;
  if (mode !== "pilot" && (mode !== undefined || isVercel(env))) {
    throw new Error("Set NEXT_PUBLIC_APP_MODE=pilot for a hosted build. Leave it unset only for local development.");
  }
}
