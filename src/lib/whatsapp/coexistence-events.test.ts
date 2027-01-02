import { describe, expect, it } from 'vitest'
import { coexistenceMessages, coexistenceContacts, coexistenceHistoryProgress } from './coexistence-events'
const activated = new Date(Date.now()-60_000).toISOString()
const oldTimestamp = String(Math.floor(Date.now()/1000)-3600)
const newTimestamp = String(Math.floor(Date.now()/1000)-5)
const metadata = { phone_number_id:'123',display_phone_number:'+918000000000' }
const text = (id:string, from:string, timestamp=oldTimestamp) => ({id:`wamid.${id}`,from,timestamp,type:'text',text:{body:'synthetic'}})
describe('passive coexistence event parsing',()=>{
  it('maps both history directions, rejects unknown sender, post-onboard message and group ID',()=>{
    const value={metadata,history:[{threads:[{id:'919111111111',messages:[text('in','919111111111'),text('out','918000000000'),text('wrong','919222222222'),text('live','919111111111',newTimestamp)]},{id:'123@g.us',messages:[text('group','918000000000')]}]}]}
    expect(coexistenceMessages(value,'history',activated).map(m=>[m.message.id,m.outbound,m.source,m.identity.phone])).toEqual([['wamid.in',false,'history','919111111111'],['wamid.out',true,'history','919111111111']])
  })
  it('identifies phone echoes as outbound only; refuses foreign sender',()=>{
    const value={metadata,message_echoes:[{...text('echo','918000000000',newTimestamp),to:'919111111111'},{...text('forged','919111111111',newTimestamp),to:'919222222222'}]}
    expect(coexistenceMessages(value,'smb_message_echoes',activated).map(m=>[m.message.id,m.outbound,m.source])).toEqual([['wamid.echo',true,'phone_echo']])
  })
  it('handles history media echoes passively and ignores post-activation data',()=>{
    const value={metadata,message_echoes:[{...text('media','918000000000'),to:'919111111111'},{...text('recent','918000000000',newTimestamp),to:'919111111111'}]}
    expect(coexistenceMessages(value,'history',activated).map(m=>m.source)).toEqual(['history'])
  })
  it('ignores contact removals instead of deleting CRM data',()=>{
    expect(coexistenceContacts({state_sync:[{type:'contact',action:'add',contact:{phone_number:'919111111111',full_name:'Synthetic'}},{type:'contact',action:'remove',contact:{phone_number:'919222222222'}}]}).map(c=>c.name)).toEqual(['Synthetic'])
  })
  it('separates declined history from progress',()=>{
    expect(coexistenceHistoryProgress({history:[{metadata:{progress:42}},{metadata:{progress:30}},{errors:[{code:2593109}]}]})).toEqual({declined:true,progress:42})
  })
})
