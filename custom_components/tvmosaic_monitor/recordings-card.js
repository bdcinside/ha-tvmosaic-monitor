/* TV Mosaic recording manager, no external scripts or dependencies. */
class TVMosaicRecordingsCard extends HTMLElement {
  constructor() {
    super();
    this.attachShadow({mode: 'open'});
    this.rows = []; this.selected = new Set(); this.query = '';
    this.sortKey = 'start'; this.direction = 1; this.page = 0;
    this.busy = false; this.loaded = false; this.message = ''; this.error = false; this.listError = false;
  }
  setConfig(config) {
    if (!['planned','archive','both'].includes(config.mode)) throw new Error('mode: planned, archive oder both erforderlich');
    this.config = config; this.entryId = config.entry_id; this.rows = [];
    this.selected.clear(); this.page = 0; this.loaded = false; this.listError = false;
    this.direction = config.mode === 'archive' ? -1 : 1;
    this.subcards = [];
    if (config.mode === 'both') {
      const gap = config.gap ?? 2;
      if (typeof gap !== 'number' || !Number.isFinite(gap) || gap < 0 || gap > 64) {
        throw new Error('gap muss zwischen 0 und 64 Pixeln liegen');
      }
      const container = document.createElement('div');
      container.style.display = 'grid';
      container.style.gridTemplateColumns = 'minmax(0, 1fr)';
      container.style.gap = gap + 'px';
      for (const mode of ['planned', 'archive']) {
        const card = document.createElement('tvmosaic-recordings-card');
        card.style.minWidth = '0';
        card.setConfig({mode, ...(config.entry_id ? {entry_id:config.entry_id} : {})});
        this.subcards.push(card);
        if (this._hass) card.hass = this._hass;
        container.append(card);
      }
      this.shadowRoot.replaceChildren(container);
      return;
    }
    this.render(); this.init();
  }
  set hass(hass) {
    this._hass = hass;
    if (this.config?.mode === 'both') {
      for (const card of this.subcards || []) card.hass = hass;
    } else {
      this.init();
    }
  }
  connectedCallback() { this.init(); }
  init() {
    if (this.config?.mode === 'both') return;
    if (this.isConnected && this.config && this._hass && !this.loaded && !this.busy) {
      this.loaded = true; this.load();
    }
  }
  getCardSize() { return this.config?.mode === 'both' ? 14 : 7; }
  static getStubConfig() { return {mode:'both',gap:2}; }
  async call(action, operation, extra = {}) {
    const reply = await this._hass.callWS({
      type:'tvmosaic_monitor/manage', action, operation,
      ...(this.entryId ? {entry_id:this.entryId} : {}), ...extra
    });
    this.entryId = reply.entry_id || this.entryId;
    return reply;
  }
  get archive() { return this.config?.mode === 'archive'; }
  async load(preserve = false) {
    if (this.busy) return;
    this.busy = true;
    if (!preserve) { this.message = ''; this.error = false; }
    this.render();
    try {
      const result = await this.call('list', this.archive ? 'delete' : 'cancel');
      this.rows = result.rows; this.listError = false;
      const eligible = new Set(this.rows.filter(r=>r.can_delete).map(r=>r.id));
      this.selected = new Set([...this.selected].filter(id=>eligible.has(id)));
      this.lastLoaded = new Date();
    } catch (e) {
      this.rows = []; this.selected.clear(); this.lastLoaded = null; this.listError = true;
      const message = 'Liste konnte nicht geladen werden: ' + (e.message || e);
      this.message = preserve && this.message ? this.message + '\n' + message : message; this.error = true;
    } finally { this.busy = false; this.render(); }
  }
  element(tag, text, cls) {
    const e = document.createElement(tag);
    if (text !== undefined) e.textContent = text;
    if (cls) e.className = cls;
    return e;
  }
  isolateTextInput(input) {
    // HA listens for single-key shortcuts on the window. Keep keyboard events
    // inside these text fields without preventing normal input or editing.
    for (const type of ['keydown', 'keypress', 'keyup']) {
      input.addEventListener(type, event => event.stopPropagation());
    }
  }
  button(text, cb, disabled = false, danger = false) {
    const b = this.element('button', text, danger ? 'danger' : '');
    b.type = 'button'; b.disabled = disabled; b.addEventListener('click', cb); return b;
  }
  date(ts, timeOnly=false) {
    if (ts == null) return '–';
    const options = timeOnly ? {hour:'2-digit',minute:'2-digit'} :
      {day:'2-digit',month:'2-digit',year:'2-digit',hour:'2-digit',minute:'2-digit'};
    if (this._hass?.config?.time_zone) options.timeZone = this._hass.config.time_zone;
    return new Intl.DateTimeFormat('de-DE',options).format(new Date(ts*1000));
  }
  columns() {
    const minutes = value => value == null ? '–' : Math.round(value/60);
    return [
      ['start', this.archive ? 'Aufnahmedatum' : 'Datum / Beginn', v=>this.date(v)],
      ['channel','Sender'], ['title','Titel'], ['episode_title','Episodentitel'],
      ['production_year','Jahr'], ['season','Staffel'], ['episode','Folge'],
      ...(!this.archive ? [['end','Sendungsende',v=>this.date(v,true)]] : []),
      ['duration_seconds','Länge (min)',minutes],
      ...(!this.archive ? [['pre_roll_seconds','Vorlauf (min)',minutes],['post_roll_seconds','Nachlauf (min)',minutes]] : []),
      ['genre','Genre'],
      ...(this.archive ? [
        ['size','GiB',v=>v==null?'–':(v/1073741824).toLocaleString('de-DE',{maximumFractionDigits:2})],
        ['state','Status',v=>({0:'Läuft',1:'Fehler',2:'Abgebrochen',3:'Fertig'}[v]||'Unbekannt')]
      ] : [])
    ];
  }
  filtered() {
    const q=this.query.toLocaleLowerCase('de-DE');
    return this.rows.filter(r=>!q || [r.title,r.channel,r.episode_title,r.production_year,r.season,r.episode,r.genre,this.date(r.start)].some(v=>String(v??'').toLocaleLowerCase('de-DE').includes(q)))
      .sort((a,b)=>{
        const x=a[this.sortKey], y=b[this.sortKey];
        if (x==null && y==null) return 0;
        if (x==null) return 1; if (y==null) return -1;
        return this.direction*(typeof x==='number' && typeof y==='number' ? x-y : String(x).localeCompare(String(y),'de',{numeric:true,sensitivity:'base'}));
      });
  }
  async ask(title, rows, label, typed = null) {
    const dialog=this.element('dialog'); const heading=this.element('h3',title);
    const list=this.element('ul',undefined,'preview');
    rows.forEach(r=>list.append(this.element('li',this.date(r.start)+' · '+r.channel+' · '+r.title+(r.episode_title?' – '+r.episode_title:''))));
    dialog.append(heading,list);
    if (typed) dialog.append(this.element('p','Experimentelle Software: Fehlbedienung oder Fehler können zum unwiderruflichen Verlust von Aufnahmen führen. Nur auf eigenes Risiko und mit Sicherung wichtiger Aufnahmen verwenden.','notice'));
    let input;
    if (typed) {
      dialog.append(this.element('p','Zur endgültigen Bestätigung „'+typed+'“ eingeben.'));
      input=this.element('input'); input.setAttribute('aria-label','Bestätigungswort'); input.autocomplete='off'; this.isolateTextInput(input); dialog.append(input);
    }
    const actions=this.element('div',undefined,'toolbar');
    const cancel=this.button('Zurück',()=>dialog.close('cancel'));
    const ok=this.button(label,()=>dialog.close('ok'),!!typed,true);
    if(input) input.addEventListener('input',()=>{ok.disabled=input.value.trim().toLocaleUpperCase('de-DE')!==typed});
    actions.append(cancel,ok); dialog.append(actions); this.shadowRoot.append(dialog);
    return new Promise(resolve=>{
      dialog.addEventListener('close',()=>{const result=dialog.returnValue==='ok'?(typed?input.value.trim():true):false;dialog.remove();resolve(result)},{once:true});
      dialog.showModal(); cancel.focus();
    });
  }
  async perform(operation, ids) {
    if (this.busy || !ids.length || ids.length>100) return;
    this.busy=true; this.message=''; this.error=false; this.render();
    const verb={cancel:'Aufnahmetermin stornieren',delete:'Aufnahmen unwiderruflich löschen',stop:'Laufende Aufnahme stoppen'}[operation];
    let completed=false;
    try {
      const prepared=await this.call('prepare',operation,{ids});
      if (!(await this.ask('Bestätigung 1 von 2: '+verb,prepared.rows,'Weiter'))) return;
      const confirmed=await this.call('confirm',operation,{token:prepared.token});
      const word=operation==='delete'?'LÖSCHEN':operation==='stop'?'STOPPEN':'STORNIEREN';
      const confirmationText=await this.ask('Bestätigung 2 von 2: '+verb,prepared.rows,'Jetzt '+word.toLocaleLowerCase('de-DE'),word);
      if (!confirmationText) return;
      const reply=await this.call('execute',operation,{token:confirmed.token,confirmation_text:confirmationText});
      const succeeded=reply.results.filter(r=>r.ok), failed=reply.results.filter(r=>!r.ok);
      for(const row of succeeded) this.selected.delete(row.id);
      this.message=succeeded.length+' erfolgreich vom Server bestätigt'+(failed.length?' · '+failed.length+' nicht bestätigt: '+failed.map(r=>r.title+' ('+r.error+')').join('; '):'');
      this.error=failed.length>0;
      completed=true;
    } catch(e) { this.error=true; this.message='Aktion nicht vollständig bestätigt: '+(e.message||e)+'. Bitte Liste prüfen; nicht automatisch erneut ausführen.'; completed=true; }
    finally { this.busy=false; this.render(); if(completed) await this.load(true); }
  }
  render() {
    if (!this.config) return;
    const root=this.shadowRoot; root.replaceChildren();
    const style=this.element('style');
    style.textContent=`
      :host{display:block;color:var(--primary-text-color);font-family:var(--ha-font-family,inherit)}
      ha-card{padding:16px;box-sizing:border-box} h2{margin:0 0 12px;font-size:1.35rem;font-weight:600}
      .toolbar{display:flex;align-items:center;gap:8px;flex-wrap:wrap;margin:10px 0}
      button,input{font:inherit;border:1px solid var(--divider-color,#999);border-radius:8px;padding:8px 12px;color:var(--primary-text-color);background:var(--card-background-color,#fff)}
      button{cursor:pointer} button:disabled{opacity:.45;cursor:default}
      .danger{color:var(--error-color,#b3261e);border-color:var(--error-color,#b3261e)}
      .scroll{overflow:auto;max-height:70vh} table{width:100%;border-collapse:collapse;font-size:.88rem}
      th,td{padding:9px 10px;text-align:left;border-bottom:1px solid var(--divider-color,#ddd);vertical-align:middle}
      th{position:sticky;top:0;background:var(--secondary-background-color,#eee);white-space:nowrap;z-index:1}
      th button{border:0;background:none;padding:0;white-space:nowrap;font-weight:600}
      tbody tr:nth-child(even){background:var(--secondary-background-color,#f6f6f6)}
      tbody tr:hover{background:var(--table-row-alternative-background-color,var(--secondary-background-color,#eee))}
      .count,.muted{color:var(--secondary-text-color);font-size:.88rem}.message{white-space:pre-wrap;padding:10px;border-radius:8px;background:var(--secondary-background-color)}
      .error{color:var(--error-color,#b3261e)} .notice{font-size:.86rem;color:var(--secondary-text-color);border-inline-start:3px solid var(--warning-color,#e6a23c);padding:7px 10px;margin:6px 0 12px}.preview{max-height:40vh;overflow:auto;padding-left:22px}
      dialog{border:1px solid var(--divider-color,#aaa);border-radius:12px;padding:20px;max-width:min(90vw,540px);color:var(--primary-text-color);background:var(--card-background-color,#fff)}
      dialog::backdrop{background:#0007} input[type=checkbox]{accent-color:var(--primary-color)}
    `;root.append(style);
    const card=this.element('ha-card'); root.append(card);
    card.append(this.element('h2',this.config.title||(this.archive?'TV Mosaic – Gespeicherte Aufnahmen':'TV Mosaic – Geplante Aufnahmen (4 Wochen)')));
    card.append(this.element('p','Experimenteller Konzeptnachweis · Keine Garantie für Fehlerfreiheit · Nutzung auf eigenes Risiko. Wichtige Aufnahmen vorher sichern.','notice'));
    const toolbar=this.element('div',undefined,'toolbar');
    const search=this.element('input');search.type='search';search.placeholder='Suchen nach Sender, Titel, Jahr …';search.value=this.query;search.disabled=this.busy;
    search.setAttribute('aria-label','Aufnahmen durchsuchen');
    this.isolateTextInput(search);
    const results=this.element('div');
    search.addEventListener('input',()=>{this.query=search.value;this.page=0;this.renderResults(results)});
    toolbar.append(search,this.button('Aktualisieren',()=>this.load(),this.busy));
    if(this.archive) {
      const count=this.selected.size;
      toolbar.append(this.button(count+' ausgewählte löschen',()=>this.perform('delete',[...this.selected]),this.busy||!count||count>100,true),
        this.button('Auswahl aufheben',()=>{this.selected.clear();this.render()},this.busy||!count));
    }
    card.append(toolbar, results);
    this.renderResults(results);
  }
  renderResults(card) {
    // Updating only the results keeps the same focused input and cursor.
    card.replaceChildren();
    if(this.message) card.append(this.element('div',this.message,'message'+(this.error?' error':'')));
    if(this.listError && !this.busy) return;
    const filtered=this.filtered(), limit=50, pages=Math.max(1,Math.ceil(filtered.length/limit)); this.page=Math.min(this.page,pages-1);
    const visible=filtered.slice(this.page*limit,(this.page+1)*limit);
    const count=this.element('div',this.busy?'TV Mosaic wird abgefragt …':filtered.length+' von '+this.rows.length+' Aufnahmen'+(this.archive?' · '+this.selected.size+' ausgewählt (max. 100 pro Löschvorgang)':''),'count');card.append(count);
    const scroll=this.element('div',undefined,'scroll'), table=this.element('table'), thead=this.element('thead'), hr=this.element('tr'), body=this.element('tbody');
    if(this.archive){
      const th=this.element('th'), checkbox=this.element('input');checkbox.type='checkbox';checkbox.setAttribute('aria-label','Alle löschbaren Aufnahmen dieser Seite auswählen');
      const eligible=visible.filter(r=>r.can_delete);checkbox.checked=eligible.length>0&&eligible.every(r=>this.selected.has(r.id));
      checkbox.disabled=this.busy||!eligible.length;checkbox.addEventListener('change',()=>{eligible.forEach(r=>checkbox.checked?this.selected.add(r.id):this.selected.delete(r.id));this.render()});th.append(checkbox);hr.append(th);
    }
    const cols=this.columns();
    for(const [key,label] of cols){const th=this.element('th');th.setAttribute('aria-sort',this.sortKey===key?(this.direction===1?'ascending':'descending'):'none');th.append(this.button(label+(this.sortKey===key?(this.direction===1?' ↑':' ↓'):''),()=>{this.direction=this.sortKey===key?-this.direction:1;this.sortKey=key;this.page=0;this.render()},this.busy));hr.append(th)}
    hr.append(this.element('th','Aktion'));thead.append(hr);table.append(thead);
    for(const r of visible){
      const tr=this.element('tr');
      if(this.archive){const td=this.element('td'), cb=this.element('input');cb.type='checkbox';cb.checked=this.selected.has(r.id);cb.disabled=this.busy||!r.can_delete;cb.setAttribute('aria-label','Auswählen: '+r.title);cb.addEventListener('change',()=>{cb.checked?this.selected.add(r.id):this.selected.delete(r.id);this.render()});td.append(cb);tr.append(td)}
      for(const [key,,format] of cols){
        const td=this.element('td',format?format(r[key]):String(r[key]??'–'));
        if(key==='production_year'&&r.production_year_source)td.title=r.production_year_source==='short_desc'?'Produktionsangabe in EPG-Beschreibung':'Strukturiertes Jahresfeld';
        tr.append(td);
      }
      const action=this.element('td');
      if(!this.archive) action.append(this.button('Stornieren',()=>this.perform('cancel',[r.id]),this.busy||!r.can_cancel,true));
      else if(r.state===0) action.append(this.button('Stoppen',()=>this.perform('stop',[r.id]),this.busy,true));
      else if(!r.can_delete) action.append(this.element('span','Nicht freigegeben','muted'));
      else action.append(this.button('Löschen',()=>this.perform('delete',[r.id]),this.busy,true));
      tr.append(action);body.append(tr);
    }
    table.append(body);scroll.append(table);card.append(scroll);
    if(!visible.length&&!this.busy)card.append(this.element('p','Keine Aufnahmen in dieser Ansicht.'));
    const pagination=this.element('div',undefined,'toolbar');
    pagination.append(this.button('‹ Zurück',()=>{this.page--;this.render()},this.busy||this.page===0),this.element('span','Seite '+(this.page+1)+' / '+pages,'count'),this.button('Weiter ›',()=>{this.page++;this.render()},this.busy||this.page+1===pages));
    if(this.lastLoaded)pagination.append(this.element('span','Stand: '+this.lastLoaded.toLocaleTimeString('de-DE'),'muted'));card.append(pagination);
  }
}
if(!customElements.get('tvmosaic-recordings-card'))customElements.define('tvmosaic-recordings-card',TVMosaicRecordingsCard);
window.customCards=window.customCards||[];
window.customCards.push({type:'tvmosaic-recordings-card',name:'TV Mosaic Aufnahmen',description:'Sortierbare Aufnahmen mit zweistufiger Bestätigung'});
