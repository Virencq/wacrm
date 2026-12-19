export function signedInRunLink(value: unknown): string | null {
  if (typeof value !== 'string' || value.length > 2048) return null;
  try {
    const link = new URL(value);
    if (
      (link.protocol !== 'https:' &&
        !['http://localhost:3005', 'http://127.0.0.1:3005'].includes(
          link.origin
        )) ||
      link.username ||
      link.password ||
      link.search ||
      link.hash ||
      !/^\/workflow\/\d+\/run\/\d+$/.test(link.pathname)
    )
      return null;
    return link.href;
  } catch {
    return null;
  }
}
