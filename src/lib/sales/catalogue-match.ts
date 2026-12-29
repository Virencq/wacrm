import type { CatalogueFile } from './catalogue-drive';

/** Only explicit customer requests trigger suggestions; an enquiry alone doesn't. */
export function asksForCatalogue(text: string): boolean {
  if (/\b(?:do not|don't|dont|never|no need|stop|unsubscribe)\b|मत भेज|nahi bhej/i.test(text)) return false;
  return /(?:catalog(?:ue)?|brochure|photos?|pictures?|images?|कैटलॉग|फोटो|ब्रोशर)/i.test(text)
    && /(?:\b(?:send|share|need|want|please|provide|show)\b|भेज|चाहिए|bhej|chahiye)/i.test(text);
}
export function validateSelection(raw: string, files: CatalogueFile[]): CatalogueFile[] {
  try {
    const ids: unknown = JSON.parse(raw);
    if (!Array.isArray(ids) || !ids.length || ids.length > 3 || ids.some(id => typeof id !== 'string')) return [];
    const matches = [...new Set(ids)].map(id => files.find(file => file.id === id));
    return matches.every(Boolean) ? matches as CatalogueFile[] : [];
  } catch { return []; }
}

/** Automation errs on the side of approval: require the product words in
 * the filename/path to be present in the request, not just the LLM's ID. */
export function automaticMatch(text: string, file: CatalogueFile): boolean {
  const words = (s: string) => s.toLowerCase().replace(/\.(pdf|png|jpg|jpeg|mp4)$/i,'').match(/[a-z0-9]+/g) ?? [];
  const generic = new Set(['catalogue','catalog','brochure','images','image','photos','photo','picture','pictures','video','pdf','jpg','jpeg','png','mp4','product','products','new','final','the','and','for','of','v1','v2']);
  const request = new Set(words(text));
  const wantsImages = /\b(?:photos?|pictures?|images?)\b|फोटो/i.test(text);
  const wantsDocument = /\b(?:catalog(?:ue)?|brochure|pdf)\b|कैटलॉग|ब्रोशर/i.test(text);
  if (file.kind === 'image' && !wantsImages || file.kind === 'document' && !wantsDocument || file.kind === 'video') return false;
  const relevant = words(file.name).filter(w=> !generic.has(w));
  // Generic filename inside a product subfolder is acceptable only if the
  // folder itself has concrete matching words.
  const terms = relevant.length ? relevant : words(file.path).filter(w=>!generic.has(w));
  return terms.length >= 2 && terms.every(w=>request.has(w));
}
