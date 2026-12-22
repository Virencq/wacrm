'use client';

import { useCallback, useEffect, useState } from 'react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { createClient } from '@/lib/supabase/client';
import { customerFields, commercialFields, personFields, addressFields, type CustomerCapture } from '@/lib/customers/customer-capture';

type Fields = Record<string, unknown>;
type Master = {
  customer: { id: string; erpnext_customer_id: string | null; customer_name: string | null; fields: Fields; synced_at: string | null } | null;
  person: { erpnext_contact_id: string | null; fields: Fields } | null;
  addresses: { id: string; erpnext_address_id: string | null; source_contact_id: string | null; fields: Fields; synced_at: string | null }[];
  synced_at: string | null;
};
type Match = { name: string; customer_name: string };
type MergeMatch = { id: string; customer_name: string | null; erpnext_customer_id: string | null; locations: string[] };

const customerLabels = {
  customer_type: 'Customer type', customer_group: 'Customer group', territory: 'Territory',
  website: 'Website', industry: 'Industry', market_segment: 'Market segment',
  gstin: 'GSTIN', gst_category: 'GST category', pan: 'PAN', tax_id: 'Tax ID',
  tax_category: 'Tax category', default_currency: 'Billing currency',
  default_price_list: 'Price list', payment_terms: 'Payment terms',
  customer_primary_contact: 'Primary contact', customer_primary_address: 'Primary address',
};
const personLabels = {
  full_name: 'Contact name', salutation: 'Salutation', first_name: 'First name', middle_name: 'Middle name',
  last_name: 'Last name', designation: 'Designation', department: 'Department',
  mobile_no: 'Mobile number', phone: 'Phone', email_id: 'Email',
};
const addressLabels = {
  address_title: 'Address title', address_type: 'Address type',
  address_line1: 'Address line 1', address_line2: 'Address line 2',
  city: 'City', county: 'County', state: 'State', pincode: 'Postal code',
  country: 'Country', gstin: 'GSTIN', gst_category: 'GST category', tax_category: 'Tax category',
};
function FieldList({ fields, labels }: { fields: Fields; labels: Record<string, string> }) {
  const entries = Object.entries(labels).filter(([key]) => {
    const value = fields[key];
    return value != null && value !== '';
  });
  if (!entries.length) return <p className="text-xs text-muted-foreground">No additional fields supplied by ERPNext.</p>;
  return <dl className="grid grid-cols-2 gap-x-3 gap-y-2 text-xs">
    {entries.map(([key, label]) => <div key={key} className="min-w-0">
      <dt className="text-muted-foreground">{label}</dt>
      <dd className="break-words font-medium">{String(fields[key])}</dd>
    </div>)}
  </dl>;
}
async function responseData<T>(response: Response): Promise<T> {
  const data = await response.json();
  if (!response.ok) throw new Error(data.error || 'Customer master request failed.');
  return data as T;
}

