// Runs in the extension's isolated world. Credentials and the full profile stay outside the page.
globalThis.fieldwork = (() => {
  const label = el => el.getAttribute("aria-label") || (el.getAttribute("aria-labelledby")||"").split(/\s+/).map(id=>el.getRootNode().getElementById?.(id)?.textContent||"").join(" ").trim() ||
    [...(el.labels||[])].map(l=>l.textContent.replace(l.querySelector("select")?.textContent||"\u0000","")).join(" ").trim() || el.placeholder || el.name || "";
  const clean = s => s.replace(/[\s*]+/g," ").trim();
  const answeredUnchecked=new WeakSet();
  function selectedOption(el) {
    return el.closest(".select__control")?.querySelector(".select__single-value")?.textContent.trim() || "";
  }
  const visible = el => !!el.getClientRects().length && getComputedStyle(el).visibility!=="hidden" && !el.closest("[hidden],[inert],[aria-hidden=true]");
  const all = (selector,root=document) => {
    const items=[...root.querySelectorAll(selector)];
    for(const el of root.querySelectorAll("*")){
      if(el.shadowRoot)items.push(...all(selector,el.shadowRoot));
      if(el.tagName==="IFRAME" && visible(el)){try{if(el.contentDocument)items.push(...all(selector,el.contentDocument))}catch{}}
    }
    return items.filter(visible)
  };
  const buttons=()=>all("button,input[type=submit],input[type=button],a,[role=button]").filter(el=>!el.disabled);
  const caption=el=>clean(el.innerText||el.value||el.getAttribute("aria-label")||"");
  const matchButton=pattern=>buttons().filter(el=>pattern.test(caption(el)));
  const patterns={next:/^(next|continue|save (and|&) continue|next step)$/i, submit:/^(submit application|send application|submit)$/i,apply:/^(apply|apply now|apply for this job)$/i};
  const group=el=>el.closest("fieldset,[role=group],[role=radiogroup]");
  function collect(){
    const inputs=all("input,textarea,select,[role=combobox]").filter(el=>!el.disabled&&!el.readOnly&&!["hidden","submit","button","reset","password","search"].includes(el.type));
    const fields=[];
    for(const el of inputs){
      const type=el.getAttribute("role")==="combobox"?"combobox":el.type||"text";
      const peers=type==="radio"?inputs.filter(e=>e.type==="radio"&&e.name===el.name&&e.form===el.form&&e.getRootNode()===el.getRootNode()):[el];
      if(peers[0]!==el)continue;
      const container=group(el);
      const legend=container?.querySelector("legend")?.textContent||container?.getAttribute("aria-label")||"";
      const uploadLabel=type==="file" && el.getRootNode().getElementById?.("upload-label-"+el.id)?.textContent;
      const question=clean(type==="radio"?legend||el.name:uploadLabel || label(el));
      const record=el.closest("[data-record],fieldset");
      const heading=(record?.getAttribute("data-record")||record?.querySelector("legend")?.textContent||"").toLowerCase();
      const education=el.id.match(/^(?:school|degree|discipline|education_start_date|education_end_date)--(\d+)$/);
      const section=education||/education/.test(heading)?"Education":/^employment$|employment history|work experience|employment record/.test(heading)?"Employment":"";
      const index=education?Number(education[1]):section?[...new Set(inputs.map(e=>e.closest("[data-record],fieldset")).filter(r=>r&&(r.getAttribute("data-record")||r.querySelector("legend")?.textContent||"").toLowerCase().replace(/\d+/g,"")===heading.replace(/\d+/g,"")))].indexOf(record):0;
      const options=type==="radio"?peers.map(e=>clean(label(e))):el.options?[...el.options].filter(o=>o.value).map(o=>clean(o.text)): [];
      const filled=type==="checkbox"?el.checked||(!el.required&&answeredUnchecked.has(el)):type==="radio"?peers.some(e=>e.checked):type==="file"?el.files.length>0:
        type==="combobox"&&el.closest(".select__control")?!!selectedOption(el):!!el.value?.trim();
      fields.push({el,peers,label:question.slice(0,300),section,index,type,options,required:peers.some(e=>e.required||e.getAttribute("aria-required")==="true"),filled,invalid:filled&&(el.validity?.valid===false||el.getAttribute("aria-invalid")==="true")})
    }
    return fields
  }
  function inspect(){
    const fields=collect().map(({el,peers,...f})=>f);
    const body=document.body.innerText;
    const evidence=body.match(/(?:your application has been (?:submitted|received)|thank you for applying|application submitted successfully)(?:[^\n]{0,80})/i)?.[0]||"";
    const blocked=all("input[type=password],input[autocomplete=one-time-code]").length?"AUTHENTICATION_REQUIRED":
      all("iframe[src*=recaptcha],iframe[src*=hcaptcha],iframe[src*=challenges]").length||/verify you are human|complete the captcha/i.test(body)?"CAPTCHA_DETECTED":"";
    const errors=all("[aria-invalid=true],.field-error,[role=alert]").filter(e=>e.getAttribute("aria-invalid")==="true"||e.textContent.trim()).length;
    return {fields,blocked,errors,evidence,origin:location.origin,path:location.pathname,
      next:matchButton(patterns.next).length===1,submit:matchButton(patterns.submit).length===1,apply:matchButton(patterns.apply).length===1,
      additions:["Education","Employment"].filter(s=>addButtons(s).length===1)}
  }
  function addButtons(section){return matchButton(section==="Education"?/^add (another )?(education|school)( record)?$/i:/^add (another )?(employment|experience|work experience)( record)?$/i)}
  function click(action){
    const choices=patterns[action]?matchButton(patterns[action]):addButtons(action);
    if(choices.length!==1)return false;
    const button=choices[0];
    if(action==="next"&&/by (clicking|continuing|proceeding)|constitutes (your )?(consent|agreement)/i.test((button.form||button.parentElement).innerText))return false;
    choices[0].click();return true
  }
  async function fill(pos,expected,value,file){
    const f=collect()[pos];
    if(!f||f.label!==expected.label||f.type!==expected.type||f.index!==expected.index||f.section!==expected.section)return false;
    const el=f.el;
    el.scrollIntoView({block:"center"});el.focus();
    const compare=(a,b)=>clean(String(a)).toLowerCase()===clean(String(b)).toLowerCase();
    let verify;
    if(f.type==="file"){
      if(!file)return false;
      const bytes=Uint8Array.from(atob(file.data),s=>s.charCodeAt(0));
      const transfer=new DataTransfer();transfer.items.add(new File([bytes],file.name,{type:file.mime}));el.files=transfer.files;
      verify=()=>el.files[0]?.name===file.name&&el.files[0]?.size===bytes.length
    }else if(f.type==="radio"){
      const matches=f.peers.filter(e=>compare(label(e),value));if(matches.length!==1)return false;
      matches[0].click();verify=()=>matches[0].checked
    }else if(f.type==="checkbox"){
      if(!["yes","true","no","false"].includes(String(value).toLowerCase()))return false;
      const desired=/^(yes|true)$/i.test(value);if(el.checked!==desired)el.click();if(!desired)answeredUnchecked.add(el);verify=()=>el.checked===desired
    }else if(el.options){
      const opts=[...el.options].filter(o=>compare(o.text,value)&&!o.disabled);if(opts.length!==1)return false;
      el.value=opts[0].value;verify=()=>el.value===opts[0].value
    }else if(f.type==="combobox"){
      el.click();if(el.tagName==="INPUT"){
        Object.getOwnPropertyDescriptor(Object.getPrototypeOf(el),"value").set.call(el,String(value));
        el.dispatchEvent(new Event("input",{bubbles:true}))
      }
      let opts=[];
      for(let attempt=0;attempt<8;attempt++){
        await new Promise(resolve=>setTimeout(resolve,150));
        const list=el.getRootNode().getElementById?.(el.getAttribute("aria-controls"));
        opts=all('[role=option]',list||el.getRootNode()).filter(option=>compare(option.textContent,value));
        if(opts.length)break
      }
      if(opts.length!==1){el.blur();return false}
      opts[0].click();verify=()=>compare(el.closest(".select__control")?selectedOption(el):el.value||el.textContent,value)
    }else{
      const setter=Object.getOwnPropertyDescriptor(Object.getPrototypeOf(el),"value")?.set;
      if(!setter)return false;
      setter.call(el,String(value));verify=()=>el.value===String(value)
    }
    for(const evt of ["input","change"])el.dispatchEvent(new Event(evt,{bubbles:true,composed:true}));
    el.blur();await new Promise(r=>setTimeout(r,50));
    return !!verify()&&el.isConnected&&el.validity?.valid!==false&&el.getAttribute("aria-invalid")!=="true"
  }
  return {inspect,fill,click}
})();

