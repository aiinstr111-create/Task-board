const STATUS=[["planned","Заплановано"],["todo","До виконання"],["progress","У процесі"],["review","На перевірці"],["done","Виконано"]];
const PRIORITY={low:"Низький",medium:"Середній",high:"Високий",urgent:"Терміновий"};
let tasks=[],people=[],currentView="board",query="",peopleQuery="";
const $=id=>document.getElementById(id);
const uid=()=>crypto.randomUUID?crypto.randomUUID():"task-"+Date.now()+"-"+Math.random().toString(16).slice(2);
const esc=s=>String(s??"").replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
function toast(msg){const el=$("toast");el.textContent=msg;el.classList.add("show");setTimeout(()=>el.classList.remove("show"),2200)}
function fmtDate(d){if(!d)return "Без дедлайну";return new Date(d+"T00:00:00").toLocaleDateString("uk-UA",{day:"2-digit",month:"short",year:"numeric"})}
function filtered(){return tasks.filter(t=>!t.archived&&[t.title,t.description,t.assignee].join(" ").toLowerCase().includes(query))}
async function persist(t){t.updatedAt=new Date().toISOString();await TaskDB.put(t);try{if(TaskSync.isSignedIn())await TaskSync.push(t)}catch(e){console.warn("Cloud sync pending:",e.message)}}
async function load(){tasks=await TaskDB.all();people=await TaskDB.peopleAll();render();renderPersonnel();updateConnection();try{await TaskSync.getSession();updateAuthUi();await tryCloudPull()}catch(e){console.warn(e)}}
function taskFromCloud(r){return {id:r.id,title:r.title,description:r.description||"",status:r.status,priority:r.priority,deadline:r.deadline||"",assignee:r.assignee||"",comment:r.comment||"",checklist:Array.isArray(r.checklist)?r.checklist:[],statusBeforeChecklist:r.status_before_checklist||"",archived:!!r.archived,updatedAt:r.updated_at};}
function personFromCloud(r){return {id:r.id,callsign:r.callsign,status:r.status,dayoffFrom:r.dayoff_from||"",dayoffTo:r.dayoff_to||"",leaveFrom:r.leave_from||"",leaveTo:r.leave_to||"",archived:!!r.archived,updatedAt:r.updated_at};}
async function applyCloudSnapshot(data){
 // For signed-in workspaces, the cloud snapshot is authoritative. Replacing
 // the local stores also removes records deleted on another device.
 await TaskDB.clearAll();
 for(const r of data.tasks||[])await TaskDB.put(taskFromCloud(r));
 for(const r of data.people||[])await TaskDB.peoplePut(personFromCloud(r));
 tasks=await TaskDB.all();people=await TaskDB.peopleAll();render();updateConnection();
}
let realtimeRefreshTimer=null;
async function tryCloudPull(){if(!TaskSync.isSignedIn()||!navigator.onLine)return;try{const data=await TaskSync.syncAll(tasks,people);await applyCloudSnapshot(data);TaskSync.startRealtime(async(type)=>{if(type==='connected'){updateConnection();return;}if(realtimeRefreshTimer)clearTimeout(realtimeRefreshTimer);realtimeRefreshTimer=setTimeout(async()=>{try{const localT=await TaskDB.all(),localP=await TaskDB.peopleAll();const fresh=await TaskSync.syncAll(localT,localP);await applyCloudSnapshot(fresh);}catch(e){console.warn('Realtime refresh:',e.message)}},350);});}catch(e){console.warn("Cloud sync:",e.message);}}

