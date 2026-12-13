export type RequestLocation = { city: string | null; country: string | null };

function decoded(value: string | null) {
  if (!value) return null;
  try {
    return decodeURIComponent(value).trim().slice(0, 100) || null;
  } catch {
    return null;
  }
}

export function requestLocation(headers?: Headers | null): RequestLocation {
  const country = headers?.get("x-vercel-ip-country")?.trim().toUpperCase();
  return {
    city: decoded(headers?.get("x-vercel-ip-city") ?? null),
    country: country && /^[A-Z]{2}$/.test(country) ? country : null,
  };
}
