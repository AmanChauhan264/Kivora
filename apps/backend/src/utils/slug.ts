/**
 * Converts text into a URL-safe lowercase slug.
 */
export function slugify(input: string): string {
  const base = input
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
  return base.length > 0 ? base.slice(0, 80) : 'item';
}

/**
 * Generates a unique slug using a caller-supplied existence check.
 */
export async function generateUniqueSlug(
  baseText: string,
  exists: (candidate: string) => Promise<boolean>
): Promise<string> {
  const base = slugify(baseText);
  let candidate = base;
  let suffix = 1;
  while (await exists(candidate)) {
    candidate = `${base}-${suffix}`;
    suffix += 1;
  }
  return candidate;
}
