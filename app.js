import { createClient } from "https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2/+esm";

// 1) Completează valorile din Project Settings > API în Supabase.
const SUPABASE_URL = "https://nwqskiumnrzqdxwqxraj.supabase.co";
const SUPABASE_ANON_KEY = "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6Im53cXNraXVtbnJ6cWR4d3F4cmFqIiwicm9sZSI6ImFub24iLCJpYXQiOjE3OTU2ODIzMDUsImV4cCI6MjExMTI1ODMwNX0.uUIBmMIQyD8UCXBFjTX3OdjqRUqx2EbObUAw9iEMdJQ";

const $ = id => document.getElementById(id);
const roles = ["Vice President","Treasurer","Sergent","Enforcer","Road Captain","Membru","Prospect"];
const takers = ["Ioan Gaina","Bomba","Duti"]; // administratorii care pot lua taskul
let myName = null; // numele administratorului conectat (profiles.taker_name)
let supabase = null, currentUser = null, isAdmin = false, members = [], records = {}, amount = 740000, loginMode = "admin", editingId = null;
// Sanctiuni: allRecords = toate inregistrarile de la "sanctions_since" incoace, cheie `${member_id}|${week_key}`
let allRecords = {}, sanc = {amount:150000, day:4, hour:20, since:weekNow()}, sancReady = true, sancFilter = "owed";
// Linkurile din e-mailurile de invitatie / resetare vin cu #...&type=invite sau type=recovery: atunci cerem parola noua.
let needsPassword = ["invite","recovery"].includes(new URLSearchParams(location.hash.slice(1)).get("type"));
const configured = !SUPABASE_URL.startsWith("PASTE_") && !SUPABASE_ANON_KEY.startsWith("PASTE_");

function notify(msg){const t=$("toast");t.textContent=msg;t.style.display="block";setTimeout(()=>t.style.display="none",2600)}
function weekNow(){const d=new Date();const day=(d.getDay()+6)%7;d.setDate(d.getDate()-day+3);const first=new Date(d.getFullYear(),0,4);const w=1+Math.round(((d-first)/86400000-3+((first.getDay()+6)%7))/7);return `${d.getFullYear()}-W${String(w).padStart(2,"0")}`}
function escapeHtml(s){return String(s).replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]))}
function weekRecord(id){return records[id]||{status:"Activ",done:false,paid:false}}

