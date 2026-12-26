/* Lightweight UI contract test, no Home Assistant or server calls. */
const assert=require('node:assert/strict');
const fs=require('node:fs');
const vm=require('node:vm');
const path=require('node:path');
class Element {
  constructor(tag='host'){this.tag=tag;this.style={};this.children=[];this.isConnected=false;this.events={};this.attributes={};this.scrollLeft=0;this.scrollTop=0;}
  attachShadow(){this.shadowRoot=new Element('shadow');return this.shadowRoot;}
  append(...children){for(const child of children){child.parent=this;this.children.push(child);}}
  replaceChildren(...children){this.children=[];this.append(...children);}
  setAttribute(name,value){this.attributes[name]=value;}
  getAttribute(name){return this.attributes[name]??null;}
  removeAttribute(name){delete this.attributes[name];}
  querySelectorAll(selector){const key=selector.match(/^\[([^\]]+)\]$/)?.[1];const out=[];const walk=e=>{if(key&&e.getAttribute(key)!=null)out.push(e);e.children.forEach(walk)};this.children.forEach(walk);return out;}
  addEventListener(type,listener){(this.events[type]??=[]).push(listener);}
  dispatch(type,event={}){for(const listener of this.events[type]||[])listener(event);}
  find(predicate){if(predicate(this))return this;for(const child of this.children){const found=child.find(predicate);if(found)return found;}}
  focus(){}
  select(){this.selected=true;}
  setSelectionRange(start,end){this.selection=[start,end];}
  canPlayType(){return this.tag==='video'?'maybe':'';}
  play(){this.paused=false;this.dispatch('playing');return Promise.resolve();}
  showModal(){}
  close(value){this.returnValue=value;this.dispatch('close');}
  remove(){if(this.parent)this.parent.children=this.parent.children.filter(x=>x!==this);}
}
const registry=new Map();
// An old dashboard script may already have registered the legacy card.
class OldRecordingCard extends Element {}
registry.set('tvmosaic-recordings-card',OldRecordingCard);
registry.set('tvmosaic-recordings-card-v2',OldRecordingCard);
registry.set('tvmosaic-recordings-card-v3',OldRecordingCard);
registry.set('tvmosaic-recordings-card-v4',OldRecordingCard);
const preferences=new Map(),session=new Map(),intervals=[];
const context={
  sessionStorage:{getItem:key=>session.get(key)??null,setItem:(key,value)=>session.set(key,value)},
  localStorage:{getItem:key=>preferences.get(key)??null,setItem:(key,value)=>preferences.set(key,value)},
  HTMLElement:Element,
  customElements:{get:name=>registry.get(name), define:(name,cls)=>registry.set(name,cls)},
  window:{customCards:[{type:'unrelated-test-card',name:'Unrelated'},{type:'tvmosaic-recordings-card-v8',name:'Old TV Mosaic'}],location:{origin:'http://homeassistant.local:8123'},navigator:{language:'de-DE',userAgent:'Mozilla/5.0 (Linux; Android 17)'}},
  URL, setInterval:(cb,ms)=>{intervals.push({cb,ms});return intervals.length}, clearInterval:()=>{}, setTimeout, clearTimeout,
  document:{createElement:name=>registry.has(name)?new (registry.get(name))():new Element(name)}
};
// Home Assistant exports the original array reference before loading dashboard
// resources. Reassigning window.customCards leaves HA looking at the old array.
const haCardRegistry=context.window.customCards;
vm.runInNewContext(fs.readFileSync(path.join(__dirname,'../custom_components/tvmosaic_monitor/recordings-card.js'),'utf8'),context);
assert.equal(context.window.customCards,haCardRegistry,'Preserve HA registry array identity');
assert.ok(haCardRegistry.some(c=>c.type==='unrelated-test-card'),'Do not remove other custom cards');
assert.ok(!haCardRegistry.some(c=>c.type==='tvmosaic-recordings-card-v8'),'Remove only obsolete TV Mosaic picker labels');
assert.equal(haCardRegistry.filter(c=>c.type.startsWith('tvmosaic-')).length,4,'Four cards visible to the original HA array reference');

