// TASK BOARD v1.9 — Supabase Auth email/password; workspace access by invitation.
(function(){
 let client=null,session=null,authListenerBound=false,workspaceId=null,workspaceRole=null,realtimeChannel=null,realtimeCallback=null,pollTimer=null,syncBusy=false;
 const ACTIVE_WS_KEY='task-board-active-workspace-v16';
 const cfg=()=>window.TASKBOARD_CONFIG||{};
 const configured=()=>!!cfg().SUPABASE_URL&&!cfg().SUPABASE_URL.includes('YOUR-PROJECT')&&!!cfg().SUPABASE_ANON_KEY&&!cfg().SUPABASE_ANON_KEY.includes('YOUR_');
 function init(){if(!configured()||!window.supabase)return null;if(!client)client=window.supabase.createClient(cfg().SUPABASE_URL,cfg().SUPABASE_ANON_KEY,{auth:{persistSession:true,autoRefreshToken:true,detectSessionInUrl:true}});return client;}
 function requireSession(){const c=init();if(!c)throw Error('Спочатку налаштуйте Supabase у config.js');if(!session)throw Error('Увійдіть в акаунт');if(!workspaceId)throw Error('Не знайдено спільну дошку');return {c,user:session.user};}
 async function ensureWorkspace(){const c=init();if(!c||!session)throw Error('Потрібен вхід');const {data:rows,error}=await c.from('workspace_members').select('workspace_id,role').eq('user_id',session.user.id).order('joined_at');if(error)throw error;let chosen=(rows||[]).find(x=>x.workspace_id===localStorage.getItem(ACTIVE_WS_KEY));if(!chosen)chosen=(rows||[])[0];if(!chosen){workspaceId=null;workspaceRole=null;return null;}workspaceId=chosen.workspace_id;workspaceRole=chosen.role;localStorage.setItem(ACTIVE_WS_KEY,workspaceId);return workspaceId;}
 const taskRow=t=>({id:t.id,user_id:session.user.id,workspace_id:workspaceId,created_by:session.user.id,title:t.title,description:t.description||'',status:t.status,priority:t.priority,assignee:t.assignee||'',deadline:t.deadline||null,comment:t.comment||'',archived:!!t.archived,updated_at:t.updatedAt||new Date().toISOString()});
 const personRow=p=>({id:p.id,user_id:session.user.id,workspace_id:workspaceId,created_by:session.user.id,callsign:p.callsign||p.name||'',status:p.status,dayoff_from:p.dayoffFrom||null,dayoff_to:p.dayoffTo||null,leave_from:p.leaveFrom||null,leave_to:p.leaveTo||null,archived:!!p.archived,updated_at:p.updatedAt||new Date().toISOString()});
 async function upsert(table,row){const {c}=requireSession();const {error}=await c.from(table).upsert(row,{onConflict:'id'});if(error)throw error;}
 async function pull(){const {c}=requireSession();const [t,p]=await Promise.all([c.from('tasks').select('*').eq('workspace_id',workspaceId).order('updated_at',{ascending:false}),c.from('people').select('*').eq('workspace_id',workspaceId).order('updated_at',{ascending:false})]);if(t.error)throw t.error;if(p.error)throw p.error;return {tasks:t.data||[],people:p.data||[]};}
 async function syncAll(localTasks,localPeople){const {c}=requireSession();if(!navigator.onLine)throw Error('Немає інтернету');if(syncBusy) return pull();syncBusy=true;try{
  // Process queued deletions before pulling. A deleted cloud row must never be
  // recreated from an old IndexedDB copy on another device.
  const queueKey='task-board-delete-queue-'+workspaceId;let queue=[];try{queue=JSON.parse(localStorage.getItem(queueKey)||'[]')}catch{}
  for(const item of queue){const {error}=await c.from(item.table).delete().eq('id',item.id).eq('workspace_id',workspaceId);if(error)throw error;}
  if(queue.length)localStorage.removeItem(queueKey);
  const tw=(localTasks||[]).filter(x=>x._pendingSync).map(taskRow);
  const pw=(localPeople||[]).filter(x=>x._pendingSync).map(personRow);
  if(tw.length){const {error}=await c.from('tasks').upsert(tw,{onConflict:'id'});if(error)throw error;}
  if(pw.length){const {error}=await c.from('people').upsert(pw,{onConflict:'id'});if(error)throw error;}
  for(const x of (localTasks||[]).filter(x=>x._pendingSync)){delete x._pendingSync;}
  for(const x of (localPeople||[]).filter(x=>x._pendingSync)){delete x._pendingSync;}
  return await pull();
 }finally{syncBusy=false;}}
 function enqueueDelete(table,id){const key='task-board-delete-queue-'+workspaceId;let q=[];try{q=JSON.parse(localStorage.getItem(key)||'[]')}catch{};if(!q.some(x=>x.table===table&&x.id===id))q.push({table,id});localStorage.setItem(key,JSON.stringify(q));}
 async function deleteRecord(table,id){const {c}=requireSession();enqueueDelete(table,id);if(!navigator.onLine)return;const key='task-board-delete-queue-'+workspaceId;const {error}=await c.from(table).delete().eq('id',id).eq('workspace_id',workspaceId);if(error)throw error;let q=[];try{q=JSON.parse(localStorage.getItem(key)||'[]')}catch{};q=q.filter(x=>!(x.table===table&&x.id===id));if(q.length)localStorage.setItem(key,JSON.stringify(q));else localStorage.removeItem(key);}
 function stopRealtime(){if(realtimeChannel&&client){client.removeChannel(realtimeChannel).catch(()=>{});realtimeChannel=null;}if(pollTimer){clearInterval(pollTimer);pollTimer=null;}}
 function startRealtime(cb){const {c}=requireSession();realtimeCallback=cb||realtimeCallback;stopRealtime();const ws=workspaceId;if(!ws)return;
  realtimeChannel=c.channel('workspace-live-'+ws)
   .on('postgres_changes',{event:'*',schema:'public',table:'tasks',filter:'workspace_id=eq.'+ws},payload=>{if(realtimeCallback)realtimeCallback('tasks',payload);})
   .on('postgres_changes',{event:'*',schema:'public',table:'people',filter:'workspace_id=eq.'+ws},payload=>{if(realtimeCallback)realtimeCallback('people',payload);})
   .subscribe(status=>{if(status==='SUBSCRIBED'&&realtimeCallback)realtimeCallback('connected');});
  // Polling fallback also covers clients where Realtime publication is not enabled.
  pollTimer=setInterval(()=>{if(navigator.onLine&&session&&workspaceId===ws&&realtimeCallback)realtimeCallback('refresh');},30000);
 }
 async function refreshSession(){const c=init();if(!c)return null;const {data,error}=await c.auth.getSession();if(error)throw error;session=data.session;workspaceId=null;workspaceRole=null;stopRealtime();if(session)await ensureWorkspace();return session;}
 window.TaskSync={configured,client:init,getSession:refreshSession,
  onAuthStateChange:cb=>{const c=init();if(!c||authListenerBound)return;authListenerBound=true;c.auth.onAuthStateChange(async(_event,s)=>{session=s;workspaceId=null;workspaceRole=null;stopRealtime();if(s){try{await ensureWorkspace()}catch(e){console.error(e)}}cb(s)});},
  signIn:async(email,password)=>{const c=init();const {data,error}=await c.auth.signInWithPassword({email:email.trim(),password});if(error)throw error;session=data.session;await ensureWorkspace();return session;},
  resetPassword:async(email)=>{const c=init();const {error}=await c.auth.resetPasswordForEmail(email,{redirectTo:location.origin+location.pathname});if(error)throw error;},
  signOut:async()=>{const c=init();stopRealtime();if(c){const {error}=await c.auth.signOut();if(error)throw error;}session=null;workspaceId=null;workspaceRole=null;},
  push:async t=>{await upsert('tasks',taskRow(t));},pushPerson:async p=>{await upsert('people',personRow(p));},
  deleteTask:id=>deleteRecord('tasks',id),deletePerson:id=>deleteRecord('people',id),
  pull,syncAll,startRealtime,stopRealtime,isSignedIn:()=>!!session,getUser:()=>session?.user||null,getWorkspace:()=>({id:workspaceId,role:workspaceRole}),
  createInvite:async()=>{const {c}=requireSession();const {data,error}=await c.rpc('create_workspace_invite');if(error)throw error;return data;},
  acceptInvite:async(code)=>{const c=init();if(!c||!session)throw Error('Спочатку увійдіть');const {data,error}=await c.rpc('accept_workspace_invite',{p_code:code.trim().toUpperCase()});if(error)throw error;workspaceId=data;workspaceRole='member';localStorage.setItem(ACTIVE_WS_KEY,workspaceId);return data;},
  listMembers:async()=>{const {c}=requireSession();const {data,error}=await c.rpc('list_workspace_members');if(error)throw error;return data||[];},
  revokeMember:async userId=>{const {c}=requireSession();const {error}=await c.rpc('revoke_workspace_member',{p_user_id:userId});if(error)throw error;},
  revokeInvite:async inviteId=>{const {c}=requireSession();const {error}=await c.rpc('revoke_workspace_invite',{p_invite_id:inviteId});if(error)throw error;},
  listInvites:async()=>{const {c}=requireSession();const {data,error}=await c.rpc('list_workspace_invites');if(error)throw error;return data||[];}
 };
})();