// ---------------- SANCTIUNI ----------------
// Cine nu a platit taskul pana la termen (implicit joi 20:00, ora Romaniei) primeste o sanctiune,
// apoi inca una la fiecare 24 de ore, pana cand plata e bifata. Ora platii e pusa de server (paid_at).
const DAY_MS = 86400000, TZ = "Europe/Bucharest";
const DAY_NAMES = ["","Luni","Marți","Miercuri","Joi","Vineri","Sâmbătă","Duminică"];
function tzOffsetMs(utcMs){const p=new Intl.DateTimeFormat("en-US",{timeZone:TZ,hourCycle:"h23",year:"numeric",month:"2-digit",day:"2-digit",hour:"2-digit",minute:"2-digit",second:"2-digit"}).formatToParts(new Date(utcMs));const g=t=>Number(p.find(x=>x.type===t).value);return Date.UTC(g("year"),g("month")-1,g("day"),g("hour"),g("minute"),g("second"))-utcMs}
function bucharestTime(y,m,d,h){const guess=Date.UTC(y,m,d,h);let t=guess-tzOffsetMs(guess);return guess-tzOffsetMs(t)}
function weekMonday(key){const [y,w]=key.split("-W").map(Number);const jan4=new Date(Date.UTC(y,0,4));const dow=(jan4.getUTCDay()+6)%7;return Date.UTC(y,0,4-dow+(w-1)*7)}
function weekKeyUTC(ms){const d=new Date(ms);const day=(d.getUTCDay()+6)%7;d.setUTCDate(d.getUTCDate()-day+3);const y=d.getUTCFullYear();const w=1+Math.floor((d-Date.UTC(y,0,1))/DAY_MS/7);return `${y}-W${String(w).padStart(2,"0")}`}
function deadlineOf(key){const mon=new Date(weekMonday(key));return bucharestTime(mon.getUTCFullYear(),mon.getUTCMonth(),mon.getUTCDate()+sanc.day-1,sanc.hour)}
function weeksFrom(since,until){const out=[];if(!/^\d{4}-W\d{2}$/.test(since||""))return out;for(let t=weekMonday(since),end=weekMonday(until);t<=end&&out.length<200;t+=7*DAY_MS)out.push(weekKeyUTC(t));return out}
function fmtDate(ms){return new Intl.DateTimeFormat("ro-RO",{timeZone:TZ,weekday:"short",day:"2-digit",month:"2-digit",hour:"2-digit",minute:"2-digit"}).format(new Date(ms))}
function fmtLeft(ms){const m=Math.max(0,Math.ceil(ms/60000)),h=Math.floor(m/60);return h>=24?`${Math.floor(h/24)}z ${h%24}h`:h?`${h}h ${m%60}m`:`${m}m`}
function recordFor(memberId,key){return key===$("week").value&&records[memberId]?records[memberId]:allRecords[`${memberId}|${key}`]||{status:"Activ",done:false,paid:false}}
function sanctionInfo(m,key,r){
  const res={count:0,paidCount:Number(r.sanction_paid_count)||0,waived:!!r.sanction_waived,deadline:deadlineOf(key),next:null,owed:0,cashed:0};
  if(!sancReady||(r.status||"Activ")!=="Activ"||r.done||key<sanc.since)return res; // task efectuat = fara sanctiune
  if(m.created_at&&new Date(m.created_at).getTime()>res.deadline)return res; // membru adaugat dupa termen
  const now=Date.now();let end;
  if(r.paid){if(!r.paid_at)return res;end=new Date(r.paid_at).getTime()}else end=now;
  if(end>=res.deadline)res.count=Math.floor((end-res.deadline)/DAY_MS)+1;
  if(!r.paid)res.next=res.deadline+res.count*DAY_MS;
  if(!res.waived){const p=Math.min(res.paidCount,res.count);res.owed=(res.count-p)*sanc.amount;res.cashed=p*sanc.amount}
  return res;
}
function canEdit(){return isAdmin}
async function loadData(){
  const [{data:mem,error:me},{data:rec,error:re},{data:set,error:se}] = await Promise.all([
    supabase.from("members").select("*").order("name"),
    supabase.from("weekly_records").select("*").eq("week_key",$("week").value),
    supabase.from("app_settings").select("*").eq("id",1).maybeSingle()
  ]);
  if(me)throw me;if(re)throw re;if(se)throw se;
  members=mem||[];records={};(rec||[]).forEach(r=>records[r.member_id]=r);amount=set?.task_amount??740000;$("amount").value=amount;
  sancReady=!!set&&"sanction_amount" in set; // false = scriptul sanctiuni.sql nu a fost rulat inca
  if(sancReady){sanc={amount:Number(set.sanction_amount),day:Number(set.deadline_day),hour:Number(set.deadline_hour),since:set.sanctions_since};
    const {data:all,error:ae}=await supabase.from("weekly_records").select("*").gte("week_key",sanc.since);if(ae)throw ae;
    allRecords={};(all||[]).forEach(r=>allRecords[`${r.member_id}|${r.week_key}`]=r)}
  fillSancSettings();render();
}
async function render(){
  const body=$("membersBody");body.innerHTML="";const q=$("search").value.toLocaleLowerCase("ro"),filter=$("filter").value;
  const ordered=[...members].sort((a,b)=>roles.indexOf(a.grade)-roles.indexOf(b.grade)||a.name.localeCompare(b.name,"ro"));
  let active=0,done=0,paid=0,unpaid=0;const took={}; // took = cate taskuri platite a preluat fiecare administrator
  for(const m of ordered){const r=weekRecord(m.id),status=r.status||"Activ";if(status==="Activ"){active++;if(r.done)done++;if(r.paid){paid+=amount;const k=takers.includes(r.taken_by)?r.taken_by:"";took[k]=(took[k]||0)+1}else unpaid+=amount}
    if((filter!=="all"&&status!==filter)||!m.name.toLocaleLowerCase("ro").includes(q))continue;
    const tr=document.createElement("tr");
    const statusClass=status==="Scutit"?"ex":status==="Inactivitate"?"in":"";
    tr.innerHTML=`<td><div class="name">${escapeHtml(m.name)}</div></td><td>${escapeHtml(m.grade)}</td><td><span class="status ${statusClass}">${escapeHtml(status)}</span></td><td></td><td></td><td></td><td class="admin-only"></td>`;
    const taskCell=tr.children[3],payCell=tr.children[4],takeCell=tr.children[5],actions=tr.children[6];
    if(status==="Activ"){
      const task=document.createElement("input");task.type="checkbox";task.className="check";task.checked=!!r.done;task.disabled=!canEdit();task.onchange=()=>updateRecord(m.id,{done:task.checked});taskCell.append(task,document.createTextNode(r.done?" Efectuat":" Restant"));
      const paidBox=document.createElement("input");paidBox.type="checkbox";paidBox.className="check";paidBox.checked=!!r.paid;const locked=!!(r.paid&&r.taken_by&&r.taken_by!==myName);paidBox.disabled=!canEdit()||locked;if(locked)paidBox.title=`Doar ${r.taken_by} poate debifa`;paidBox.onchange=()=>updateRecord(m.id,{paid:paidBox.checked});payCell.append(paidBox,document.createTextNode(r.paid?" Plătit":" Neplătit"));
      const si=sanctionInfo(m,$("week").value,r);if(si.count&&!si.waived){const b=document.createElement("span");b.className="sanc-badge"+(si.owed?"":" ok");b.title=`${si.count} sancțiuni`;b.textContent=si.owed?`+${money(si.owed)}`:"sancț. plătită";payCell.append(b)}
      if(canEdit()&&r.paid&&!r.taken_by&&myName){const b=document.createElement("button");b.className="smallbtn";b.textContent="Eu am luat";b.onclick=()=>{if(confirm(`Confirmi că tu (${myName}) ai luat banii de la ${m.name}? Nu se mai poate schimba.`))updateRecord(m.id,{taken_by:myName})};takeCell.append(b)}else takeCell.textContent=(r.paid&&r.taken_by)||"—"; // numele e pus de server (luat-de.sql)
    }else{taskCell.textContent="Nu se aplică";payCell.textContent="Nu se aplică";takeCell.textContent="Nu se aplică"}
    if(canEdit()){actions.innerHTML=`<button class="smallbtn" data-edit="${m.id}">Editează</button><button class="smallbtn delete" data-delete="${m.id}">Șterge</button>`}
    body.append(tr);
  }
  body.querySelectorAll("[data-edit]").forEach(b=>b.onclick=()=>openMember(b.dataset.edit));body.querySelectorAll("[data-delete]").forEach(b=>b.onclick=()=>deleteMember(b.dataset.delete));
  $("empty").style.display=body.children.length?"none":"block";$("activeCount").textContent=active;$("doneCount").textContent=`${done} / ${active}`;$("paidTotal").textContent=money(paid);$("unpaidTotal").textContent=money(unpaid);
  $("takersStats").innerHTML=[...takers,""].filter(t=>t||took[""]).map(t=>{const n=took[t]||0;return `<article class="card"><span>${t?"Preluat de "+t:"Plătit, fără „Luat de”"}</span><strong class="${t?"green":"yellow"}">${money(n*amount)}</strong><span>${n} ${n===1?"task":"taskuri"}</span></article>`}).join("");
  renderSanctions();
}
function renderSanctions(){
  $("sancSetup").classList.toggle("hidden",sancReady);$("sancMain").classList.toggle("hidden",!sancReady);
  if(!sancReady){$("sancOwedTotal").textContent="—";$("sancCashedTotal").textContent="—";return}
  const wk=$("week").value;
  $("sancRule").textContent=`${money(sanc.amount)} la fiecare 24 h pentru cine nu a plătit taskul până ${DAY_NAMES[sanc.day].toLowerCase()} la ${String(sanc.hour).padStart(2,"0")}:00. Cei cu taskul efectuat nu sunt sancționați. Se aplică de la săptămâna ${sanc.since}.`;
  const dl=deadlineOf(wk);
  $("sancDeadline").textContent=wk<sanc.since?`Săptămâna ${wk} este înainte de pornirea sancțiunilor.`:`Termen săptămâna ${wk}: ${fmtDate(dl)}${Date.now()<dl?` (peste ${fmtLeft(dl-Date.now())})`:" (a trecut)"}`;
  // toate saptamanile de la "since" pana la cea curenta (si cea selectata, daca e mai noua)
  const lastWeek=[weekNow(),wk].sort().pop();const rows=[];let owedTotal=0,cashedTotal=0;
  for(const key of weeksFrom(sanc.since,lastWeek))for(const m of members){
    const r=recordFor(m.id,key),si=sanctionInfo(m,key,r);if(!si.count)continue;
    owedTotal+=si.owed;cashedTotal+=si.cashed;rows.push({m,key,r,si});
  }
  $("sancOwedTotal").textContent=money(owedTotal);$("sancCashedTotal").textContent=money(cashedTotal);
  const shown=rows.filter(x=>sancFilter==="all"||(sancFilter==="owed"?x.si.owed>0:x.key===wk))
    .sort((a,b)=>b.si.owed-a.si.owed||b.key.localeCompare(a.key)||a.m.name.localeCompare(b.m.name,"ro"));
  const body=$("sancBody");body.innerHTML="";
  for(const {m,key,r,si} of shown){
    const tr=document.createElement("tr");if(si.waived)tr.className="waived";
    const pay=r.paid?`Plătit ${fmtDate(new Date(r.paid_at).getTime())}`:`<span class="yellow">Neplătit</span><div class="sub">următoarea peste ${fmtLeft(si.next-Date.now())}</div>`;
    tr.innerHTML=`<td><div class="name">${escapeHtml(m.name)}</div><div class="sub">${escapeHtml(m.grade)}</div></td><td>${escapeHtml(key)}</td><td>${pay}</td><td>${si.count} × ${money(sanc.amount)}<div class="sub">${money(si.count*sanc.amount)}</div></td><td><strong class="${si.owed?"red":"green"}">${si.waived?"Anulată":money(si.owed)}</strong></td><td></td><td></td>`;
    const paidBox=document.createElement("input");paidBox.type="checkbox";paidBox.className="check";paidBox.checked=si.paidCount>=si.count;paidBox.disabled=!canEdit()||si.waived;
    paidBox.onchange=()=>updateRecord(m.id,{sanction_paid_count:paidBox.checked?si.count:0},key);
    tr.children[5].append(paidBox,document.createTextNode(paidBox.checked?" Plătită":si.paidCount?` ${si.paidCount} plătite`:" Neplătită"));
    const waiveBox=document.createElement("input");waiveBox.type="checkbox";waiveBox.className="check";waiveBox.checked=si.waived;waiveBox.disabled=!canEdit();
    waiveBox.onchange=()=>{if(waiveBox.checked&&!confirm(`Anulezi sancțiunile lui ${m.name} pentru ${key}?`)){waiveBox.checked=false;return}updateRecord(m.id,{sanction_waived:waiveBox.checked},key)};
    tr.children[6].append(waiveBox,document.createTextNode(si.waived?" Anulată":""));
    body.append(tr);
  }
  $("sancEmpty").style.display=shown.length?"none":"block";
  $("sancEmpty").textContent=sancFilter==="owed"?"Nimeni nu are sancțiuni neplătite.":"Nu există sancțiuni.";
}
function fillSancSettings(){if(!sancReady)return;$("sancAmount").value=sanc.amount;$("sancDay").value=String(sanc.day);$("sancHour").value=sanc.hour;$("sancSince").value=sanc.since}
async function saveSancSettings(){
  if(!canEdit()||!sancReady)return;
  const v={id:1,sanction_amount:Math.max(0,Number($("sancAmount").value)||0),deadline_day:Number($("sancDay").value),deadline_hour:Math.min(23,Math.max(0,Number($("sancHour").value)||0)),sanctions_since:$("sancSince").value||weekNow()};
  const {error}=await supabase.from("app_settings").upsert(v);if(error){alert(error.message);return}
  notify("Setările sancțiunilor au fost salvate");await loadData();
}
function money(n){return new Intl.NumberFormat("ro-RO").format(n)+" $"}
async function updateRecord(memberId,patch,week=$("week").value){
  if(!canEdit())return;const old=recordFor(memberId,week);const payload={member_id:memberId,week_key:week,status:old.status||"Activ",done:old.done||false,paid:old.paid||false,...patch,updated_at:new Date().toISOString()};
  const {data,error}=await supabase.from("weekly_records").upsert(payload,{onConflict:"member_id,week_key"}).select().single();if(error){alert(error.message);render();return}
  if(week===$("week").value)records[memberId]=data;allRecords[`${memberId}|${week}`]=data;render();
}
async function setMemberStatus(memberId,status){await updateRecord(memberId,{status})}
function showApp(){ $("loginView").classList.add("hidden");$("appView").classList.remove("hidden");$("userArea").classList.remove("hidden");$("roleLabel").textContent=isAdmin?"ADMINISTRATOR":"DOAR VIZUALIZARE";$("accessText").textContent=isAdmin?"Ai acces complet de administrare.":"Ai acces doar pentru vizualizare.";document.body.classList.toggle("is-admin",isAdmin)}
async function startSession(){
 const {data:{user},error}=await supabase.auth.getUser();if(error||!user)return;
 currentUser=user;
 if(needsPassword){$("loginView").classList.add("hidden");$("passwordEmail").textContent=user.email||"";$("passwordView").classList.remove("hidden");return}
 const {data:profile,error:pe}=await supabase.from("profiles").select("role,taker_name").eq("id",user.id).single();if(pe){await supabase.auth.signOut();throw pe}
 isAdmin=profile.role==="admin";myName=profile.taker_name||null;showApp();await loadData();
}
function openMember(id=null){editingId=id;const m=members.find(x=>x.id===id);$("dialogTitle").textContent=m?"Editează membru":"Adaugă membru";$("memberName").value=m?.name||"";$("memberRole").value=m?.grade||roles[0];$("memberStatus").value=weekRecord(id||"").status||"Activ";$("memberDialog").showModal()}
async function deleteMember(id){const m=members.find(x=>x.id===id);if(!confirm(`Ștergi membrul ${m.name}? Înregistrările săptămânale asociate vor fi șterse automat.`))return;const {error}=await supabase.from("members").delete().eq("id",id);if(error){alert(error.message);return}await loadData();notify("Membru șters")}
async function saveMember(e){e.preventDefault();if(!canEdit())return;const payload={name:$("memberName").value.trim(),grade:$("memberRole").value};let result;
 if(editingId)result=await supabase.from("members").update(payload).eq("id",editingId).select().single();else result=await supabase.from("members").insert(payload).select().single();
 if(result.error){alert(result.error.message);return}
 const id=editingId||result.data.id;await updateRecord(id,{status:$("memberStatus").value});$("memberDialog").close();await loadData();notify("Membru salvat")}
