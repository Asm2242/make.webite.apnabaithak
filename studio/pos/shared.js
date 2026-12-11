const base = '/api/';
const pairingKey = 'asm-pos-mobile-pairing';
const identityKey = 'asm-pos-workspace-device';
const seatKey = 'asm-pos-workspace-seat:';
const random = bytes => [...crypto.getRandomValues(new Uint8Array(bytes))].map(x=>x.toString(16).padStart(2,'0')).join('');
export const eventId = () => random(16);

export async function sharedRequest(endpoint, body) {
  const controller = new AbortController();
  const timeout = setTimeout(()=>controller.abort(),12000);
  try {
    const res = await fetch(base+endpoint,{method:'POST',credentials:'include',cache:'no-store',signal:controller.signal,
      headers:{'Content-Type':'application/json'},body:JSON.stringify(body)});
    const data=await res.json();
    if (!res.ok || !data.ok) throw Object.assign(new Error(data.message || 'Cloud sync is unavailable.'),{status:res.status});
    return data;
  } finally { clearTimeout(timeout); }
}

export function seatFor(owner) {
  return JSON.parse(localStorage.getItem(seatKey+owner) || 'null');
}
export function rememberSeat(owner, identity, access) {
  const seat={device:identity.device,proof:identity.proof,access};
  localStorage.setItem(seatKey+owner,JSON.stringify(seat));
  return seat;
}
export async function activateSeat(owner,code,discover,pairing) {
  let identity=JSON.parse(localStorage.getItem(identityKey+':'+owner) || 'null');
  if (!identity) {
    identity={device:random(16),proof:random(32)};
    localStorage.setItem(identityKey+':'+owner,JSON.stringify(identity));
  }
  const access=await sharedRequest('pos-trials',{action:'activate',platform:'web',...identity,code,...(pairing ? {cloudDevice:pairing.device,cloudProof:pairing.token} : {})});
  if (access.state!=='active') throw new Error('This workspace is paused or the trial has expired.');
  const seat=rememberSeat(owner,identity,access);
  if (discover) return {seat,workspace:await sharedRequest('pos-workspace',{...identity,cursor:0,events:[]})};
  return {seat};
}
export async function startGooglePair() {
  const link={device:random(16),token:random(32),code:random(16)};
  await sharedRequest('pos-native-cloud',{action:'start',...link,googleOnly:true});
  sessionStorage.setItem(pairingKey,JSON.stringify(link));
  return 'https://www.asmtechnologies.in/?signin=pos&provider=google#'+link.code;
}
export async function pairedCustomer() {
  const link=JSON.parse(sessionStorage.getItem(pairingKey) || 'null');
  if (!link) return null;
  const state=await sharedRequest('pos-native-cloud',{action:'status',device:link.device,token:link.token,identify:true});
  return state.linked ? {owner:state.owner,link} : {waiting:true};
}
export function canWrite(owner) {
  if (!owner) return false;
  const seat=seatFor(owner);
  return seat?.access?.state==='active' && Date.now()<Date.parse(seat.access.offlineUntil);
}

function itemEvent(item,delta) {
  return {id:eventId(),kind:'item',value:{
    id:item.id,sku:item.sku,name:item.name,group:item.category || '',mode:item.mode,price:item.price,
    gst:Math.round((item.tax||0)*100),delta,recipe:item.recipe || {},
  }};
}
function saleEvent(sale,legacy=false) {
  return {id:sale.id,kind:'sale',value:legacy?{...sale,legacy:true}:sale};
}
export function businessEvent(state) {
  return {id:'business',kind:'business',value:{name:state.businessName,category:state.businessType,businessDetails:state.businessDetails}};
}