function updateConnection(){const online=navigator.onLine;$("connectionDot").classList.toggle("online",online);$("connectionLabel").textContent=online?"Інтернет доступний":"Офлайн режим";$("syncLabel").textContent=!TaskSync.configured()?"Supabase не налаштовано":TaskSync.isSignedIn()?"Акаунт підключено · синхронізація":"Увійдіть для синхронізації"}
function updateAuthUi(){
 const u=TaskSync.getUser(),ws=TaskSync.getWorkspace(),signed=!!u;
 const callsign=u?.user_metadata?.callsign||u?.user_metadata?.display_name||u?.email?.split("@")[0]||"Учасник";
 $("authButton").textContent=signed?"Акаунт · "+callsign:"Увійти";
 $("authStatus").textContent=signed?"Виконано вхід: "+callsign:"Не виконано вхід";
 $("profileCallsign").textContent=signed?callsign:"Гість";
 $("profileAvatar").textContent=signed?callsign.trim().slice(0,2).toUpperCase():"TB";
 $("profileRole").textContent=!signed?"Не виконано вхід":ws.role==="admin"?"Адміністратор спільної дошки":"Учасник спільної дошки";
 $("profileConnection").textContent=signed?"АКАУНТ ПІДКЛЮЧЕНО":"ЛОКАЛЬНИЙ РЕЖИМ";
 $("drawerCallsign").textContent=signed?callsign:"Гість";$("drawerAvatar").textContent=signed?callsign.trim().slice(0,2).toUpperCase():"TB";$("drawerRole").textContent=!signed?"Не виконано вхід":ws.role==="admin"?"Адміністратор":"Учасник";$("drawerStatusText").textContent=signed?"Акаунт підключено":"Локальний режим";$("drawerStatusDot").classList.toggle("online",signed&&navigator.onLine);$("drawerSignOutBtn").classList.toggle("hidden",!signed);
 $("signOutBtn").classList.toggle("hidden",!signed);
 $("accountAdminSection").classList.toggle("hidden",!signed||ws.role!=="admin");
 if(signed)renderWorkspaceAdmin().catch(e=>console.warn(e));
}

async function renderWorkspaceAdmin(){if(!TaskSync.isSignedIn())return;const ws=TaskSync.getWorkspace();$("adminTools").classList.toggle("hidden",ws.role!=="admin");if(ws.role!=="admin")return;const [members,allInvites]=await Promise.all([TaskSync.listMembers(),TaskSync.listInvites()]);const invites=allInvites.filter(i=>!i.revoked_at);$("memberList").innerHTML=members.map(m=>`<div class="member-row"><div><b>${esc(m.callsign||m.email||m.user_id)}</b><small>${m.role==="admin"?"Адміністратор":"Учасник"} · ${new Date(m.joined_at).toLocaleDateString("uk-UA")}</small></div>${m.user_id!==TaskSync.getUser().id?`<button class="outline-btn" data-revoke-member="${esc(m.user_id)}">Відкликати</button>`:"Ви"}</div>`).join("")||'<div class="muted">Немає учасників</div>';
 $("inviteList").innerHTML=invites.map(i=>`<div class="member-row"><div><b>${i.used_at?"Використане":i.revoked_at?"Відкликане":new Date(i.expires_at)<new Date()?"Прострочене":"Активне запрошення"}</b><small>Діє до ${new Date(i.expires_at).toLocaleDateString("uk-UA")}</small></div>${!i.used_at&&!i.revoked_at&&new Date(i.expires_at)>new Date()?`<button class="outline-btn" data-revoke-invite="${esc(i.id)}">Відкликати</button>`:""}</div>`).join("")||'<div class="muted">Запрошень поки немає</div>';
 $("memberList").querySelectorAll("[data-revoke-member]").forEach(b=>b.onclick=async()=>{if(!confirm("Відкликати доступ цього учасника?"))return;try{await TaskSync.revokeMember(b.dataset.revokeMember);await renderWorkspaceAdmin();toast("Доступ відкликано")}catch(e){toast(e.message)}});
 $("inviteList").querySelectorAll("[data-revoke-invite]").forEach(b=>b.onclick=async()=>{try{await TaskSync.revokeInvite(b.dataset.revokeInvite);await renderWorkspaceAdmin();toast("Запрошення відкликано")}catch(e){toast(e.message)}});
}

