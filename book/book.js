const form=document.querySelector('#booking'), fields=document.querySelector('#fields'), status=document.querySelector('#status'), refresh=document.querySelector('#refresh');
const start=form.elements.start, endpoint='/.netlify/functions/video-consult', CHUNK=2*1024*1024, MAX=24*1024*1024;
const formatter=new Intl.DateTimeFormat('en-US',{timeZone:'America/Chicago',weekday:'short',month:'short',day:'numeric',hour:'numeric',minute:'2-digit',timeZoneName:'short'});
let upload;
const show=s=>{status.textContent=s;};
async function api(url,opts){const r=await fetch(url,{...opts,cache:'no-store'});const data=await r.json().catch(()=>null);if(!r.ok||!data)throw Error(data?.error||'Could not reach the booking page. Try again.');return data;}
async function load(){
  refresh.hidden=true;try {
    const data=await api(endpoint);
    start.replaceChildren(new Option(data.slots.length?'Select a time…':'No times available right now',''),...data.slots.map(s=>new Option(formatter.format(new Date(s)),s)));
    fields.disabled=!data.slots.length;refresh.hidden=!!data.slots.length;return !!data.slots.length;
  }catch(e){fields.disabled=true;refresh.hidden=false;show(e.message);return false;}
}
refresh.onclick=()=>{show('');load();};
form.elements.audio.addEventListener('change',()=>{upload=undefined;});
form.addEventListener('submit',async e=>{
  e.preventDefault();const f=form.elements,c=f.audio.files[0],ext=c?.name.split('.').pop()?.toLowerCase();
  if(!c?.size||c.size>MAX||!['mp3','wav','m4a','flac'].includes(ext)){show('Choose a finished audio file up to 24 MB. If your WAV is bigger, export an MP3.');return;}
  const entry={name:f.name.value,email:f.email.value,phone:f.phone.value,start:f.start.value,consent:f.consent.checked,parts:Math.ceil(c.size/CHUNK),ext};
  fields.disabled=true;
  try{
    if(!upload)upload={id:crypto.randomUUID(),secret:Array.from(crypto.getRandomValues(new Uint8Array(32)),n=>n.toString(16).padStart(2,'0')).join(''),parts:0};
    const header={'X-Upload-Token':upload.secret};const route=endpoint+'?id='+encodeURIComponent(upload.id);
    while(upload.parts<entry.parts){const i=upload.parts;show('Uploading song ('+(i+1)+'/'+entry.parts+')…');await api(route+'&part='+i,{method:'POST',headers:header,body:c.slice(i*CHUNK,(i+1)*CHUNK)});upload.parts++;}
    show('Confirming your call…');
    const result=await api(route,{method:'POST',headers:{...header,'Content-Type':'application/json'},body:JSON.stringify(entry)});
    if(result.booked!==true)throw Error('No confirmation yet. Check your email before booking again.');
    const done=document.querySelector('#confirmation');
    document.querySelector('#confirmedTime').textContent=formatter.format(new Date(result.start));
    for(const [id,url] of [['cancel',result.cancelUrl],['reschedule',result.rescheduleUrl]])if(url){const a=document.getElementById(id);a.href=url;a.rel='noreferrer';a.hidden=false;}
    form.hidden=true;done.hidden=false;done.focus();
  }catch(err){
    const msg=err.message;fields.disabled=false;
    if(/no longer available|Choose another time/i.test(msg))await load();
    show(msg);
  }
});
load();
