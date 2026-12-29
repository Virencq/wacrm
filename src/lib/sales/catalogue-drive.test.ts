import { afterEach, describe, expect, it, vi } from 'vitest';
import { downloadCatalogue, listCatalogue } from './catalogue-drive';

afterEach(()=>{vi.unstubAllGlobals();vi.unstubAllEnvs();});
describe('Drive catalogue',()=>{
  it('lists nested supported files, ignores shortcuts, and retrieves actual bytes',async()=>{
    vi.stubEnv('GOOGLE_DRIVE_CATALOGUE_API_KEY','mock');
    const mock = vi.fn(async (url: URL, options: RequestInit)=>{
      expect(url.hostname).toBe('www.googleapis.com');
      expect(options.redirect).toBe('error');
      expect(options.headers).toEqual({'X-Goog-Api-Key':'mock'});
      if (url.searchParams.get('alt')) return new Response(Uint8Array.of(1,2,3), {headers:{'content-type':'application/pdf'}});
      if (url.searchParams.get('q')?.includes("'root'")) return Response.json({files:[
        {id:'sub',name:'Tables',mimeType:'application/vnd.google-apps.folder'},
        {id:'shortcut',name:'Shortcut',mimeType:'application/vnd.google-apps.shortcut'},
      ]});
      return Response.json({files:[{id:'pdf1',name:'Electric OT Table.pdf',mimeType:'application/pdf',size:'3',modifiedTime:'v1'}]});
    });
    vi.stubGlobal('fetch',mock);
    const files=await listCatalogue('https://drive.google.com/drive/folders/root');
    expect(files).toHaveLength(1);
    expect(files[0].path).toBe('Tables/Electric OT Table.pdf');
    expect(await downloadCatalogue(files[0])).toEqual(Uint8Array.of(1,2,3));
    expect(mock).toHaveBeenCalledTimes(3);
    await expect(listCatalogue('https://evil.test/drive/folders/root')).rejects.toThrow('Invalid catalogue folder');
  });
  it('fails closed if key missing',async()=>{
    vi.stubEnv('GOOGLE_DRIVE_CATALOGUE_API_KEY','');
    await expect(listCatalogue('https://drive.google.com/drive/folders/root')).rejects.toThrow('API key not configured');
  });
});
