const $=id=>document.getElementById(id);
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
let token="",session=null,epoch=0,pending=null,review="",busy=false;
const win=awaitWindow();
async function awaitWindow(){return (await chrome.windows.getCurrent()).id}
async function store(){await chrome.storage.session.set({["run"+await win]:session})}
async function api(path,method="GET",body){
  const res=await fetch("http://localhost:8000"+path,{method,headers:{"Content-Type":"application/json",Authorization:"Bearer "+(session?.workspaceToken || token)},body:body===undefined?undefined:JSON.stringify(body)});
  if(!res.ok){const e=await res.json().catch(()=>({}));throw Error(e.detail||res.statusText)}
  return res.json()
}
function ui(){
  $("login").hidden=!!token||!!session;$("setup").hidden=!token||!!session;$("controls").hidden=!session;$("logout").hidden=!token||!!session;
  $("target").textContent=session?.origin||""
}
function showStatus(message, tone = "info") {
  $("status").textContent = message;
  $("status").dataset.tone = tone;
}
function report(error) {
  if (error.name !== "AbortError") showStatus(error.message || String(error), "error");
}
const stageLabels = {
  BROWSER_OPENED: "Reading the employer page…",
  FIELDS_ANALYZED: "Checking fields against your profile…",
  NAVIGATING_NEXT_PAGE: "Continuing to the next step…",
  SUBMITTING: "Waiting for employer confirmation…",
  SUBMITTED: "Application submitted. Confirmation received.",
  CANCELLED: "Session ended. You can start a new application.",
  READY_FOR_REVIEW: "Review the completed form in the employer tab before approving submission.",
  PAUSED: "Paused. Make your changes in the employer tab, then resume.",
  AUTHENTICATION_REQUIRED: "Sign in on the employer’s site, then resume.",
  CAPTCHA_DETECTED: "Complete the verification in the employer tab, then resume.",
  USER_INPUT_REQUIRED: "Your input is needed to continue.",
};
function bind(id,fn){$(id).onclick=()=>Promise.resolve().then(fn).catch(report)}
async function event(stage,extra={}){
  const s=session;
  if(!s)return;
  await api("/sessions/"+s.id+"/event","POST",{stage,page:s.page,...extra});
  if (s !== session) return;
  const needsReview = ["READY_FOR_REVIEW", "PAUSED", "AUTHENTICATION_REQUIRED", "CAPTCHA_DETECTED", "USER_INPUT_REQUIRED"].includes(stage);
  const tone = stage === "SUBMITTED" ? "success" : needsReview ? "review" : "info";
  showStatus(extra.error || stageLabels[stage] || stage.replaceAll("_", " ").toLowerCase(), tone);
}
async function action(method,args=[]){
  const s=session;
  const result=await chrome.scripting.executeScript({target:{tabId:s.tab},func:async(origin,method,args,applicationUrl)=>{
    if(location.origin!==origin)throw Error("Career site changed. Start a new application session.");
    if (applicationUrl && method !== "inspect") {
      const expected = new URL(applicationUrl);
      const actual = new URL(location.href);
      if (actual.pathname !== expected.pathname || ["for", "token"].some(key => expected.searchParams.get(key) !== actual.searchParams.get(key))) {
        throw Error("The selected job changed. Return to the original application.");
      }
    }
    return globalThis.fieldwork[method](...args)
  },args:[s.origin,method,args,s.applicationUrl || null]});
  if(result[0]?.error||result[0]?.result===undefined)throw Error("Browser action interrupted. Inspect the employer tab and resume.");
  return result[0].result
}
async function inspect(){
  const target={tabId:session.tab};
  const [{result:loaded}]=await chrome.scripting.executeScript({target,func:()=>!!globalThis.fieldwork});
  if(!loaded)await chrome.scripting.executeScript({target,files:["engine.js"]});
  return action("inspect")
}
function fingerprint(s){return JSON.stringify([s.path,s.fields.map(f=>[f.label,f.type,f.section,f.index]),s.next,s.submit])}
function guard(id){if(id!==epoch||!session)throw new DOMException("Paused","AbortError")}
async function loop(){
  if(busy)throw Error("Finishing the current browser action. Try resume again.");
  busy=true;const id=++epoch;const visited=new Set();pending=null;review="";$("approve").hidden=true;$("question").hidden=true;
  const failedFields = new Set();
  try{
    await event("BROWSER_OPENED");
    for(let attempt=0;attempt<300;attempt++){
      guard(id);const snap=await inspect();guard(id);
      if(snap.blocked){await event(snap.blocked);return}
      const sign=fingerprint(snap),fields=snap.fields;
      const counts={detected:fields.length,completed:fields.filter(f=>f.filled&&!f.invalid).length};
      $("progress").max=counts.detected||1;$("progress").value=counts.completed;$("detail").textContent="Page "+session.page+" · "+counts.completed+" of "+counts.detected+" fields filled";
      await event("FIELDS_ANALYZED",{...counts,pending:"",error:""});
      const unresolved=fields.map((f,i)=>({f,i})).filter(({f})=>!f.filled||f.invalid);
      const answers=unresolved.length?await api("/sessions/"+session.id+"/resolve","POST",{origin:snap.origin,fields:unresolved.map(x=>x.f)}):[];
      guard(id);
      let changed=false;
      let question=null;
      for(let k=0;k<unresolved.length;k++){
        const {f,i}=unresolved[k],a=answers[k];
        if(!f.required&&!a.value&&!f.invalid&&!/veteran|disability|ethnicity|gender|race|hispanic|military/i.test(f.label))continue;
        let verified=false;
        const fieldKey = JSON.stringify([sign,i,a.value]);
        if(!a.confirm&&!f.invalid&&!failedFields.has(fieldKey)){
          const file=a.source==="document"?await api("/documents/"+encodeURIComponent(a.value)):null;
          guard(id);verified=await action("fill",[i,f,a.value,file]);guard(id)
          if (!verified) failedFields.add(fieldKey);
        }
        if(verified){changed=true;break}
        if (!question) question = {f,i,sign,a};
      }
      if(changed)continue;
      if (question) {
        pending=question;
        const {f,a}=question;
        const filePrompt = f.type === "file";
        const hint = filePrompt ? "Choose the file in the employer tab, then resume." : f.options.join(" / ");
        $("prompt").textContent = [f.label, hint].filter(Boolean).join(" · ");
        $("answer").hidden = filePrompt;
        $("reuse").parentElement.hidden = filePrompt;
        $("confirm").hidden = filePrompt;
        $("answer").value=a.source==="document"?"":a.value||"";$("reuse").checked=false;
        $("choices").replaceChildren(...f.options.map(v=>Object.assign(document.createElement("option"),{value:v})));
        $("question").hidden=false;await event("USER_INPUT_REQUIRED",{pending:f.label});return
      }
      if(snap.errors){await event("USER_INPUT_REQUIRED",{error:"Inspect the employer validation messages and resume."});return}
      let next=snap.next&&!snap.submit?"next":!fields.length&&snap.apply&&!snap.submit?"apply":null;
      const sizes=session.sizes||{};
      for(const section of snap.additions){
        const n=new Set(fields.filter(f=>f.section===section).map(f=>f.index)).size;
        if(n<(sizes[section]||0)){next=section;break}
      }
      if(snap.submit&&!next){review=sign;await event("READY_FOR_REVIEW",counts);$("approve").hidden=false;return}
      if(!next||visited.has(sign)||session.page>=40){await event("PAUSED",{error:"Inspect the page and continue manually."});return}
      visited.add(sign);await event("NAVIGATING_NEXT_PAGE");guard(id);
      if(!await action("click",[next]))throw Error("Navigation button changed.");
      let advanced=false;
      for(let retry=0;retry<25;retry++){
        await sleep(300);guard(id);
        try{if(fingerprint(await inspect())!==sign){advanced=true;break}}catch{}
      }
      if(!advanced){await event("USER_INPUT_REQUIRED",{error:"Page did not advance. Check required fields and validation."});return}
      if(["apply","next"].includes(next))session.page++;await store()
    }
    await event("PAUSED",{error:"Action limit reached."})
  }finally{busy=false}
}
$("login").onsubmit=async e=>{e.preventDefault();try{const r=await api("/auth/login","POST",{email:$("email").value,password:$("password").value});token=r.token;$("password").value="";await chrome.storage.session.set({token});await initialize()}catch(e){report(e)}};
async function initialize(){
  const saved=await chrome.storage.session.get(["token","run"+await win]);token=saved.token||"";session=saved["run"+await win]||null;
  if (token || session?.workspaceToken) {
    const schema = await api("/schema");
    $("country").replaceChildren(...schema.countries.map(country => new Option(country, country)));
    showStatus(session ? "Session restored. Inspect the tab and resume." : "Open an employer application and start AI Apply.");
  }
  ui();
}
async function startWorkspaceRun() {
  const key = "run" + await win;
  await navigator.locks.request("fieldwork-launch-" + key, async () => {
    const run = (await chrome.storage.session.get(key))[key];
    if (!run?.autoStart) return;
    session = { ...run, autoStart: false };
    await store();
    ui();
    const id = ++epoch;
    showStatus("Opening the employer’s application…");
    try {
      for (let attempt = 0; attempt < 100; attempt++) {
        guard(id);
        const tab = await chrome.tabs.get(run.tab);
        if (tab.status === "complete" && tab.url === run.applicationUrl) break;
        if (attempt === 99) throw Error("The form has not finished opening. Check the employer tab and resume.");
        await sleep(200);
      }
      guard(id);
      await loop();
    } catch (error) {
      if (error.name === "AbortError" || session?.id !== run.id) return;
      await event("PAUSED", { error: error.message });
    }
  });
}
bind("start",async()=>{
  const [tab]=await chrome.tabs.query({active:true,currentWindow:true});const url=new URL(tab.url);
  const r=await api("/sessions","POST",{url:url.href,country:$("country").value,title:tab.title,semantic:$("semantic").checked});
  const sizes=await api("/record-counts");session={id:r.id,origin:url.origin,employer:r.employer,tab:tab.id,page:1,sizes,country:$("country").value};
  await store();ui();await loop()
});
bind("pause",async()=>{epoch++;review="";pending=null;$("approve").hidden=true;$("question").hidden=true;await event("PAUSED")});
bind("resume",loop);
bind("confirm",async()=>{
  const item=pending;if(!item)return;
  const snap=await inspect();if(fingerprint(snap)!==item.sign)throw Error("The form changed. Resume to inspect it again.");
  const value=$("answer").value;
  if(!value||!await action("fill",[item.i,item.f,value,null]))throw Error("Check the value or edit this field in the employer tab, then resume.");
  if($("reuse").checked)await api("/library","POST",{question:item.f.label,answer:value,reuse:true,country:session.country,employer:session.employer,answer_type:item.f.type});
  await loop()
});
bind("approve",async()=>{
  if(!review)return;
  const snap=await inspect();if(fingerprint(snap)!==review||snap.errors||snap.blocked||snap.fields.some(f=>f.invalid||(f.required&&!f.filled)))throw Error("Review page changed. Resume before submitting.");
  $("approve").hidden=true;review="";await event("SUBMITTING",{approved:true});
  if(!await action("click",["submit"]))throw Error("Submission control changed.");
  for(let i=0;i<30;i++){await sleep(400);let final;try{final=await inspect()}catch{continue}
    if(final.evidence&&!snap.evidence){await event("SUBMITTED",{evidence:final.evidence});session=null;await store();ui();return}}
  showStatus("Submission attempted. Check the employer page for confirmation before taking further action.", "review");
});
bind("cancel",async()=>{epoch++;await event("CANCELLED");session=null;await store();ui()});
bind("logout",async()=>{
  epoch++;
  session = null;
  token = "";
  await chrome.storage.session.clear();
  showStatus("Sign in with your Fieldwork account.");
  ui();
});
const initialized = initialize();
chrome.storage.onChanged.addListener(async (changes, area) => {
  if (area === "session" && changes["run" + await win]?.newValue?.autoStart) {
    initialized.then(startWorkspaceRun).catch(report);
  }
});
initialized.then(startWorkspaceRun).catch(report);