async function login(e){e.preventDefault();$("loginError").textContent="";const email=$("email").value.trim(),password=$("password").value;const {error}=await supabase.auth.signInWithPassword({email,password});if(error){$("loginError").textContent="Date de conectare incorecte sau cont neconfigurat.";return}try{await startSession()}catch(err){$("loginError").textContent=err.message}}
function setMode(mode){loginMode=mode;$("adminTab").classList.toggle("active",mode==="admin");$("viewerTab").classList.toggle("active",mode==="viewer");$("emailLabel").textContent=mode==="admin"?"E-mail administrator":"E-mail comun de vizualizare";$("email").placeholder=mode==="admin"?"adresa administratorului":"adresa contului comun";$("email").value=mode==="viewer"?"vizualizare@elburro.ro":""}
async function savePassword(e){e.preventDefault();$("passwordError").textContent="";const p=$("newPassword").value;
 if(p!==$("newPassword2").value){$("passwordError").textContent="Parolele nu coincid.";return}
 const {error}=await supabase.auth.updateUser({password:p});if(error){$("passwordError").textContent=error.message;return}
 needsPassword=false;history.replaceState(null,"",location.pathname);$("passwordView").classList.add("hidden");notify("Parola a fost salvată");
 try{await startSession()}catch(err){alert(err.message)}}
