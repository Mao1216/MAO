'use strict';
// ENTHROX ERP: authenticated cloud storage. Only the publishable API key is used.
let cloudClient=null, cloudUser=null, cloudRevision=null, cloudBusy=false, cloudReady=false, cloudDraft=null, cloudEpoch=0, cloudOpenTask=null, cloudAuthBusy=false;
const copyData=v=>JSON.parse(JSON.stringify(v));
function validERP(v){
  if(!v||v.version!==1||!v.settings||typeof v.settings!=='object'||Array.isArray(v.settings))throw Error('El formato de los datos no es válido.');
  for(const k of keys){if(!Array.isArray(v[k])||v[k].some(x=>!x||typeof x.id!=='string'||!/^[a-zA-Z0-9-]+$/.test(x.id)))throw Error('Formato de registros no válido.');}
  if([...v.orders,...v.quotes].some(o=>!Array.isArray(o.items)||typeof o.date!=='string')||v.transactions.some(t=>typeof t.date!=='string'))throw Error('Formato de pedidos o movimientos no válido.');
  return {...v,settings:{...fresh().settings,...v.settings}};
}
function setStatus(t,kind='ok'){
  const el=$('cloudStatus');el.textContent=t;el.dataset.state=kind;
}
function authMessage(t,kind='info'){$('authMessage').textContent=t;$('authMessage').dataset.state=kind;}
function authGate(mode,message=''){
  $('authGate').hidden=false;$('appShell').hidden=true;$('overlay').classList.remove('open');document.body.style.overflow='';
  $('loginForm').hidden=mode!=='login';$('authRetry').hidden=mode!=='error';$('authExit').hidden=mode!=='error'||!cloudUser;
  $('authLoading').hidden=mode!=='loading';authMessage(message,mode==='error'?'error':'info');
}
function setLocked(locked){
  $('appShell').inert=locked;$('overlay').inert=locked;
  $('syncLayer').hidden=!locked;
}
function clearSession(message=''){
  cloudEpoch++;cloudReady=false;cloudBusy=false;cloudDraft=null;cloudUser=null;cloudRevision=null;
  db=fresh();closeModal();$('loginPassword').value='';setLocked(false);authGate('login',message);
}
function showRecovery(message,conflict=false){
  cloudBusy=false;setLocked(true);$('syncTitle').textContent=conflict?'Encontramos cambios en otro equipo':'No se pudo sincronizar';
  $('syncText').textContent=message;
  $('syncActions').hidden=false;$('syncRetry').hidden=conflict;
  setStatus(conflict?'Conflicto de cambios':'Pendiente de guardar','error');
}
function syncProgress(text){
  cloudBusy=true;setLocked(true);$('syncTitle').textContent='Guardando en la nube';$('syncText').textContent=text;$('syncActions').hidden=true;setStatus('Guardando…','pending');
}
function compareJSON(a,b){
  if(a===b)return true;if(!a||!b||typeof a!=='object'||typeof b!=='object'||Array.isArray(a)!==Array.isArray(b))return false;
  const ak=Object.keys(a),bk=Object.keys(b);return ak.length===bk.length&&ak.every(k=>Object.prototype.hasOwnProperty.call(b,k)&&compareJSON(a[k],b[k]));
}
async function readCloud(uid){
  const r=await cloudClient.from('erp_state').select('data,revision,updated_at').eq('user_id',uid).maybeSingle();
  if(r.error)throw r.error;return r.data;
}
function applyRow(row){
  if(row){const revision=Number(row.revision);if(!Number.isSafeInteger(revision)||revision<0)throw Error('Revisión no válida.');db=validERP(row.data);cloudRevision=revision;}
  else{db=fresh();cloudRevision=null;}
}
async function openCloud(session){
  if(!session?.user?.id){clearSession();return;}
  if(cloudOpenTask)return cloudOpenTask;
  const epoch=++cloudEpoch,uid=session.user.id;
  cloudUser=session.user;cloudReady=false;authGate('loading','Cargando los datos de tu negocio…');
  cloudOpenTask=(async()=>{
    try{
      const checked=await cloudClient.auth.getUser();
      if(checked.error||checked.data?.user?.id!==uid)throw Error('No se pudo verificar la sesión. Vuelve a ingresar.');
      const row=await readCloud(uid);
      if(epoch!==cloudEpoch)return;
      applyRow(row);cloudReady=true;cloudDraft=null;page='dashboard';search='';filter='';
      $('authGate').hidden=true;$('appShell').hidden=false;$('cloudUser').textContent=cloudUser.email||'Mi cuenta';
      setStatus(row?'Sincronizado':'Nube lista');setLocked(false);render();
    }catch(e){
      if(epoch===cloudEpoch)authGate('error','No pudimos cargar tus datos. Comprueba tu conexión y vuelve a intentar. No se ha escrito nada en la base de datos.');
    }
  })();
  try{await cloudOpenTask;}finally{cloudOpenTask=null;}
}
async function loginCloud(e){
  e.preventDefault();if(cloudAuthBusy||!cloudClient)return;
  cloudAuthBusy=true;$('loginButton').disabled=true;authMessage('Verificando acceso…');
  try{
    const {data,error}=await cloudClient.auth.signInWithPassword({email:$('loginEmail').value.trim(),password:$('loginPassword').value});
    if(error||!data?.session){authMessage('No se pudo iniciar sesión. Revisa tu correo y contraseña o consulta al administrador.','error');return;}
    $('loginPassword').value='';await openCloud(data.session);
  }catch(e){authMessage('No se pudo conectar con el servicio de acceso. Inténtalo de nuevo.','error');}
  finally{cloudAuthBusy=false;$('loginButton').disabled=false;}
}
async function startCloud(){
  authGate('loading','Conectando con el ERP…');
  try{
    if(!cloudClient){
      const cfg=window.ENTHROX_SUPABASE;
      if(!window.supabase?.createClient||!cfg?.url||!cfg?.publishableKey)throw Error('Configuración no disponible');
      cloudClient=window.supabase.createClient(cfg.url,cfg.publishableKey,{auth:{persistSession:true,autoRefreshToken:true,detectSessionInUrl:false}});
      cloudClient.auth.onAuthStateChange((event,session)=>{
        // Supabase recommends leaving the callback before performing async client calls.
        if(event==='SIGNED_OUT')queueMicrotask(()=>clearSession('Sesión cerrada.'));
        else if(event==='SIGNED_IN'&&!cloudAuthBusy&&!cloudOpenTask&&!cloudUser&&session) setTimeout(()=>{if(!cloudUser&&!cloudAuthBusy)void openCloud(session);},0);
        else if(session?.user?.id&&cloudUser&&session.user.id!==cloudUser.id)queueMicrotask(()=>clearSession('La cuenta cambió en otra pestaña. Vuelve a ingresar.'));
      });
    }
    const {data,error}=await cloudClient.auth.getSession();
    if(error)throw error;
    if(data?.session)await openCloud(data.session);
    else authGate('login');
  }catch(e){authGate('error','El servicio de autenticación no pudo iniciarse. Revisa tu conexión e inténtalo de nuevo.');}
}
async function signOutCloud(){
  if(cloudDraft||cloudBusy)return alert('Resuelve la sincronización antes de cerrar sesión.');
  try{const {error}=await cloudClient.auth.signOut({scope:'local'});if(error)throw error;clearSession('Sesión cerrada.');}
  catch(e){alert('No se pudo cerrar sesión. Inténtalo de nuevo.');}
}
function legacyBackup(){
  try{
    const raw=localStorage.getItem(KEY);if(!raw)return alert('No encontramos datos del ERP anterior en este navegador.');
    validERP(JSON.parse(raw));download('ENTHROX_respaldo_local_'+today()+'.json',raw,'application/json');
  }catch(e){alert('No se pudo acceder a una copia válida del ERP anterior.');}
}
async function persistCloud(message='Guardado correctamente'){
  if(!cloudReady||!cloudUser||cloudBusy||cloudDraft)return;
  cloudDraft={userId:cloudUser.id,revision:cloudRevision,data:copyData(db),message};
  await sendDraft();
}
async function sendDraft(){
  if(!cloudDraft||cloudBusy||!cloudReady||cloudUser?.id!==cloudDraft.userId)return;
  const d=cloudDraft,epoch=cloudEpoch,uid=d.userId;syncProgress('No cierres esta página hasta que termine.');
  try{
    const next=d.revision===null?0:d.revision+1;
    const payload={data:d.data,revision:next,updated_at:new Date().toISOString()};
    let res;
    if(d.revision===null)res=await cloudClient.from('erp_state').insert({user_id:uid,...payload}).select('revision,updated_at').maybeSingle();
    else res=await cloudClient.from('erp_state').update(payload).eq('user_id',uid).eq('revision',d.revision).select('revision,updated_at').maybeSingle();
    if(epoch!==cloudEpoch)return;
    if(res.error||!res.data){
      // A lost response can mean the write succeeded. Recognize an identical confirmed revision, never blindly overwrite.
      if(res.error&&res.error.code!=='23505')throw res.error;
      const current=await readCloud(uid);
      if(epoch!==cloudEpoch)return;
      if(current&&Number(current.revision)===next&&compareJSON(current.data,d.data))res={data:current};
      else{showRecovery('Otra sesión cambió la versión guardada. Descarga tus cambios para conservarlos y vuelve a cargar la versión de la nube. No sobrescribiremos los datos de otro equipo.',true);return;}
    }
    cloudRevision=Number(res.data.revision);cloudDraft=null;cloudBusy=false;setLocked(false);setStatus('Sincronizado');toast(d.message);
  }catch(e){
    if(epoch===cloudEpoch)showRecovery('Tus cambios siguen abiertos aquí, pero aún no podemos confirmar que se guardaron. Puedes reintentar o descargar un respaldo antes de continuar.');
  }
}
function draftBackup(){if(cloudDraft)download('ENTHROX_cambios_pendientes_'+today()+'.json',JSON.stringify(cloudDraft.data,null,2),'application/json');}
async function reloadCloud(discard=false){
  if(!cloudReady||!cloudUser||cloudBusy)return;
  if(cloudDraft&&!discard)return;
  if(cloudDraft&&discard&&!confirm('¿Descartar los cambios de esta sesión y cargar la versión de la nube? Descarga un respaldo si deseas conservarlos.'))return;
  const d=cloudDraft,epoch=cloudEpoch;syncProgress('Obteniendo la última versión guardada…');$('syncTitle').textContent='Actualizando datos';
  try{
    const row=await readCloud(cloudUser.id);if(epoch!==cloudEpoch)return;
    applyRow(row);cloudDraft=null;cloudBusy=false;closeModal();setLocked(false);setStatus(row?'Sincronizado':'Nube lista');render();toast('Datos actualizados desde la nube');
  }catch(e){
    if(epoch!==cloudEpoch)return;
    cloudBusy=false;if(d)showRecovery('La actualización falló. Conserva el respaldo de tus cambios e inténtalo nuevamente.',true);
    else{setLocked(false);setStatus('No se pudo actualizar','error');toast('No se pudo actualizar. Los datos actuales se mantienen.');}
  }
}
window.addEventListener('beforeunload',e=>{if(cloudDraft||cloudBusy){e.preventDefault();e.returnValue='';}});
