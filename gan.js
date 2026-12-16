import { faceletsGeometry } from './gan-facelets.js';
const {faces, indexes, key, valid, turn} = faceletsGeometry();
const $ = id => document.getElementById(id);
const ui = {panel:$('gan-panel'), connect:$('gan-connect'), sync:$('gan-sync'), indicator:$('gan-indicator'), status:$('gan-status'), battery:$('gan-battery'), move:$('gan-move'), target:$('gan-target'), scramble:$('gan-scramble'), facelets:$('gan-facelets')};
let driver, connection, subscription, connecting=false, physical=null, serial=null, armed=false, busy=false, pending=[], generation=0, syncedGame=null, waiting=false, stateTimer, fault='', lastTarget='';
const ready = g => Boolean(g && g.controls.smartCubeReady());
function status(message, indicator='Online') { if(ui.status.textContent!==message)ui.status.textContent=message; ui.indicator.textContent=indicator; }
function virtualFacelets(g) {
  if(!g || g.cube.size!==3) return null;
  const out=Array(54);
  for(const sticker of g.cube.edges){
    const piece=sticker.parent;
    if(piece.parent!==g.cube.object)return null;
    const p=piece.position.toArray().map(x=>Math.round(x*3));
    const n=sticker.position.clone().applyQuaternion(piece.quaternion).multiplyScalar(6).toArray().map(Math.round);
    const i=indexes.get(key(p,n));
    if(i===undefined || out[i])return null;
    out[i]=sticker.userData.color;
  }
  const s=out.join('');
  return valid(s)?s:null;
}
function target(g,s) {
  ui.target.hidden=!s;
  if(!s)return;
  const scramble=g.scrambler.print||'';
  ui.scramble.textContent=scramble?'Initial scramble (from solved, before any subsequent moves): '+scramble:'Match the current target below.';
  if(s===lastTarget)return;
  lastTarget=s;
  ui.facelets.replaceChildren();
  const colors={U:'#fff',R:'#ef4444',F:'#22c55e',D:'#facc15',L:'#fb923c',B:'#60a5fa'};
  [...faces].forEach((f,i)=>{
    const box=document.createElement('div');box.className='gan-face';
    const title=document.createElement('b');title.textContent=f;box.append(title);
    for(const c of s.slice(i*9,i*9+9)){const cell=document.createElement('span');cell.textContent=c;cell.style.background=colors[c];box.append(cell);}
    ui.facelets.append(box);
  });
}
function pause(message) {
  armed=false;pending=[];generation++;syncedGame=null;fault=message||'';
}
function render() {
  const g=window.game;
  ui.connect.textContent=connecting?'Connecting…':connection?'Disconnect cube':'Connect cube';
  ui.connect.disabled=connecting||!driver||(!connection&&g?.cube.size!==3);
  ui.sync.disabled=!connection||waiting||busy;
  if(!connection)return;
  if(g?.cube.size!==3){if(armed)pause('3×3 only.');status('Only 3×3 games are supported.','Paused');return;}
  if(waiting){status('Reading physical cube state…','Syncing');return;}
  if(busy||pending.length)return;
  if(!physical){status(fault||'No facelets received. Click Check sync.','Paused');return;}
  if(!ready(g)){
    if(armed)pause('Game paused or changed.');
    status('Start the game (double-click the cube) and wait for its scramble to finish.','Paused');
    return;
  }
  const v=virtualFacelets(g);
  if(!v){if(armed)pause('Virtual cube state unavailable.');status('Waiting for a stable virtual cube.','Paused');return;}
  if(v===physical){
    armed=true;syncedGame=g;fault='';ui.target.hidden=true;
    status('Synced. Turn the physical cube to play.','Synced');
  } else {
    if(armed)pause('Cube states differ.');
    status((fault?fault+' ':'')+'Match both cubes to resume.','Out of sync');target(g,v);
  }
}
async function drain() {
  if(busy)return;
  busy=true;
  try {
    while(armed&&pending.length){
      const job=pending.shift(), g=syncedGame, gen=generation;
      if(g!==window.game||!ready(g)||virtualFacelets(g)!==job.before){pause('Virtual cube changed; physical input paused.');break;}
      const applied=await g.controls.moveSide(job.move,false,{guard:()=>armed&&gen===generation&&g===window.game&&virtualFacelets(g)===job.before});
      if(gen!==generation)break;
      if(!applied||virtualFacelets(g)!==job.after){pause('Move could not be verified.');break;}
    }
  } catch(e){pause('Move error: '+e.message);console.error(e);}
  finally{busy=false;render();}
}
function eventReceived(e) {
  if(e.type==='DISCONNECT'){clearConnection('Cube disconnected.');return;}
  if(e.type==='BATTERY'){ui.battery.textContent='Battery: '+e.batteryLevel+'%';return;}
  if(e.type==='FACELETS'){
    if(!valid(e.facelets)){pause('Invalid facelets; check the MAC address.');physical=null;serial=null;return;}
    if(physical && (physical!==e.facelets || serial!==e.serial))pause('State updated from cube.');
    physical=e.facelets;serial=e.serial;waiting=false;clearTimeout(stateTimer);render();return;
  }
  if(e.type!=='MOVE')return;
  const move=e.move?.trim();
  ui.move.textContent='Last move: '+move;
  if(!physical)return;
  if(e.serial===serial)return;
  if(e.serial!==((serial+1)&255)||!/^[URFDLB]'?$/.test(move||'')){
    pause('Missed or unsupported move.');physical=null;serial=null;
    requestState();return;
  }
  const before=physical;physical=turn(before,move);serial=e.serial;
  if(armed){pending.push({move,before,after:physical});drain();}
  else render();
}
async function requestState(){
  if(!connection||waiting)return;
  const c=connection;
  pause('');physical=null;serial=null;waiting=true;render();
  clearTimeout(stateTimer);
  stateTimer=setTimeout(()=>{if(connection===c&&waiting){waiting=false;fault='No response. Verify Bluetooth / MAC and retry.';render();}},5000);
  try{await c.sendCubeCommand({type:'REQUEST_FACELETS'});}
  catch(e){if(connection===c){clearTimeout(stateTimer);waiting=false;fault='State request failed: '+e.message;render();}}
}
function clearConnection(message){
  pause('');clearTimeout(stateTimer);waiting=false;subscription?.unsubscribe();subscription=null;connection=null;physical=null;serial=null;
  ui.target.hidden=true;ui.battery.textContent='';ui.move.textContent='';
  status(message,'Offline');render();
}
async function macProvider(device,fallback){
  const k='cubeap-gan-mac-'+device.id;
  const cached=localStorage.getItem(k);
  if(!fallback&&cached)return cached;
  if(!fallback)return null;
  const value=prompt('Enter the Bluetooth MAC address of '+device.name+' (six hex bytes, e.g. AA:BB:CC:DD:EE:FF). Cancel if unknown.','');
  if(value===null)return null;
  const clean=value.trim().replace(/[:-]/g,'').toUpperCase();
  if(!/^[0-9A-F]{12}$/.test(clean))throw Error('Invalid MAC address');
  const mac=clean.match(/../g).join(':');return mac;
}
ui.connect.addEventListener('click',async()=>{
  if(connection){const c=connection;clearConnection('Disconnected.');try{await c.disconnect();}catch(e){console.warn(e);}return;}
  if(!driver||connecting||window.game?.cube.size!==3)return;
  connecting=true;status('Searching for your GAN cube…','Connecting');render();
  try{
    connection=await driver(macProvider);
    const c=connection;
    subscription=c.events$.subscribe({next:eventReceived,error:e=>{if(connection===c)clearConnection('Bluetooth error: '+e.message);}});
    await requestState();
    try{if(connection===c)await c.sendCubeCommand({type:'REQUEST_BATTERY'});}catch(e){console.warn(e);}
  }catch(e){const c=connection;clearConnection(e.name==='NotFoundError'?'Connection cancelled or cube not found.':'Connection failed: '+e.message);if(c)try{await c.disconnect();}catch(_){}}
  finally{connecting=false;render();}
});
ui.sync.addEventListener('click',requestState);
async function initializeDriver() {
  const native = window.isSecureContext && Boolean(navigator.bluetooth);
  try {
    if (!native) {
      const response = await fetch('/api/gan/health', {cache:'no-store'});
      if (!response.ok || (await response.json()).bridge !== 'cubeap-gan') throw new Error('No local relay');
    }
    const m = await import('https://esm.sh/gan-web-bluetooth@3.0.2?bundle');
    if (native) {
      driver = m.connectGanCube;
      status('Wake your cube and click Connect cube (native Bluetooth).','Offline');
    } else {
      const {connectLocalGanCube} = await import('./gan-local.js');
      driver = provider => connectLocalGanCube(m.connectGanCube, provider);
      status('Local Bluetooth relay ready. Wake your cube and click Connect cube.','Offline');
    }
    render();
  } catch(e) {
    status(native ? 'Could not load Bluetooth driver. Check internet access and reload.' : 'Local Bluetooth unavailable. Run python server.py instead of python -m http.server, then reload.','Unavailable');
    console.error(e);
  }
}
initializeDriver();
setInterval(render,200);
window.addEventListener('pagehide',()=>{if(connection)connection.disconnect().catch(()=>{});});
