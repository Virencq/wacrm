import { describe, it, expect } from 'vitest';
import { asksForCatalogue, automaticMatch, validateSelection } from './catalogue-match';
import { catalogueKind } from './catalogue-drive';
import type { CatalogueFile } from './catalogue-drive';

const file: CatalogueFile = {id:'f1',name:'Electric OT Table.pdf',path:'Tables/Electric OT Table.pdf',mimeType:'application/pdf',size:100,version:'v1',kind:'document'};
describe('catalogue safeguards',()=>{
  it('requires explicit demand and rejects negation',()=>{
    expect(asksForCatalogue('Please share the Electric OT Table catalogue')).toBe(true);
    expect(asksForCatalogue('What is the price of an Electric OT Table?')).toBe(false);
    expect(asksForCatalogue("Please don't send photos")).toBe(false);
    expect(asksForCatalogue('फोटो भेज दीजिए')).toBe(true);
  });
  it('only accepts indexed IDs and bounded JSON',()=>{
    expect(validateSelection('["f1"]',[file])).toEqual([file]);
    expect(validateSelection('["f2"]',[file])).toEqual([]);
    expect(validateSelection('["f1","f1","f1","f1"]',[file])).toEqual([]);
  });
  it('requires concrete matching product terms for automatic delivery',()=>{
    expect(automaticMatch('Send Electric OT Table catalogue',file)).toBe(true);
    expect(automaticMatch('Send Hydraulic OT Table catalogue',file)).toBe(false);
    expect(automaticMatch('Send catalogue',file)).toBe(false);
  });
  it('enforces file types and size limits',()=>{
    expect(catalogueKind('application/pdf',100)).toBe('document');
    expect(catalogueKind('image/jpeg',6*1024*1024)).toBeNull();
    expect(catalogueKind('application/zip',100)).toBeNull();
    expect(catalogueKind('constructor',100)).toBeNull();
  });
});
