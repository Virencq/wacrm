import { catalogueFolderUrl } from './catalogue-url';

export type CatalogueFile = { id: string; name: string; mimeType: string; size: number; version: string; path: string; kind: 'image' | 'document' | 'video' };
export type CatalogueMode = 'manual' | 'assisted' | 'automatic';
const ID = /^[A-Za-z0-9_-]{1,200}$/;
const MIME: Record<string, CatalogueFile['kind']> = {
  'application/pdf': 'document', 'image/jpeg': 'image', 'image/png': 'image', 'video/mp4': 'video',
};
const LIMIT = 16 * 1024 * 1024;
export function catalogueKind(mime: string, size: number) {
  const kind = Object.hasOwn(MIME, mime) ? MIME[mime] : null;
  return kind && Number.isSafeInteger(size) && size > 0 && size <= (kind === 'image' ? 5 * 1024 * 1024 : LIMIT) ? kind : null;
}
function rootId(value: string) {
  const safe = catalogueFolderUrl(value);
  if (!safe) throw new Error('Invalid catalogue folder');
  const id = new URL(safe).pathname.split('/').filter(Boolean).pop()!;
  if (!ID.test(id)) throw new Error('Invalid catalogue folder');
  return id;
}
function driveUrl(path: string) {
  return new URL('https://www.googleapis.com/drive/v3/' + path);
}
async function driveFetch(url: URL) {
  // Public, owner-selected catalogue folders only. Never follow a redirect
  // or accept a caller-supplied download URL (including Drive shortcuts).
  const key = process.env.GOOGLE_DRIVE_CATALOGUE_API_KEY;
  if (!key) throw new Error('Catalogue Drive API key not configured');
  const res = await fetch(url, { headers: {'X-Goog-Api-Key': key}, redirect: 'error', cache: 'no-store', signal: AbortSignal.timeout(10000) });
  if (!res.ok) throw new Error('Drive catalogue unavailable; check folder sharing and API key');
  return res;
}
/** Fresh bounded index; folders are traversed, shortcuts are not. */
export async function listCatalogue(folder: string): Promise<CatalogueFile[]> {
  const pending = [{ id: rootId(folder), path: '' }];
  const visited = new Set<string>();
  const files: CatalogueFile[] = [];
  let pages = 0;
  while (pending.length) {
    const current = pending.shift()!;
    if (visited.has(current.id)) continue;
    if (visited.size >= 40) throw new Error('Catalogue has too many folders');
    visited.add(current.id);
    let token: string | undefined;
    do {
      if (++pages > 50) throw new Error('Catalogue has too many files');
      const url = driveUrl('files');
      url.searchParams.set('q', "'" + current.id + "' in parents and trashed = false");
      url.searchParams.set('fields', 'nextPageToken,files(id,name,mimeType,size,modifiedTime,md5Checksum)');
      url.searchParams.set('pageSize', '100');
      if (token) url.searchParams.set('pageToken', token);
      const result = await (await driveFetch(url)).json();
      if (!Array.isArray(result.files)) throw new Error('Invalid Drive index');
      for (const file of result.files) {
        if (typeof file.id !== 'string' || !ID.test(file.id) || typeof file.name !== 'string') continue;
        const name = file.name.slice(0, 200);
        const path = current.path ? current.path + '/' + name : name;
        if (file.mimeType === 'application/vnd.google-apps.folder') {
          pending.push({ id: file.id, path });
          continue;
        }
        const size = Number(file.size);
        const kind = catalogueKind(file.mimeType, size);
        if (kind && typeof file.modifiedTime === 'string') files.push({
          id: file.id, name, path, mimeType: file.mimeType, size, kind,
          version: String(file.md5Checksum || file.modifiedTime).slice(0, 100),
        });
      }
      token = typeof result.nextPageToken === 'string' ? result.nextPageToken : undefined;
    } while (token);
  }
  return files.sort((a, b) => a.path.localeCompare(b.path));
}
export async function downloadCatalogue(file: CatalogueFile): Promise<Uint8Array> {
  if (!ID.test(file.id) || !catalogueKind(file.mimeType, file.size)) throw new Error('Invalid catalogue file');
  const url = driveUrl('files/' + file.id);
  url.searchParams.set('alt', 'media');
  const res = await driveFetch(url);
  if (!res.body || res.headers.get('content-type')?.split(';')[0] !== file.mimeType) throw new Error('Unexpected Drive media type');
  const reader = res.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > file.size) throw new Error('Drive file changed; refresh catalogue');
      chunks.push(value);
    }
  } finally { await reader.cancel().catch(() => undefined); }
  if (total !== file.size) throw new Error('Drive file changed; refresh catalogue');
  const out = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) { out.set(chunk, offset); offset += chunk.length; }
  return out;
}