async function logout(){await supabase.auth.signOut();location.reload()}
$("adminTab").onclick=()=>setMode("admin");$("viewerTab").onclick=()=>setMode("viewer");$("loginForm").onsubmit=login;$("passwordForm").onsubmit=savePassword;$("logoutBtn").onclick=logout;
$("addBtn").onclick=()=>openMember();$("memberForm").onsubmit=saveMember;$("cancelBtn").onclick=()=>$("memberDialog").close();
$("refreshBtn").onclick=()=>loadData().catch(e=>alert(e.message));$("week").value=weekNow();$("week").onchange=()=>loadData().catch(e=>alert(e.message));$("search").oninput=render;$("filter").onchange=render;
$("amount").onchange=async()=>{if(!canEdit())return;const v=Math.max(0,Number($("amount").value)||0);const {error}=await supabase.from("app_settings").upsert({id:1,task_amount:v});if(error){alert(error.message);return}amount=v;render();notify("Valoarea taskului a fost actualizată")};
$("sancSave").onclick=()=>saveSancSettings().catch(e=>alert(e.message));
document.querySelectorAll("[data-sanc-filter]").forEach(b=>b.onclick=()=>{sancFilter=b.dataset.sancFilter;document.querySelectorAll("[data-sanc-filter]").forEach(x=>x.classList.toggle("active",x===b));renderSanctions()});
setInterval(()=>{if(!$("appView").classList.contains("hidden"))render()},60000); // sanctiunile si numaratoarea se actualizeaza singure
if(!configured){$("loginError").textContent="Aplicația nu este încă legată la Supabase. Urmează pașii din README."; $("loginForm").querySelector("button").disabled=true}
else{supabase=createClient(SUPABASE_URL,SUPABASE_ANON_KEY);supabase.auth.onAuthStateChange((event)=>{if(event==="PASSWORD_RECOVERY")needsPassword=true;setTimeout(()=>startSession().catch(console.error),0)});startSession().catch(e=>{$("loginError").textContent=e.message})}