const Card=registry.get('tvmosaic-dashboard-card');
assert.notEqual(Card,OldRecordingCard);
assert.equal(registry.get('tvmosaic-recordings-card'),OldRecordingCard);
assert.equal(registry.get('tvmosaic-recordings-card-v2'),OldRecordingCard);
const currentVersion=JSON.parse(fs.readFileSync(path.join(__dirname,'../custom_components/tvmosaic_monitor/manifest.json'),'utf8')).version;
assert.ok(fs.readFileSync(path.join(__dirname,'../custom_components/tvmosaic_monitor/management.py'),'utf8').includes('recordings-card-'+currentVersion+'.js'));
const freshRegistry=new Map();
const freshContext={...context,window:{...context.window,customCards:[]},customElements:{get:name=>freshRegistry.get(name),define:(name,cls)=>freshRegistry.set(name,cls)}};
vm.runInNewContext(fs.readFileSync(path.join(__dirname,'../custom_components/tvmosaic_monitor/recordings-card.js'),'utf8'),freshContext);
assert.ok(freshRegistry.get('tvmosaic-recordings-card-v2').prototype instanceof freshRegistry.get('tvmosaic-dashboard-card'));
assert.ok(freshRegistry.get('tvmosaic-recordings-card').prototype instanceof freshRegistry.get('tvmosaic-dashboard-card'));
// Stable types, legacy aliases, language isolation and read-only cards.
assert.ok(freshRegistry.get('tvmosaic-recordings-card-v8').prototype instanceof freshRegistry.get('tvmosaic-dashboard-card'));
assert.equal(freshContext.window.customCards.filter(c=>c.type.startsWith('tvmosaic-')).length,4);
for(const type of ['tvmosaic-dashboard-card','tvmosaic-mobile-card','tvmosaic-tuners-card','tvmosaic-storage-card']){
  assert.ok(freshRegistry.get(type));
  assert.equal(typeof freshRegistry.get(type).getConfigElement,'function');
}
const english=new Card();english.setConfig({mode:'unified'});english._hass={language:'en'};
const german=new Card();german.setConfig({mode:'unified'});german._hass={language:'de'};
assert.equal(english.status({kind:'planned'}),'Scheduled');
assert.equal(german.status({kind:'planned'}),'Geplant');
assert.ok(english.columns().some(c=>c[1]==='Title'));
assert.ok(german.columns().some(c=>c[1]==='Titel'));
assert.equal(english.t('Keine Berechtigung für diese TV-Mosaic-Funktion.'),'No permission for this TV Mosaic function.');
const storage=new (registry.get('tvmosaic-storage-card'))();
storage.setConfig({});storage._hass={language:'en'};storage.data={server:{free_gib:150,total_gib:1000,used_gib:850},tuners:[]};storage.render();
assert.ok(storage.shadowRoot.find(el=>el.textContent==='Free'));
const tuners=new (registry.get('tvmosaic-tuners-card'))();
tuners.setConfig({});tuners._hass={language:'de'};tuners.data={server:{tuners_detected:2,tuners_configured:2,tuners_in_use:1},tuners:[{name:'Tuner 1',status:'streaming',quality:90}]};tuners.render();
assert.ok(tuners.shadowRoot.find(el=>el.textContent==='Tuner 1'));
assert.ok(tuners.shadowRoot.find(el=>el.textContent==='Belegt'));
console.log('Stable card picker, German/English isolation, tuner and storage rendering verified.');
// Authenticated ordinary accounts can use playback and the EPG, but only
// explicitly granted destructive or recurring-rule controls are rendered.
const restricted=new Card();
restricted.setConfig({mode:'unified',cellspacing:2});
restricted._hass={user:{id:'family',is_admin:false}};
restricted.permissions={view:true,play:true,record:true,delete:false,cancel:false,stop:false,series_manage:false,diagnose:false,direct_url:false};
const secArchive={id:'sec-a',kind:'archive',state:3,title:'Test',has_playback:true,can_delete:true};
const secPlanned={id:'sec-p',kind:'planned',title:'Test',can_cancel:true,start:Math.floor(Date.now()/1000)+3600};
const secRunning={id:'sec-r',kind:'active',state:0,title:'Test',has_playback:true};
const secLabels=row=>{const el=new Element('div');restricted.appendRowActions(el,row);return el.children.map(x=>x.textContent).join('|')};
assert.ok(secLabels(secArchive).includes('Play'));
assert.ok(!secLabels(secArchive).includes('Löschen'));
assert.ok(!secLabels(secPlanned).includes('Abbrechen'));
assert.ok(!secLabels(secRunning).includes('Stoppen'));
assert.equal(restricted.isSelectable(secArchive),false);
assert.equal(restricted.batchAllowed,false);
restricted.permissions.delete=true;
assert.equal(restricted.isSelectable(secArchive),true);
assert.ok(secLabels(secArchive).includes('Löschen'));
assert.ok(!secLabels(secPlanned).includes('Abbrechen'));
restricted.permissions.cancel=true;
assert.equal(restricted.isSelectable(secPlanned),true);
restricted.setConfig({mode:'series'});
restricted.permissions={view:true,play:true,record:true,series_manage:false};
assert.ok(!secLabels({id:'s',active:true,title:'Serie'}).includes('Deaktivieren'));
restricted.permissions.series_manage=true;
assert.ok(secLabels({id:'s',active:true,title:'Serie'}).includes('Deaktivieren'));
console.log('Per-user UI permissions and independent destructive-action grants verified.');
// Stub full table rendering; test container configuration and actual column definitions.
const realRender=Card.prototype.render;
Card.prototype.render=function(){};
const parent=new Card();
parent.setConfig({mode:'both',gap:2,cellspacing:2,entry_id:'server-1'});
const container=parent.shadowRoot.children[0];
assert.equal(container.style.display,'grid');
assert.equal(container.style.gap,'2px');
assert.equal(container.children.length,2);
assert.equal(container.children[0].config.mode,'planned');
assert.equal(container.children[1].config.mode,'archive');
assert.equal(container.children[0].entryId,'server-1');
assert.equal(container.children[1].entryId,'server-1');
assert.equal(container.children[0].cellspacing,2);
assert.equal(container.children[1].cellspacing,2);
assert.throws(()=>parent.setConfig({mode:'both',cellspacing:'2px'}));
const hass={};
parent.hass=hass;
for (const child of container.children) {
  assert.equal(child._hass,hass);
  assert.equal(child.columns().some(column=>column[0]==='broadcast_type'),false);
  assert.equal(child.columns().some(column=>column[0]==='title'),true);
}
assert.equal(parent.getCardSize(),14);
parent.setConfig({mode:'all',gap:2,cellspacing:2});
assert.equal(parent.shadowRoot.children[0].children.length,3);
assert.equal(parent.shadowRoot.children[0].children[0].config.mode,'active');
assert.equal(parent.getCardSize(),17);
assert.throws(()=>parent.setConfig({mode:'both',gap:'2px'}));
parent.setConfig({mode:'both'});
assert.equal(parent.shadowRoot.children[0].style.gap,'2px');
parent.setConfig({mode:'planned'});
assert.equal(parent.getCardSize(),7);
Card.prototype.render=realRender;
const card=new Card();
card.setConfig({mode:'planned',cellspacing:2});
assert.ok(card.shadowRoot.find(el=>el.tag==='style').textContent.includes('th,td{padding:2px 10px'));
const css=card.shadowRoot.find(el=>el.tag==='style').textContent;
assert.ok(css.includes('height:auto;min-height:0;padding:0;border:0'));
assert.ok(css.includes('td button.row-action{color:var(--error-color,#b3261e);font-weight:700}'));
assert.ok(css.includes('width:13px;height:13px;min-width:0;min-height:0;padding:0'));
assert.ok(card.shadowRoot.find(el=>el.textContent==='Karte v'+currentVersion));
const order={id:'schedule:1',title:'Eisenbahn-Romantik',channel:'SR',start:null,schedule_only:true,can_cancel:false};
assert.equal(card.status(order),'Geplant (Auftrag)');
assert.equal(card.isSelectable(order),false);
card.rows=[order];card.render();
assert.ok(card.shadowRoot.find(el=>el.textContent==='Geplant (Auftrag)'));
card.rows=[
  {id:'a',title:'Serie',channel:'TV',start:Math.floor(Date.now()/1000)+600,can_cancel:true},
  {id:'b',title:'Film',channel:'TV',start:Math.floor(Date.now()/1000)+1200,can_cancel:true}
];
card.render();
const search=card.shadowRoot.find(el=>el.attributes.role==='searchbox');
function checkKeyboardIsolation(field){
  for(const type of ['keydown','keypress','keyup']){
    let stopped=false;
    field.dispatch(type,{stopPropagation:()=>{stopped=true},preventDefault:()=>{throw Error('Must not prevent default')}});
    assert.equal(stopped,true,type+' must be contained');
  }
}
assert.equal(search.type,'text');
checkKeyboardIsolation(search);
let rootStopped=false;card.shadowRoot.dispatch('keydown',{composedPath:()=>[{tagName:'INPUT',type:'text'}],stopPropagation:()=>{rootStopped=true}});assert.equal(rootStopped,true);
search.value='serie';
search.dispatch('input');
assert.equal(card.shadowRoot.find(el=>el.attributes.role==='searchbox'),search,'Search input must not be replaced while typing');
assert.equal(card.query,'serie');
assert.equal(card.shadowRoot.find(el=>el.tag==='tbody').children.length,1);
search.value='xserie';
search.dispatch('input');
assert.equal(card.shadowRoot.find(el=>el.attributes.role==='searchbox'),search);
assert.equal(card.shadowRoot.find(el=>el.tag==='tbody').children.length,0);
card.listError=true; card.message='Archiv nicht verfügbar'; card.render();
assert.equal(card.shadowRoot.find(el=>el.tag==='tbody'),undefined,'Failed list must not look like a successful empty archive');
card.listError=false; card.message=''; card.render();
card.query=''; card.render();
const headerCheck=card.shadowRoot.find(el=>el.attributes['aria-label']==='Alle verfügbaren Aufnahmen dieser Seite auswählen');
headerCheck.checked=true;headerCheck.dispatch('change');
assert.equal(card.selected.size,2);
assert.equal(card.shadowRoot.find(el=>el.tag==='button'&&el.textContent==='2 ausgewählte stornieren').disabled,false);
const actionsOf=()=>card.shadowRoot.find(el=>el.className==='confirm-actions').children;
(async()=>{
  let asked=card.ask('Test',[],'Weiter');
  let buttons=actionsOf();
  assert.equal(buttons.length,3);
  assert.equal(buttons[1].textContent,'Weiter');
  buttons[1].dispatch('click');
  assert.equal(await asked,1);
  for(const slot of [0,2]){
    asked=card.ask('Test',[],'Löschen',slot);
    buttons=actionsOf();
    assert.equal(buttons.length,3);
    assert.equal(buttons[slot].textContent,'Löschen');
    assert.notEqual(buttons[1].textContent,'Löschen');
    buttons[slot].dispatch('click');
    assert.equal(await asked,slot);
    asked=card.ask('Test',[],'Löschen',slot);
    actionsOf()[1].dispatch('click');
    assert.equal(await asked,null);
  }
  // With two distinct timer IDs, the center index is first and index 0 is
  // a valid final confirmation, despite its falsy JavaScript value.
  const calls=[];
  card.call=async(action,operation,extra)=>{
    calls.push({action,operation,extra});
    if(action==='prepare')return {token:'a',rows:[]};
    if(action==='confirm')return {token:'b',confirmation_slot:0};
    if(action==='execute')return {results:[{id:'a',ok:true},{id:'b',ok:true}]};
  };
  card.ask=async(title,rows,label,slot=null)=>slot===null?1:slot;
  card.load=async()=>{};
  await card.perform('cancel',['a','b']);
  assert.deepEqual(calls.map(c=>c.action),['prepare','confirm','execute']);
  assert.equal(calls[0].extra.ids.length,2);
  assert.equal(calls[2].extra.confirmation_slot,0);
  const originalCall=card.call;
  card.call=async(action,operation,extra)=>action==='execute'?{results:[
    {id:'a',ok:true,outcome:'not_listed',error:'TV Mosaic status code 1000'},
    {id:'b',ok:false,title:'Andere Folge',error:'Termin weiterhin vom Server gemeldet.'}
  ]}:originalCall(action,operation,extra);
  await card.perform('cancel',['a','b']);
  assert.ok(card.message.includes('0 erfolgreich vom Server bestätigt'));
  assert.ok(card.message.includes('1 nicht mehr als geplant gemeldet (erneut geprüft)'));
  assert.ok(card.message.includes('1 nicht bestätigt: Andere Folge'));
  assert.equal(card.error,true);
  card.call=originalCall;
  calls.length=0;
  card.ask=async(title,rows,label,slot=null)=>slot===null?1:null;
  await card.perform('cancel',['a','b']);
  assert.deepEqual(calls.map(c=>c.action),['prepare','confirm']);
  const active=new Card();
  active.setConfig({mode:'active',cellspacing:2});
  const activeCalls=[];
  active.call=async(action,operation)=>{activeCalls.push({action,operation});return {rows:[{id:'running',title:'Live',channel:'TV',start:1735689600,state:0},{id:'completed',title:'Done',channel:'TV',start:1735689600,state:3}]}};
  await active.load();
  assert.equal(activeCalls[0].operation,'stop');
  assert.equal(active.rows.length,1);
  assert.equal(active.rows[0].id,'running');
  assert.equal(active.shadowRoot.find(el=>el.attributes.role==='searchbox'),undefined);
  assert.equal(active.shadowRoot.find(el=>el.tag==='input'&&el.type==='checkbox'),undefined);
  assert.equal(active.shadowRoot.find(el=>el.tag==='button'&&el.textContent==='Stoppen').disabled,false);
  let stopped;active.perform=(operation,ids)=>{stopped={operation,ids}};
  active.shadowRoot.find(el=>el.tag==='button'&&el.textContent==='Stoppen').dispatch('click');
  assert.equal(stopped.operation,'stop');assert.equal(stopped.ids[0],'running');
  const unified=new Card();
  unified.setConfig({mode:'unified',cellspacing:2});
  const now=Math.floor(Date.now()/1000);
  const readCalls=[];
  unified.call=async(action,operation)=>{
    readCalls.push([action,operation]);
    return {rows:operation==='delete' ? [
      {id:'same',title:'Archiv',channel:'sixx',state:3,can_delete:true,start:now-86400,duration_seconds:3600,production_year:2014,episode_title:'Die Folge',details:{description:'Dramedy, USA 2014\nAltersfreigabe: ab 6\nDie Beschreibung.',production_country:'USA',age_rating:'ab 6'}},
      {id:'running',title:'Live',channel:'TV',state:0,start:now-60}
    ] : [
      {id:'same',title:'Geplant',channel:'TV',start:now+3600,can_cancel:true},
      {id:'later',title:'Später',channel:'TV',start:now+7200,can_cancel:true}
    ]};
  };
  await unified.load();
  assert.deepEqual(readCalls,[['list','delete'],['list','cancel']]);
  assert.equal(unified.rows.length,4);
  const filter=kind=>unified.shadowRoot.find(el=>el.attributes['data-kind']===kind);
  assert.deepEqual([...unified.visibleKinds],['active','planned']);
  assert.equal(unified.shadowRoot.find(el=>el.tag==='tbody').children.length,3,'Initial view hides archive and live');
  assert.equal(filter('archive').attributes['aria-pressed'],'false');
  assert.equal(filter('live').attributes['aria-pressed'],'false');
  await unified.toggleKind('archive');
  const displayed=unified.shadowRoot.find(el=>el.tag==='tbody').children;
  assert.equal(displayed.map(el=>el.className).join(','),'kind-active,kind-planned,kind-planned,kind-archive');
  assert.equal(displayed[0].find(el=>el.tag==='input').disabled,true);
  assert.ok(displayed[0].find(el=>el.textContent==='Stoppen'));
  assert.ok(displayed[1].find(el=>el.textContent==='Abbrechen'));
  assert.ok(displayed[3].find(el=>el.textContent==='Löschen'));
  displayed[3].find(el=>el.textContent==='ⓘ Info').dispatch('click');
  const dialog=unified.shadowRoot.find(el=>el.className==='info-dialog');
  assert.ok(dialog.find(el=>el.textContent==='Die Folge'));
  assert.ok(dialog.find(el=>el.textContent==='USA'));
  assert.ok(dialog.find(el=>el.textContent==='ab 6'));
  assert.ok(dialog.find(el=>el.className==='info-description').textContent.includes('Die Beschreibung.'));
  assert.ok(dialog.find(el=>el.className==='info-heading').find(el=>el.attributes['aria-label']==='Info schließen'));
  dialog.find(el=>el.attributes['aria-label']==='Info schließen').dispatch('click');
  assert.equal(unified.infoOpen,false);
  assert.equal(unified.shadowRoot.find(el=>el.className==='info-dialog'),undefined);
  const all=unified.shadowRoot.find(el=>el.attributes['aria-label']==='Alle verfügbaren Aufnahmen dieser Seite auswählen');
  all.checked=true; all.dispatch('change');
  assert.equal(unified.selected.size,3,'same ID in timer and archive must remain distinct');
  assert.equal(unified.selection('archive').join(','),'same');
  assert.equal(unified.selection('planned').join(','),'same,later');
  const batchCalls=[];
  unified.perform=(operation,ids)=>batchCalls.push([operation,ids.join(',')]);
  unified.shadowRoot.find(el=>el.textContent==='2 ausgewählte stornieren').dispatch('click');
  unified.shadowRoot.find(el=>el.textContent==='1 ausgewählte löschen').dispatch('click');
  assert.deepEqual(batchCalls,[['cancel','same,later'],['delete','same']]);
  const unifiedSearch=unified.shadowRoot.find(el=>el.attributes.role==='searchbox');
  checkKeyboardIsolation(unifiedSearch);
  unifiedSearch.value='läuft';unifiedSearch.dispatch('input');
  assert.equal(unified.shadowRoot.find(el=>el.tag==='tbody').children.length,1);
  assert.equal(filter('active').attributes['aria-pressed'],'true');
  assert.equal(filter('planned').textContent,'✓ Geplant (2)');
  assert.equal(filter('archive').textContent,'✓ Gespeichert (1)');
  // The filters combine with search, and hidden categories lose selections.
  filter('archive').dispatch('click');
  assert.equal(filter('archive').attributes['aria-pressed'],'false');
  assert.equal(unified.selection('archive').length,0);
  assert.equal(unified.selection('planned').length,2);
  assert.equal(unified.shadowRoot.find(el=>el.textContent==='0 ausgewählte löschen').disabled,true);
  assert.equal(unified.shadowRoot.find(el=>el.tag==='tbody').children.length,1);
  filter('active').dispatch('click');
  assert.equal(unified.shadowRoot.find(el=>el.tag==='tbody').children.length,0);
  unified.query='';unified.render();
  assert.equal(unified.shadowRoot.find(el=>el.tag==='tbody').children.length,2);
  filter('planned').dispatch('click');
  assert.equal(unified.selected.size,0);
  assert.equal(unified.shadowRoot.find(el=>el.tag==='tbody').children.length,0);
  assert.ok(unified.shadowRoot.find(el=>el.textContent==='Mindestens eine Aufnahmekategorie oder Live-TV einblenden.'));
  filter('archive').dispatch('click');
  assert.equal(unified.shadowRoot.find(el=>el.tag==='tbody').children.length,1);
  assert.equal(unified.selected.size,0,'Re-enabling a category must not restore hidden destructive selections');
  assert.equal(readCalls.length,2,'Toggling categories must not call the TV Mosaic server');
  await unified.load();
  assert.equal(filter('archive').attributes['aria-pressed'],'true');
  assert.equal(filter('active').attributes['aria-pressed'],'false');
  assert.equal(filter('planned').attributes['aria-pressed'],'false');
  assert.equal(unified.shadowRoot.find(el=>el.tag==='tbody').children.length,1);
  // Persist the category filters, not any dangerous checkbox selection.
  const reopened=new Card();
  reopened.setConfig({mode:'unified',cellspacing:2});
  assert.deepEqual([...reopened.visibleKinds],['archive']);
  assert.equal(reopened.selected.size,0);
  const otherServer=new Card();
  otherServer.setConfig({mode:'unified',entry_id:'different-server'});
  assert.deepEqual([...otherServer.visibleKinds],['active','planned']);
  // Mixed rows: channel ID deliberately collides with timer and recording IDs.
  const mergedCalls=[];
  unified._hass={states:{}};
  unified.media=async(action,extra={})=>{
    mergedCalls.push([action,extra]);
    if(action==='live')return {epg_available:true,rows:[
      {id:'same',channel_number:1,channel:'Das Erste',title:'Aktuell',start:now-600,end:now+1200,duration_seconds:1800,next_title:'Danach',next_start:now+1200},
      {id:'locked',channel_number:2,channel:'Gesperrt',title:'Gesperrte Sendung',locked:true}
    ]};
    if(action==='open')return {session:'merged-live',path:'/api/tvmosaic_monitor/playback/token/key',url:'http://192.168.2.50:9270/live',...(extra.mode==='native'?{external_path:'/api/tvmosaic_monitor/playback/token/key/stream.ts',playlist_path:'/api/tvmosaic_monitor/playback/token/key/stream.m3u'}:{})};
    return {};
  };
  await unified.toggleKind('live');
  const mixed=unified.shadowRoot.find(el=>el.tag==='tbody').children;
  assert.equal(mixed.map(r=>r.className).join(','),'kind-archive,kind-live,kind-live');
  assert.equal(filter('live').textContent,'✓ Live-TV (2)');
  assert.ok(unified.columns().some(c=>c[0]==='next_title'));
  assert.ok(mixed[1].find(el=>el.textContent==='Danach'));
  assert.equal(mixed[1].find(el=>el.tag==='input'),undefined);
  assert.equal(mixed[1].find(el=>el.textContent==='Löschen'),undefined);
  assert.equal(mixed[1].find(el=>el.textContent==='Abbrechen'),undefined);
  assert.equal(mixed[1].find(el=>el.textContent==='Stoppen'),undefined);
  assert.equal(mixed[2].find(el=>el.textContent==='▶ Live').disabled,true);
  unified.progressCache.set('same',{position:1800,at:Date.now()});
  assert.equal(unified.playbackSeconds(unified.rows.find(r=>r.kind==='live')),null,'Channel IDs cannot access recording resume positions');
  assert.ok(unified.percent(unified.rows.find(r=>r.kind==='live'))<50,'Live rows show elapsed EPG progress, not the recording position');
  const mixedCheck=unified.shadowRoot.find(el=>el.attributes['aria-label']==='Alle verfügbaren Aufnahmen dieser Seite auswählen');
  mixedCheck.checked=true;mixedCheck.dispatch('change');
  assert.deepEqual([...unified.selected],['archive:same']);
  const mixedLive=unified.shadowRoot.find(el=>el.className==='kind-live');
  mixedLive.find(el=>el.textContent==='ⓘ Info').dispatch('click');
  const mixedInfo=unified.shadowRoot.find(el=>el.className==='info-dialog');
  assert.equal(mixedInfo.find(el=>el.textContent==='Gespeicherte Position'),undefined);
  assert.ok(mixedInfo.find(el=>el.textContent?.includes(' · Danach')));
  mixedInfo.find(el=>el.attributes['aria-label']==='Info schließen').dispatch('click');
  unified.shadowRoot.find(el=>el.className==='kind-live').find(el=>el.textContent==='▶ Live').dispatch('click');
  const mixedDialog=unified.shadowRoot.find(el=>el.className==='player-dialog');mixedDialog.isConnected=true;
  mixedDialog.find(el=>el.textContent==='▶ VLC').dispatch('click');
  await new Promise(resolve=>setImmediate(resolve));
  assert.equal(mergedCalls.find(c=>c[0]==='open')[1].kind,'live');
  assert.equal(mergedCalls.find(c=>c[0]==='open')[1].ids[0],'same');
  mixedDialog.find(el=>el.attributes['aria-label']==='Schließen – VLC läuft weiter').dispatch('click');
  await new Promise(resolve=>setImmediate(resolve));
  assert.equal(mergedCalls.some(c=>c[0]==='close'),false,'VLC survives closing the dialog');
  const reopenedMixed=new Card();reopenedMixed.setConfig({mode:'unified'});
  assert.deepEqual([...reopenedMixed.visibleKinds],['archive','live']);
  // Live failure is isolated, recordings remain available for management.
  unified.media=async(action)=>{if(action==='live')throw Error('offline');return {}};
  await unified.load();
  assert.ok(unified.shadowRoot.find(el=>el.textContent==='Live-TV konnte nicht geladen werden: offline'));
  assert.equal(unified.shadowRoot.find(el=>el.tag==='tbody').children.length,1);
  await unified.toggleKind('live');
  assert.equal(unified.visibleKinds.has('live'),false);
  assert.ok(!unified.columns().some(c=>c[0]==='next_title'));
  assert.equal(unified.shadowRoot.find(el=>el.textContent==='Live-TV konnte nicht geladen werden: offline'),undefined);
  // An explicit empty filter set is a valid preference, not the default.
  await unified.toggleKind('archive');
  const emptyFilters=new Card();emptyFilters.setConfig({mode:'unified'});
  assert.equal(emptyFilters.visibleKinds.size,0);
  await unified.toggleKind('archive');
  const liveCard=new Card();
  liveCard.setConfig({mode:'live',cellspacing:2});
  liveCard._hass={states:{}};
  const playbackCalls=[];
  liveCard.media=async(action,extra={})=>{
    playbackCalls.push([action,extra]);
    if(action==='live')return {epg_available:true,rows:[
      {id:'ch1',channel_number:1,channel:'Das Erste',title:'Aktuell',start:now-600,end:now+1200,duration_seconds:1800,next_title:'Danach',next_start:now+1200},
      {id:'ch2',channel:'Gesperrt',title:'Sendung',locked:true}
    ],server:{free_gib:188.33,used_gib:1577.01,total_gib:1765.34}};
    if(action==='open')return {session:'scoped',path:'/api/tvmosaic_monitor/playback/token/key',url:'http://192.168.2.50:9270/live',...(extra.mode==='native'?{external_path:'/api/tvmosaic_monitor/playback/token/key/stream.ts',playlist_path:'/api/tvmosaic_monitor/playback/token/key/stream.m3u'}:{})};
    return {};
  };
  await liveCard.load();
  assert.equal(liveCard.rows.length,2);
  assert.equal(liveCard.shadowRoot.find(el=>el.attributes['aria-label']==='Alle verfügbaren Aufnahmen dieser Seite auswählen'),undefined);
  assert.equal(liveCard.shadowRoot.find(el=>el.textContent==='Löschen'),undefined);
  const liveRows=liveCard.shadowRoot.find(el=>el.tag==='tbody').children;
  assert.equal(liveRows[1].find(el=>el.textContent==='▶ Live').disabled,true);
  liveRows[0].find(el=>el.textContent==='▶ Live').dispatch('click');
  const playerDialog=liveCard.shadowRoot.find(el=>el.className==='player-dialog');playerDialog.isConnected=true;
  assert.ok(playerDialog.find(el=>el.className==='play-advanced').open===false);
  const choices=playerDialog.find(el=>el.className==='play-actions');
  assert.equal(choices.find(el=>el.textContent==='▶ Nativ / LAN'),undefined);
  assert.ok(choices.find(el=>el.textContent==='▶ Transcodiert / In App'));
  assert.equal(playerDialog.find(el=>el.attributes['aria-label']==='Native Wiedergabe'),undefined);
  assert.equal(playbackCalls.some(r=>r[0]==='open'),false,'Opening dialog does not tune a channel');
  choices.find(el=>el.textContent==='▶ VLC').dispatch('click');
  await new Promise(resolve=>setImmediate(resolve));
  assert.equal(playbackCalls.filter(r=>r[0]==='open').length,1);
  assert.equal(playbackCalls.find(r=>r[0]==='open')[1].kind,'live');
  assert.equal(playbackCalls.find(r=>r[0]==='open')[1].mode,'native');
  assert.equal(playerDialog.find(el=>el.textContent==='Server-Direktlink öffnen'),undefined);
  const vlcLink=playerDialog.find(el=>el.textContent==='▶ In VLC öffnen');
  assert.equal(vlcLink.href,'intent://homeassistant.local:8123/api/tvmosaic_monitor/playback/token/key/stream.ts#Intent;scheme=http;action=android.intent.action.VIEW;package=org.videolan.vlc;type=video/mp2t;end');
  assert.equal(playerDialog.find(el=>el.textContent==='VLC-Playlist herunterladen').href,'http://homeassistant.local:8123/api/tvmosaic_monitor/playback/token/key/stream.m3u');
  assert.equal(playerDialog.find(el=>el.className==='play-advanced').open,false,'VLC must not disclose URLs automatically');
  assert.ok(playerDialog.find(el=>el.className==='play-advanced').find(el=>el.attributes['aria-label']==='Server-Direktlink'));
  assert.ok(liveCard.shadowRoot.find(el=>el.tag==='style').textContent.includes('.play-advanced:not([open])>:not(summary){display:none}'));
  const sourceField=playerDialog.find(el=>el.attributes['aria-label']==='Vollständiger Streamlink');
  assert.equal(sourceField.value,'http://homeassistant.local:8123/api/tvmosaic_monitor/playback/token/key/stream.ts');
  assert.equal(sourceField.readOnly,true);
  playerDialog.find(el=>el.textContent==='HA-Streamlink kopieren').dispatch('click');
  assert.equal(sourceField.selected,true);
  assert.deepEqual(sourceField.selection,[0,sourceField.value.length]);
  assert.ok(playerDialog.find(el=>el.textContent?.startsWith('Link markiert.')));
  const directField=playerDialog.find(el=>el.attributes['aria-label']==='Server-Direktlink');
  const directCopy=playerDialog.find(el=>el.textContent==='Server-Direktlink kopieren');
  assert.equal(directCopy.tag,'button');
  assert.equal(directField.value,'http://192.168.2.50:9270/live');
  assert.equal(directField.readOnly,true);
  assert.equal(playerDialog.find(el=>el.tag==='a'&&el.href===directField.value),undefined);
  directCopy.dispatch('click');
  assert.equal(directField.selected,true);
  assert.deepEqual(directField.selection,[0,directField.value.length]);
  assert.ok(playerDialog.find(el=>el.textContent?.startsWith('Server-Direktlink markiert.')));
  const clipboard=[];
  context.window.navigator.clipboard={writeText:async value=>clipboard.push(value)};
  directCopy.dispatch('click');await new Promise(resolve=>setImmediate(resolve));
  playerDialog.find(el=>el.textContent==='HA-Streamlink kopieren').dispatch('click');await new Promise(resolve=>setImmediate(resolve));
  assert.deepEqual(clipboard,[directField.value,sourceField.value]);
  delete context.window.navigator.clipboard;
  assert.equal(playbackCalls.filter(r=>r[0]==='open').length,1,'Copying either URL must not start another stream');

  assert.equal(liveCard.vlcLaunchURL('https://ha.example/stream.ts?a=1&b=2','ios'),'vlc-x-callback://x-callback-url/stream?url=https%3A%2F%2Fha.example%2Fstream.ts%3Fa%3D1%26b%3D2');
  assert.equal(liveCard.vlcLaunchURL('http://ha.example/stream.ts','desktop'),null);
  assert.equal(choices.hidden,true);
  assert.equal(playerDialog.find(el=>el.className==='play-controls').hidden,true);
  assert.equal(playerDialog.find(el=>el.tag==='video'),undefined,'A link-only target must not launch a second stream');
  playerDialog.find(el=>el.attributes['aria-label']==='Schließen – VLC läuft weiter').dispatch('click');
  await new Promise(resolve=>setImmediate(resolve));
  assert.equal(playbackCalls.some(r=>r[0]==='close'),false,'Closing the VLC dialog detaches instead of revoking the relay');
  assert.equal(playbackCalls.find(r=>r[0]==='open')[1].external,true);
  let hlsConfig,hlsEvents={},hlsDestroyed=false;
  class HlsMock {
    static isSupported(){return true}
    static Events={LEVEL_LOADED:'level',FRAG_BUFFERED:'buffered',ERROR:'error'};
    constructor(config){hlsConfig=config}
    on(name,cb){hlsEvents[name]=cb}
    loadSource(url){this.url=url}
    attachMedia(v){this.video=v}
    detachMedia(){}
    destroy(){hlsDestroyed=true}
    stopLoad(){}
  }
  liveCard.hlsLibrary=async()=>HlsMock;
  liveCard.shadowRoot.find(el=>el.textContent==='▶ Live').dispatch('click');
  const simpleDialog=liveCard.shadowRoot.find(el=>el.className==='player-dialog');simpleDialog.isConnected=true;
  simpleDialog.find(el=>el.textContent==='▶ Transcodiert / In App').dispatch('click');
  await new Promise(resolve=>setImmediate(resolve));
  assert.equal(playbackCalls.filter(r=>r[0]==='open').at(-1)[1].mode,'transcoded','In-app launch always uses HLS');
  assert.equal(playbackCalls.filter(r=>r[0]==='open').at(-1)[1].height,480);
  assert.equal(hlsConfig.maxLiveSyncPlaybackRate,1);
  assert.equal(hlsConfig.lowLatencyMode,false);
  assert.equal(hlsConfig.liveSyncMode,'buffered');
  assert.ok(hlsConfig.maxBufferLength>=45);
  const bufferVideo=simpleDialog.find(el=>el.tag==='video');
  bufferVideo.readyState=3;bufferVideo.currentTime=1;bufferVideo.paused=true;bufferVideo.duration=Infinity;
  let end=4;
  bufferVideo.buffered={length:1,start:()=>0,end:()=>end};
  hlsEvents.buffered();assert.equal(bufferVideo.paused,true,'Wait for startup buffer');
  end=12;hlsEvents.buffered();assert.equal(bufferVideo.paused,false,'Start when enough data is buffered');
  bufferVideo.playbackRate=2;bufferVideo.dispatch('ratechange');assert.equal(bufferVideo.playbackRate,1);
  assert.equal(simpleDialog.find(el=>el.className==='play-actions').hidden,true);
  assert.ok(simpleDialog.find(el=>el.tag==='video'),'Dedicated HLS player creates embedded video');
  assert.equal(simpleDialog.find(el=>el.className==='play-advanced').open,false);
  simpleDialog.find(el=>el.attributes['aria-label']==='Live-Wiedergabe beenden').dispatch('click');
  await new Promise(resolve=>setImmediate(resolve));
  assert.equal(hlsDestroyed,true);
  // A separate VLC target never starts the browser player. 720p is explicit.
  liveCard.shadowRoot.find(el=>el.textContent==='▶ Live').dispatch('click');
  const explicitVlc=liveCard.shadowRoot.find(el=>el.className==='player-dialog');explicitVlc.isConnected=true;
  explicitVlc.find(el=>el.textContent==='▶ VLC').dispatch('click');
  await new Promise(resolve=>setImmediate(resolve));
  assert.equal(playbackCalls.filter(r=>r[0]==='open').at(-1)[1].mode,'native');
  assert.equal(playbackCalls.filter(r=>r[0]==='open').at(-1)[1].sync,false);
  assert.ok(explicitVlc.find(el=>el.textContent==='▶ In VLC öffnen'));
  assert.equal(explicitVlc.find(el=>el.tag==='video'),undefined);
  explicitVlc.find(el=>el.attributes['aria-label']==='Schließen – VLC läuft weiter').dispatch('click');
  await new Promise(resolve=>setImmediate(resolve));
  liveCard.shadowRoot.find(el=>el.textContent==='▶ Live').dispatch('click');
  const highDialog=liveCard.shadowRoot.find(el=>el.className==='player-dialog');highDialog.isConnected=true;
  highDialog.find(el=>el.attributes['aria-label']==='Transcoding-Auflösung').value='720';
  highDialog.find(el=>el.attributes['aria-label']==='Transcoding-Auflösung').dispatch('change');
  highDialog.find(el=>el.textContent==='▶ Transcodiert / In App').dispatch('click');
  await new Promise(resolve=>setImmediate(resolve));
  assert.equal(playbackCalls.filter(r=>r[0]==='open').at(-1)[1].height,720);
  highDialog.find(el=>el.attributes['aria-label']==='Live-Wiedergabe beenden').dispatch('click');
  await new Promise(resolve=>setImmediate(resolve));
  // The unreliable embedded native option is removed. Live HLS has an
  // explicit stop button and no misleading recording skip controls.
  liveCard.shadowRoot.find(el=>el.textContent==='▶ Live').dispatch('click');
  const liveStopDialog=liveCard.shadowRoot.find(el=>el.className==='player-dialog');liveStopDialog.isConnected=true;
  liveStopDialog.find(el=>el.textContent==='▶ Transcodiert / In App').dispatch('click');
  await new Promise(resolve=>setImmediate(resolve));
  assert.equal(liveStopDialog.find(el=>el.className==='play-jumps').hidden,true);
  assert.equal(liveStopDialog.find(el=>el.className==='manual-resume').hidden,true);
  assert.equal(liveStopDialog.find(el=>el.className==='stream-diagnostic').hidden,true);
  liveStopDialog.find(el=>el.attributes['aria-label']==='Wiedergabe stoppen').dispatch('click');
  await new Promise(resolve=>setImmediate(resolve));
  assert.equal(liveStopDialog.find(el=>el.tag==='video'),undefined);
  assert.equal(liveStopDialog.find(el=>el.className==='play-actions').hidden,false);
  assert.equal(playbackCalls.at(-1)[0],'close');
  liveStopDialog.find(el=>el.attributes['aria-label']==='Live-Wiedergabe beenden').dispatch('click');
  await new Promise(resolve=>setImmediate(resolve));
  unified.serverInfo={version:'8.0.0',free_gib:188.33,used_gib:1577.01,total_gib:1765.34,tuners_in_use:1,tuners_configured:2,tuners_detected:4};
  unified.progressCache.set('same',{position:1800,at:Date.now()});
  unified.render();
  assert.ok(unified.shadowRoot.find(el=>el.className==='server-summary').textContent.includes('188,33 GiB'));
  assert.ok(unified.shadowRoot.find(el=>el.className==='server-summary').textContent.includes('Belegt:'));
  assert.ok(unified.shadowRoot.find(el=>el.className==='progress-text'&&el.textContent==='50%'));
  assert.ok(unified.shadowRoot.find(el=>el.className==='storage-mini storage-ok'),'Large disk above 80% remains blue when more than 100 GB is available');
  assert.equal(unified.shadowRoot.find(el=>el.className==='storage-percent').textContent,'89,3 % belegt');
  unified.serverInfo={...unified.serverInfo,free_gib:90,used_gib:910,total_gib:1000};unified.render();
  assert.ok(unified.shadowRoot.find(el=>el.className==='storage-mini storage-warning'),'Over 80% used and below 100 GB free is red');
  unified.serverInfo={...unified.serverInfo,free_gib:20,used_gib:80,total_gib:100};unified.render();
  assert.ok(unified.shadowRoot.find(el=>el.className==='storage-mini storage-ok'),'Exactly 80% used remains blue');
  unified.serverInfo={...unified.serverInfo,free_gib:null};unified.render();
  assert.equal(unified.shadowRoot.find(el=>el.className==='storage-fill'),undefined,'Unknown storage values do not generate a misleading gauge');
  assert.ok(unified.shadowRoot.find(el=>el.tag==='style').textContent.includes('.info-dialog{width:75vw;max-width:75vw'));
  // Recurring schedule listing, search and sort are independent of explicit mutations.
  const series=new Card();
  series.setConfig({mode:'series',cellspacing:2,entry_id:'series-server'});
  const seriesCalls=[];
  series._hass={callWS:async msg=>{
    seriesCalls.push(msg);
    return {entry_id:'series-server',timers_available:true,rows:[
      {id:'epg1',title:'Grey’s Anatomy',rule_type:'epg',channel:'sixx',active:true,new_only:true,day_mask:62,start_after:-1,start_before:-1,recordings_to_keep:0,priority:1,pre_roll_seconds:120,pre_roll_source:'default',post_roll_seconds:300,post_roll_source:'schedule',next_start:now+1200,upcoming_count:1,conflict_count:1,upcoming:[{start:now+1200,title:'Grey’s Anatomy',channel:'sixx',episode_title:'Die Folge',conflict:true}]},
      {id:'pattern',title:'Doku',rule_type:'pattern',channel:'Das Erste',active:false,day_mask:0,genre_mask:16,upcoming_count:0,upcoming:[]},
      {id:'time',title:'Zeitserie',rule_type:'manual',channel:'ZDF',active:true,day_mask:255,manual_start:now,manual_duration:1800,upcoming_count:null}
    ]};
  }};
  await series.load();
  assert.equal(seriesCalls.length,1);
  assert.equal(seriesCalls[0].type,'tvmosaic_monitor/series');
  assert.equal(seriesCalls[0].entry_id,'series-server');
  assert.equal(series.shadowRoot.find(el=>el.tag==='input'&&el.type==='checkbox'),undefined);
  assert.equal(series.shadowRoot.find(el=>el.textContent==='Löschen'),undefined);
  assert.equal(series.shadowRoot.find(el=>el.textContent==='Abbrechen'),undefined);
  assert.equal(series.shadowRoot.find(el=>el.textContent==='Stoppen'),undefined);
  assert.equal(series.shadowRoot.find(el=>el.textContent==='▶ Play'),undefined);
  assert.ok(series.shadowRoot.find(el=>el.textContent==='3 von 3 Serienregeln · 2 aktiv'));
  assert.ok(series.shadowRoot.find(el=>el.textContent==='Mo, Di, Mi, Do, Fr'));
  assert.ok(series.shadowRoot.find(el=>el.textContent==='2 min (Std.)'));
  assert.ok(series.shadowRoot.find(el=>el.textContent==='5 min'));
  const seriesSearch=series.shadowRoot.find(el=>el.attributes.role==='searchbox');
  checkKeyboardIsolation(seriesSearch);
  seriesSearch.value='grey';seriesSearch.dispatch('input');
  assert.equal(series.shadowRoot.find(el=>el.tag==='tbody').children.length,1);
  series.shadowRoot.find(el=>el.textContent==='ⓘ Info').dispatch('click');
  const seriesInfo=series.shadowRoot.find(el=>el.className==='info-dialog');
  assert.ok(seriesInfo.find(el=>el.textContent?.includes('Die Folge · Konflikt')));
  assert.ok(seriesInfo.find(el=>el.textContent==='Aufnahmetermine – nächste 4 Wochen'));
  seriesInfo.find(el=>el.attributes['aria-label']==='Info schließen').dispatch('click');
  seriesSearch.value='';seriesSearch.dispatch('input');
  await series.sortBy('upcoming_count');
  assert.equal(series.filtered()[0].id,'pattern');
  assert.equal(series.filtered().at(-1).id,'time','Unavailable counts sort last');
  assert.equal(seriesCalls.length,1,'Searching, sorting and info are local operations');
  // The X clears local filter text and restores all rows.
  const currentSeriesSearch=series.shadowRoot.find(el=>el.attributes.role==='searchbox');
  currentSeriesSearch.value='grey';currentSeriesSearch.dispatch('input');
  assert.equal(series.filtered().length,1);
  series.shadowRoot.find(el=>el.attributes['aria-label']==='Suchbegriff löschen').dispatch('click');
  assert.equal(series.query,'');assert.equal(series.filtered().length,3);
  assert.ok(series.shadowRoot.find(el=>el.textContent==='Deaktivieren'));
  assert.ok(series.shadowRoot.find(el=>el.textContent==='Aktivieren'));
  const seriesChangeCalls=[];
  series.guide=async(action,extra)=>{
    seriesChangeCalls.push([action,extra]);
    if(action==='series_prepare')return {token:'stage1',rows:[{id:'epg1',title:'Grey’s Anatomy',channel:'sixx'}]};
    if(action==='series_confirm')return {token:'stage2',confirmation_slot:2};
    return {acknowledged:true,observed:true};
  };
  series.ask=async(title,rows,label,slot)=>slot??1;
  await series.changeSeries(series.rows.find(r=>r.id==='epg1'));
  assert.deepEqual(seriesChangeCalls.map(c=>c[0]),['series_prepare','series_confirm','series_execute']);
  assert.equal(seriesChangeCalls[0][1].expected_active,true);
  assert.equal(seriesChangeCalls[2][1].confirmation_slot,2);
  // No EPG request before the minimum and explicit search. Description matches
  // must not be discarded by the other cards' local title filter.
  const epg=new Card();epg.setConfig({mode:'epg',cellspacing:2,entry_id:'epg-server'});
  const guideCalls=[];
  const match={id:'epg-1',channel_id:'C1',program_id:'P1',title:'Heute im TV',channel:'TV 1',start:now-120,end:now+3600,duration_seconds:3720,series_capable:true,details:{description:'Eine Reise'}};
  epg._hass={callWS:async msg=>{
    guideCalls.push(msg);
    if(msg.action==='search')return {entry_id:'epg-server',rows:[match],limited:false,fallback:true};
    if(msg.action==='record')return {acknowledged:true};
    return {};
  }};
  assert.equal(epg.status({series_recorded:true,series_cancelled:true,scheduled:false}),'Storniert (Serie)');
  assert.equal(epg.canRecord({channel_id:'C1',program_id:'P1',start:now+60,end:now+600,series_recorded:true,series_cancelled:true,scheduled:false}),false);
  await epg.load();
  assert.equal(guideCalls.length,0);
  let input=epg.shadowRoot.find(el=>el.attributes.role==='searchbox');
  input.value='Re';input.dispatch('input');
  assert.equal(epg.shadowRoot.find(el=>el.textContent==='Suchen').disabled,true);
  await epg.load();assert.equal(guideCalls.length,0);
  input=epg.shadowRoot.find(el=>el.attributes.role==='searchbox');
  input.value='Reise';input.dispatch('input');
  const scope=epg.shadowRoot.find(el=>el.attributes['aria-label']==='Suchbereich');
  scope.value='description';scope.dispatch('change');
  assert.equal(guideCalls.length,0);
  await epg.load();
  assert.equal(guideCalls[0].scope,'description');assert.equal(guideCalls[0].query,'Reise');
  assert.equal(epg.filtered().length,1);
  assert.ok(epg.shadowRoot.find(el=>el.textContent==='1 EPG-Treffer'));
  assert.ok(epg.shadowRoot.find(el=>el.textContent?.startsWith('EPG-Ersatzsuche:')));
  epg.shadowRoot.find(el=>el.textContent==='● Record').dispatch('click');
  const rec=epg.shadowRoot.find(el=>el.className==='record-dialog');
  assert.ok(rec.find(el=>el.textContent==='Aufnahme jetzt starten'));
  assert.equal(rec.find(el=>el.attributes['aria-label']==='Vorlauf in Minuten').value,'3');
  assert.equal(rec.find(el=>el.attributes['aria-label']==='Nachlauf in Minuten').value,'5');
  rec.find(el=>el.textContent==='Jetzt aufnehmen').dispatch('click');
  await new Promise(resolve=>setImmediate(resolve));
  const recorded=guideCalls.find(c=>c.action==='record');
  assert.equal(recorded.before,3);assert.equal(recorded.after,5);assert.equal(recorded.series,false);
  assert.equal(recorded.program_id,'P1');
  epg.shadowRoot.find(el=>el.textContent==='Serie').dispatch('click');
  const sd=epg.shadowRoot.find(el=>el.className==='record-dialog');
  sd.find(el=>el.textContent==='Serie aufnehmen').dispatch('click');
  await new Promise(resolve=>setImmediate(resolve));
  assert.equal(guideCalls.filter(c=>c.action==='record').at(-1).series,true);
  epg.shadowRoot.find(el=>el.attributes['aria-label']==='Suchbegriff löschen').dispatch('click');
  assert.equal(epg.query,'');assert.equal(epg.rows.length,0);
  assert.equal(epg.shadowRoot.find(el=>el.tag==='tbody'),undefined);
  // Running programme in Live TV has the same recording dialog, but no
  // destructive recording selector or accidental archive deletion.
  const liveRecord=new Card();liveRecord.setConfig({mode:'live'});liveRecord.rows=[{...match,id:'stream-C1'}];liveRecord.render();
  assert.ok(liveRecord.shadowRoot.find(el=>el.textContent==='● Record'));
  liveRecord.shadowRoot.find(el=>el.textContent==='● Record').dispatch('click');
  assert.ok(liveRecord.shadowRoot.find(el=>el.className==='record-dialog'));
  liveRecord.shadowRoot.find(el=>el.attributes['aria-label']==='Aufnahmedialog schließen').dispatch('click');
  // Completed local recording: pause saves, close sends the last actual position.
  const local=new Card();local.setConfig({mode:'archive',cellspacing:2});local._hass={states:{}};
  const localCalls=[];
  local.media=async(action,extra={})=>{
    localCalls.push([action,extra]);
    if(action==='open')return {session:'local-sync',path:'/api/tvmosaic_monitor/playback/a/b',url:'http://192.168.2.50/rec',resume_position:0,sync_enabled:true};
    if(action==='save'||action==='close')return {position:extra.position};
    return {};
  };
  local.hlsLibrary=async()=>null;
  local.showPlayback({id:'complete',state:3,title:'Film',channel:'TV',has_playback:true,duration_seconds:3600});
  const localDialog=local.shadowRoot.find(el=>el.className==='player-dialog');localDialog.isConnected=true;
  localDialog.find(el=>el.textContent==='▶ Transcodiert / In App').dispatch('click');
  await new Promise(resolve=>setImmediate(resolve));
  const localVideo=localDialog.find(el=>el.tag==='video');
  localVideo.currentTime=41;localVideo.readyState=3;localVideo.paused=true;localVideo.dispatch('pause');
  await new Promise(resolve=>setImmediate(resolve));
  assert.equal(localCalls.find(c=>c[0]==='open')[1].sync,true);
  assert.equal(localCalls.find(c=>c[0]==='save')[1].position,41);
  localVideo.currentTime=53;
  localDialog.find(el=>el.attributes['aria-label']==='Wiedergabe schließen').dispatch('click');
  await new Promise(resolve=>setImmediate(resolve));
  assert.equal(localCalls.find(c=>c[0]==='close')[1].position,53);
  // Recording HLS: exact jumps, bounds, and no inferred resume point while seeking.
  const seekCard=new Card();seekCard.setConfig({mode:'archive'});seekCard._hass={states:{}};
  const seekCalls=[];let serverPosition=0;
  seekCard.hlsLibrary=async()=>HlsMock;
  seekCard.media=async(action,extra={})=>{
    seekCalls.push([action,extra]);
    if(action==='diagnose_recording')return {diagnostic:{duration_seconds:3600,container:'MPEG-TS (188 Byte)',reported_size_bytes:8000000,archive_size_value:8000000,nonzero_range:'confirmed',size_conflict:false,same_sample:false,probes:[{method:'HEAD',status:200,content_type:'video/mp2t',content_length:8000000,accept_ranges:'bytes'},{method:'GET',requested_range:'bytes=4000000-4004095',status:206,content_range:'bytes 4000000-4004095/8000000',sample_bytes:4096,range_confirmed:true}]}};
    if(action==='open')return {session:'seek-session',path:'/api/tvmosaic_monitor/playback/a/b',url:'http://192.168.2.50/rec',resume_position:serverPosition,sync_enabled:extra.sync,...(extra.mode==='native'?{external_path:'/api/tvmosaic_monitor/playback/a/b/stream.ts',playlist_path:'/api/tvmosaic_monitor/playback/a/b/stream.m3u'}:{})};
    if(action==='save'||(action==='close'&&extra.position!=null)){serverPosition=extra.position;return {position:serverPosition}}
    if(action==='manual_resume'){
      if(extra.position!=null){if(extra.expected_position!==serverPosition)throw Error('Die Position wurde anderweitig verändert.');serverPosition=extra.position}
      return {position:serverPosition};
    }
    return {};
  };
  seekCard.showPlayback({id:'complete',state:3,title:'Film',channel:'TV',has_playback:true,duration_seconds:3600});
  const seekDialog=seekCard.shadowRoot.find(el=>el.className==='player-dialog');seekDialog.isConnected=true;
  const diagnosticBox=seekDialog.find(el=>el.className==='stream-diagnostic');
  const diagnosticButton=diagnosticBox.find(el=>el.textContent==='Streamdiagnose');
  assert.equal(diagnosticBox.hidden,false);assert.equal(seekCalls.length,0);
  diagnosticButton.dispatch('click');diagnosticButton.dispatch('click');
  await new Promise(resolve=>setImmediate(resolve));
  assert.equal(seekCalls.length,1);assert.equal(seekCalls[0][0],'diagnose_recording');assert.equal(seekCalls[0][1].ids[0],'complete');
  const diagReport=diagnosticBox.find(el=>el.tag==='textarea');
  assert.equal(diagReport.hidden,false);assert.equal(diagReport.readOnly,true);
  for(const expected of ['1:00:00','MPEG-TS (188 Byte)','8.000.000 Byte','HTTP 206','bytes 4000000-4004095/8000000','4096 Byte'])assert.ok(diagReport.value.includes(expected),expected);
  diagnosticBox.find(el=>el.textContent==='Bericht kopieren').dispatch('click');assert.equal(diagReport.selected,true);
  assert.ok(diagnosticBox.find(el=>el.textContent?.startsWith('Bericht markiert.')));
  seekDialog.find(el=>el.textContent==='▶ Transcodiert / In App').dispatch('click');await new Promise(resolve=>setImmediate(resolve));
  const seekVideo=seekDialog.find(el=>el.tag==='video');seekVideo.readyState=3;seekVideo.duration=3600;seekVideo.currentTime=900;seekVideo.paused=false;
  seekVideo.seekable={length:1,start:()=>0,end:()=>3600};seekVideo.buffered={length:0};seekVideo.dispatch('playing');seekVideo.dispatch('canplay');
  const jumpBar=seekDialog.find(el=>el.className==='play-jumps');assert.equal(jumpBar.hidden,false);
  assert.deepEqual(jumpBar.children.map(el=>el.textContent),['−1 min','−10 s','+30 s','+5 min','+8 min']);
  for(const [label,expected] of [['−1 min',840],['−10 s',830],['+30 s',860],['+5 min',1160],['+8 min',1640]]){
    const btn=jumpBar.find(el=>el.textContent===label);assert.equal(btn.disabled,false);btn.dispatch('click');assert.equal(seekVideo.currentTime,expected);
    assert.ok(jumpBar.children.every(el=>el.disabled));seekVideo.dispatch('seeked');await new Promise(resolve=>setImmediate(resolve));
  }
  seekVideo.currentTime=20;seekVideo.dispatch('canplay');jumpBar.find(el=>el.textContent==='−1 min').dispatch('click');assert.equal(seekVideo.currentTime,0);
  seekVideo.dispatch('seeked');await new Promise(resolve=>setImmediate(resolve));
  assert.equal(jumpBar.find(el=>el.textContent==='−10 s').disabled,true);
  seekVideo.currentTime=3580;seekVideo.dispatch('canplay');jumpBar.find(el=>el.textContent==='+8 min').dispatch('click');assert.equal(seekVideo.currentTime,3600);
  seekVideo.dispatch('seeked');await new Promise(resolve=>setImmediate(resolve));
  assert.equal(jumpBar.find(el=>el.textContent==='+30 s').disabled,true);
  seekVideo.currentTime=3450;seekVideo.seekable={length:1,start:()=>3400,end:()=>3500};seekVideo.dispatch('canplay');jumpBar.find(el=>el.textContent==='+5 min').dispatch('click');assert.equal(seekVideo.currentTime,3500);
  seekVideo.dispatch('seeked');await new Promise(resolve=>setImmediate(resolve));
  seekVideo.currentTime=3481;seekDialog.find(el=>el.attributes['aria-label']==='Wiedergabe stoppen').dispatch('click');await new Promise(resolve=>setImmediate(resolve));
  assert.equal(seekCalls.filter(c=>c[0]==='close').at(-1)[1].position,3481);
  assert.equal(seekDialog.find(el=>el.tag==='video'),undefined);assert.equal(seekDialog.find(el=>el.className==='play-actions').hidden,false);
  // VLC's original stream remains unchanged. Manual save is archive-only,
  // fresh, bounded and requires an explicit user-entered time.
  seekDialog.find(el=>el.textContent==='▶ VLC').dispatch('click');await new Promise(resolve=>setImmediate(resolve));
  assert.ok(seekDialog.find(el=>el.textContent==='▶ In VLC öffnen'));
  assert.equal(seekDialog.find(el=>el.attributes['aria-label']==='Server-Direktlink').value,'http://192.168.2.50/rec');
  assert.ok(seekDialog.find(el=>el.textContent==='Server-Direktlink kopieren'));
  assert.equal(seekDialog.find(el=>el.className==='play-jumps').hidden,true);
  const manual=seekDialog.find(el=>el.className==='manual-resume');assert.equal(manual.hidden,false);
  manual.open=true;manual.dispatch('toggle');await new Promise(resolve=>setImmediate(resolve));
  const manualInput=manual.find(el=>el.tag==='input'),manualSave=manual.find(el=>el.textContent==='Position speichern');
  assert.equal(manualInput.value,'0:58:01');manualInput.value='1:01:00';manualInput.dispatch('input');assert.equal(manualSave.disabled,true);
  manualInput.value='0:23:15';manualInput.dispatch('input');assert.equal(manualSave.disabled,false);manualSave.dispatch('click');await new Promise(resolve=>setImmediate(resolve));
  assert.equal(serverPosition,1395);assert.equal(seekCalls.filter(c=>c[0]==='manual_resume').at(-1)[1].expected_position,3481);
  serverPosition=1440;manualInput.value='25:00';manualInput.dispatch('input');manualSave.dispatch('click');await new Promise(resolve=>setImmediate(resolve));
  assert.equal(serverPosition,1440);assert.equal(manualSave.disabled,true);
  manual.find(el=>el.textContent==='Neu laden').dispatch('click');await new Promise(resolve=>setImmediate(resolve));
  assert.equal(manualInput.value,'25:00');manualSave.dispatch('click');await new Promise(resolve=>setImmediate(resolve));assert.equal(serverPosition,1500);
  seekDialog.find(el=>el.attributes['aria-label']==='Schließen – VLC läuft weiter').dispatch('click');await new Promise(resolve=>setImmediate(resolve));
  // Start cast via server-managed websocket; browser never opens a local stream.
  const remote=new Card();remote.setConfig({mode:'unified'});remote._hass={states:{}};
  const remoteCalls=[];
  remote.media=async(action,extra={})=>{
    remoteCalls.push([action,extra]);
    if(action==='cast_list')return {players:[{entity_id:'media_player.tv',name:'Wohnzimmer',state:'idle',busy:false}],sessions:[{session:'cast-token',entity_id:'media_player.tv',title:'Film',kind:'recording',state:'playing',position:50,duration:3600,can_seek:true,can_pause:true,can_volume:true,volume:.5,sync_enabled:true,saved_position:45}]};
    return {};
  };
  remote.showPlayback({id:'film',kind:'archive',state:3,title:'Film',channel:'TV',has_playback:true,duration_seconds:3600});
  const remoteDialog=remote.shadowRoot.find(el=>el.className==='player-dialog');remoteDialog.isConnected=true;
  remoteDialog.find(el=>el.textContent==='▣ Auf Fernseher').dispatch('click');
  await new Promise(resolve=>setImmediate(resolve));
  assert.equal(remoteDialog.find(el=>el.attributes['aria-label']==='Google-Cast-Gerät').value,'media_player.tv');
  remoteDialog.find(el=>el.textContent==='Start').dispatch('click');
  await new Promise(resolve=>setImmediate(resolve));
  assert.equal(remoteCalls.find(c=>c[0]==='cast_start')[1].player,'media_player.tv');
  assert.equal(remoteCalls.find(c=>c[0]==='cast_start')[1].replace,false);
  assert.equal(remoteCalls.some(c=>c[0]==='open'||c[0]==='close'),false,'Cast ownership must not depend on the browser modal');
  remote.showCastControls();
  await new Promise(resolve=>setImmediate(resolve));
  const tvDialog=remote.shadowRoot.find(el=>el.className==='player-dialog');
  assert.ok(tvDialog.find(el=>el.textContent==='■ TV-Wiedergabe stoppen'));
  tvDialog.find(el=>el.textContent==='Ⅱ Pause').dispatch('click');
  await new Promise(resolve=>setImmediate(resolve));
  assert.equal(remoteCalls.find(c=>c[0]==='cast_control')[1].command,'pause');
  tvDialog.find(el=>el.attributes['aria-label']==='TV-Steuerung schließen').dispatch('click');
  assert.equal(remoteCalls.filter(c=>c[0]==='cast_control').length,1,'Closing remote controls never stops TV');
  // Busy receivers remain selectable, but every explicit replacement requires
  // its own confirmation; a free receiver never sends a replacement flag.
  const takeover=new Card();takeover.setConfig({mode:'unified'});takeover._hass={states:{}};
  const takeoverCalls=[];
  takeover.media=async(action,extra={})=>{
    takeoverCalls.push([action,extra]);
    if(action==='cast_list')return {players:[{entity_id:'media_player.one',name:'Wohnzimmer',state:'playing',busy:true},{entity_id:'media_player.two',name:'Schlafzimmer',state:'paused',busy:true}],sessions:[]};
    return {};
  };
  takeover.showPlayback({id:'film',kind:'archive',state:3,title:'Film',channel:'TV',has_playback:true,duration_seconds:3600});
  const takeoverDialog=takeover.shadowRoot.find(el=>el.className==='player-dialog');takeoverDialog.isConnected=true;
  takeoverDialog.find(el=>el.textContent==='▣ Auf Fernseher').dispatch('click');
  await new Promise(resolve=>setImmediate(resolve));
  const takeoverSelect=takeoverDialog.find(el=>el.attributes['aria-label']==='Google-Cast-Gerät');
  const takeoverLabel=takeoverDialog.find(el=>el.className==='cast-replace');
  const takeoverCheck=takeoverLabel.find(el=>el.tag==='input');
  const takeoverStart=takeoverDialog.find(el=>el.textContent==='Übernehmen & starten');
  assert.equal(takeoverSelect.value,'media_player.one');
  assert.ok(takeoverSelect.children.every(el=>!el.disabled));
  assert.equal(takeoverLabel.hidden,false);assert.equal(takeoverStart.disabled,true);
  takeoverStart.dispatch('click');assert.equal(takeoverCalls.some(c=>c[0]==='cast_start'),false);
  takeoverCheck.checked=true;takeoverCheck.dispatch('change');assert.equal(takeoverStart.disabled,false);
  takeoverSelect.value='media_player.two';takeoverSelect.dispatch('change');
  assert.equal(takeoverCheck.checked,false);assert.equal(takeoverStart.disabled,true);
  takeoverCheck.checked=true;takeoverCheck.dispatch('change');takeoverStart.dispatch('click');
  await new Promise(resolve=>setImmediate(resolve));
  assert.equal(takeoverCalls.find(c=>c[0]==='cast_start')[1].player,'media_player.two');
  assert.equal(takeoverCalls.find(c=>c[0]==='cast_start')[1].replace,true);
  // Receiver state can change between listing and starting: reload the new
  // state and explicitly ask, without starting or replacing anything again.
  const race=new Card();race.setConfig({mode:'unified'});race._hass={states:{}};
  let busyOnRace=false;const raceCalls=[];
  race.media=async(action,extra={})=>{
    raceCalls.push([action,extra]);
    if(action==='cast_list')return {players:[{entity_id:'media_player.tv',name:'TV',state:busyOnRace?'playing':'idle',busy:busyOnRace}],sessions:[]};
    if(action==='cast_start'&&!extra.replace){busyOnRace=true;throw Error('Bitte die Übernahme ausdrücklich bestätigen.')}
    return {};
  };
  race.showPlayback({id:'film',kind:'archive',state:3,title:'Film',channel:'TV',has_playback:true,duration_seconds:3600});
  const raceDialog=race.shadowRoot.find(el=>el.className==='player-dialog');raceDialog.isConnected=true;
  raceDialog.find(el=>el.textContent==='▣ Auf Fernseher').dispatch('click');await new Promise(resolve=>setImmediate(resolve));
  raceDialog.find(el=>el.textContent==='Start').dispatch('click');await new Promise(resolve=>setImmediate(resolve));
  assert.equal(raceCalls.filter(c=>c[0]==='cast_start').length,1);
  const raceLabel=raceDialog.find(el=>el.className==='cast-replace');
  assert.equal(raceLabel.hidden,false);assert.equal(raceDialog.find(el=>el.textContent==='Übernehmen & starten').disabled,true);
  raceLabel.find(el=>el.tag==='input').checked=true;raceLabel.find(el=>el.tag==='input').dispatch('change');
  raceDialog.find(el=>el.textContent==='Übernehmen & starten').dispatch('click');await new Promise(resolve=>setImmediate(resolve));
  assert.equal(raceCalls.filter(c=>c[0]==='cast_start').length,2);
  assert.equal(raceCalls.filter(c=>c[0]==='cast_start')[1][1].replace,true);
  // Tabbed card: persistent child instances, independent view state, no hidden-tab loads.
  const dashboardCard=new Card();dashboardCard.setConfig({mode:'dashboard',cellspacing:2,view_id:'dashboardCard-test',grid_options:{columns:'full'}});
  assert.equal(dashboardCard.subcards.length,5);assert.ok(dashboardCard.tabs.has('timeline'));assert.equal(dashboardCard.activeTab,'unified');
  const [recTab,liveTab,seriesTab,epgTab]=dashboardCard.subcards;
  assert.equal(dashboardCard.panes.get('unified').hidden,false);assert.equal(dashboardCard.panes.get('live').hidden,true);
  assert.equal(recTab.shadowRoot.find(el=>el.attributes['data-kind']==='live'),undefined);
  const tabCalls=[];
  const mixedHass={callWS:async msg=>{
    tabCalls.push(msg);
    if(msg.type==='tvmosaic_monitor/manage')return {rows:[],entry_id:'tab-server'};
    if(msg.type==='tvmosaic_monitor/playback')return {rows:[{...match,id:'live-a',channel_number:3}],epg_available:true};
    if(msg.type==='tvmosaic_monitor/series')return {rows:[],timers_available:true};
    if(msg.action==='channels')return {channels:[{id:'C1',name:'TV 1',number:1}]};
    if(msg.action==='search')return {rows:[match],limited:false};
    if(msg.action==='record')return {acknowledged:true};
    throw Error('Unexpected request');
  }};
  dashboardCard.hass=mixedHass;
  dashboardCard.subcards.forEach(c=>{c.isConnected=true;c.connectedCallback()});
  await new Promise(resolve=>setImmediate(resolve));
  assert.equal(tabCalls.length,2,'Only the recordings tab loads initially');
  assert.equal(intervals.at(-1).ms,120000);
  dashboardCard.activateTab('live');await new Promise(resolve=>setImmediate(resolve));
  assert.equal(tabCalls.length,3);assert.equal(dashboardCard.panes.get('live').hidden,false);
  await liveTab.sortBy('start');liveTab.viewRestorePending=false;
  liveTab.tableScroll.scrollLeft=280;liveTab.tableScroll.scrollTop=70;
  liveTab.showInfo(liveTab.rows[0]);
  liveTab.shadowRoot.find(el=>el.className==='info-close').dispatch('click');
  assert.equal(liveTab.tableScroll.scrollLeft,280);
  assert.equal(liveTab.tableScroll.scrollTop,70);
  dashboardCard.activateTab('series');await new Promise(resolve=>setImmediate(resolve));
  assert.equal(intervals.at(-1).ms,300000);
  dashboardCard.activateTab('live');assert.equal(liveTab.sortKey,'start');assert.equal(liveTab.tableScroll.scrollLeft,280);
  dashboardCard.setConfig({mode:'dashboard',cellspacing:2,view_id:'dashboardCard-test',grid_options:{columns:'full'}});
  assert.equal(dashboardCard.subcards[1],liveTab,'Equivalent HA config must not replace the child');
  dashboardCard.activateTab('epg');await new Promise(resolve=>setImmediate(resolve));assert.equal(tabCalls.length,5,'EPG may list channels but must wait for search');assert.equal(tabCalls.at(-1).action,'channels');
  let epgInput=epgTab.shadowRoot.find(el=>el.attributes.role==='searchbox');
  epgInput.value='Reise';epgInput.dispatch('input');
  let epgScope=epgTab.shadowRoot.find(el=>el.attributes['aria-label']==='Suchbereich');
  epgScope.value='description';epgScope.dispatch('change');await epgTab.load();
  epgTab.tableScroll.scrollLeft=370;epgTab.tableScroll.scrollTop=25;
  epgTab.showRecord(epgTab.rows[0]);
  epgTab.shadowRoot.find(el=>el.textContent==='Jetzt aufnehmen').dispatch('click');
  await new Promise(resolve=>setImmediate(resolve));
  assert.equal(epgTab.query,'Reise');assert.equal(epgTab.guideScope,'description');assert.equal(epgTab.rows.length,1);
  assert.equal(epgTab.tableScroll.scrollLeft,370);assert.equal(epgTab.tableScroll.scrollTop,25);
  assert.equal(tabCalls.filter(c=>c.action==='search').length,2);
  assert.equal(recTab.needsRefresh,true);
  dashboardCard.activateTab('live');await new Promise(resolve=>setImmediate(resolve));
  assert.equal(liveTab.sortKey,'start');assert.equal(liveTab.tableScroll.scrollLeft,280);
  // A background response must not replace the table while a user interacts.
  liveTab.lastInteraction=0;
  let resolveLive;
  liveTab.media=()=>new Promise(resolve=>{resolveLive=resolve});
  const oldTable=liveTab.tableScroll;
  const refresh=liveTab.load(true,true);
  assert.equal(liveTab.tableScroll,oldTable);
  liveTab.noteInteraction();resolveLive({rows:[],epg_available:true});await refresh;
  assert.equal(liveTab.tableScroll,oldTable);assert.equal(liveTab.rows.length,1);
  liveTab.lastInteraction=0;
  liveTab.media=async()=>({rows:[{...match,id:'live-a',channel_number:3}],epg_available:true});
  await liveTab.load(true,true);
  assert.equal(liveTab.tableScroll,oldTable,'Unchanged idle refresh must retain actual table nodes');
  liveTab.media=async()=>{throw Error('offline')};liveTab.lastInteraction=0;await liveTab.load(true,true);
  assert.equal(liveTab.rows.length,1);assert.ok(liveTab.message.includes('letzter Stand'));
  // Recreate a card with saved sorting/query/scope and initial scroll.
  const restored=new Card();restored.setConfig({mode:'epg',view_id:'dashboardCard-test',dashboard_child:true});
  assert.equal(restored.query,'Reise');assert.equal(restored.guideScope,'description');assert.equal(restored.restoreGuideSearch,true);
  restored._hass=mixedHass;await restored.load(true);
  assert.equal(restored.tableScroll.scrollLeft,370);assert.equal(restored.tableScroll.scrollTop,25);
  const savedSort=new Card();savedSort.setConfig({mode:'live',view_id:'dashboardCard-test',dashboard_child:true});
  assert.equal(savedSort.sortKey,'start');
  const palette=liveTab.shadowRoot.find(el=>el.tag==='style').textContent;
  assert.ok(palette.includes('tr.kind-active{color:var(--tvm-active)'));
  assert.ok(palette.includes('tr.kind-archive{color:var(--tvm-archive)'));
  assert.ok(palette.includes('tr.kind-epg{color:var(--tvm-epg)'));
  assert.ok(!palette.includes('#e67e00')&&!palette.includes('#e6a23c'));
  {
  // The mobile dashboard is a separate element and uses the same action handlers.
  const Mobile=registry.get('tvmosaic-mobile-card');
  assert.ok(Mobile.prototype instanceof Card);
  assert.ok(context.window.customCards.some(card=>card.type==='tvmosaic-mobile-card'));
  const mobile=new Mobile();mobile.setConfig({view_id:'dashboardCard-test'});
  assert.equal(mobile.config.mode,'dashboard');
  assert.equal(mobile.config.mobile_layout,true);
  assert.equal(mobile.activeTab,'unified','Mobile view state must not inherit the desktop tab');
  const [mrec,mlive,mseries,mepg]=mobile.subcards;
  assert.ok(mobile.subcards.every(child=>child.mobile&&child instanceof Mobile));
  assert.equal(mrec.pageLimit(),20);assert.equal(recTab.pageLimit(),50);
  assert.notEqual(mrec.stateKey(),recTab.stateKey());
  assert.notEqual(mrec.filterStorageKey(),recTab.filterStorageKey());
  assert.equal(mrec.paneActive,true);assert.equal(mlive.paneActive,false);
  const now=Math.floor(Date.now()/1000);
  const planned={kind:'planned',id:'p',title:'Mobiler Film',channel:'Das Erste',episode_title:'Folge aus dem Archiv',start:now+600,can_cancel:true,production_year:1992};
  const recorded={kind:'archive',id:'a',title:'Archiv',channel:'ZDF',start:now-600,can_delete:true,state:3,has_playback:true,duration_seconds:100};
  const running={kind:'active',id:'run',title:'Aufnahme läuft',start:now-10,state:0,has_playback:true};
  mrec.rows=[planned,recorded,running];mrec.visibleKinds=new Set(['planned','archive','active']);
  mrec.serverInfo={free_gib:150,total_gib:500,used_gib:350,tuners_in_use:1,version:'8.0.0'};
  mrec.render();
  assert.ok(mrec.shadowRoot.find(el=>el.className==='mobile-list'));
  assert.equal(mrec.shadowRoot.find(el=>el.tag==='table'),undefined);
  assert.equal(mrec.shadowRoot.find(el=>el.className==='server-summary').textContent,'150 GiB frei');
  assert.ok(!mrec.shadowRoot.find(el=>el.textContent==='1992'));
  assert.equal(mrec.shadowRoot.find(el=>el.type==='checkbox'),undefined,'No checkboxes before explicit selection mode');
  const mbutton=(m,text)=>m.shadowRoot.find(el=>el.tag==='button'&&(el.textContent===text||el.attributes['aria-label']===text));
  const openActions=(m,title)=>mbutton(m,'Weitere Aktionen: '+title).dispatch('click');
  for(const label of ['Info: Das Erste – Mobiler Film','▶ Play','Stoppen','Abbrechen','Löschen'])assert.ok(mbutton(mrec,label),label);
  const titleButton=mbutton(mrec,'Info: Das Erste – Mobiler Film');let infoTitle;
  assert.equal(titleButton.children[0].className,'mobile-meta mobile-channel-line');
  assert.equal(titleButton.children[0].children[0].textContent,'Das Erste');
  assert.equal(titleButton.children[1].className,'mobile-title');
  assert.equal(titleButton.children[1].textContent,'Mobiler Film');
  assert.equal(mrec.shadowRoot.find(el=>el.textContent==='Folge aus dem Archiv'),undefined);
  assert.equal(mbutton(mrec,'Info: Aufnahme läuft').children[0].className,'mobile-title','No sender: title-first fallback');
  mrec.showInfo=r=>infoTitle=r.title;titleButton.dispatch('click');assert.equal(infoTitle,'Mobiler Film');
  const stop=mbutton(mrec,'Stoppen'),cancel=mbutton(mrec,'Abbrechen'),del=mbutton(mrec,'Löschen');
  assert.equal(stop.parent.hidden,true);assert.equal(cancel.parent.hidden,true);assert.equal(del.parent.hidden,true);
  assert.equal(mbutton(mrec,'▶ Play').textContent,'▶');
  const actions=[];mrec.perform=(operation,ids)=>actions.push([operation,...ids]);
  openActions(mrec,'Aufnahme läuft');assert.equal(stop.parent.hidden,false);
  stop.dispatch('click');assert.deepEqual(Array.from(actions[0]),['stop','run']);
  openActions(mrec,'Mobiler Film');assert.equal(stop.parent.hidden,true);assert.equal(cancel.parent.hidden,false);
  cancel.dispatch('click');assert.deepEqual(Array.from(actions[1]),['cancel','p']);
  openActions(mrec,'Archiv');assert.equal(cancel.parent.hidden,true);assert.equal(del.parent.hidden,false);
  del.dispatch('click');assert.deepEqual(Array.from(actions[2]),['delete','a']);
  openActions(mrec,'Archiv');assert.equal(del.parent.hidden,true);
  assert.equal(mbutton(mrec,'Weitere Aktionen: Archiv').attributes['aria-expanded'],'false');
  mbutton(mrec,'Auswählen').dispatch('click');
  assert.equal(mrec.mobileSelection,true);
  const checkbox=mrec.shadowRoot.find(el=>el.attributes['aria-label']==='Auswählen: Mobiler Film');
  checkbox.checked=true;checkbox.dispatch('change');
  assert.equal(mrec.selected.size,1);
  mbutton(mrec,'1 stornieren').dispatch('click');assert.deepEqual(Array.from(actions[3]),['cancel','p']);
  mbutton(mrec,'Seite auswählen').dispatch('click');
  assert.equal(mrec.selected.size,2);
  assert.equal(mbutton(mrec,'1 löschen').disabled,false);
  mbutton(mrec,'Auswahl beenden').dispatch('click');assert.equal(mrec.selected.size,0);
  const msort=mrec.shadowRoot.find(el=>el.attributes['aria-label']==='Sortieren nach');
  msort.value='title';msort.dispatch('change');assert.equal(mrec.sortKey,'title');
  mbutton(mrec,'↑').dispatch('click');assert.equal(mrec.direction,-1);
  const msearch=mrec.shadowRoot.find(el=>el.attributes.role==='searchbox');
  msearch.value='Mobiler';msearch.dispatch('input');
  assert.equal(mrec.shadowRoot.find(el=>el.className==='mobile-list').children.length,1);
  assert.equal(mrec.shadowRoot.find(el=>el.attributes.role==='searchbox'),msearch);
  mrec.shadowRoot.find(el=>el.attributes['aria-label']==='Suchbegriff löschen').dispatch('click');
  assert.equal(mrec.query,'');assert.equal(mrec.shadowRoot.find(el=>el.className==='mobile-list').children.length,3);
  const episodeSearch=mrec.shadowRoot.find(el=>el.attributes.role==='searchbox');
  episodeSearch.value='Folge aus dem Archiv';episodeSearch.dispatch('input');
  assert.equal(mrec.shadowRoot.find(el=>el.className==='mobile-list').children.length,1);
  mrec.shadowRoot.find(el=>el.attributes['aria-label']==='Suchbegriff löschen').dispatch('click');
  mrec.rows=Array.from({length:22},(_,i)=>({...planned,id:'p'+i,title:'Film '+i}));
  mrec.render();assert.equal(mrec.shadowRoot.find(el=>el.className==='mobile-list').children.length,20);
  mbutton(mrec,'Weiter ›').dispatch('click');assert.equal(mrec.shadowRoot.find(el=>el.className==='mobile-list').children.length,2);
  mbutton(mrec,'Auswählen').dispatch('click');mbutton(mrec,'Seite auswählen').dispatch('click');
  mobile.activateTab('live');assert.equal(mrec.mobileSelection,false);assert.equal(mrec.selected.size,0);
  mlive.rows=[{id:'live',title:'Aktuelle Sendung',channel:'ZDF',episode_title:'Episodentitel nur im Infofenster',start:now-10,end:now+900,duration_seconds:910,channel_id:'ch',program_id:'prog'}];mlive.render();
  const liveInfo=mbutton(mlive,'Info: ZDF – Aktuelle Sendung');
  assert.equal(liveInfo.children[0].children[0].textContent,'ZDF');
  assert.equal(liveInfo.children[1].textContent,'Aktuelle Sendung');
  assert.equal(mlive.shadowRoot.find(el=>el.textContent==='Episodentitel nur im Infofenster'),undefined);
  liveInfo.dispatch('click');assert.ok(mlive.shadowRoot.find(el=>el.className==='episode-title'&&el.textContent==='Episodentitel nur im Infofenster'));
  mlive.shadowRoot.find(el=>el.className==='info-close').dispatch('click');
  let played,recordedRow;mlive.showPlayback=r=>played=r.id;mlive.showRecord=r=>recordedRow=r.id;
  mbutton(mlive,'▶ Live').dispatch('click');openActions(mlive,'Aktuelle Sendung');mbutton(mlive,'● Record').dispatch('click');
  assert.equal(played,'live');assert.equal(recordedRow,'live');
  mobile.activateTab('series');mseries.rows=[{id:'rule',title:'Serie',active:true,next_start:now+900}];mseries.render();
  let changedRule;mseries.changeSeries=r=>changedRule=r.id;openActions(mseries,'Serie');mbutton(mseries,'Deaktivieren').dispatch('click');assert.equal(changedRule,'rule');
  mobile.activateTab('epg');assert.equal(mepg.guideSearched,false);
  const mi=mepg.shadowRoot.find(el=>el.attributes.role==='searchbox');mi.value='TV';mi.dispatch('input');assert.equal(mbutton(mepg,'Suchen').disabled,true);
  mi.value='Film';mi.dispatch('input');assert.equal(mbutton(mepg,'Suchen').disabled,false);
  mepg.guideSearched=true;mepg.rows=[{id:'epg',title:'Film',start:now+100,end:now+900,channel_id:'ch',program_id:'prog',series_capable:true}];mepg.render();
  let seriesRequest;mepg.showRecord=(r,series)=>seriesRequest=[r.id,series];
  assert.equal(mbutton(mepg,'● Record').textContent,'●');openActions(mepg,'Film');mbutton(mepg,'Serie').dispatch('click');assert.deepEqual(seriesRequest,['epg',true]);
  const mcss=mrec.shadowRoot.find(el=>el.tag==='style').textContent;
  assert.ok(mcss.includes('min-height:44px'));assert.ok(mcss.includes('.mobile-list'));
  assert.ok(mcss.includes('.mobile-list{display:grid;gap:2px'));assert.ok(mcss.includes('.mobile-action-menu[hidden]{display:none}'));
  const dashboardStyle=mobile.shadowRoot.find(el=>el.tag==='style').textContent;assert.ok(dashboardStyle.includes('.tabs{grid-template-columns:repeat(4,minmax(0,1fr));gap:3px'));
  assert.equal(mobile.tabs.has('timeline'),false);assert.equal(mobile.tabs.get('series').textContent,'Serien');assert.equal(mobile.tabs.get('epg').textContent,'EPG');
  console.log('Mobile dashboard: isolated preferences and tabs, compact list paging, search and sort, large targets, per-row and batch actions, live/EPG recording and series actions verified.');
  }
  // Desktop guide: bounded width, cached 12-hour channel batches, stable
  // DOM and viewport, exact recording matches, series pivot and migration.
  {
    const clock=Math.floor(Date.now()/1800000)*1800,card=new Card(),calls=[];
    const channels=Array.from({length:25},(_,i)=>({id:'c'+i,name:i===0?'ZDF':'Sender '+i,number:i+1}));
    const programme={id:'epg:p',channel_id:'c0',channel:'ZDF',program_id:'p',title:'Testserie',genre_flags:['documentary'],start:clock+3600,end:clock+5400,series_capable:true,scheduled:true};
    const timer={id:'real-timer',title:programme.title,channel:programme.channel,start:programme.start,can_cancel:true,recording_start:programme.start};
    const other={...programme,id:'epg:q',program_id:'q',start:clock+86400,end:clock+88200,scheduled:false};
    const activeProgramme={...programme,id:'epg:active',program_id:'active',title:'Aktive Sendung',start:clock-60,end:clock+1800,scheduled:false};
    const activeRecording={id:'real-archive',title:activeProgramme.title,channel:activeProgramme.channel,start:activeProgramme.start,state:0};
    card.setConfig({mode:'timeline',timeline_rows:10,view_id:'horizontal-guide-test'});
    card.isConnected=true;
    card._hass={callWS:async req=>{
      calls.push(req);
      if(req.action==='channels')return {channels};
      if(req.action==='timeline'){
        assert.equal(req.start%43200,0);assert.ok(req.channel_ids.length<=12);
        return {channels:channels.filter(c=>req.channel_ids.includes(c.id)),
          rows:req.channel_ids.includes('c0')?[programme,activeProgramme]:[],window_start:req.start,window_end:req.start+43200,next_start:req.start+43200};
      }
      if(req.action==='list')return {rows:req.operation==='cancel'?[timer]:[activeRecording]};
      if(req.action==='search')return {rows:[programme,other],limited:false,fallback:false};
      if(req.action==='external_list')return {sessions:[{session:'own-vlc',title:'ZDF',readers:1}]};
      if(req.action==='close')return {};
      throw Error('unexpected '+req.action);
    }};
    const flush=()=>new Promise(resolve=>setImmediate(resolve));
    await card.load(true);
    assert.equal(calls[0].action,'channels');
    assert.equal(card.tableScroll.style.maxHeight,'612px');
    assert.equal(card.timelineChannels.length,12);
    assert.ok(card.shadowRoot.find(el=>el.textContent==='Keine Programmdaten'));
    const button=card.shadowRoot.find(el=>el.className==='timeline-program'&&el.title.includes('Testserie'));
    assert.equal(button.style.borderLeftColor,'#159b99');
    assert.ok(button.style.left.endsWith('%'));assert.ok(button.style.width.includes('%'));
    assert.ok(button.find(el=>el.className==='timeline-rec-dot'));assert.equal(card.timelineRecording(programme).row.id,'real-timer');
    assert.equal(card.timelineRecording(activeProgramme).row.id,'real-archive');
    assert.equal(card.timelineGenre({title:'Tagesschau'}),'news');
    assert.equal(card.timelineGenre({title:'Unbekannt'}),'unknown');
    assert.equal(card.shadowRoot.find(el=>el.attributes['aria-label']==='Sichtbare Senderzeilen'),undefined);
    const scroll=card.tableScroll,lane=card.timelineView.lanes.get('c0'),initialStart=card.timelineStart;
    scroll.scrollTop=127;const firstRequestCount=calls.filter(c=>c.action==='timeline').length;
    card.timelineView.top.button.dispatch('click');await flush();
    assert.equal(card.timelineChannels.length,24);assert.equal(card.tableScroll,scroll);assert.equal(card.timelineView.lanes.get('c0'),lane);
    assert.equal(card.shadowRoot.find(el=>el.className==='timeline-program'&&el.title.includes('Testserie')),button);
    assert.equal(scroll.scrollTop,127);assert.equal(card.timelineStart,initialStart);
    assert.equal(calls.filter(c=>c.action==='timeline').length,firstRequestCount*2);
    card.timelineView.bottom.button.dispatch('click');await flush();assert.equal(card.timelineChannels.length,25);
    assert.equal(card.timelineView.top.wrap.hidden,true);assert.equal(card.timelineView.bottom.wrap.hidden,true);
    card.timelineView.forward.dispatch('click');await flush();assert.equal(card.timelineStart,initialStart+21600);
    const afterForward=calls.filter(c=>c.action==='timeline').length;
    card.timelineView.back.dispatch('click');await flush();
    assert.equal(card.timelineStart,initialStart);assert.equal(calls.filter(c=>c.action==='timeline').length,afterForward);
    assert.equal(card.timelineView.lanes.get('c0'),lane);assert.equal(card.tableScroll,scroll);assert.equal(scroll.scrollTop,127);
    const gridRows=card.rows;
    card.showInfo(programme);
    let dialog=card.shadowRoot.find(el=>el.className==='info-dialog');
    assert.ok(dialog.find(el=>el.textContent==='Aufnahme stornieren'));
    dialog.find(el=>el.className==='info-series-search').dispatch('click');await flush();
    assert.equal(calls.at(-1).action,'search');assert.equal(card.rows,gridRows);
    dialog.find(el=>el.attributes['aria-label']==='Nächste Sendung').dispatch('click');await flush();
    assert.ok(dialog.find(el=>el.textContent?.includes(card.date(other.start))));
    dialog.close();await flush();assert.equal(card.tableScroll,scroll);assert.equal(card.timelineStart,initialStart);
    card.showInfo(activeProgramme);dialog=card.shadowRoot.find(el=>el.className==='info-dialog');
    assert.ok(dialog.find(el=>el.textContent==='Aufnahme stoppen'));dialog.close();await flush();
    card.timelineRecordingSnapshot.rows.push({operation:'cancel',row:{...timer,id:'duplicate'}});
    assert.equal(card.timelineRecording(programme),null,'Never guess an ambiguous target');
    card.showInfo(programme);dialog=card.shadowRoot.find(el=>el.className==='info-dialog');
    assert.equal(dialog.find(el=>el.textContent==='Aufnahme stornieren'),undefined);dialog.close();await flush();
    card.showExternalControls();await flush();
    dialog=card.shadowRoot.find(el=>el.className==='player-dialog');
    assert.ok(dialog.find(el=>el.textContent==='ZDF'));
    dialog.find(el=>el.textContent==='■ Stopp').dispatch('click');await flush();
    assert.equal(calls.find(c=>c.action==='close').session,'own-vlc');dialog.close();
    const restored=new Card();restored.setConfig({mode:'timeline',view_id:'horizontal-guide-test'});assert.equal(restored.timelineCount,36);
    assert.throws(()=>new (registry.get('tvmosaic-mobile-card'))().setConfig({mode:'timeline'}));
    console.log('Desktop timeline: 12-hour cache, 12-channel appends, stable nodes/scroll, red REC, exact real IDs, series search and mobile exclusion verified.');
  }
  // Sender timeline: default All channels has no programme query, selected sender
  // immediately loads a chronological 48h window, and scrolling extends it.
  {
    const clock=Math.floor(Date.now()/1000),calls=[];
    const tv=(cid,id,start,end=start+3600)=>({id:cid+':'+id,channel_id:cid,program_id:id,
      channel:cid==='A'?'ZDF':'Das Erste',title:'Sendung '+id,start,end,duration_seconds:end-start,series_capable:true});
    const guideHass={config:{time_zone:'Europe/Berlin'},callWS:async req=>{
      calls.push(req);
      if(req.action==='channels')return {channels:[{id:'A',name:'ZDF',number:2},{id:'B',name:'Das Erste',number:1}]};
      if(req.action==='search')return {rows:[tv('A','Treffer',clock+10),tv('B','Treffer',clock+20)],limited:false};
      if(req.action==='browse'){
        const start=req.start??clock-1,end=start+172800,cid=req.channel_id;
        const rows=start<=clock?[tv(cid,'future',start+170000,start+173000),tv(cid,'current',clock-100,clock+100),tv(cid,'later',clock+300)]:
          [tv(cid,'next-'+start,start+100),tv(cid,'future',clock+169999,clock+172999)];
        return {rows:[...rows,tv('OTHER','wrong',start+500)],window_start:start,window_end:end,next_start:end};
      }
      if(req.action==='record')return {acknowledged:true};
      throw Error('unexpected '+req.action);
    }};
    const flush=()=>new Promise(resolve=>setImmediate(resolve));
    const find=(card,aria)=>card.shadowRoot.find(el=>el.attributes['aria-label']===aria);
    const button=(card,text)=>card.shadowRoot.find(el=>el.tag==='button'&&el.textContent===text);
    const select=(card,value)=>{const el=find(card,'Senderauswahl');el.value=value;el.dispatch('change')};
    const timeline=new Card();timeline.setConfig({mode:'epg',view_id:'timeline-contract'});timeline.isConnected=true;timeline.hass=guideHass;
    await flush();assert.deepEqual(calls.map(c=>c.action),['channels']);
    assert.equal(find(timeline,'Senderauswahl').value,'');
    assert.equal(find(timeline,'Senderauswahl').children[0].textContent,'Alle Sender');
    assert.equal(button(timeline,'Suchen').disabled,true);
    select(timeline,'A');await flush();
    assert.equal(calls.at(-1).action,'browse');assert.equal(calls.at(-1).channel_id,'A');assert.equal(calls.at(-1).query,undefined);
    assert.deepEqual(Array.from(timeline.filtered(),r=>r.program_id),['current','later','future']);
    assert.equal(timeline.shadowRoot.find(el=>el.tag==='tbody').children.length,3);
    const firstScroll=timeline.tableScroll,firstBody=timeline.guideBody,firstRow=firstBody.children[0];firstScroll.scrollHeight=1000;firstScroll.clientHeight=500;firstScroll.scrollTop=450;
    firstScroll.dispatch('scroll');await flush();
    assert.equal(calls.filter(c=>c.action==='browse').length,2);
    assert.equal(timeline.rows.length,4,'Overlapping chunks are deduplicated and other senders excluded');
    assert.equal(timeline.tableScroll,firstScroll,'The desktop scroll container is never replaced during append');
    assert.equal(timeline.guideBody,firstBody);assert.equal(firstBody.children[0],firstRow);
    assert.equal(timeline.tableScroll.scrollTop,450);
    assert.ok(button(timeline,'Weitere 48 Std. laden'));
    const loadedUntil=timeline.guideUntil;
    timeline.showRecord(timeline.filtered()[0]);
    button(timeline,'Jetzt aufnehmen').dispatch('click');await flush();
    assert.equal(timeline.guideChannel,'A');assert.equal(timeline.guideUntil,loadedUntil);
    assert.equal(timeline.tableScroll.scrollTop,450);
    assert.ok(calls.some(c=>c.action==='record'&&c.channel_id==='A'));
    const restoredTimeline=new Card();restoredTimeline.setConfig({mode:'epg',view_id:'timeline-contract'});
    assert.equal(restoredTimeline.guideChannel,'A');assert.equal(restoredTimeline.restoreGuideSearch,true);
    restoredTimeline._hass=guideHass;await restoredTimeline.load(true);
    assert.equal(restoredTimeline.guideUntil,loadedUntil);assert.equal(restoredTimeline.tableScroll.scrollTop,450);
    const search=timeline.shadowRoot.find(el=>el.attributes.role==='searchbox');
    search.value='Reise';search.dispatch('input');assert.equal(timeline.rows.length,0);await timeline.load();
    assert.equal(calls.at(-1).action,'search');assert.equal(calls.at(-1).channel_id,'A');assert.equal(timeline.rows.length,1);
    select(timeline,'B');await flush();assert.equal(timeline.query,'Reise');assert.equal(calls.at(-1).channel_id,'B');assert.equal(timeline.rows[0].channel_id,'B');
    select(timeline,'');await flush();assert.equal(timeline.query,'Reise');assert.equal(calls.at(-1).channel_id,undefined);assert.equal(timeline.rows.length,2);
    find(timeline,'Suchbegriff löschen').dispatch('click');assert.equal(timeline.query,'');assert.equal(timeline.rows.length,0);
    const before=calls.length;await timeline.load();assert.equal(calls.length,before,'All channels never allows a blank EPG request');
    select(timeline,'B');await flush();
    const date=find(timeline,'Programm ab Datum');date.value=timeline.guideDateKey(clock+86400);date.dispatch('change');await flush();
    assert.ok(calls.at(-1).start>clock);assert.equal(timeline.guideDateKey(calls.at(-1).start),date.value);
    const search2=timeline.shadowRoot.find(el=>el.attributes.role==='searchbox');search2.value='Film';search2.dispatch('input');await timeline.load();
    find(timeline,'Suchbegriff löschen').dispatch('click');await flush();
    assert.equal(calls.at(-1).action,'browse');assert.equal(calls.at(-1).channel_id,'B');assert.equal(timeline.query,'');
    // Mobile uses precisely the same sender and browse logic, without desktop state.
    const Mobile=registry.get('tvmosaic-mobile-card');const mobileGuide=new Mobile();
    mobileGuide.setConfig({mode:'epg',view_id:'timeline-contract'});mobileGuide.isConnected=true;mobileGuide.hass=guideHass;await flush();
    assert.equal(mobileGuide.guideChannel,'');select(mobileGuide,'A');await flush();
    assert.equal(mobileGuide.shadowRoot.find(el=>el.className==='mobile-list').children.length,3);
    assert.equal(mobileGuide.shadowRoot.find(el=>el.tag==='table'),undefined);
    // Stale read cannot replace a different selected sender.
    let unblock;const original=mobileGuide.guide.bind(mobileGuide);
    mobileGuide.guide=async(action,extra)=>{
      if(action==='browse'&&extra.channel_id==='A')return new Promise(resolve=>unblock=resolve);
      return original(action,extra);
    };
    const pending=mobileGuide.loadMoreGuide();select(mobileGuide,'B');await flush();
    unblock({rows:[tv('A','stale',clock+200)],window_start:clock+172799,window_end:clock+345599,next_start:clock+345599});
    await pending;assert.equal(mobileGuide.guideChannel,'B');assert.ok(mobileGuide.rows.every(row=>row.channel_id==='B'));
    console.log('EPG timeline: all-sender keyword gate, sender selection, chronological bounded windows, scroll expansion, deduplication, record refresh, restored position, date jump, scoped search, clear-to-browse, stale response protection and mobile parity verified.');
  }
  {
    const Mobile=registry.get('tvmosaic-mobile-card'),now=Math.floor(Date.now()/1000),flush=()=>new Promise(resolve=>setImmediate(resolve));
    const a=new Mobile();a.setConfig({mode:'archive',view_id:'folders-regression'});
    a.isConnected=true;a.loaded=true;a.lastLoaded=new Date();a.fetchProgress=async()=>{};
    const episodes=Array.from({length:25},(_,i)=>({id:'s'+i,title:'TV total',episode_title:'Folge '+i,channel:'ProSieben',state:3,has_playback:true,can_delete:true,start:now-i*100-100,schedule_id:'series-1',schedule_series:true,season:1,episode:i}));
    const other={...episodes[0],id:'other',title:'Andere Sendung'};
    const single={...episodes[0],id:'single',schedule_series:false};
    const unknown={...episodes[0],id:'unknown',schedule_id:null};
    const inputRows=[...episodes,other,single,unknown];
    a.rows=inputRows;a.viewRestorePending=false;a.render();
    assert.equal(a.grouped,true);assert.equal(a.displayRows().length,4);
    assert.equal(a.displayRows().find(r=>r.title==='TV total'&&r.folderKey).count,25);
    assert.equal(a.displayRows().find(r=>r.id==='single').schedule_series,false);
    assert.ok(a.displayRows().some(r=>r.id==='unknown'));
    assert.equal(a.displayRows().filter(r=>r.folderKey).length,2,'A keyword rule cannot mix unrelated titles');
    const folder=a.displayRows().find(r=>r.title==='TV total'&&r.folderKey);
    assert.equal(a.isSelectable(folder),false);
    const input=a.shadowRoot.find(el=>el.attributes.role==='searchbox');
    input.value='Folge 17';input.dispatch('input');
    assert.equal(a.displayRows().length,1);assert.equal(a.displayRows()[0].matches,1);
    a.shadowRoot.find(el=>el.attributes['aria-label']==='Serie öffnen: TV total').dispatch('click');
    assert.equal(a.folderKey,folder.folderKey);assert.equal(a.filtered().length,1);
    const inner=a.shadowRoot.find(el=>el.attributes.role==='searchbox');inner.value='';inner.dispatch('input');
    assert.equal(a.filtered().length,25);assert.equal(a.filtered()[0].id,'s0');
    // Keep the clicked row visually separate from destructive selection.
    a.showInfo(episodes[7]);assert.equal(a.lastRowKey,'row:s7');
    assert.equal(a.shadowRoot.find(el=>el.attributes['data-row-key']==='row:s7').attributes['data-last-viewed'],'true');
    assert.equal(a.selected.size,0);
    const dialog=a.shadowRoot.find(el=>el.className==='info-dialog');
    dialog.getBoundingClientRect=()=>({left:10,right:400,top:200,bottom:750});
    // Native dialog padding is not its backdrop.
    dialog.dispatch('pointerdown',{target:dialog,clientX:20,clientY:220});
    dialog.dispatch('click',{target:dialog,clientX:20,clientY:220});
    assert.equal(a.infoOpen,true);
    dialog.dispatch('pointerdown',{target:dialog,clientX:20,clientY:220});
    dialog.dispatch('click',{target:dialog,clientX:2,clientY:2});
    assert.equal(a.infoOpen,true,'Dragging from inside must not dismiss');
    dialog.dispatch('pointerdown',{target:dialog,clientX:2,clientY:2});
    dialog.dispatch('click',{target:dialog,clientX:2,clientY:2});
    assert.equal(a.infoOpen,false);
    // Info opens existing playback only after closing itself.
    let played;
    const originalPlayback=a.showPlayback;a.showPlayback=r=>{assert.equal(a.infoOpen,false);played=r.id};
    a.showInfo(episodes[7]);a.shadowRoot.find(el=>el.textContent==='▶ Abspielen').dispatch('click');
    await flush();assert.equal(played,'s7');a.showPlayback=originalPlayback;
    a.tableScroll.scrollTop=180;a.captureScroll();
    a.viewAnchor={key:'row:s7',offset:-3};a.persistViewState();
    a.leaveFolder();assert.equal(a.query,'Folge 17');assert.equal(a.folderKey,null);
    a.enterFolder(folder);assert.equal(a.lastRowKey,'row:s7');assert.equal(a.query,'');assert.equal(a.viewAnchor.key,'row:s7');
    assert.equal(a.viewScroll.y,180);
    // Reload from local storage even when the previous session no longer exists.
    a.persistViewState();session.clear();
    const recreated=new Mobile();recreated.setConfig({mode:'archive',view_id:'folders-regression'});
    recreated.isConnected=true;recreated.fetchProgress=async()=>{};
    assert.equal(recreated.folderKey,folder.folderKey);assert.equal(recreated.lastRowKey,'row:s7');assert.equal(recreated.viewAnchor.key,'row:s7');
    let fresh=[...inputRows];
    recreated.call=async()=>({rows:fresh});
    await recreated.load(true);
    assert.equal(recreated.filtered().length,25);assert.equal(recreated.tableScroll.scrollTop,180);
    // New arrivals can shift an anchored item to another page.
    recreated.viewAnchor={key:'row:s19',offset:-2};
    recreated.viewRestorePending=true;
    fresh=[{...episodes[0],id:'newer',start:now+1},...fresh];
    await recreated.load(true);
    assert.equal(recreated.page,1);assert.equal(recreated.viewAnchor.key,'row:s19');
    assert.ok(recreated.shadowRoot.find(el=>el.attributes['data-row-key']==='row:s19'));
    fresh=fresh.filter(r=>r.id!=='s7');await recreated.load(true);
    assert.equal(recreated.lastRowKey,'row:s8');assert.equal(recreated.selected.size,0);
    fresh=[single,other,unknown];await recreated.load(true);
    assert.equal(recreated.folderKey,null);
    assert.equal(recreated.query,'Folge 17');assert.equal(recreated.displayRows().length,0,'Returning to the overview restores its episode search');
    // Desktop retains its individual default, and folders are non-destructive.
    const desk=new Card();desk.setConfig({mode:'archive',view_id:'folders-desktop'});desk.rows=inputRows;desk.render();
    assert.equal(desk.displayRows().length,inputRows.length);desk.toggleGrouping();assert.equal(desk.displayRows().length,4);
    const desktopFolder=desk.shadowRoot.find(el=>el.className==='series-folder');assert.ok(desktopFolder);assert.equal(desktopFolder.find(el=>el.type==='checkbox'),undefined);
    // Info context for live EPG rows and future schedule rows.
    const epg=new Card();epg.setConfig({mode:'epg',view_id:'contextual-epg'});epg.isConnected=true;
    const current={id:'epg-id',live_stream_id:'stream-id',channel_id:'channel-id',program_id:'program-id',title:'Läuft gerade',start:now-50,end:now+500};
    const future={...current,id:'future-id',start:now+50,end:now+500};
    let recorded;
    epg.showRecord=r=>recorded=r.id;epg.showInfo(future);
    assert.equal(epg.shadowRoot.find(el=>el.textContent==='▶ Abspielen'),undefined);
    epg.shadowRoot.find(el=>el.textContent==='● Aufnahme programmieren').dispatch('click');await flush();assert.equal(recorded,'future-id');
    const playCalls=[];epg.media=async(action,extra={})=>{playCalls.push([action,extra]);return {session:'epg-live',path:'/proxy/epg',external_path:'/proxy/epg.ts',playlist_path:'/proxy/epg.m3u'}};
    epg.showInfo(current);epg.shadowRoot.find(el=>el.textContent==='▶ Abspielen').dispatch('click');await flush();
    const player=epg.shadowRoot.find(el=>el.className==='player-dialog');player.isConnected=true;
    player.find(el=>el.textContent==='▶ VLC').dispatch('click');await flush();
    assert.deepEqual(Array.from(playCalls.find(c=>c[0]==='open')[1].ids),['stream-id']);
    assert.equal(playCalls.find(c=>c[0]==='open')[1].kind,'live');
    assert.equal(player.find(el=>el.className==='play-advanced').open,false);
    assert.equal(player.events.pointerdown,undefined,'Playback must not dismiss on backdrop');
    player.close();await flush();
    let answer=desk.ask('Test',[],'Weiter');
    const confirm=desk.shadowRoot.find(el=>el.tag==='dialog');confirm.getBoundingClientRect=()=>({left:10,right:400,top:200,bottom:750});
    confirm.dispatch('pointerdown',{target:confirm,clientX:1,clientY:1});confirm.dispatch('click',{target:confirm,clientX:1,clientY:1});
    assert.equal(await answer,null);
    // Verify dynamic viewport calculation and the short-screen escape hatch.
    const sized=new Mobile();sized.setConfig({mode:'dashboard',view_id:'height-test'});sized.isConnected=true;
    sized.getBoundingClientRect=()=>({top:82});sized.style.setProperty=(k,v)=>sized.style[k]=v;
    context.window.visualViewport={height:927,offsetTop:0};sized.fitMobileDashboard();
    assert.equal(sized.style['--tvm-dashboard-height'],'833px');
    assert.equal(sized.style['--tvm-list-overflow'],'auto');
    context.window.visualViewport.height=300;sized.fitMobileDashboard();
    assert.equal(sized.style['--tvm-dashboard-height'],'auto');assert.equal(sized.style['--tvm-list-overflow'],'visible');
    delete context.window.visualViewport;
    console.log('Series folders, explicit series evidence, nested search, local persistence across sessions, per-folder state, anchor paging, nearest selection after deletion, contextual actions, backdrop cancellation, collapsed VLC URLs and viewport calculation verified.');
  }
  // The EPG info navigator keeps the same modal and footer nodes, follows the
  // complete sorted result set, supports nested recording and extends the timeline.
  {
    const now=Math.floor(Date.now()/1000),flush=()=>new Promise(resolve=>setImmediate(resolve));
    const make=(i,start=now+600+i*3600)=>({id:'nav-'+i,channel_id:'zdf',program_id:'p-'+i,
      channel:'ZDF',title:'Reportage '+i,start,end:start+1800,duration_seconds:1800,
      details:{description:i%2?'Sehr kurze Beschreibung.':'Lange Beschreibung. '.repeat(100)},series_capable:true});
    const rows=Array.from({length:42},(_,i)=>make(i)),records=[];
    const card=new (registry.get('tvmosaic-mobile-card'))();card.setConfig({mode:'epg',view_id:'info-nav-search'});
    card.isConnected=true;card._hass={callWS:async req=>{
      if(req.action==='record'){records.push(req.program_id);return {acknowledged:true}}
      if(req.action==='search')return {rows:rows.map(r=>({...r,scheduled:records.includes(r.program_id)})),limited:false};
      throw Error('unexpected '+req.action);
    }};
    card.query='Reportage';card.guideSearched=true;card.rows=rows;card.sortKey='start';card.direction=-1;card.lastLoaded=new Date();card.render();
    const sorted=card.displayRows();card.showInfo(sorted[19]);
    const dialog=card.shadowRoot.find(el=>el.className==='info-dialog');
    const footer=dialog.find(el=>el.className==='info-navigation'),body=dialog.find(el=>el.className==='info-body');
    const prev=footer.find(el=>el.attributes['aria-label']==='Vorherige Sendung'),next=footer.find(el=>el.attributes['aria-label']==='Nächste Sendung');
    const pos=footer.find(el=>el.className==='info-navigation-position'),title=()=>dialog.find(el=>el.tag==='h3').textContent;
    assert.equal(pos.textContent,'20 / 42');
    body.scrollTop=500;next.dispatch('click');await flush();
    assert.equal(card.shadowRoot.find(el=>el.className==='info-dialog'),dialog);
    assert.equal(dialog.find(el=>el.className==='info-navigation'),footer);
    assert.equal(title(),sorted[20].title);assert.equal(pos.textContent,'21 / 42');assert.equal(body.scrollTop,0);
    prev.dispatch('click');await flush();assert.equal(title(),sorted[19].title);
    next.dispatch('click');await flush();
    // Cancel recording: parent dialog remains unchanged.
    dialog.find(el=>el.textContent==='● Aufnahme programmieren').dispatch('click');
    let record=card.shadowRoot.find(el=>el.className==='record-dialog');assert.ok(record);
    record.find(el=>el.textContent==='Abbrechen').dispatch('click');await flush();assert.equal(card.infoOpen,true);assert.equal(title(),sorted[20].title);
    // Successful recording refreshes the data but retains the same info and footer.
    dialog.find(el=>el.textContent==='● Aufnahme programmieren').dispatch('click');
    record=card.shadowRoot.find(el=>el.className==='record-dialog');
    record.find(el=>el.textContent==='Aufnahme planen'&&el.tag==='button').dispatch('click');await flush();
    assert.deepEqual(records,[sorted[20].program_id]);assert.equal(card.infoOpen,true);
    assert.equal(card.shadowRoot.find(el=>el.className==='info-dialog'),dialog);assert.equal(title(),sorted[20].title);
    assert.ok(dialog.find(el=>el.textContent==='Aufnahmeanforderung vom Server bestätigt.'));
    assert.equal(dialog.find(el=>el.textContent==='● Aufnahme programmieren'),undefined);
    next.dispatch('click');await flush();assert.equal(title(),sorted[21].title);
    prev.dispatch('click');await flush();assert.equal(title(),sorted[20].title);
    dialog.close();await flush();
    assert.equal(card.page,1);assert.equal(card.lastRowKey,'row:'+sorted[20].id);
    assert.ok(card.shadowRoot.find(el=>el.attributes['data-row-key']==='row:'+sorted[20].id&&el.attributes['data-last-viewed']==='true'));
    card.showInfo(card.displayRows().at(-1));
    let end=card.shadowRoot.find(el=>el.className==='info-dialog');
    assert.equal(end.find(el=>el.attributes['aria-label']==='Nächste Sendung').disabled,true);end.close();await flush();
    card.showInfo(card.displayRows()[0]);end=card.shadowRoot.find(el=>el.className==='info-dialog');
    assert.equal(end.find(el=>el.attributes['aria-label']==='Vorherige Sendung').disabled,true);end.close();await flush();
    assert.ok(card.shadowRoot.find(el=>el.tag==='style').textContent.includes('height:min(80dvh,740px)'));
    // One timeline window can be empty, followed by overlapping results.
    const timeline=new Card();timeline.setConfig({mode:'epg',view_id:'info-nav-timeline'});
    timeline.isConnected=true;timeline.guideChannel='zdf';timeline.guideSearched=true;timeline.rows=[make(0),make(1)];
    timeline.guideNext=now+172800;timeline.guideUntil=timeline.guideNext;timeline.guideAnchor=now;
    let attempts=0,fail=true;
    timeline._hass={callWS:async req=>{
      assert.equal(req.action,'browse');assert.equal(req.channel_id,'zdf');attempts++;
      if(fail){fail=false;throw Error('test network error')}
      const start=req.start,end=start+172800;
      return {rows:attempts===2?[]:[make(1),make(3,start+10)],window_start:start,window_end:end,next_start:attempts===2?end:null};
    }};
    timeline.render();timeline.showInfo(timeline.rows[1]);
    const td=timeline.shadowRoot.find(el=>el.className==='info-dialog'),tf=td.find(el=>el.className==='info-navigation');
    const tn=tf.find(el=>el.attributes['aria-label']==='Nächste Sendung'),tp=tf.find(el=>el.attributes['aria-label']==='Vorherige Sendung');
    assert.equal(tn.disabled,false);tn.dispatch('click');await flush();
    assert.equal(attempts,1);assert.equal(tn.disabled,false);assert.equal(td.find(el=>el.tag==='h3').textContent,'Reportage 1');
    assert.ok(tf.find(el=>el.textContent?.includes('Erneut versuchen.')));
    tn.dispatch('click');await flush();assert.equal(attempts,3);
    assert.equal(timeline.shadowRoot.find(el=>el.className==='info-dialog'),td);
    assert.equal(td.find(el=>el.tag==='h3').textContent,'Reportage 3');assert.equal(timeline.rows.length,3);assert.equal(tn.disabled,true);
    tp.dispatch('click');await flush();assert.equal(td.find(el=>el.tag==='h3').textContent,'Reportage 1');
    td.close();await flush();assert.equal(timeline.lastRowKey,'row:nav-1');
    console.log('Fixed EPG info navigation across pages, search sorting, nested recording/cancel, timeline extension, empty windows, recovery and last-row highlight verified.');
  }
  // From a probable recurring EPG programme, pivot to a read-only title search
  // across all channels, retaining the same information modal and its navigation.
  {
    const now=Math.floor(Date.now()/1000),flush=()=>new Promise(resolve=>setImmediate(resolve));
    const make=(id,title,channel,start,extra={})=>({id,program_id:'p-'+id,channel_id:channel,channel,title,start,end:start+1800,duration_seconds:1800,...extra});
    const a=make('a','Die Nordreportage: Zwischen Feuerwerk und Notruf','NDR',now+7200);
    const b=make('b','Die Nordreportage: Hofgeschichten','Radio Bremen',now+3600);
    const c=make('c','Die Nordreportage – Mit Blaulicht ins neue Jahr','NDR',now+10800);
    const plain=make('d','Die Nordreportage','NDR',now+14400);
    const wrong=make('e','Ein Film über Die Nordreportage','ZDF',now+100);
    const wrong2=make('f','Die Nordreportage Extra','ZDF',now+200);
    const calls=[];let failure=true,empty=false;
    const hass={callWS:async req=>{
      calls.push(req);
      if(req.action==='search'){
        if(failure){failure=false;throw Error('offline')}
        return {rows:empty?[wrong,wrong2]:[c,wrong,a,plain,b,wrong2],limited:false};
      }
      if(req.action==='record')return {acknowledged:true};
      throw Error('unexpected '+req.action);
    }};
    const nav=new (registry.get('tvmosaic-mobile-card'))();nav.setConfig({mode:'epg',view_id:'series-pivot'});
    nav.isConnected=true;nav._hass=hass;nav.query='Reportage';nav.guideChannel='NDR';nav.guideScope='description';
    nav.guideSearched=true;nav.rows=[a,c];nav.lastLoaded=new Date();nav.sortKey='start';nav.direction=-1;nav.render();
    assert.equal(nav.guideSeriesCandidate(a),'Die Nordreportage');
    assert.equal(nav.guideSeriesCandidate(make('g',"Grey's Anatomy - Die jungen Ärzte",'sixx',now+500,{series_capable:true})),"Grey's Anatomy - Die jungen Ärzte");
    assert.equal(nav.guideSeriesCandidate(make('h','PULS Reportage','BR',now+500,{series_capable:true})),'PULS Reportage');
    assert.equal(nav.guideSeriesCandidate(make('i','Ein einzelner Film','ZDF',now+500)),null);
    nav.showInfo(a);
    const dialog=nav.shadowRoot.find(el=>el.className==='info-dialog');
    const related=dialog.find(el=>el.attributes['aria-label']==='Alle Folgen suchen: Die Nordreportage');
    const footer=dialog.find(el=>el.className==='info-navigation'),position=footer.find(el=>el.className==='info-navigation-position');
    assert.ok(related);
    related.dispatch('click');await flush();
    assert.equal(nav.query,'Reportage');assert.equal(nav.guideChannel,'NDR');
    assert.ok(footer.find(el=>el.textContent?.includes('Bisherige Suche bleibt erhalten.')));
    empty=true;related.dispatch('click');await flush();assert.equal(nav.guideChannel,'NDR');assert.equal(nav.query,'Reportage');
    empty=false;related.dispatch('click');await flush();
    const search=calls.at(-1);assert.equal(search.action,'search');assert.equal(search.scope,'title');assert.equal(search.query,'Die Nordreportage');assert.equal(search.channel_id,undefined);
    assert.equal(nav.query,'Die Nordreportage');assert.equal(nav.guideChannel,'');assert.equal(nav.guideScope,'title');
    assert.equal(nav.guideSeriesFilter,'Die Nordreportage');assert.deepEqual(Array.from(nav.displayRows(),r=>r.id),['b','a','c','d']);
    assert.equal(nav.shadowRoot.find(el=>el.className==='info-dialog'),dialog);assert.equal(dialog.find(el=>el.className==='info-navigation'),footer);
    assert.equal(dialog.find(el=>el.tag==='h3').textContent,a.title);assert.equal(position.textContent,'2 / 4');
    assert.equal(dialog.find(el=>el.className==='info-series-search'),undefined);
    assert.ok(calls.every(req=>req.action==='search'));
    const next=footer.find(el=>el.attributes['aria-label']==='Nächste Sendung');
    next.dispatch('click');await flush();assert.equal(dialog.find(el=>el.tag==='h3').textContent,c.title);
    // Recording from the new list retains the restricted title matching.
    dialog.find(el=>el.textContent==='● Aufnahme programmieren').dispatch('click');
    const record=nav.shadowRoot.find(el=>el.className==='record-dialog');
    record.find(el=>el.tag==='button'&&el.textContent==='Aufnahme planen').dispatch('click');await flush();
    assert.equal(nav.infoOpen,true);assert.equal(dialog.find(el=>el.tag==='h3').textContent,c.title);
    assert.deepEqual(Array.from(nav.displayRows(),r=>r.id),['b','a','c','d']);
    assert.equal(calls.find(req=>req.action==='record').program_id,'p-c');
    dialog.close();await flush();
    assert.equal(nav.lastRowKey,'row:c');assert.equal(nav.shadowRoot.find(el=>el.attributes.role==='searchbox').value,'Die Nordreportage');
    assert.equal(nav.shadowRoot.find(el=>el.attributes['aria-label']==='Senderauswahl').value,'');
    assert.equal(nav.shadowRoot.find(el=>el.attributes['aria-label']==='Suchbereich').value,'title');
    const again=new (registry.get('tvmosaic-mobile-card'))();again.setConfig({mode:'epg',view_id:'series-pivot'});again._hass=hass;
    assert.equal(again.guideSeriesFilter,'Die Nordreportage');await again.load(true);
    assert.deepEqual(Array.from(again.displayRows(),r=>r.id),['b','a','c','d']);
    const input=again.shadowRoot.find(el=>el.attributes.role==='searchbox');input.value='Reportage';input.dispatch('input');
    assert.equal(again.guideSeriesFilter,null);await again.load();
    assert.equal(again.rows.length,6,'Manual keyword search must not retain the series filter');
    console.log('EPG probable-series pivot: all-channel title search, strict matching, failure/empty rollback, modal retained, recording and persisted filters verified.');
  }
  console.log('Tabbed dashboard, lazy loading, persistent independent views, scroll and EPG recording state, non-disruptive refresh and colour scheme verified.');
  console.log('EPG scope, minimum search, clear X, recording margins, instant and series actions, staged rule toggle, HLS skip controls, explicit stop and manual resume, on-demand stream diagnosis, independently copyable server and HA stream URLs, dedicated native VLC handoff, automatic resume, persistent cast controls, Unified Live TV, persisted category visibility, collision-safe playback, live failure isolation, and recording card: version alias, active mode, multi-selection, keyboard isolation, moved confirmation, safe cancellation, stable search, unified rows, collision-safe selection, programme info, category filters, hidden-selection safety refresh persistence, live listing, explicit playback, session release server header, storage warning thresholds top-right info closure and simplified playback defaults verified.');
})().catch(err=>{console.error(err);process.exitCode=1});
