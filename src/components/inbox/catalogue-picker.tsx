'use client';
import { useEffect, useState } from 'react';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import type { CatalogueFile, CatalogueMode } from '@/lib/sales/catalogue-drive';
import { toast } from 'sonner';

export function CataloguePicker({ conversationId, open, onOpenChange }: {conversationId:string;open:boolean;onOpenChange:(v:boolean)=>void}) {
  const [files,setFiles] = useState<CatalogueFile[]>([]);
  const [mode,setMode] = useState<CatalogueMode>('manual');
  const [query,setQuery] = useState('');
  const [suggested,setSuggested] = useState<string[]>([]);
  const [request,setRequest] = useState<string|null>(null);
  const [canSend,setCanSend] = useState(false);
  const [loading,setLoading] = useState(false);
  const [sending,setSending] = useState<string|null>(null);
  const [error,setError] = useState('');
  useEffect(()=>{
    if (!open) return;
    const controller = new AbortController();
    setFiles([]);setSuggested([]);setQuery('');setRequest(null);setCanSend(false);setLoading(true);setError('');
    fetch('/api/whatsapp/catalogue?conversation_id='+encodeURIComponent(conversationId), {signal:controller.signal})
      .then(async res=>{const data=await res.json();if(!res.ok)throw new Error(data.error||'Catalogue unavailable');return data;})
      .then(data=>{if(!controller.signal.aborted){setFiles(data.files);setMode(data.mode);setRequest(data.request);setCanSend(data.open);}})
      .catch(()=>{if(!controller.signal.aborted)setError('Catalogue unavailable. Ask the owner to check Drive setup.');})
      .finally(()=>{if(!controller.signal.aborted)setLoading(false);});
    return ()=>controller.abort();
  },[open,conversationId]);
  async function suggest(){
    setLoading(true);
    try {
      const res=await fetch('/api/whatsapp/catalogue?conversation_id='+encodeURIComponent(conversationId)+'&suggest=1');
      if(!res.ok)throw new Error();
      const data=await res.json();setFiles(data.files);setSuggested(data.suggestions);setCanSend(data.open);
      if(!data.suggestions.length)toast.info('No confident catalogue match. Select manually.');
    }catch{toast.error('Could not suggest files');}finally{setLoading(false);}
  }
  async function send(file: CatalogueFile) {
    setSending(file.id);
    try {
      const res=await fetch('/api/whatsapp/catalogue',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({conversation_id:conversationId,file_ids:[file.id],version:file.version})});
      const data=await res.json();
      if(!res.ok)throw new Error(data.error||'Send unavailable');
      toast.success(data.status==='duplicate'?'Already sent or awaiting delivery review':'Catalogue sent');
    }catch(err){toast.error(err instanceof Error?err.message:'Catalogue send failed');}finally{setSending(null);}
  }
  const visible=files.filter(file=>file.path.toLowerCase().includes(query.toLowerCase())).sort((a,b)=>Number(suggested.includes(b.id))-Number(suggested.includes(a.id)));
  return <Dialog open={open} onOpenChange={v=>{if(!sending)onOpenChange(v);}}>
    <DialogContent className="max-w-lg">
      <DialogHeader><DialogTitle>Catalogue &amp; images</DialogTitle></DialogHeader>
      {request && <p className="text-xs text-muted-foreground">Call request: {request}</p>}
      {!canSend&&!loading&&<p className="text-sm text-muted-foreground">A customer WhatsApp message within 24 hours is required before sending files.</p>}
      <div className="flex gap-2">
        <input className="min-w-0 flex-1 rounded-md border bg-background px-3 py-2 text-sm" placeholder="Search products and files" value={query} onChange={e=>setQuery(e.target.value)} />
        {mode!=='manual'&&<Button variant="outline" disabled={loading||!!sending} onClick={()=>void suggest()}>AI suggest</Button>}
      </div>
      {loading?<p role="status">Loading catalogue…</p>:error?<p role="alert">{error}</p>:!visible.length?<p className="text-sm text-muted-foreground">No matching files.</p>:
        <div className="max-h-80 space-y-2 overflow-y-auto">{visible.map(file=><div className="flex items-center gap-2 rounded-md border p-2" key={file.id}>
          <div className="min-w-0 flex-1"><p className="break-all text-sm font-medium">{file.path}</p><p className="text-xs text-muted-foreground">{file.kind} · {(file.size/1048576).toFixed(1)} MB {suggested.includes(file.id)&&'· AI suggested'}</p></div>
          <a className="text-xs underline" href={'/api/whatsapp/catalogue?conversation_id='+encodeURIComponent(conversationId)+'&preview='+encodeURIComponent(file.id)+'&version='+encodeURIComponent(file.version)} target="_blank" rel="noopener noreferrer">Preview</a>
          <Button size="sm" disabled={!canSend||!!sending} onClick={()=>void send(file)}>{sending===file.id?'Sending…':'Send'}</Button>
        </div>)}</div>}
    </DialogContent>
  </Dialog>;
}
