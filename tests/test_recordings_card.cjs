/* Lightweight UI contract test, no Home Assistant or server calls. */
const assert=require('node:assert/strict');
const fs=require('node:fs');
const vm=require('node:vm');
const path=require('node:path');
class Element {
  constructor(tag='host'){this.tag=tag;this.style={};this.children=[];this.isConnected=false;this.events={};this.attributes={};}
  attachShadow(){this.shadowRoot=new Element('shadow');return this.shadowRoot;}
  append(...children){for(const child of children){child.parent=this;this.children.push(child);}}
  replaceChildren(...children){this.children=[];this.append(...children);}
  setAttribute(name,value){this.attributes[name]=value;}
  addEventListener(type,listener){(this.events[type]??=[]).push(listener);}
  dispatch(type,event={}){for(const listener of this.events[type]||[])listener(event);}
  find(predicate){if(predicate(this))return this;for(const child of this.children){const found=child.find(predicate);if(found)return found;}}
  focus(){}
  showModal(){}
  close(value){this.returnValue=value;this.dispatch('close');}
  remove(){if(this.parent)this.parent.children=this.parent.children.filter(x=>x!==this);}
}
const registry=new Map();
const context={
  HTMLElement:Element,
  customElements:{get:name=>registry.get(name), define:(name,cls)=>registry.set(name,cls)},
  window:{},
  document:{createElement:name=>registry.has(name)?new (registry.get(name))():new Element(name)}
};
vm.runInNewContext(fs.readFileSync(path.join(__dirname,'../custom_components/tvmosaic_monitor/recordings-card.js'),'utf8'),context);
const Card=registry.get('tvmosaic-recordings-card');
// Stub full table rendering; test container configuration and actual column definitions.
const realRender=Card.prototype.render;
Card.prototype.render=function(){};
const parent=new Card();
parent.setConfig({mode:'both',gap:2,entry_id:'server-1'});
const container=parent.shadowRoot.children[0];
assert.equal(container.style.display,'grid');
assert.equal(container.style.gap,'2px');
assert.equal(container.children.length,2);
assert.equal(container.children[0].config.mode,'planned');
assert.equal(container.children[1].config.mode,'archive');
assert.equal(container.children[0].entryId,'server-1');
assert.equal(container.children[1].entryId,'server-1');
const hass={};
parent.hass=hass;
for (const child of container.children) {
  assert.equal(child._hass,hass);
  assert.equal(child.columns().some(column=>column[0]==='broadcast_type'),false);
  assert.equal(child.columns().some(column=>column[0]==='title'),true);
}
assert.equal(parent.getCardSize(),14);
assert.throws(()=>parent.setConfig({mode:'both',gap:'2px'}));
parent.setConfig({mode:'both'});
assert.equal(parent.shadowRoot.children[0].style.gap,'2px');
parent.setConfig({mode:'planned'});
assert.equal(parent.getCardSize(),7);
Card.prototype.render=realRender;
const card=new Card();
card.setConfig({mode:'planned'});
card.rows=[
  {id:'a',title:'Serie',channel:'TV',start:1735689600,can_cancel:true},
  {id:'b',title:'Film',channel:'TV',start:1735776000,can_cancel:true}
];
card.render();
const search=card.shadowRoot.find(el=>el.tag==='input'&&el.type==='search');
function checkKeyboardIsolation(field){
  for(const type of ['keydown','keypress','keyup']){
    let stopped=false;
    field.dispatch(type,{stopPropagation:()=>{stopped=true},preventDefault:()=>{throw Error('Must not prevent default')}});
    assert.equal(stopped,true,type+' must be contained');
  }
}
checkKeyboardIsolation(search);
search.value='serie';
search.dispatch('input');
assert.equal(card.shadowRoot.find(el=>el.tag==='input'&&el.type==='search'),search,'Search input must not be replaced while typing');
assert.equal(card.query,'serie');
assert.equal(card.shadowRoot.find(el=>el.tag==='tbody').children.length,1);
search.value='xserie';
search.dispatch('input');
assert.equal(card.shadowRoot.find(el=>el.tag==='input'&&el.type==='search'),search);
assert.equal(card.shadowRoot.find(el=>el.tag==='tbody').children.length,0);
card.listError=true; card.message='Archiv nicht verfügbar'; card.render();
assert.equal(card.shadowRoot.find(el=>el.tag==='tbody'),undefined,'Failed list must not look like a successful empty archive');
card.listError=false; card.message=''; card.render();
const asked=card.ask('Test',[],'Löschen','LÖSCHEN');
const word=card.shadowRoot.find(el=>el.attributes['aria-label']==='Bestätigungswort');
checkKeyboardIsolation(word);
word.value='LÖSCHEN';
word.dispatch('input');
const dialog=card.shadowRoot.find(el=>el.tag==='dialog');
assert.equal(dialog.find(el=>el.tag==='button'&&el.textContent==='Löschen').disabled,false);
dialog.close('cancel');
asked.then(result=>{
  assert.equal(result,false);
  console.log('Recording card: compact layout, columns, keyboard isolation and stable search input verified.');
});
