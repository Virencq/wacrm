/** Accept only Google Drive folders, never arbitrary links or executable URLs. */
export function catalogueFolderUrl(value: string): string | null {
  try {
    const url = new URL(value.trim());
    if (url.protocol !== 'https:' || url.hostname !== 'drive.google.com' || url.username || url.password || url.port) return null;
    if (!/^\/drive\/(?:u\/\d+\/)?folders\/[A-Za-z0-9_-]+\/?$/.test(url.pathname)) return null;
    return url.toString();
  } catch {
    return null;
  }
}
