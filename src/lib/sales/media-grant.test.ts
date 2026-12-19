import { describe, expect, it } from 'vitest';
import { canReadDealMedia, issueMediaTicket, mediaOrigin } from './media-grant';

const account = '11111111-1111-1111-1111-111111111111';
const deal = { id:'22222222-2222-2222-2222-222222222222', account_id: account, contact_id:'contact', assigned_to:'employee' };
const agent = {id:'employee', account_id:account, account_role:'agent'};
const call = {account_id:account, contact_id:'contact', provider:'agentsos', status:'completed',
  provider_call_id:'b'.repeat(64), agentsos_link:'http://localhost:3005/workflow/2/run/39',
  metadata:{deal_id:deal.id,event_id:'b'.repeat(64)}};
const key = 'a'.repeat(64);

describe('CRM media grant', () => {
  it('allows current assigned employee and same-account manager only',()=>{
    expect(canReadDealMedia(agent,deal)).toBe(true);
    expect(canReadDealMedia({...agent,id:'peer'},deal)).toBe(false);
    expect(canReadDealMedia({...agent,account_id:'foreign',account_role:'owner'},deal)).toBe(false);
    expect(canReadDealMedia({...agent,account_role:'viewer'},deal)).toBe(false);
    expect(canReadDealMedia({...agent,id:'owner',account_role:'owner'},deal)).toBe(true);
  });
  it('binds grant to trusted receipt, exact deal, artifact and run',()=>{
    expect(issueMediaTicket(agent,deal,call,'recording',key,1797667200))
      .toMatch(/^v1\.11111111-1111-1111-1111-111111111111\.22222222-2222-2222-2222-222222222222\.2\.39\.b{64}\.recording\.1797667200\.[a-f0-9]{64}$/);
    for(const patch of [{account_id:'foreign'}, {contact_id:'foreign'}, {provider:'external'},
      {metadata:{...call.metadata,deal_id:'other'}},{metadata:{...call.metadata,event_id:'other'}},
      {agentsos_link:'https://example.com/workflow/2/run/39?token=secret'}])
      expect(issueMediaTicket(agent,deal,{...call,...patch},'recording',key)).toBeNull();
    expect(issueMediaTicket({...agent,id:'peer'},deal,call,'recording',key)).toBeNull();
    expect(issueMediaTicket(agent,deal,call,'unknown',key)).toBeNull();
    expect(issueMediaTicket(agent,deal,call,'recording','')).toBeNull();
  });
  it('allows only trusted configured HTTPS or local HTTP origin',()=>{
    expect(mediaOrigin('http://127.0.0.1:8000')).toBe('http://127.0.0.1:8000');
    expect(mediaOrigin('https://agentos.example.com')).toBe('https://agentos.example.com');
    for(const raw of ['http://bad.example.com','https://u:p@agentos.example.com','https://agentos.example.com/foo','https://agentos.example.com?x=y'])
      expect(mediaOrigin(raw)).toBeNull();
  });
});