function render(){renderMetrics();renderBoard();renderCalendar();renderStats();renderArchive();renderPersonnel()}
function renderMetrics(){const active=tasks.filter(t=>!t.archived);$("totalCount").textContent=active.length;$("activeCount").textContent=active.filter(t=>["todo","progress","review"].includes(t.status)).length;$("urgentCount").textContent=active.filter(t=>t.priority==="urgent").length;$("doneCount").textContent=active.filter(t=>t.status==="done").length}
function card(t){const items=Array.isArray(t.checklist)?t.checklist:[],done=items.filter(x=>x.done).length,pct=items.length?Math.round(done/items.length*100):0;return `<article class="task-card" data-id="${esc(t.id)}"><div class="task-title">${esc(t.title)}</div>${t.description?`<div class="task-desc">${esc(t.description)}</div>`:""}${items.length?`<div class="task-progress"><div class="task-progress-label"><span>Виконання пунктів</span><b>${done}/${items.length} · ${pct}%</b></div><div class="task-progress-track"><span style="width:${pct}%"></span></div></div>`:""}<div class="task-meta"><span class="pill priority-${t.priority}">${PRIORITY[t.priority]}</span>${t.deadline?`<span class="pill deadline">◷ ${fmtDate(t.deadline)}</span>`:""}</div><div class="card-bottom"><span>${t.assignee?`Відповідальний: ${esc(t.assignee)}`:"Не призначено"}</span><span>✎</span></div>${t.comment?`<div class="task-desc">Примітка: ${esc(t.comment)}</div>`:""}</article>`}
function renderBoard(){const list=filtered();$("board").innerHTML=STATUS.map(([key,label])=>{const arr=list.filter(t=>t.status===key);return `<div class="column"><div class="column-head"><span>${label.toUpperCase()}</span><span class="count">${arr.length}</span></div>${arr.length?arr.map(card).join(""):'<div class="empty">Немає завдань</div>'}</div>`}).join("");$("board").querySelectorAll(".task-card").forEach(el=>el.addEventListener("click",()=>openTask(el.dataset.id)))}
function renderCalendar(){const list=tasks.filter(t=>!t.archived&&t.deadline).sort((a,b)=>a.deadline.localeCompare(b.deadline));$("calendarList").innerHTML=list.length?list.map(t=>`<div class="calendar-row"><div><b>${esc(t.title)}</b><div class="muted">${fmtDate(t.deadline)} · ${STATUS.find(s=>s[0]===t.status)?.[1]||""}</div></div><span class="pill priority-${t.priority}">${PRIORITY[t.priority]}</span></div>`).join(""):'<div class="empty">Завдань із дедлайнами поки немає</div>'}
function renderStats(){const active=tasks.filter(t=>!t.archived);$("statsPanel").innerHTML=STATUS.map(([key,label])=>{const n=active.filter(t=>t.status===key).length,p=active.length?Math.round(n/active.length*100):0;return `<div class="stats-box"><span class="muted">${label}</span><strong>${n}</strong><div class="bar"><span style="width:${p}%"></span></div><div class="muted">${p}% від усіх активних</div></div>`}).join("")}
function renderArchive(){const list=tasks.filter(t=>t.archived);$("archiveList").innerHTML=list.length?list.map(t=>`<div class="archive-row"><div><b>${esc(t.title)}</b><div class="muted">${STATUS.find(s=>s[0]===t.status)?.[1]||""}</div></div><button class="outline-btn" data-restore="${esc(t.id)}">Відновити</button></div>`).join(""):'<div class="empty">Архів порожній</div>';$("archiveList").querySelectorAll("[data-restore]").forEach(b=>b.onclick=async()=>{const t=tasks.find(x=>x.id===b.dataset.restore);t.archived=false;await persist(t);tasks=await TaskDB.all();render()})}

const PERSON_STATUS={available:"В наявності",duty:"Наряд",trip:"На виїзді",dayoff:"Вихідний",leave:"Відпустка",other:"Інший / не вказано"};
function inRange(from,to){const n=new Date();n.setHours(0,0,0,0);return !!from&&!!to&&new Date(from+"T00:00:00")<=n&&new Date(to+"T23:59:59")>=n}
function renderPersonnel(){const a=people.filter(p=>!p.archived),c={total:a.length,available:0,duty:0,trip:0,dayoff:0,leave:0};a.forEach(p=>{if(p.status==="available")c.available++;if(p.status==="duty")c.duty++;if(p.status==="trip")c.trip++;if(p.status==="dayoff"&&inRange(p.dayoffFrom,p.dayoffTo))c.dayoff++;if(p.status==="leave"&&inRange(p.leaveFrom,p.leaveTo))c.leave++;});
 const m=[["КІЛЬКІСТЬ",c.total,"total"],["В НАЯВНОСТІ",c.available,"available"],["НАРЯД",c.duty,"duty"],["НА ВИЇЗДІ",c.trip,"trip"],["ВИХІДНИЙ",c.dayoff,"dayoff"],["ВІДПУСТКА",c.leave,"leave"]];$("personnelMetrics").innerHTML=m.map(([l,n,k])=>`<article class="person-metric metric-${k}"><small>${l}</small><strong>${n}</strong></article>`).join("");
 const list=a.filter(p=>(p.callsign||p.name||"").toLowerCase().includes(peopleQuery));$("personnelList").innerHTML=list.length?list.map(p=>{const d=p.status==="dayoff"&&p.dayoffFrom&&p.dayoffTo?`Вихідний: ${fmtDate(p.dayoffFrom)} — ${fmtDate(p.dayoffTo)}`:p.status==="leave"&&p.leaveFrom&&p.leaveTo?`Відпустка: ${fmtDate(p.leaveFrom)} — ${fmtDate(p.leaveTo)}`:"";const displayName=p.callsign||p.name||"";const initials=displayName.trim().slice(0,2).toUpperCase();return `<article class="person-card" data-person="${esc(p.id)}"><div class="person-card-top"><span class="person-avatar">${esc(initials)}</span><span class="person-status status-${esc(p.status)}">${PERSON_STATUS[p.status]||PERSON_STATUS.other}</span></div><b class="person-name">${esc(displayName)}</b>${d?`<div class="person-dates">${esc(d)}</div>`:""}<div class="person-edit-hint">Відкрити картку　↗</div></article>`}).join(""):'<div class="empty personnel-empty">Записів поки немає. Додайте першу людину.</div>';
 $("personnelList").querySelectorAll("[data-person]").forEach(el=>el.onclick=()=>openPerson(el.dataset.person));}