export function CustomerMasterPanel({ contactId }: { contactId: string }) {
  const [master, setMaster] = useState<Master | null>(null);
  const [customer, setCustomer] = useState('');
  const [person, setPerson] = useState('');
  const [addresses, setAddresses] = useState('');
  const [search, setSearch] = useState('');
  const [matches, setMatches] = useState<Match[]>([]);
  const [searched, setSearched] = useState(false);
  const [busy, setBusy] = useState(true);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');
  const [editing, setEditing] = useState(false);
  const [draftFields,setDraftFields]=useState<CustomerCapture>({customer:{},contact:{},address:{}});
  const [mergeSearch,setMergeSearch]=useState('');
  const [mergeMatches,setMergeMatches]=useState<MergeMatch[]>([]);
  const [mergeSearched,setMergeSearched]=useState(false);

  const display = useCallback((data: Master) => {
    setMaster(data);
    setCustomer(data.customer?.erpnext_customer_id ?? '');
    setPerson(data.person?.erpnext_contact_id ?? '');
    setAddresses(data.addresses.map((a) => a.erpnext_address_id).filter(Boolean).join('\n'));
    const group=(fields:Fields|undefined,keys:readonly string[])=>Object.fromEntries(keys
      .filter(k=>typeof fields?.[k]==='string').map(k=>[k,String(fields?.[k])]));
    setDraftFields({
      customer:group(data.customer?.fields,[...customerFields,...commercialFields]),
      contact:group(data.person?.fields,personFields),
      address:group(data.addresses.find(a=>a.source_contact_id===contactId)?.fields,addressFields),
    });
  }, [contactId]);
  useEffect(() => {
    let active = true;
    const abort = new AbortController();
    const url = '/api/customer-master?' + new URLSearchParams({ contact: contactId });
    async function load() {
      try {
        const data = await responseData<Master>(await fetch(url, { cache: 'no-store', signal: abort.signal }));
        if (!active) return;
        display(data);
        // Only previously owner-approved links are automatically refreshed.
        if (data.customer?.erpnext_customer_id && data.synced_at && Date.now() - Date.parse(data.synced_at) > 86400000) {
          try {
            const refreshed = await responseData<Master>(await fetch('/api/customer-master', {
              method: 'POST', headers: { 'Content-Type': 'application/json' }, signal: abort.signal,
              body: JSON.stringify({ action: 'refresh', contact: contactId, expected: data.customer.erpnext_customer_id, expected_customer: data.customer.id }),
            }));
            if (active) display(refreshed);
          } catch {
            if (active) setError('Automatic refresh failed; the last saved snapshot is shown. Check ERPNext and retry.');
          }
        }
      } catch (e) {
        if (active) setError(e instanceof Error ? e.message : 'Customer master unavailable.');
      } finally { if (active) setBusy(false); }
    }
    void load();
    return () => { active = false; abort.abort(); };
  }, [contactId, display]);

  async function find() {
    setBusy(true); setError(''); setMatches([]); setSearched(false);
    try {
      const result = await responseData<{ matches: Match[] }>(await fetch(
        '/api/customer-master?' + new URLSearchParams({ contact: contactId, search }),
        { cache: 'no-store' },
      ));
      setMatches(result.matches); setSearched(true);
    } catch (e) { setError(e instanceof Error ? e.message : 'Search failed.'); }
    finally { setBusy(false); }
  }
  async function sync(action: 'link' | 'refresh' | 'draft' | 'merge', mergeTarget?: MergeMatch) {
    const expected = master?.customer?.erpnext_customer_id ?? null;
    if (action==='link' && master?.customer && !expected &&
      !window.confirm('Confirm this ERPNext customer matches the draft, including its location. All linked contacts will move to the verified customer.')) return;
    if (action==='merge' && (!mergeTarget || !window.confirm(
      'Merge the current draft into '+(mergeTarget.customer_name??'Unnamed customer')+' ('+
      (mergeTarget.locations.join('; ')||'location unknown')+')? All phone contacts and call histories remain separate. This is an owner-approved merge.'
    ))) return;
    if (action === 'link' && expected && customer.trim() !== expected &&
        !window.confirm('Replace this contact’s ERPNext customer link? Existing quotation history will not change.')) return;
    setBusy(true); setError(''); setMessage('');
    try {
      const updated = await responseData<Master>(await fetch('/api/customer-master', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action, contact: contactId, expected, expected_customer: master?.customer?.id ?? null,
          customer_capture: draftFields, target: mergeTarget?.id,
          customer: customer.trim(), person: person.trim() || null,
          addresses: addresses.split('\n').map((a) => a.trim()).filter(Boolean),
        }),
      }));
      display(updated); setEditing(false); setMergeMatches([]); setMergeSearched(false); setMessage(action==='draft'?'Customer draft saved.':action==='merge'?'Draft manually merged; phone contact history preserved.':'Customer synchronized from ERPNext.');
    } catch (e) { setError(e instanceof Error ? e.message : 'Synchronization failed.'); }
    finally { setBusy(false); }
  }
  async function findMerge() {
    setBusy(true); setError(''); setMergeSearched(false); setMergeMatches([]);
    try {
      const result=await responseData<{matches:MergeMatch[]}>(await fetch('/api/customer-master?'+
        new URLSearchParams({contact:contactId,merge_search:mergeSearch}),{cache:'no-store'}));
      setMergeMatches(result.matches);setMergeSearched(true);
    } catch(e) { setError(e instanceof Error?e.message:'Customer search failed.'); }
    finally { setBusy(false); }
  }
  function fieldInputs(group:keyof CustomerCapture,keys:readonly string[]) {
    return keys.map(key=><div key={key} className="space-y-1">
      <Label htmlFor={'draft-'+group+'-'+key}>{key.replaceAll('_',' ')}</Label>
      <Input id={'draft-'+group+'-'+key} maxLength={255} value={draftFields[group][key]??''}
        placeholder={key==='customer_type'?'Company, Individual or Partnership':undefined}
        onChange={e=>setDraftFields(d=>({...d,[group]:{...d[group],[key]:e.target.value}}))}/>
    </div>);
  }
  const linked = master?.customer?.erpnext_customer_id ? master.customer : null;
  const draft=master?.customer && !linked ? master.customer : null;
  return <section className="space-y-4">
    {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
    {message && <p role="status" className="text-sm text-muted-foreground">{message}</p>}
    {busy && <p role="status" className="text-xs text-muted-foreground">Working…</p>}
    {linked && <>
      <div className="rounded-md border border-border p-3 space-y-2">
        <div>
          <h3 className="font-semibold">{linked.customer_name}</h3>
          <p className="text-xs text-muted-foreground break-all">{linked.erpnext_customer_id}</p>
          <p className="text-xs text-muted-foreground">Last synced: {linked.synced_at ? new Date(linked.synced_at).toLocaleString() : 'Not synchronized'}</p>
        </div>
        <FieldList fields={linked.fields} labels={customerLabels}/>
      </div>
      {master?.person && Object.keys(master.person.fields).length>0 && <div className="rounded-md border border-border p-3 space-y-2">
        <h3 className="text-sm font-semibold">{master.person.erpnext_contact_id?'ERPNext contact':'Captured contact (unverified)'}</h3>
        <p className="text-xs text-muted-foreground break-all">{master.person.erpnext_contact_id}</p>
        <FieldList fields={master.person.fields} labels={personLabels}/>
      </div>}
      {master?.addresses.map((address) => <div className="rounded-md border border-border p-3 space-y-2" key={address.id}>
        <h3 className="text-sm font-semibold">{String(address.fields.address_title ?? address.erpnext_address_id)}</h3>
        <FieldList fields={address.fields} labels={addressLabels}/>
        <p className="text-xs text-muted-foreground">Snapshot: {address.synced_at ? new Date(address.synced_at).toLocaleString() : 'Unverified draft'}</p>
      </div>)}
      <div className="flex gap-2 flex-wrap">
        <Button variant="outline" size="sm" disabled={busy} onClick={() => void sync('refresh')}>Refresh from ERPNext</Button>
        <Button variant="outline" size="sm" disabled={busy} onClick={() => setEditing((v) => !v)}>{editing ? 'Cancel edit' : 'Edit links'}</Button>
      </div>
    </>}
    {master && !linked && <div className="space-y-3 rounded-md border border-border p-3">
      <h3 className="font-semibold">{draft?.customer_name ?? 'New customer draft'}</h3>
      <p className="text-xs text-muted-foreground">Unverified customer information. Companies with identical names are not automatically merged.</p>
      <div className="grid grid-cols-2 gap-2">{fieldInputs('customer',['customer_name','customer_type'])}{fieldInputs('address',['city','state','country','pincode'])}</div>
      <details className="space-y-2">
        <summary className="cursor-pointer text-sm font-medium">Additional customer fields</summary>
        <div className="grid grid-cols-2 gap-2 mt-2">{fieldInputs('customer',[...customerFields.filter(k=>!['customer_name','customer_type'].includes(k)),...commercialFields])}</div>
      </details>
      <details className="space-y-2">
        <summary className="cursor-pointer text-sm font-medium">Contact person and address details</summary>
        <div className="grid grid-cols-2 gap-2 mt-2">{fieldInputs('contact',personFields)}{fieldInputs('address',addressFields.filter(k=>!['city','state','country','pincode'].includes(k)))}</div>
      </details>
      <Button disabled={busy} onClick={()=>void sync('draft')}>Save customer draft</Button>
      {draft && <details className="space-y-2">
        <summary className="cursor-pointer text-sm font-medium">Manually merge a duplicate</summary>
        <p className="text-xs text-muted-foreground">Save any edits first. Select the exact company and location. The source draft is archived; its contacts, WhatsApp and call histories remain intact.</p>
        <div className="flex gap-2">
          <Input value={mergeSearch} onChange={e=>setMergeSearch(e.target.value)} placeholder="Search customer name"/>
          <Button variant="outline" disabled={busy||mergeSearch.trim().length<2} onClick={()=>void findMerge()}>Search</Button>
        </div>
        {mergeSearched && !mergeMatches.length && <p className="text-xs text-muted-foreground">No matching customer records.</p>}
        {mergeMatches.map(m=><div key={m.id} className="space-y-1 rounded-md border border-border p-2">
          <p className="font-medium text-sm">{m.customer_name??'Unnamed customer'}</p>
          <p className="text-xs">{m.locations.join('; ')||'Location not recorded — verify before merging'}</p>
          <p className="text-xs text-muted-foreground break-all">{m.erpnext_customer_id??'Draft '+m.id}</p>
          <Button variant="outline" size="sm" disabled={busy} onClick={()=>void sync('merge',m)}>Merge into this customer</Button>
        </div>)}
      </details>}
    </div>}
    {master && (!linked || editing) && <div className="space-y-3">
      {!linked && <p className="text-sm text-muted-foreground">Link an existing ERPNext customer after confirming its identity and location. Existing histories will stay on their phone contacts.</p>}
      <Label htmlFor="erp-search">Find customer in ERPNext</Label>
      <div className="flex gap-2">
        <Input id="erp-search" value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Customer name or ID"/>
        <Button variant="outline" size="sm" disabled={busy || search.trim().length < 2} onClick={() => void find()}>Search</Button>
      </div>
      {searched && matches.length === 0 && <p className="text-xs text-muted-foreground">No matching active customers.</p>}
      {matches.map((match) => <button key={match.name} type="button" disabled={busy}
        className="block w-full text-left rounded-md border border-border p-2 text-sm hover:bg-muted"
        onClick={() => { setCustomer(match.name); if (match.name !== linked?.erpnext_customer_id) { setPerson(''); setAddresses(''); } setMatches([]); }}>
        <span className="font-medium">{match.customer_name}</span> <span className="text-xs text-muted-foreground">{match.name}</span>
      </button>)}
      <Label htmlFor="erp-customer-id">Exact ERPNext customer ID</Label>
      <Input id="erp-customer-id" value={customer} maxLength={255} onChange={(e) => setCustomer(e.target.value)}/>
      <Label htmlFor="erp-person-id">ERPNext contact ID (optional)</Label>
      <Input id="erp-person-id" value={person} maxLength={255} onChange={(e) => setPerson(e.target.value)} placeholder="Only the same contact person"/>
      <Label htmlFor="erp-address-ids">Additional ERPNext address IDs (one per line)</Label>
      <Textarea id="erp-address-ids" value={addresses} onChange={(e) => setAddresses(e.target.value)} rows={3}/>
      <p className="text-xs text-muted-foreground">Primary address is fetched automatically. Editing the same linked customer replaces the selected additional address snapshots; other links retain them. Financial details are read-only; edit them in ERPNext.</p>
      <Button disabled={busy || !customer.trim()} onClick={() => void sync('link')}>Link &amp; synchronize</Button>
    </div>}
  </section>;
}

export function CustomerMasterPreview({ contactId }: { contactId: string }) {
  const [summary,setSummary]=useState<Fields|null>(null);
  useEffect(()=>{
    let active=true;
    const client=createClient();
    void client.rpc('crm_customer_preview',{p_contact:contactId}).then(({data,error})=>{
      if (active && !error) setSummary(data as Fields|null);
    },()=>{});
    return ()=>{active=false};
  },[contactId]);
  if (!summary) return null;
  return <div className="rounded-md border border-border p-3 text-sm space-y-1">
    <p className="font-semibold">{String(summary.customer_name??'Customer draft')}</p>
    <p className="text-xs text-muted-foreground">{summary.verified?'ERPNext customer verified':'Captured — verify details'}</p>
    <FieldList fields={summary} labels={{customer_type:'Customer type',contact_name:'Contact',designation:'Designation',department:'Department',city:'City',state:'State'}}/>
  </div>;
}