export function trackSharedChange(before,after) {
  if (!after.shared?.ready) return;
  if (before.businessName!==after.businessName && before.businessType) {
    after.shared.pending.push({...businessEvent(after),id:eventId()});
  }
  const pending=after.shared.pending;
  const sales=after.sales.slice(before.sales.length);
  const sold=new Map();
  for(const sale of sales) {
    for(const line of sale.lines) sold.set(line.id,(sold.get(line.id)||0)+line.qty);
  }
  const oldItems=new Map(before.items.map(item=>[item.id,item]));
  for(const item of after.items) {
    const old=oldItems.get(item.id);
    const previous=old?{...old,stock:0}:null;
    const delta=item.stock-(old?.stock||0)+(sold.get(item.id)||0);
    if (delta || JSON.stringify(previous)!==JSON.stringify({...item,stock:0})) pending.push(itemEvent(item,delta));
  }
  for(const sale of sales) pending.push(saleEvent(sale));
}

export function prepareShared(state,workspace) {
  if (state.shared?.workspace) {
    if (state.shared.workspace!==workspace.access.workspace) throw new Error('This counter is already connected to another workspace.');
    return;
  }
  if (workspace.events.length && (state.items.length || state.sales.length)) {
    throw new Error('This browser has local sales or stock. Contact ASM Technologies before joining an existing workspace.');
  }
  state.shared={ready:true,workspace:workspace.access.workspace,cursor:0,pending:[],items:[],business:null};
  if (!workspace.events.length && state.businessType) {
    state.shared.pending.push(businessEvent(state),...state.items.map(item=>itemEvent(item,item.stock)),...state.sales.map(sale=>saleEvent(sale,true)));
  }
  applyShared(state,workspace);
}
function apply(catalog,event) {
  const p=event.value;
  if (event.kind==='item') {
    const old=catalog.get(p.id);
    catalog.set(p.id,{id:p.id,sku:p.sku,name:p.name,category:p.group,mode:p.mode,price:p.price,
      tax:p.gst/100,stock:(old?.stock||0)+p.delta,recipe:p.recipe ?? old?.recipe ?? {}});
  } else if (event.kind==='sale' && !p.legacy) {
    for (const line of p.lines) {
      const item=catalog.get(line.id);
      if(item) catalog.set(line.id,{...item,stock:item.stock-line.qty});
    }
  }
}
export function applyShared(state,reply) {
  const shared=state.shared;
  if (shared.workspace!==reply.access.workspace || reply.cursor<shared.cursor) return;
  const catalog=new Map(shared.items.map(item=>[item.id,item]));
  const sales=new Set(state.sales.map(sale=>sale.id));
  const echoed=new Set();
  for (const event of reply.events) {
    echoed.add(event.id);
    if (event.position <= shared.cursor) continue;
    if (event.kind==='business') {
      shared.business=event.value;
      state.businessName=event.value.name;
      state.businessType=event.value.category;
      state.businessDetails=event.value.businessDetails || {};
      state.mode=event.value.category==='retail'?'retail':'restaurant';
    }
    if (event.kind==='sale' && !sales.has(event.id)) {
      sales.add(event.id);
      state.sales.push(event.value);
    }
    apply(catalog,event);
  }
  state.sales.sort((a,b)=>a.time-b.time || a.id.localeCompare(b.id));
  shared.cursor=reply.cursor;
  shared.items=[...catalog.values()];
  shared.pending=shared.pending.filter(event=>!echoed.has(event.id));
  for(const event of shared.pending) apply(catalog,event);
  state.items=[...catalog.values()];
}

export async function redeemDeviceCode(code) {
  const pendingKey = 'asm-pos-pending-device-link';
  let identity = JSON.parse(localStorage.getItem(pendingKey) || 'null');
  if (!identity) {
    identity = {device:random(16),proof:random(32)};
    localStorage.setItem(pendingKey,JSON.stringify(identity));
  }
  const access = await sharedRequest('pos-device-link',{ action:'redeem',platform:'web',code,...identity });
  const owner = 'workspace-'+access.workspace;
  rememberSeat(owner,identity,access);
  const workspace = await sharedRequest('pos-workspace',{...identity,cursor:0,events:[]});
  localStorage.setItem(identityKey+':'+owner,JSON.stringify(identity));
  localStorage.removeItem(pendingKey);
  return {owner,workspace};
}

export async function manageLinkedDevices(owner,action) {
  const seat=seatFor(owner);
  if (!seat) throw new Error('Activate this device first.');
  return sharedRequest('pos-device-link',{action,device:seat.device,proof:seat.proof});
}