function openPerson(id){const p=people.find(x=>x.id===id);$("personDialogTitle").textContent=p?"Редагувати запис":"Новий запис";$("personId").value=p?.id||"";$("personName").value=p?.callsign||p?.name||"";$("personStatus").value=p?.status||"available";$("dayoffFrom").value=p?.dayoffFrom||"";$("dayoffTo").value=p?.dayoffTo||"";$("leaveFrom").value=p?.leaveFrom||"";$("leaveTo").value=p?.leaveTo||"";$("deletePerson").style.display=p?"":"none";togglePersonDates();$("personDialog").showModal();}
function togglePersonDates(){const s=$("personStatus").value;$("dayoffDates").classList.toggle("hidden",s!=="dayoff");$("leaveDates").classList.toggle("hidden",s!=="leave");}
async function savePerson(e){e.preventDefault();const id=$("personId").value||uid(),old=people.find(p=>p.id===id)||{};const p={...old,id,callsign:$("personName").value.trim(),status:$("personStatus").value,dayoffFrom:$("dayoffFrom").value,dayoffTo:$("dayoffTo").value,leaveFrom:$("leaveFrom").value,leaveTo:$("leaveTo").value,updatedAt:new Date().toISOString(),archived:false};if(!p.callsign)return;if(p.dayoffFrom&&p.dayoffTo&&p.dayoffTo<p.dayoffFrom){toast("Дата завершення вихідного раніше дати початку");return}if(p.leaveFrom&&p.leaveTo&&p.leaveTo<p.leaveFrom){toast("Дата завершення відпустки раніше дати початку");return}await TaskDB.peoplePut(p);try{if(TaskSync.isSignedIn())await TaskSync.pushPerson(p)}catch(e){console.warn("Cloud sync pending:",e.message)}people=await TaskDB.peopleAll();$("personDialog").close();renderPersonnel();toast("Запис збережено")}

