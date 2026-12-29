'use client';

import { useEffect, useState } from 'react';
import { BookOpen } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { createClient } from '@/lib/supabase/client';
import { catalogueFolderUrl } from '@/lib/sales/catalogue-url';

/** Each workspace manages its own Drive folder; Drive controls file access. */
export function Catalogue({ accountId, owner = false }: { accountId: string; owner?: boolean }) {
  const [mode, setMode] = useState('manual');
  const [url, setUrl] = useState<string | null>(null);
  const [input, setInput] = useState('');
  const [loading, setLoading] = useState(true);
  const [failed, setFailed] = useState(false);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    let active = true;
    setLoading(true);
    setFailed(false);
    setUrl(null);
    setInput('');
    void (async () => {
      const { data, error } = await createClient().from('sales_catalogue_settings')
        .select('folder_url,mode').eq('account_id', accountId).maybeSingle();
      if (!active) return;
      if (error) setFailed(true);
      else {
        const safe = data?.folder_url ? catalogueFolderUrl(data.folder_url) : null;
        setUrl(safe);
        setMode(data?.mode ?? 'manual');
        setInput(safe ?? '');
      }
      setLoading(false);
    })().catch(() => { if (active) { setFailed(true); setLoading(false); } });
    return () => { active = false; };
  }, [accountId]);

  async function save() {
    const trimmed = input.trim();
    const safe = trimmed ? catalogueFolderUrl(trimmed) : null;
    if (trimmed && !safe) { toast.error('Enter a Google Drive folder link.'); return; }
    setSaving(true);
    try {
      const { error } = await createClient().from('sales_catalogue_settings').upsert({ account_id: accountId, folder_url: safe, mode });
      if (error) throw error;
      setUrl(safe);
      setInput(safe ?? '');
      toast.success(safe ? 'Catalogue folder saved' : 'Catalogue folder removed');
    } catch {
      toast.error('Could not save the catalogue folder. Please try again.');
    } finally { setSaving(false); }
  }

  if (loading) return <p className="text-sm text-muted-foreground" role="status">Loading catalogue…</p>;
  if (failed) return <p className="text-sm text-muted-foreground" role="status">Catalogue unavailable. Ask the owner to check setup.</p>;
  return (
    <div className="flex flex-wrap items-center gap-2">
      {url ? <a href={url} target="_blank" rel="noopener noreferrer" className="inline-flex h-9 items-center gap-2 rounded-md border bg-background px-3 text-sm font-medium hover:bg-muted"><BookOpen className="size-4" /> Catalogue &amp; images</a>
        : <span className="text-sm text-muted-foreground">Catalogue folder not set up yet.</span>}
      {owner && <details className="relative">
        <summary className="cursor-pointer text-sm text-primary underline">{url ? 'Change folder' : 'Set up catalogue'}</summary>
        <div className="mt-2 grid max-w-xl gap-2 rounded-lg border bg-card p-3">
          <label htmlFor="catalogue-folder" className="text-sm font-medium">Google Drive folder link</label>
          <p className="text-xs text-muted-foreground">Use a folder containing only customer-shareable files. The server Drive API key requires a link-accessible folder. Leave blank to remove the link.</p>
          <input id="catalogue-folder" type="url" value={input} onChange={event => setInput(event.target.value)} placeholder="https://drive.google.com/drive/folders/…" className="w-full rounded-md border bg-background px-3 py-2 text-sm" />
          <label htmlFor="catalogue-mode" className="text-sm font-medium">Attachment mode</label>
          <select id="catalogue-mode" value={mode} onChange={e => setMode(e.target.value)} className="rounded-md border bg-background p-2 text-sm">
            <option value="manual">Manual</option><option value="assisted">AI assisted (agent approves)</option><option value="automatic">Automatic (explicit customer requests)</option>
          </select>
          <Button size="sm" onClick={() => void save()} disabled={saving}>{saving ? 'Saving…' : 'Save folder'}</Button>
        </div>
      </details>}
    </div>
  );
}

