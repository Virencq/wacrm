import { describe, expect, it } from 'vitest';
import { catalogueFolderUrl } from './catalogue-url';

describe('catalogue folder link', () => {
  it('accepts Google Drive folder links including account and sharing parameters', () => {
    expect(catalogueFolderUrl('https://drive.google.com/drive/folders/abc_123?usp=sharing')).toBe('https://drive.google.com/drive/folders/abc_123?usp=sharing');
    expect(catalogueFolderUrl('https://drive.google.com/drive/u/0/folders/abc-123')).toBeTruthy();
  });
  it.each(['javascript:alert(1)', 'https://drive.google.com.evil.example/drive/folders/id', 'https://drive.google.com/file/d/id/view', 'https://user@drive.google.com/drive/folders/id', 'http://drive.google.com/drive/folders/id'])('rejects unsafe or non-folder URL %s', value => {
    expect(catalogueFolderUrl(value)).toBeNull();
  });
});
