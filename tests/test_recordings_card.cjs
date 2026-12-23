/* Lightweight UI contract test, no Home Assistant or server calls. */
const assert=require('node:assert/strict');
const fs=require('node:fs');
const vm=require('node:vm');
const path=require('node:path');
class Element {
  constructor(){this.style={};this.children=[];this.isConnected=false;}
  attachShadow(){this.shadowRoot=new Element();return this.shadowRoot;}
  append(el){this.children.push(el);}
  replaceChildren(...children){this.children=children;}
}
const registry=new Map();
const context={
  HTMLElement:Element,
  customElements:{get:name=>registry.get(name), define:(name,cls)=>registry.set(name,cls)},
  window:{},
  document:{createElement:name=>registry.has(name)?new (registry.get(name))():new Element()}
};
vm.runInNewContext(fs.readFileSync(path.join(__dirname,'../custom_components/tvmosaic_monitor/recordings-card.js'),'utf8'),context);
const Card=registry.get('tvmosaic-recordings-card');
// Stub full table rendering; test container configuration and actual column definitions.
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
console.log('Recording card: compact layout and columns verified.');
