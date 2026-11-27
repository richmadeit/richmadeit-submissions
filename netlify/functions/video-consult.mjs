import {createHash} from 'node:crypto';
const ZONE='America/Chicago';
const CHUNK=2*1024*1024, MAX=24*1024*1024;
const MIME={mp3:'audio/mpeg',wav:'audio/wav',m4a:'audio/mp4',flac:'audio/flac'};
const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const sha=b=>createHash('sha256').update(b).digest('hex');
const json=(data,status=200)=>Response.json(data,{status,headers:{'Cache-Control':'no-store','X-Content-Type-Options':'nosniff'}});
const err=(status,error)=>json({error},status);
const timeValid=s=>typeof s==='string'&&/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{1,3})?Z$/.test(s)&&Number.isFinite(Date.parse(s));
const clean=(s,n)=>typeof s==='string'&&s.trim().length>0&&s.length<=n&&!/[\u0000-\u001f\u007f]/.test(s);
const validateAudio=(b,ext)=>{const a=(x,y)=>b.toString('ascii',x,y);return b.length>=16&&({
  mp3:()=>a(0,3)==='ID3'||(b[0]===255&&(b[1]&224)===224),
  wav:()=>a(0,4)==='RIFF'&&a(8,12)==='WAVE',m4a:()=>a(4,8)==='ftyp',flac:()=>a(0,4)==='fLaC'
}[ext]?.()??false)};
async function readBytes(req,max){
  if(Number(req.headers.get('content-length'))>max)throw new RangeError();
  const source=req.body?.getReader();if(!source)return Buffer.alloc(0);
  const parts=[];let sum=0;
  while(true){const {done,value}=await source.read();if(done)break;sum+=value.byteLength;if(sum>max){await source.cancel();throw new RangeError();}parts.push(Buffer.from(value));}
  return Buffer.concat(parts);
}
async function openLiveStore(){const {getStore}=await import('@netlify/blobs');return getStore({name:'richmadeit-video-consults',consistency:'strong'});}
function manageUrl(x){try {const u=new URL(x);return u.origin==='https://calendly.com'?u.href:null;}catch{return null;}}
export function handler({openStore=openLiveStore,fetchFn=fetch,now=Date.now,env=process.env}={}){
  const EVENT=env.RMI_CALENDLY_EVENT_TYPE;
  async function cal(path,body){
    const res=await fetchFn('https://api.calendly.com'+path,{method:body?'POST':'GET',headers:{Authorization:'Bearer '+env.RMI_CALENDLY_TOKEN,...(body?{'Content-Type':'application/json'}:{})},body:body?JSON.stringify(body):undefined,signal:AbortSignal.timeout(9000),redirect:'error'});
    return {status:res.status,data:await res.json().catch(()=>null)};
  }
  async function slots(){
    const start=new Date(now()+60_000),end=new Date(start.getTime()+7*86400000-60_000);
    const p=new URLSearchParams({event_type:EVENT,start_time:start.toISOString(),end_time:end.toISOString()});
    const result=await cal('/event_type_available_times?'+p);
    if(result.status!==200||!Array.isArray(result.data?.collection))throw new Error('Calendar unavailable');
    return result.data.collection.filter(x=>x.status==='available'&&timeValid(x.start_time)).map(x=>new Date(x.start_time).toISOString());
  }
  return async req=>{
    if(!env.RMI_CALENDLY_TOKEN||!/^https:\/\/api\.calendly\.com\/event_types\/[a-f0-9-]{36}$/.test(EVENT||'')||env.RMI_CONSULT_ENABLED!=='true')return err(503,'Online booking is not open yet.');
    const url=new URL(req.url),allowed=env.RMI_CONSULT_ORIGIN||'https://richmadeit.netlify.app';
    if(url.origin!==allowed)return err(403,'Open the booking page directly.');
    if(req.method==='GET'){
      try{return json({slots:await slots(),timezone:ZONE});}catch{return err(503,'Could not load times. Please try again shortly.');}
    }
    if(req.method!=='POST')return err(405,'Method not allowed.');
    if(req.headers.get('origin')!==allowed)return err(403,'Open the booking page directly.');
    const id=url.searchParams.get('id'),token=req.headers.get('x-upload-token');
    if(!UUID.test(id||'')||!/^[a-f0-9]{64}$/.test(token||''))return err(400,'Invalid upload request.');
    try{
      const db=await openStore(),session='requests/'+id,hash=sha(token);
      let claim=await db.get(session,{type:'json'});
      if(!claim){await db.setJSON(session,{hash,at:now()},{onlyIfNew:true});claim=await db.get(session,{type:'json'});}
      if(claim?.hash!==hash||now()-claim.at>3600000)return err(403,'This upload session expired. Reload and retry.');
      const row='booked/'+id;
      const finished=await db.get(row,{type:'json'});
      if(finished)return json(finished.confirmation);
      const part=url.searchParams.get('part');
      if(part!==null){
        if(!/^\d{1,2}$/.test(part)||Number(part)>=MAX/CHUNK)return err(400,'Invalid audio part.');
        const b=await readBytes(req,CHUNK);if(!b.length)return err(400,'The audio file is empty.');
        const key='chunks/'+id+'/'+part,digest=sha(b);
        await db.set(key,new Blob([b]),{onlyIfNew:true,metadata:{digest}});
        const f=await db.getWithMetadata(key,{type:'arrayBuffer'});
        if(f?.metadata?.digest!==digest)return err(409,'The upload changed. Reload to use a different audio file.');
        return json({saved:true});
      }
      let m;try{m=JSON.parse((await readBytes(req,4096)).toString());}catch{return err(400,'Check your booking details.');}
      let phone=String(m?.phone??'').trim().replace(/[() .-]/g,'');
      if(/^\d{10}$/.test(phone))phone='+1'+phone;else if(/^1\d{10}$/.test(phone))phone='+'+phone;
      const ext=m?.ext,parts=m?.parts;
      if(!clean(m?.name,80)||!clean(m?.email,254)||!/^\S+@\S+\.\S+$/.test(m.email)||!/^[+][1-9]\d{7,14}$/.test(phone)||!Object.hasOwn(MIME,ext)||!Number.isInteger(parts)||parts<1||parts>MAX/CHUNK||m?.consent!==true||!timeValid(m?.start))return err(400,'Add your name, email, callback number, finished audio file and a time.');
      const b=[];for(let i=0;i<parts;i++){const f=await db.get('chunks/'+id+'/'+i,{type:'arrayBuffer'});if(!(f instanceof ArrayBuffer)||!f.byteLength||f.byteLength>CHUNK||(i<parts-1&&f.byteLength!==CHUNK))return err(400,'Audio upload is incomplete. Please retry.');b.push(Buffer.from(f));}
      const audio=Buffer.concat(b);if(audio.length>MAX||!validateAudio(audio,ext))return err(400,'Choose a readable MP3, WAV, M4A, or FLAC file.');
      const start=new Date(m.start).toISOString();
      if(!(await slots()).includes(start))return err(409,'That time is no longer available. Pick another time.');
      const lock='attempts/'+id;
      if(!(await db.setJSON(lock,{at:now(),state:'booking'},{onlyIfNew:true})).modified)return err(409,'This booking may already be processing. Check your email before trying again.');
      const key='audio/'+id+'/song.'+ext;
      let outcome;
      try{
        await db.set(key,new Blob([audio],{type:MIME[ext]}),{metadata:{digest:sha(audio)},onlyIfNew:true});
        const stored=await db.getWithMetadata(key,{type:'arrayBuffer'});
        if(!(stored?.data instanceof ArrayBuffer)||sha(Buffer.from(stored.data))!==sha(audio))throw Error('Audio did not persist');
        await db.setJSON('intake/'+id,{audio:key,start,createdAt:new Date(now()).toISOString()},{onlyIfNew:true});
      } catch {await db.delete(lock);return err(503,'The audio could not be saved. Nothing was booked. Please retry.');}
      try{
        outcome=await cal('/invitees',{event_type:EVENT,start_time:start,invitee:{name:m.name.trim(),email:m.email.trim().toLowerCase(),timezone:ZONE},location:{kind:'outbound_call',location:phone},tracking:{utm_source:'richmadeit_book',utm_content:id}});
      }catch{return err(503,'The calendar did not confirm your request. Check your email before trying again.');}
      const v=outcome.data?.resource;
      if(v?.event&&v?.uri&&v.status==='active'&&outcome.status>=200&&outcome.status<300){
        const confirmation={booked:true,start,cancelUrl:manageUrl(v.cancel_url),rescheduleUrl:manageUrl(v.reschedule_url)};
        try{await db.setJSON(row,{confirmation,event:v.event,invitee:v.uri,audio:key},{onlyIfNew:true});}catch{/* Calendly already confirmed; the upload reference is in its tracking field. */}
        await Promise.allSettled(b.map((_,i)=>db.delete('chunks/'+id+'/'+i)));
        return json(confirmation,201);
      }
      if([400,401,403,404,409,422,429].includes(outcome.status)){await db.delete(lock);return err(409,'Calendly did not book that time. Choose another time or try again shortly.');}
      return err(503,'The calendar did not confirm your request. Check your email before trying again.');
    }catch(e){return e instanceof RangeError?err(413,'This upload part is too large.'):err(503,'Booking is temporarily unavailable.');}
  };
}
export default handler();
export const config={rateLimit:{windowLimit:50,windowSize:60,aggregateBy:['ip','domain'],action:'rate_limit'}};
