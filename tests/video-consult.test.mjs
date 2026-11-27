import test from 'node:test';
import assert from 'node:assert/strict';
import {handler} from '../netlify/functions/video-consult.mjs';
const origin='https://richmadeit.netlify.app', endpoint=origin+'/.netlify/functions/video-consult';
const now=Date.parse('2026-11-27T20:00:00Z'), slot='2026-11-28T14:00:00.000Z';
const id='12345678-1234-4234-8234-123456789abc', token='a'.repeat(64);
const m={name:'Test only',email:'test@example.com',phone:'7135550100',consent:true,parts:1,ext:'mp3',start:slot};
function setup({failPersist=false,deny=false,disconnect=false}={}){
 const rows=new Map(),calls=[];
 const put=async(key,value,opts={})=>{if(opts.onlyIfNew&&rows.has(key))return {modified:false};if(failPersist&&key.startsWith('audio/'))throw Error('store');rows.set(key,{value,metadata:opts.metadata});return {modified:true};};
 const db={get:async(k,o)=>{const v=rows.get(k)?.value;return v instanceof Blob&&o.type==='arrayBuffer'?v.arrayBuffer():v},setJSON:put,set:put,delete:async k=>rows.delete(k),getWithMetadata:async (k,o)=>({data:await db.get(k,o),metadata:rows.get(k)?.metadata})};
 const fn=handler({openStore:async()=>db,now:()=>now,env:{RMI_CALENDLY_TOKEN:'mock-only',RMI_CALENDLY_EVENT_TYPE:'https://api.calendly.com/event_types/12345678-1234-4234-8234-123456789abc',RMI_CONSULT_ENABLED:'true'},fetchFn:async(url,opts)=>{
 if(new URL(url).pathname!=='/invitees')return Response.json({collection:[{status:'available',start_time:slot,scheduling_url:'https://calendly.com/hidden'}]});
 calls.push({payload:JSON.parse(opts.body),audio:rows.has('audio/'+id+'/song.mp3')});
 if(disconnect)throw Error('network timeout');
 if(deny)return Response.json({message:'not available'},{status:409});
 return Response.json({resource:{event:'https://api.calendly.com/scheduled_events/test',uri:'https://api.calendly.com/scheduled_events/test/invitees/test',status:'active',cancel_url:'https://calendly.com/cancellations/test',reschedule_url:'https://calendly.com/reschedulings/test'}},{status:201});
 }});
 const post=(suffix,body,where=origin)=>fn(new Request(endpoint+'?id='+id+suffix,{method:'POST',headers:{Origin:where,'X-Upload-Token':token},body}));
 return {fn,post,calls,rows};
}
const audio=Buffer.concat([Buffer.from('ID3'),Buffer.alloc(30)]);
test('inactive deployment exposes no booking',async()=>{const fn=handler({env:{}});assert.equal((await fn(new Request(endpoint))).status,503);});
test('does not disclose Calendly booking bypass URL in slot response',async()=>{const s=setup();assert.deepEqual(await (await s.fn(new Request(endpoint))).json(),{slots:[slot],timezone:'America/Chicago'});});
test('missing audio, invalid audio, missing phone and cross-origin all fail before sending booking',async()=>{
 const s=setup();assert.equal((await s.post('',JSON.stringify(m))).status,400);
 assert.equal((await s.post('&part=0',Buffer.alloc(20),'https://other.example')).status,403);
 assert.equal((await s.post('&part=0',Buffer.alloc(20))).status,200);
 assert.equal((await s.post('',JSON.stringify(m))).status,400);
 assert.equal((await s.post('',JSON.stringify({...m,phone:''}))).status,400);
 assert.equal(s.calls.length,0);
});
test('confirmed phone booking occurs only after verified private audio, retry is idempotent',async()=>{
 const s=setup();assert.equal((await s.post('&part=0',audio)).status,200);
 const result=await s.post('',JSON.stringify(m));assert.equal(result.status,201);assert.equal((await result.json()).booked,true);
 assert.equal(s.calls.length,1);assert.equal(s.calls[0].audio,true);
 assert.deepEqual(s.calls[0].payload.location,{kind:'outbound_call',location:'+17135550100'});
 assert.equal(s.calls[0].payload.tracking.utm_content,id);assert.equal((await s.post('',JSON.stringify(m))).status,200);assert.equal(s.calls.length,1);
});
test('private storage failure does not book',async()=>{const s=setup({failPersist:true});await s.post('&part=0',audio);assert.equal((await s.post('',JSON.stringify(m))).status,503);assert.equal(s.calls.length,0);});
test('uncertain Calendly response is not automatically submitted twice',async()=>{const s=setup({disconnect:true});await s.post('&part=0',audio);assert.equal((await s.post('',JSON.stringify(m))).status,503);assert.equal((await s.post('',JSON.stringify(m))).status,409);assert.equal(s.calls.length,1);});
