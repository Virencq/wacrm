import { createClient } from '@supabase/supabase-js';
import { requireRole, ForbiddenError, toErrorResponse } from '@/lib/auth/account';
import { normalizeCustomerCapture } from '@/lib/customers/customer-capture';

export async function POST(req: Request) {
  try {
    if(req.headers.get('sec-fetch-site')==='cross-site' || req.headers.get('content-type')?.split(';')[0]!=='application/json') throw new ForbiddenError();
    const ctx=await requireRole('owner');
    if(ctx.role!=='owner') throw new ForbiddenError();
    const body=await req.json();
    if(!Array.isArray(body.rows)||body.rows.length>50) return Response.json({error:'Invalid batch'},{status:400});
    const db=createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!,process.env.SUPABASE_SERVICE_ROLE_KEY!,{auth:{persistSession:false,autoRefreshToken:false}});
    const failed=[];
    for(const row of body.rows) {
      try {
        if(typeof row.contactId!=='string'||!/^[0-9a-f-]{36}$/i.test(row.contactId)) throw Error('Invalid contact ID');
        const capture=normalizeCustomerCapture(row.capture,true);
        const clean=(v:unknown,max:number)=>{if(v==null)return null;if(typeof v!=='string'||v.length>max)throw Error('Invalid note or source');return v.trim()||null;};
        const {error}=await db.rpc('import_contact_customer_draft',{p_account:ctx.accountId,p_actor:ctx.userId,p_contact:row.contactId,p_capture:capture,p_source:clean(row.leadSource,255),p_notes:clean(row.notes,4000)});
        if(error) throw Error('Customer details not saved; review conflicting or verified customer fields.');
      } catch(e) {failed.push({contactId:row?.contactId,reason:e instanceof Error?e.message:'Invalid row'});}
    }
    return Response.json({failed});
  } catch(e){return toErrorResponse(e);}
}
