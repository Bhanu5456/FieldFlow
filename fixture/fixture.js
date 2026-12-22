const main=document.querySelector("main");
const step=Number(new URL(location.href).searchParams.get("step")||1);
const input=(label,type="text",more="")=>'<label>'+label+' <input name="'+label+'" type="'+type+'" required '+more+'></label>';
const options=(q,opts)=>'<label>'+q+' <select name="'+q+'" required><option value=""></option>'+opts.map(o=>'<option>'+o+'</option>').join("")+'</select></label>';
const employment=()=>'<fieldset data-record="Employment"><legend>Employment history</legend>'+input("Employer name")+input("Job designation")+input("Start date","date")+'</fieldset>';
const education=()=>'<fieldset data-record="Education"><legend>Education</legend>'+input("University")+input("Degree")+'</fieldset>';
const pages=[
 input("First name")+input("Last name")+input("Email","email")+input("Phone","tel",'pattern="[+]?[0-9]{7,15}"'),
 employment()+'<button type="button" id="work">Add employment record</button>'+education()+'<button type="button" id="school">Add education record</button>'+input("Resume","file"),
 '<fieldset><legend>Legally authorized to work</legend><label><input type="radio" name="auth" value="Yes" required>Yes</label><label><input type="radio" name="auth" value="No">No</label></fieldset>'+options("Currently require sponsorship",["Yes","No"])+'<div id="conditional"></div>'+options("Protected veteran status",["Protected veteran","Not a protected veteran","Decline to answer"])+input("Preferred interview time"),
 '<h2>Review your application</h2><dl></dl>'
];
if(step===5){main.textContent="Your application has been received. Reference FW-FIXTURE."}
else{
 main.innerHTML='<form>'+pages[step-1]+'<button>'+ (step===4?'Submit application':'Save and continue')+'</button></form>';
 const form=main.querySelector("form");
 document.querySelector("#work")?.addEventListener("click",e=>e.target.insertAdjacentHTML("beforebegin",employment()));
 document.querySelector("#school")?.addEventListener("click",e=>e.target.insertAdjacentHTML("beforebegin",education()));
 form.addEventListener("change",e=>{if(e.target.name==="Currently require sponsorship")document.querySelector("#conditional").innerHTML=e.target.value==="Yes"?input("Work authorization status"):""});
 if(step===4){
   for(const [key,val] of JSON.parse(sessionStorage.getItem("fixture-review")||"[]")){
     const dt=document.createElement("dt"),dd=document.createElement("dd");dt.textContent=key;dd.textContent=val;document.querySelector("dl").append(dt,dd)
   }
 }
 form.onsubmit=e=>{
   e.preventDefault();
   const saved=step===1?[]:JSON.parse(sessionStorage.getItem("fixture-review")||"[]");
   sessionStorage.setItem("fixture-review",JSON.stringify([...saved,...[...new FormData(form)].map(([k,v])=>[k,v instanceof File?v.name:v])]));
   location.search="?step="+(step+1)
 }
}

