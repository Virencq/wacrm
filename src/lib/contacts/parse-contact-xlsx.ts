import type { CustomerCapture } from '../customers/customer-capture';

export const CONTACT_IMPORT_HEADERS = ['Mobile No','First Name','Last Name','Customer Name','Customer Type','Customer Group','Designation','Email ID','Phone','Address Line 1','Address Line 2','City','State','PIN Code','Country','Territory','GSTIN','Website','Lead Source','Notes'] as const;

export interface ParsedContactRow {
  customerCapture?: CustomerCapture;
  leadSource?: string;
  notes?: string;
  phone: string;
  name?: string;
  email?: string;
  company?: string;
  tagNames: string[];
}
export interface ParseContactXlsxResult {
  rows: ParsedContactRow[];
  hasPhoneColumn: boolean;
  hasTagsColumn: boolean;
  hasCompanyColumn: boolean;
}
function parseTagCell(value: string | undefined): string[] {
  if (!value?.trim()) return [];
  const seen = new Set<string>();
  return value.split(/[,;]/).map((part) => part.trim()).filter((name) => {
    const key = name.toLowerCase();
    if (!name || seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}
export function parseContactRows(matrix: string[][]): ParseContactXlsxResult {
  const headers = (matrix[0] ?? []).map(h => h.trim().toLowerCase().replace(/[ _-]+/g, ''));
  const index = (...names: string[]) => names.map(n => headers.indexOf(n)).find(i => i >= 0) ?? -1;
  const phoneIdx = index('mobileno','mobile','phone');
  const companyIdx = index('customername','company');
  const tagsIdx = index('tags');
  const flags = { hasPhoneColumn: phoneIdx >= 0, hasTagsColumn: tagsIdx >= 0, hasCompanyColumn: companyIdx >= 0 };
  if (phoneIdx < 0) return { rows: [], ...flags };
  const rows = matrix.slice(1).filter(row => row.some(cell => cell?.trim())).map(values => {
    const get = (...names: string[]) => values[index(...names)]?.trim() || undefined;
    const first = get('firstname'), last = get('lastname');
    const name = get('name') || [first,last].filter(Boolean).join(' ') || undefined;
    const company = get('customername','company'), email = get('emailid','email');
    const group = (pairs: Record<string,string | undefined>) => Object.fromEntries(Object.entries(pairs).filter((entry): entry is [string,string] => !!entry[1]));
    const customerCapture = {
      customer: group({customer_name:company,customer_type:get('customertype'),customer_group:get('customergroup'),territory:get('territory'),gstin:get('gstin'),website:get('website')}),
      contact: group({full_name:name,first_name:first,last_name:last,designation:get('designation'),email_id:email}),
      address: group({address_line1:get('addressline1'),address_line2:get('addressline2'),city:get('city'),state:get('state'),pincode:get('pincode'),country:get('country'),gstin:get('gstin'),phone:phoneIdx !== index('phone') ? get('phone') : undefined}),
    };
    return {phone:values[phoneIdx]?.trim() ?? '',name,email,company,tagNames:parseTagCell(get('tags')),customerCapture,leadSource:get('leadsource'),notes:get('notes')};
  });
  return {rows,...flags};
}

const MAX_FILE_BYTES = 20 * 1024 * 1024;
const MAX_EXPANDED_BYTES = 30 * 1024 * 1024;
const MAX_ROWS = 20000;

interface ZipEntry {
  method: number;
  compressedSize: number;
  uncompressedSize: number;
  localOffset: number;
}

function readZipDirectory(bytes: Uint8Array): Map<string, ZipEntry> {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const min = Math.max(0, bytes.length - 65557);
  let eocd = -1;
  for (let i = bytes.length - 22; i >= min; i--) {
    if (view.getUint32(i, true) === 0x06054b50) { eocd = i; break; }
  }
  if (eocd < 0) throw new Error('This XLSX file is not a valid ZIP workbook.');
  const count = view.getUint16(eocd + 10, true);
  const directoryOffset = view.getUint32(eocd + 16, true);
  if (count > 10000 || directoryOffset >= bytes.length) {
    throw new Error('The XLSX workbook directory is invalid or too large.');
  }

  const decoder = new TextDecoder();
  const entries = new Map<string, ZipEntry>();
  let offset = directoryOffset;
  for (let i = 0; i < count; i++) {
    if (view.getUint32(offset, true) !== 0x02014b50) throw new Error('The XLSX workbook directory is damaged.');
    const method = view.getUint16(offset + 10, true);
    const compressedSize = view.getUint32(offset + 20, true);
    const uncompressedSize = view.getUint32(offset + 24, true);
    const nameLength = view.getUint16(offset + 28, true);
    const extraLength = view.getUint16(offset + 30, true);
    const commentLength = view.getUint16(offset + 32, true);
    const localOffset = view.getUint32(offset + 42, true);
    const name = decoder.decode(bytes.subarray(offset + 46, offset + 46 + nameLength));
    if (name && !name.endsWith('/')) entries.set(name, { method, compressedSize, uncompressedSize, localOffset });
    offset += 46 + nameLength + extraLength + commentLength;
    if (offset > bytes.length) throw new Error('The XLSX workbook directory is truncated.');
  }
  return entries;
}

async function readZipEntry(bytes: Uint8Array, entry: ZipEntry): Promise<Uint8Array> {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const offset = entry.localOffset;
  if (view.getUint32(offset, true) !== 0x04034b50) throw new Error('The XLSX workbook contains a damaged file entry.');
  const nameLength = view.getUint16(offset + 26, true);
  const extraLength = view.getUint16(offset + 28, true);
  const start = offset + 30 + nameLength + extraLength;
  const end = start + entry.compressedSize;
  if (end > bytes.length || entry.uncompressedSize > MAX_EXPANDED_BYTES) throw new Error('The XLSX workbook contains an oversized entry.');
  const compressed = bytes.slice(start, end);
  if (entry.method === 0) return compressed;
  if (entry.method !== 8) throw new Error('This XLSX compression format is not supported.');
  if (typeof DecompressionStream === 'undefined') {
    throw new Error('Your browser does not support XLSX decompression. Update to a modern browser and try again.');
  }
  try {
    const stream = new Blob([compressed.buffer.slice(compressed.byteOffset, compressed.byteOffset + compressed.byteLength) as ArrayBuffer]).stream().pipeThrough(new DecompressionStream('deflate-raw' as CompressionFormat));
    const expanded = new Uint8Array(await new Response(stream).arrayBuffer());
    if (expanded.byteLength !== entry.uncompressedSize || expanded.byteLength > MAX_EXPANDED_BYTES) throw new Error('XLSX entry size check failed.');
    return expanded;
  } catch (error) {
    if (error instanceof Error && error.message.includes('size')) throw error;
    throw new Error('Could not decompress this XLSX workbook. Try saving it again from Excel.');
  }
}

function parseXml(bytes: Uint8Array): Document {
  const parsed = new DOMParser().parseFromString(new TextDecoder().decode(bytes), 'application/xml');
  if (parsed.querySelector('parsererror')) throw new Error('The XLSX workbook contains invalid XML.');
  return parsed;
}

function resolveWorksheetPath(target: string): string {
  const path = target.startsWith('/') ? target.slice(1) : 'xl/' + target;
  const parts: string[] = [];
  for (const part of path.split('/')) {
    if (part === '..') parts.pop();
    else if (part && part !== '.') parts.push(part);
  }
  return parts.join('/');
}

function columnIndex(reference: string): number {
  const letters = reference.replace(/[0-9]/g, '').toUpperCase();
  let value = 0;
  for (const char of letters) value = value * 26 + char.charCodeAt(0) - 64;
  return value - 1;
}

/** Reads the first worksheet of a standard .xlsx workbook in the browser. */
export async function parseContactXlsx(file: File): Promise<ParseContactXlsxResult> {
  if (file.size > MAX_FILE_BYTES) throw new Error('XLSX file exceeds the 20 MB import limit.');
  const bytes = new Uint8Array(await file.arrayBuffer());
  const entries = readZipDirectory(bytes);
  const get = async (path: string): Promise<Uint8Array> => {
    const entry = entries.get(path);
    if (!entry) throw new Error('The XLSX workbook is missing ' + path + '.');
    return readZipEntry(bytes, entry);
  };

  const workbook = parseXml(await get('xl/workbook.xml'));
  const firstSheet = workbook.getElementsByTagName('sheet')[0];
  if (!firstSheet) throw new Error('The XLSX workbook has no worksheets.');
  const relationshipId = firstSheet.getAttribute('r:id') ??
    firstSheet.getAttributeNS('http://schemas.openxmlformats.org/officeDocument/2006/relationships', 'id');
  if (!relationshipId) throw new Error('Could not locate the first worksheet in this workbook.');

  const relationships = parseXml(await get('xl/_rels/workbook.xml.rels'));
  const relation = Array.from(relationships.getElementsByTagName('Relationship')).find((item) => item.getAttribute('Id') === relationshipId);
  const target = relation?.getAttribute('Target');
  if (!target) throw new Error('The first worksheet relationship is missing.');
  const sheet = parseXml(await get(resolveWorksheetPath(target)));

  let sharedStrings: string[] = [];
  if (entries.has('xl/sharedStrings.xml')) {
    const shared = parseXml(await get('xl/sharedStrings.xml'));
    sharedStrings = Array.from(shared.getElementsByTagName('si')).map((item) =>
      Array.from(item.getElementsByTagName('t')).map((node) => node.textContent ?? '').join('')
    );
  }

  const sheetData = sheet.getElementsByTagName('sheetData')[0];
  const rows = Array.from(sheetData?.getElementsByTagName('row') ?? []);
  if (rows.length > MAX_ROWS + 1) throw new Error('This workbook exceeds the 20,000 row import limit.');
  const matrix: string[][] = [];
  for (const row of rows) {
    const values: string[] = [];
    for (const cell of Array.from(row.getElementsByTagName('c'))) {
      const index = columnIndex(cell.getAttribute('r') ?? '');
      if (index < 0 || index > 255) continue;
      const type = cell.getAttribute('t');
      const value = cell.getElementsByTagName('v')[0]?.textContent ?? '';
      let text = value;
      if (type === 's') text = sharedStrings[Number(value)] ?? '';
      else if (type === 'inlineStr') text = Array.from(cell.getElementsByTagName('t')).map((node) => node.textContent ?? '').join('');
      else if (type === 'b') text = value === '1' ? 'TRUE' : 'FALSE';
      values[index] = text;
    }
    matrix.push(values);
  }
  const headerIndex = matrix.findIndex((row) => row.some((cell) => cell?.trim()));
  if (headerIndex < 0) return parseContactRows([]);
  return parseContactRows(matrix.slice(headerIndex));
}