function showView(v){
 currentView=v;document.querySelectorAll(".view").forEach(el=>el.classList.add("hidden"));
 const target=$(v+"View");if(target)target.classList.remove("hidden");
 document.querySelectorAll(".nav-item").forEach(b=>b.classList.toggle("active",b.dataset.view===v));
 const titles={board:"Дошка завдань",personnel:"Особовий склад",calendar:"Календар",stats:"Статистика",archive:"Архів",login:"Вхід до системи",account:"Особистий акаунт"};
 $("pageTitle").textContent=titles[v]||"TASK BOARD";
 $("summaryGrid").classList.toggle("hidden",["login","account"].includes(v));
 $("searchInput").style.display=v==="board"?"":"none";
 $("addTaskBtn").classList.toggle("hidden",v!=="board");$("addPersonBtn").classList.toggle("hidden",v!=="personnel");
 if(v==="account")updateAuthUi();
}
let editingChecklist=[];
function renderChecklistEditor(){const el=$("checklistEditor");if(!el)return;const done=editingChecklist.filter(x=>x.done).length;$("checklistCount").textContent=`${done}/${editingChecklist.length} виконано`;el.innerHTML=editingChecklist.map((item,i)=>`<div class="checklist-edit-row"><label class="checklist-edit-label"><input type="checkbox" data-check-index="${i}" ${item.done?"checked":""}><span class="${item.done?"is-done":""}">${esc(item.text)}</span></label><button type="button" class="checklist-remove" data-remove-index="${i}" aria-label="Видалити пункт">✕</button></div>`).join("")||'<div class="muted checklist-empty">Додай перший пункт виконання.</div>';el.querySelectorAll("[data-check-index]").forEach(input=>input.onchange=()=>{editingChecklist[Number(input.dataset.checkIndex)].done=input.checked;renderChecklistEditor()});el.querySelectorAll("[data-remove-index]").forEach(btn=>btn.onclick=()=>{editingChecklist.splice(Number(btn.dataset.removeIndex),1);renderChecklistEditor()});}
function addChecklistItem(){const input=$("checklistNewItem"),text=input.value.trim();if(!text)return;editingChecklist.push({id:uid(),text,done:false});input.value="";renderChecklistEditor();input.focus()}
function applyChecklistStatus(t,previous){const items=Array.isArray(t.checklist)?t.checklist:[];if(!items.length){t.statusBeforeChecklist="";return t}const allDone=items.every(x=>x.done);if(allDone){if(t.status!=="done")t.statusBeforeChecklist=t.status;t.status="done"}else if(t.status==="done"){t.status=t.statusBeforeChecklist&&t.statusBeforeChecklist!=="done"?t.statusBeforeChecklist:(previous&&previous!=="done"?previous:"planned")}return t}
function openTask(id){const t=tasks.find(x=>x.id===id);$("deleteTask").style.display=t?"":"none";$("dialogTitle").textContent=t?"Редагувати завдання":"Нове завдання";$("taskId").value=t?.id||"";$("taskTitle").value=t?.title||"";$("taskDescription").value=t?.description||"";$("taskStatus").value=t?.status||"planned";$("taskPriority").value=t?.priority||"medium";$("taskAssignee").value=t?.assignee||"";$("taskDeadline").value=t?.deadline||"";$("taskComment").value=t?.comment||"";editingChecklist=(Array.isArray(t?.checklist)?t.checklist:[]).map(x=>({id:x.id||uid(),text:x.text||"",done:!!x.done}));renderChecklistEditor();$("taskDialog").showModal()}
function closeTask(){$("taskDialog").close()}
$("addTaskBtn").onclick=()=>openTask();$("addChecklistItem").onclick=addChecklistItem;$("checklistNewItem").onkeydown=e=>{if(e.key==="Enter"){e.preventDefault();addChecklistItem()}};$("closeDialog").onclick=closeTask;$("cancelDialog").onclick=closeTask;
$("deleteTask").onclick=async()=>{const id=$("taskId").value;if(!id||!confirm("Видалити це завдання без можливості відновлення?"))return;try{await TaskDB.remove(id);if(TaskSync.isSignedIn())await TaskSync.deleteTask(id);tasks=await TaskDB.all();closeTask();render();toast("Завдання видалено");}catch(err){toast("Помилка видалення: "+err.message);}};
$("taskForm").onsubmit=async e=>{e.preventDefault();const id=$("taskId").value||uid(),old=tasks.find(t=>t.id===id)||{};const t={...old,id,title:$("taskTitle").value.trim(),description:$("taskDescription").value.trim(),status:$("taskStatus").value,priority:$("taskPriority").value,assignee:$("taskAssignee").value.trim(),deadline:$("taskDeadline").value,comment:$("taskComment").value.trim(),checklist:editingChecklist.map(x=>({...x})),statusBeforeChecklist:old.statusBeforeChecklist||"",archived:old.archived||false};if(!t.title)return;applyChecklistStatus(t,old.status);await persist(t);tasks=await TaskDB.all();closeTask();render();toast("Завдання збережено локально")}
$("searchInput").oninput=e=>{query=e.target.value.toLowerCase();renderBoard()};
document.querySelectorAll(".nav-item").forEach(b=>b.onclick=()=>showView(b.dataset.view));
$("addPersonBtn").onclick=()=>openPerson();$("closePerson").onclick=()=>$("personDialog").close();$("cancelPerson").onclick=()=>$("personDialog").close();$("personStatus").onchange=togglePersonDates;$("personForm").onsubmit=savePerson;$("deletePerson").onclick=async()=>{const id=$("personId").value;if(id&&confirm("Видалити цей запис без можливості відновлення?")){try{await TaskDB.peopleRemove(id);if(TaskSync.isSignedIn())await TaskSync.deletePerson(id);people=await TaskDB.peopleAll();$("personDialog").close();renderPersonnel();toast("Запис видалено");}catch(err){toast("Помилка видалення: "+err.message);}}};$("personnelSearch").oninput=e=>{peopleQuery=e.target.value.toLowerCase();renderPersonnel()};
function closeProfileMenu(){$("profileDrawer").classList.remove("open");$("menuBackdrop").classList.add("hidden");$("profileDrawer").setAttribute("aria-hidden","true");}
function openProfileMenu(){updateAuthUi();$("profileDrawer").classList.add("open");$("menuBackdrop").classList.remove("hidden");$("profileDrawer").setAttribute("aria-hidden","false");}
$("openMenuBtn").onclick=openProfileMenu;$("closeMenuBtn").onclick=closeProfileMenu;$("menuBackdrop").onclick=closeProfileMenu;
document.querySelectorAll("[data-drawer-view]").forEach(b=>b.onclick=()=>{const v=b.dataset.drawerView;closeProfileMenu();showView(v);});
$("drawerSignOutBtn").onclick=async()=>{closeProfileMenu();$("signOutBtn").click();};
$("authButton").onclick=()=>showView(TaskSync.isSignedIn()?"account":"login");
$("accountBoardBtn").onclick=()=>showView("board");
$("authForm").onsubmit=async e=>{e.preventDefault();if(!TaskSync.configured()){$("authMessage").textContent="Спочатку заповніть config.js";return}try{await TaskSync.signIn($("authEmail").value,$("authPassword").value);$("authMessage").textContent="Вхід успішний. Синхронізуємо дані…";updateAuthUi();await tryCloudPull();updateConnection();showView("account");toast("Вхід виконано")}catch(err){$("authMessage").textContent=err.message}};
$("signOutBtn").onclick=async()=>{try{await TaskSync.signOut();$("authMessage").textContent="Ви вийшли з облікового запису";updateAuthUi();updateConnection();showView("login")}catch(e){$("accountMessage").textContent=e.message}};
$("createInviteBtn").onclick=async()=>{
  try{
    const inv=await TaskSync.createInvite();
    $("inviteResult").classList.remove("hidden");
    $("inviteResult").innerHTML=`
      <div>Код запрошення</div>
      <code>${esc(inv.code)}</code>
      <button type="button" class="outline-btn full" id="copyInviteBtn">
        Копіювати ID запрошення
      </button>
      <small>Код діє 7 днів і може бути використаний один раз.</small>
    `;
    $("copyInviteBtn").onclick=async()=>{
      try{
        await navigator.clipboard.writeText(inv.code);
        toast("ID запрошення скопійовано");
      }catch(e){
        toast("Скопіюйте ID вручну");
      }
    };
    await renderWorkspaceAdmin();
  }catch(e){
    $("accountMessage").textContent=e.message;
  }
};
$("acceptInviteBtn").onclick=async()=>{const code=$("inviteCodeInput").value.trim();if(!code){$("authMessage").textContent="Введіть код запрошення";return}if(!TaskSync.isSignedIn()){$("authMessage").textContent="Спочатку увійдіть за email і паролем, потім прийміть запрошення";return}try{await TaskSync.acceptInvite(code);await TaskDB.clearAll();tasks=[];people=[];const data=await TaskSync.pull();for(const r of data.tasks)await TaskDB.put(taskFromCloud(r));for(const r of data.people)await TaskDB.peoplePut(personFromCloud(r));tasks=await TaskDB.all();people=await TaskDB.peopleAll();render();updateAuthUi();$("authMessage").textContent="Ви приєдналися до спільної дошки";toast("Доступ до дошки отримано")}catch(e){$("authMessage").textContent=e.message}};
const inviteFromUrl=new URLSearchParams(location.search).get("invite");if(inviteFromUrl){$("inviteCodeInput").value=inviteFromUrl;showView("login");}

window.addEventListener("keydown",e=>{if(e.key==="Escape")closeProfileMenu()});window.addEventListener("online",()=>{updateConnection();tryCloudPull()});window.addEventListener("offline",updateConnection);TaskSync.onAuthStateChange(async()=>{updateAuthUi();updateConnection();if(TaskSync.isSignedIn())await tryCloudPull()});
if("serviceWorker" in navigator && location.protocol!=="file:")window.addEventListener("load",()=>navigator.serviceWorker.register("./sw.js").catch(console.warn));
load();