/* TV Mosaic recording manager, no external scripts or dependencies. */
const TVMOSAIC_CARD_VERSION = "0.5.5";
const TVMOSAIC_CARD_TAG = "tvmosaic-recordings-card-v2";
const TVMOSAIC_KINDS = ['active','planned','archive','live'];
class TVMosaicRecordingsCard extends HTMLElement {
  constructor() {
    super();
    this.attachShadow({mode: 'open'});
    // Secondary containment for any text input inside the card (including nested fields).
    for (const type of ['keydown','keypress','keyup']) {
      this.shadowRoot.addEventListener(type,event=>{
        const field=event.composedPath()[0];
        if(field?.tagName==='INPUT' && ['text','search'].includes(field.type)) event.stopPropagation();
      });
    }
    this.rows = []; this.selected = new Set(); this.query = '';
    this.visibleKinds=new Set(['active','planned']);
    this.progressCache=new Map();
    this.sortKey = 'start'; this.direction = 1; this.page = 0;
    this.busy = false; this.loaded = false; this.message = ''; this.error = false; this.listError = false;
  }
  setConfig(config) {
    if (!['planned','archive','active','both','all','unified','live','series'].includes(config.mode)) throw new Error('mode: unified, series, live, planned, archive, active, both oder all erforderlich');
    this.stopPolling(); this.releasePlayback();
    const cellspacing = config.cellspacing ?? 9;
    if (typeof cellspacing !== 'number' || !Number.isFinite(cellspacing) || cellspacing < 0 || cellspacing > 32) {
      throw new Error('cellspacing muss zwischen 0 und 32 Pixeln liegen');
    }
    this.cellspacing = cellspacing;
    this.config = config; this.entryId = config.entry_id; this.rows = [];this.progressCache.clear();this.serverInfo=null;
    this.selected.clear(); this.visibleKinds=this.restoreKinds();this.liveError=null;this.epgAvailable=null; this.page = 0; this.loaded = false; this.listError = false; this.infoOpen=false;
    this.sortKey = config.mode === 'unified' ? 'kind' : config.mode==='live'?'channel_number':config.mode==='series'?'title':'start';
    this.direction = config.mode === 'archive' ? -1 : 1;
    this.subcards = [];
    if (['both','all'].includes(config.mode)) {
      const gap = config.gap ?? 2;
      if (typeof gap !== 'number' || !Number.isFinite(gap) || gap < 0 || gap > 64) {
        throw new Error('gap muss zwischen 0 und 64 Pixeln liegen');
      }
      const container = document.createElement('div');
      container.style.display = 'grid';
      container.style.gridTemplateColumns = 'minmax(0, 1fr)';
      container.style.gap = gap + 'px';
      for (const mode of (config.mode==='all'?['active','planned','archive']:['planned','archive'])) {
        const card = document.createElement(TVMOSAIC_CARD_TAG);
        card.style.minWidth = '0';
        card.setConfig({mode, cellspacing, ...(config.entry_id ? {entry_id:config.entry_id} : {})});
        this.subcards.push(card);
        if (this._hass) card.hass = this._hass;
        container.append(card);
      }
      this.shadowRoot.replaceChildren(container);
      return;
    }
    this.render(); this.init(); this.startPolling();
  }
  set hass(hass) {
    this._hass = hass;
    if (['both','all'].includes(this.config?.mode)) {
      for (const card of this.subcards || []) card.hass = hass;
    } else {
      this.init();
    }
  }
  connectedCallback() { this.init(); this.startPolling(); }
  disconnectedCallback() { this.stopPolling(); if(this.playerDialog?.open)this.playerDialog.close();this.releasePlayback(); }
  stopPolling() {
    if(this.pollTimer!=null){clearInterval(this.pollTimer);this.pollTimer=null;}
  }
  startPolling() {
    if((!this.active&&!this.unified&&!this.live&&!this.series)||!this.isConnected||this.pollTimer!=null)return;
    this.pollTimer=setInterval(()=>{if(this._hass&&!document.hidden&&!this.busy&&!this.infoOpen&&!this.selected.size&&this.shadowRoot.activeElement?.getAttribute('role')!=='searchbox')this.load()},this.series?300000:30000);
  }
  init() {
    if (['both','all'].includes(this.config?.mode)) return;
    if (this.isConnected && this.config && this._hass && !this.loaded && !this.busy) {
      this.loaded = true; this.load();
    }
  }
  getCardSize() { return this.config?.mode === 'all' ? 17 : this.config?.mode === 'both' ? 14 : this.active ? 3 : 7; }
  static getStubConfig() { return {mode:'unified',cellspacing:2}; }
  async call(action, operation, extra = {}) {
    const reply = await this._hass.callWS({
      type:'tvmosaic_monitor/manage', action, operation,
      ...(this.entryId ? {entry_id:this.entryId} : {}), ...extra
    });
    this.entryId = reply.entry_id || this.entryId;
    if('server' in reply)this.serverInfo=reply.server;
    return reply;
  }
  async media(action,extra={}) {
    const reply=await this._hass.callWS({type:'tvmosaic_monitor/playback',action,...(this.entryId?{entry_id:this.entryId}:{}),...extra});
    this.entryId=reply.entry_id||this.entryId;
    if('server' in reply)this.serverInfo=reply.server;
    return reply;
  }
  get live(){return this.config?.mode==='live'}
  get series(){return this.config?.mode==='series'}
  get archive() { return this.config?.mode === 'archive'; }
  get active() { return this.config?.mode === 'active'; }
  get unified() { return this.config?.mode === 'unified'; }
  kindOf(row) {
    return this.series?'series':this.live?'live':this.unified ? row.kind : this.active || (this.archive && row.state===0) ? 'active' : this.archive ? 'archive' : 'planned';
  }
  rowKey(row) { return this.unified ? this.kindOf(row)+':'+row.id : row.id; }
  status(row) {
    const kind=this.kindOf(row);
    return kind==='series'?this.seriesStatus(row.active):kind==='live'?'Live-TV':kind==='planned' ? 'Geplant' : kind==='active' ? 'Läuft' :
      ({1:'Fehler',2:'Abgebrochen',3:'Aufgenommen'}[row.state]||'Status unbekannt');
  }
  filterStorageKey() {
    // Only category preferences, not titles, recording IDs or destructive selections.
    // The configured entry, rather than a lazily resolved ID, keeps the key stable.
    return 'tvmosaic_monitor:unified:filters:v1:'+encodeURIComponent(this.config?.entry_id||'default');
  }
  restoreKinds() {
    const defaults=['active','planned'];
    if(!this.unified)return new Set(defaults);
    try{
      const value=JSON.parse(globalThis.localStorage.getItem(this.filterStorageKey()));
      if(Array.isArray(value)&&value.every(kind=>TVMOSAIC_KINDS.includes(kind)))return new Set(value);
    }catch(e){} // Storage may be disabled in an embedded frontend.
    return new Set(defaults);
  }
  persistKinds() {
    try{globalThis.localStorage.setItem(this.filterStorageKey(),JSON.stringify([...this.visibleKinds]));}catch(e){}
  }
  async toggleKind(kind) {
    if(!this.unified||this.busy||this.infoOpen||!TVMOSAIC_KINDS.includes(kind))return;
    if(this.visibleKinds.has(kind)){
      this.visibleKinds.delete(kind);
      // Hidden categories must not retain destructive batch selections.
      for(const row of this.rows){
        if(this.kindOf(row)===kind)this.selected.delete(this.rowKey(row));
      }
    }else{
      this.visibleKinds.add(kind);
    }
    this.persistKinds();
    this.page=0;
    this.render();
    // Load EPG only when its category is visible; never tune a channel to list it.
    if(kind==='live'&&this.visibleKinds.has('live'))await this.load();
    this.shadowRoot.querySelector?.('[data-kind="'+kind+'"]')?.focus();
  }
  selection(kind) {
    if(this.unified&&!this.visibleKinds.has(kind))return [];
    return this.rows.filter(r=>this.kindOf(r)===kind&&this.selected.has(this.rowKey(r))&&this.isSelectable(r)).map(r=>r.id);
  }
  async load(preserve = false) {
    if (this.busy) return;
    this.busy = true;
    if (!preserve) { this.message = ''; this.error = false; }
    this.render();
    try {
      if(this.series){
        const result=await this._hass.callWS({type:'tvmosaic_monitor/series',...(this.entryId?{entry_id:this.entryId}:{})});
        this.entryId=result.entry_id||this.entryId;
        this.serverInfo=result.server;
        this.timersAvailable=result.timers_available;
        this.rows=result.rows.map(row=>({...row,title:row.title||this.seriesFallbackTitle(row),window_label:this.seriesWindow(row)}));
      }else if(this.live){
        const result=await this.media('live');
        this.rows=result.rows;this.epgAvailable=result.epg_available;
      }else if(this.unified){
        // Archive state 0 is the server's actual in-progress recording, not an inferred timer state.
        // Sequential requests bind both lists to the same resolved entry.
        const archive=await this.call('list','delete');
        const planned=await this.call('list','cancel');
        this.rows=[
          ...archive.rows.map(r=>({...r,kind:r.state===0?'active':'archive'})),
          ...planned.rows.map(r=>({...r,kind:'planned'}))
        ];
        this.liveError=null;this.epgAvailable=null;
        if(this.visibleKinds.has('live')){
          try{
            const live=await this.media('live');
            this.rows.push(...live.rows.map(r=>({...r,kind:'live'})));
            this.epgAvailable=live.epg_available;
          }catch(e){
            // A live/EPG outage must not remove access to the recording lists.
            this.liveError='Live-TV konnte nicht geladen werden: '+(e.message||e);
          }
        }
      }else{
        const result = await this.call('list', this.active ? 'stop' : this.archive ? 'delete' : 'cancel');
        this.rows = this.active ? result.rows.filter(r=>r.state===0) : result.rows;
      }
      this.applyProgress();
      this.listError = false;
      const eligible = new Set(this.rows.filter(r=>this.isSelectable(r)).map(r=>this.rowKey(r)));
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
  playbackSeconds(row) {
    if(!['active','archive'].includes(this.kindOf(row)))return null;
    return this.progressCache.get(row.id)?.position??null;
  }
  percent(row) {
    if(this.kindOf(row)==='live'){
      return row.start!=null&&row.duration_seconds>0?Math.max(0,Math.min(100,Math.round((Date.now()/1000-row.start)/row.duration_seconds*100))):null;
    }
    const position=this.playbackSeconds(row);
    return this.kindOf(row)!=='planned'&&position!=null&&row.duration_seconds>0?Math.max(0,Math.min(100,Math.round(position/row.duration_seconds*100))):null;
  }
  applyProgress(){
    if(!this.series)for(const row of this.rows)row.resume_percent=this.percent(row);
  }
  timeLabel(seconds) {
    if(seconds==null||!Number.isFinite(seconds))return '–';
    seconds=Math.max(0,Math.floor(seconds));
    return Math.floor(seconds/3600)+':'+String(Math.floor(seconds%3600/60)).padStart(2,'0')+':'+String(seconds%60).padStart(2,'0');
  }
  progressCell(cell,row){
    cell.replaceChildren();
    const p=this.percent(row);
    if(p==null){cell.append(this.element('span','–','muted'));return}
    const line=this.element('div',undefined,'progress-wrap'),bar=this.element('div',undefined,'progress-track'),fill=this.element('div',undefined,'progress-fill');
    fill.style.width=p+'%';bar.append(fill);line.append(bar,this.element('span',p+'%','progress-text'));cell.append(line);
    if(this.kindOf(row)==='live')cell.title='Zeitlicher Fortschritt der laufenden Sendung (EPG)';
    else cell.title=p===0?'Keine gespeicherte Fortsetzungsposition':this.timeLabel(this.playbackSeconds(row))+' / '+this.timeLabel(row.duration_seconds)+' (zuletzt gespeicherte Position)';
  }
  updateProgressCells(){
    this.applyProgress();
    for(const cell of this.shadowRoot.querySelectorAll?.('[data-progress-id]')||[]){
      const row=this.rows.find(r=>this.rowKey(r)===cell.getAttribute('data-progress-id'));
      if(row)this.progressCell(cell,row);
    }
  }
  async fetchProgress(rows,all=false){
    if(this.live||this.series||this.progressLoading||!this._hass||!this.isConnected)return;
    const now=Date.now();
    const ids=[...new Set(rows.filter(r=>['active','archive'].includes(this.kindOf(r))&&[0,2,3].includes(r.state)).map(r=>r.id))]
      .filter(id=>!this.progressCache.has(id)||now-this.progressCache.get(id).at>300000);
    if(!ids.length)return;
    this.progressLoading=true;
    try{
      for(let start=0;start<ids.length;start+=50){
        if(!this.isConnected)break;
        const batch=ids.slice(start,start+50);
        let positions={};
        try{positions=(await this.media('resume',{ids:batch})).positions||{}}catch(e){if(all){this.message='Wiedergabepositionen konnten nicht vollständig geladen werden: '+(e.message||e);this.error=true}}
        for(const id of batch)this.progressCache.set(id,{position:Number.isFinite(positions[id])&&positions[id]>=0?positions[id]:null,at:Date.now()});
        this.updateProgressCells();
      }
    }finally{
      this.progressLoading=false;
      if(!all&&!this.busy&&this.isConnected){
        const current=this.filtered().slice(this.page*50,(this.page+1)*50);
        if(current.some(r=>['active','archive'].includes(this.kindOf(r))&&[0,2,3].includes(r.state)&&!this.progressCache.has(r.id)))this.fetchProgress(current);
      }
    }
  }
  async sortBy(key){
    if(this.busy||this.infoOpen)return;
    if(key==='resume_percent'&&!this.live){
      this.busy=true;this.render();
      // Wait for an existing visible-page fetch before sorting the whole archive.
      while(this.progressLoading&&this.isConnected)await new Promise(resolve=>setTimeout(resolve,100));
      await this.fetchProgress(this.rows,true);
      this.busy=false;
    }
    this.direction=this.sortKey===key?-this.direction:1;this.sortKey=key;this.page=0;this.render();
  }
  serverLine(){
    const s=this.serverInfo;
    if(!s)return 'Serverinformationen nicht verfügbar';
    const gib=v=>v==null?'–':v.toLocaleString('de-DE',{maximumFractionDigits:2})+' GiB';
    return 'TV Mosaic '+(s.version??'–')+' · Frei: '+gib(s.free_gib)+' · Belegt: '+gib(s.used_gib)+' · Gesamt: '+gib(s.total_gib)+' · Tuner: '+(s.tuners_in_use??'–')+'/'+(s.tuners_configured??'–')+' belegt ('+(s.tuners_detected??'–')+' erkannt)';
  }
  serverHeader(){
    const header=this.element('div',undefined,'server-info');
    header.append(this.element('span',this.serverLine(),'server-summary'));
    const s=this.serverInfo;
    if(!s||!Number.isFinite(s.total_gib)||s.total_gib<=0||!Number.isFinite(s.used_gib)||s.used_gib<0||s.used_gib>s.total_gib||!Number.isFinite(s.free_gib)||s.free_gib<0||s.free_gib>s.total_gib)return header;
    const percent=100*s.used_gib/s.total_gib;
    // The storage sensor reports GiB; the requested 100 GB threshold is decimal.
    const safe=percent<=80||s.free_gib*1073741824>100000000000;
    const value=percent.toLocaleString('de-DE',{minimumFractionDigits:1,maximumFractionDigits:1});
    const mini=this.element('div',undefined,'storage-mini '+(safe?'storage-ok':'storage-warning'));
    mini.title='Speicherbelegung: '+value+' %. Blau bis 80 % belegt oder über 100 GB frei, andernfalls rot.';
    const meter=this.element('div',undefined,'storage-track');
    meter.setAttribute('role','progressbar');meter.setAttribute('aria-label','Aufnahmespeicher belegt');meter.setAttribute('aria-valuemin','0');meter.setAttribute('aria-valuemax','100');meter.setAttribute('aria-valuenow',String(Math.round(percent*10)/10));
    const fill=this.element('div',undefined,'storage-fill');fill.style.width=percent+'%';meter.append(fill);
    mini.append(meter,this.element('span',value+' % belegt','storage-percent'));
    header.append(mini);return header;
  }
  seriesStatus(value){return value===true?'Aktiv':value===false?'Inaktiv':'Unbekannt'}
  seriesType(value){return ({epg:'EPG-Serie',manual:'Zeitserie',pattern:'Suchregel'}[value]||'–')}
  seriesFallbackTitle(row){
    return row.rule_type==='pattern'?(this.seriesGenres(row.genre_mask)||'Suchregel ohne Titel'):row.rule_type==='manual'?'Zeitserie ohne Titel':'EPG-Serie ohne Titel';
  }
  seriesGenres(mask){
    if(!Number.isInteger(mask)||mask<0)return null;
    if(mask===0)return 'Alle Genres';
    const labels=['Nachrichten','Kinder','Film','Sport','Dokumentation','Action','Komödie','Drama','Bildung','Horror','Musik','Reality','Romantik','Science-Fiction','Serie','Soap','Spezial','Thriller','Erotik'];
    const names=labels.filter((_,i)=>mask&(1<<i));
    if(mask>=2**labels.length)names.push('Weitere Genres');
    return names.join(', ')||null;
  }
  seriesDays(mask,kind){
    if(!Number.isInteger(mask)||mask<0||mask>255)return '–';
    if(mask===0&&kind!=='manual'||[127,255].includes(mask))return 'Alle';
    if(mask===0)return '–';
    return [['Mo',2],['Di',4],['Mi',8],['Do',16],['Fr',32],['Sa',64],['So',1]].filter(([,bit])=>mask&bit).map(([label])=>label).join(', ')||'–';
  }
  seriesClock(seconds){
    if(!Number.isInteger(seconds)||seconds<0||seconds>86400)return '–';
    return String(Math.floor(seconds/3600)).padStart(2,'0')+':'+String(Math.floor(seconds%3600/60)).padStart(2,'0');
  }
  seriesWindow(row){
    if(row.rule_type==='manual')return row.manual_start==null?'–':this.date(row.manual_start,true)+(row.manual_duration==null?'':' · '+Math.round(row.manual_duration/60)+' min');
    const after=row.start_after,before=row.start_before;
    if(after===-1&&before===-1)return 'Ganztags';
    const parts=[];
    if(after!==-1)parts.push('ab '+this.seriesClock(after));
    if(before!==-1)parts.push('bis '+this.seriesClock(before));
    return after==null&&before==null?'–':parts.join(' · ')||'–';
  }
  seriesMargin(v,source){
    return v==null?'–':Math.round(v/60)+' min'+(source==='default'?' (Std.)':'');
  }
  seriesKeep(v){return v===0?'Alle':v==null?'–':String(v)}
  seriesPriority(v){return ({'-1':'Niedrig','0':'Normal','1':'Hoch'}[v]||'–')}
  showSeriesInfo(row){
    if(this.infoOpen||this.busy)return;
    this.infoOpen=true;
    const dialog=this.element('dialog',undefined,'info-dialog');
    dialog.setAttribute('aria-label','Serienaufnahme: '+row.title);
    const heading=this.element('div',undefined,'info-heading'),close=this.button('×',()=>dialog.close());
    close.className='info-close';close.setAttribute('aria-label','Info schließen');close.title='Schließen';
    heading.append(this.element('h3',row.title),close);dialog.append(heading);
    const facts=this.element('dl',undefined,'info-facts');
    const fields=[
      ['Status',this.seriesStatus(row.active)],['Regeltyp',this.seriesType(row.rule_type)],['Sender',row.channel||'–'],
      ['Nur neue Sendungen',row.new_only==null?'–':row.new_only?'Ja':'Nein'],
      ['Tage',this.seriesDays(row.day_mask,row.rule_type)],['Zeitfenster',row.window_label],
      ['Genre-Suchfilter',row.rule_type==='pattern'?this.seriesGenres(row.genre_mask):null],
      ['Vorlauf',this.seriesMargin(row.pre_roll_seconds,row.pre_roll_source)],['Nachlauf',this.seriesMargin(row.post_roll_seconds,row.post_roll_source)],
      ['Aufbewahrung (Anzahl)',this.seriesKeep(row.recordings_to_keep)],['Priorität',this.seriesPriority(row.priority)],
      ['Nächste Aufnahme',this.date(row.next_start)],['Geplante Aufnahmen (4 Wochen)',row.upcoming_count??'Unbekannt'],
      ['Davon mit gemeldetem Konflikt',row.conflict_count??'Unbekannt'],
    ];
    for(const [label,value] of fields)if(value!=null)facts.append(this.element('dt',label),this.element('dd',String(value)));
    dialog.append(facts,this.element('h4','Aufnahmetermine – nächste 4 Wochen'));
    if(row.upcoming_count==null)dialog.append(this.element('p','Aufnahmetermine konnten nicht vollständig ermittelt werden.','muted'));
    else if(!row.upcoming_count)dialog.append(this.element('p','Derzeit keine vom Server gemeldeten Termine.','muted'));
    else{
      const list=this.element('ul',undefined,'preview');
      for(const timer of row.upcoming||[]){
        const text=this.date(timer.start)+' · '+(timer.channel||row.channel||'–')+' · '+(timer.title||row.title)+(timer.episode_title?' – '+timer.episode_title:'')+(timer.conflict?' · Konflikt':'');
        list.append(this.element('li',text,timer.conflict?'error':undefined));
      }
      dialog.append(list);
      if(row.upcoming_count>(row.upcoming||[]).length)dialog.append(this.element('p','Die ersten '+(row.upcoming||[]).length+' von '+row.upcoming_count+' Terminen werden angezeigt.','muted'));
    }
    dialog.append(this.button('Schließen',()=>dialog.close()));
    this.shadowRoot.append(dialog);
    dialog.addEventListener('close',()=>{this.infoOpen=false;dialog.remove()},{once:true});
    dialog.showModal();close.focus();
  }
  columns() {
    const minutes = value => value == null ? '–' : Math.round(value/60);
    if(this.series)return [
      ['title','Serie / Suchbegriff'],['channel','Sender'],['active','Status',v=>this.seriesStatus(v)],
      ['next_start','Nächste Aufnahme',v=>this.date(v)],['upcoming_count','Geplant (4 Wo.)'],
      ['new_only','Nur neue',v=>v==null?'–':v?'Ja':'Nein'],
      ['day_mask','Tage',(v,row)=>this.seriesDays(v,row.rule_type)],['window_label','Zeitfenster'],
      ['pre_roll_seconds','Vorlauf',(v,row)=>this.seriesMargin(v,row.pre_roll_source)],
      ['post_roll_seconds','Nachlauf',(v,row)=>this.seriesMargin(v,row.post_roll_source)],
      ['recordings_to_keep','Behalten',v=>this.seriesKeep(v)],['priority','Priorität',v=>this.seriesPriority(v)],
      ['rule_type','Art',v=>this.seriesType(v)]
    ];
    if(this.live) return [
      ['channel_number','Nr.'],['channel','Sender'],['title','Aktuelle Sendung'],
      ['start','Beginn',v=>this.date(v,true)],['end','Ende',v=>this.date(v,true)],
      ['resume_percent','Fortschritt'],['next_title','Danach'],['next_start','Ab',v=>this.date(v,true)]
    ];
    if(this.unified) return [
      ['kind','Status'], ['start','Datum / Beginn',v=>this.date(v)],
      ['channel','Sender'], ['title','Titel'], ['episode_title','Episodentitel'],
      ['production_year','Jahr'], ['season','Staffel'], ['episode','Folge'],
      ['duration_seconds','Länge (min)',minutes],
      ['post_roll_seconds','Nachlauf (min)',minutes], ['resume_percent',this.visibleKinds.has('live')?'Fortschritt':'Gesehen'], ['genre','Genre'],
      ...(this.visibleKinds.has('live')?[['next_title','Danach'],['next_start','Ab',v=>this.date(v,true)]]:[])
    ];
    if(this.active) return [
      ['start','Aufnahmebeginn',v=>this.date(v)], ['channel','Sender'], ['title','Titel'],
      ['episode_title','Episodentitel'], ['production_year','Jahr'],
      ['duration_seconds','Länge (min)',minutes],['resume_percent','Gesehen']
    ];
    return [
      ['start', this.archive ? 'Aufnahmedatum' : 'Datum / Beginn', v=>this.date(v)],
      ['channel','Sender'], ['title','Titel'], ['episode_title','Episodentitel'],
      ['production_year','Jahr'], ['season','Staffel'], ['episode','Folge'],
      ...(!this.archive ? [['end','Sendungsende',v=>this.date(v,true)]] : []),
      ['duration_seconds','Länge (min)',minutes],
      ...(!this.archive ? [['pre_roll_seconds','Vorlauf (min)',minutes],['post_roll_seconds','Nachlauf (min)',minutes]] : []),
      ['genre','Genre'],
      ...(this.archive ? [
        ['resume_percent','Gesehen'],
        ['size','GiB',v=>v==null?'–':(v/1073741824).toLocaleString('de-DE',{maximumFractionDigits:2})],
        ['state','Status',v=>({0:'Läuft',1:'Fehler',2:'Abgebrochen',3:'Fertig'}[v]||'Unbekannt')]
      ] : [])
    ];
  }
  filtered() {
    const q=this.query.toLocaleLowerCase('de-DE');
    return this.rows.filter(r=>!this.unified||this.visibleKinds.has(this.kindOf(r))).filter(r=>!q || [r.title,r.channel,r.episode_title,r.production_year,r.season,r.episode,r.genre,r.next_title,r.channel_number,this.status(r),this.date(r.start),...(this.series?[this.seriesType(r.rule_type),this.seriesDays(r.day_mask,r.rule_type),r.window_label,this.date(r.next_start),this.seriesGenres(r.genre_mask)]:[])].some(v=>String(v??'').toLocaleLowerCase('de-DE').includes(q)))
      .sort((a,b)=>{
        if(this.sortKey==='kind'){
          const rank={active:0,planned:1,archive:2,live:3};
          const group=this.direction*(rank[a.kind]-rank[b.kind]);
          if(group)return group;
          if(a.kind==='live')return (a.channel_number??Infinity)-(b.channel_number??Infinity)||String(a.channel).localeCompare(String(b.channel),'de');
          return a.kind==='planned'?a.start-b.start:b.start-a.start;
        }
        const x=a[this.sortKey], y=b[this.sortKey];
        if (x==null && y==null) return 0;
        if (x==null) return 1; if (y==null) return -1;
        return this.direction*(typeof x==='number' && typeof y==='number' ? x-y : String(x).localeCompare(String(y),'de',{numeric:true,sensitivity:'base'}));
      });
  }
  isSelectable(row) {
    const kind=this.kindOf(row);
    return kind==='archive' ? row.can_delete === true :
      kind==='planned' && row.can_cancel === true && (row.recording_start ?? row.start) > Date.now()/1000;
  }
  showInfo(row) {
    if(this.infoOpen || this.busy) return;
    this.infoOpen=true;
    const dialog=this.element('dialog',undefined,'info-dialog');
    dialog.setAttribute('aria-label','Sendungsinformationen: '+row.title);
    const heading=this.element('div',undefined,'info-heading');
    const topClose=this.button('×',()=>dialog.close());
    topClose.className='info-close';topClose.setAttribute('aria-label','Info schließen');topClose.title='Schließen';
    heading.append(this.element('h3',row.title),topClose);dialog.append(heading);
    if(row.episode_title) dialog.append(this.element('div',row.episode_title,'episode-title'));
    const facts=this.element('dl',undefined,'info-facts');
    const duration=row.duration_seconds;
    const details=row.details||{};
    const length=duration==null?null:Math.floor(duration/3600)+':'+String(Math.floor(duration%3600/60)).padStart(2,'0')+':'+String(duration%60).padStart(2,'0');
    const fields=[
      ['Status',this.status(row)],['Sender',row.channel],
      ['Datum / Beginn',this.date(row.start)],['Länge',length],
      ['Sendungsende',row.end==null?null:this.date(row.end,true)],
      ['Nachlauf',row.post_roll_seconds==null?null:Math.round(row.post_roll_seconds/60)+' min'],
      ['Genre',row.genre],['Produktionsjahr',row.production_year],
      ['Produktionsland',details.production_country],['Altersfreigabe',details.age_rating],
      ['Staffel',row.season],['Folge',row.episode],
      ['Gespeicherte Position',this.playbackSeconds(row)==null?null:this.timeLabel(this.playbackSeconds(row))],
      ['Danach',this.kindOf(row)==='live'&&row.next_title?(row.next_start==null?'':this.date(row.next_start,true)+' · ')+row.next_title:null],
      ['Dateigröße',row.size==null?null:(row.size/1073741824).toLocaleString('de-DE',{maximumFractionDigits:2})+' GiB']
    ];
    for(const [label,value] of fields){
      if(value!=null && value!=='')facts.append(this.element('dt',label),this.element('dd',String(value)));
    }
    const thumbnail=this.element('div',undefined,'thumbnail-slot');
    let thumbToken=null;
    if(['active','archive'].includes(this.kindOf(row))&&row.has_thumbnail&&this._hass){
      dialog.append(thumbnail);
      this.media('open',{kind:'thumbnail',mode:'native',ids:[row.id]}).then(reply=>{
        thumbToken=reply.session;if(!this.infoOpen||!dialog.isConnected){this.media('close',{session:thumbToken}).catch(()=>{});return}
        const img=this.element('img',undefined,'programme-image');img.alt='Vorschaubild';img.src=reply.path;img.addEventListener('error',()=>img.remove());thumbnail.append(img);
      }).catch(()=>{});
    }
    dialog.append(facts,this.element('div',details.description||'Keine EPG-Beschreibung verfügbar.','info-description'));
    const close=this.button('Schließen',()=>dialog.close());
    dialog.append(close);this.shadowRoot.append(dialog);
    dialog.addEventListener('close',()=>{this.infoOpen=false;dialog.remove();if(thumbToken)this.media('close',{session:thumbToken}).catch(()=>{})},{once:true});
    dialog.showModal();topClose.focus();
  }
  async releasePlayback(){
    const session=this.playSession;
    this.playSession=null;
    if(this.playTimer!=null){clearInterval(this.playTimer);this.playTimer=null;}
    if(this.playPositionTimer!=null){clearInterval(this.playPositionTimer);this.playPositionTimer=null;}
    if(session&&this._hass){
      try{await this.media('close',{session});}
      catch(e){this.message='Wiedergabestopp nicht bestätigt; Server räumt inaktive Sitzungen automatisch auf.';this.error=true;}
    }
  }
  async hlsComponent(){
    if(customElements.get('ha-hls-player'))return true;
    try{
      // Import HA's built-in card dependency without attaching a camera or requesting a stream.
      const helpers=await window.loadCardHelpers?.();
      helpers?.createCardElement({type:'picture-entity',entity:'sensor.tvmosaic_unused',image:'/local/unused'});
      await Promise.race([customElements.whenDefined('ha-hls-player'),new Promise(resolve=>setTimeout(resolve,4000))]);
    }catch(e){}
    return !!customElements.get('ha-hls-player');
  }
  showPlayback(row){
    if(this.infoOpen||this.busy||this.kindOf(row)==='planned'||row.locked)return;
    const isLive=this.kindOf(row)==='live';
    this.infoOpen=true;
    const dialog=this.element('dialog',undefined,'player-dialog');this.playerDialog=dialog;
    dialog.setAttribute('aria-label','Wiedergabe: '+row.title);
    const heading=this.element('div',undefined,'info-heading');
    const close=this.button('×',()=>dialog.close());
    close.className='info-close';close.setAttribute('aria-label',isLive?'Live-Wiedergabe beenden':'Wiedergabe schließen');close.title='Schließen';
    const title=this.element('div');title.append(this.element('h3',row.title),this.element('div',row.channel,'muted'));
    heading.append(title,close);dialog.append(heading);
    const advanced=this.element('details',undefined,'play-advanced');advanced.open=false;
    advanced.append(this.element('summary','Weitere Optionen'));
    const controls=this.element('div',undefined,'play-controls');
    const quality=this.element('select');quality.setAttribute('aria-label','Transcoding-Auflösung');
    for(const value of [480,720,1080]){const opt=this.element('option',value+'p');opt.value=String(value);quality.append(opt)}
    quality.value='720';
    let closed=false, pending=false, mediaElement=null, playback=null, tick=null, seekDone=false;
    const saved=this.playbackSeconds(row);
    const resume=this.element('input');resume.type='checkbox';resume.checked=!isLive&&saved>0;resume.disabled=isLive||!(saved>0);
    const resumeLabel=this.element('label');resumeLabel.append(resume,this.element('span','In-App fortsetzen bei '+this.timeLabel(saved)));if(isLive||!(saved>0))resumeLabel.hidden=true;
    const notice=this.element('div',undefined,'muted');
    const state=this.element('div',undefined,'player-status');
    const mediaBox=this.element('div',undefined,'media-box');
    const linkBox=this.element('div',undefined,'toolbar');
    const pos=this.element('div',undefined,'muted');
    const positionRow=this.element('div',undefined,'player-position');positionRow.append(pos);
    const actions=this.element('div',undefined,'play-actions');
    const target=this.element('select');target.setAttribute('aria-label','Native Wiedergabe');
    const player=this.config.player_entity;
    for(const [value,label] of [['link','Direktlink (VLC / Kodi)'],['browser','Original im Browser versuchen'],...(player&&this._hass?.states?.[player]?[['player','An Kodi / Player senden']]:[])]){
      const option=this.element('option',label);option.value=value;target.append(option)
    }
    target.value='link';
    const qualityLabel=this.element('label');qualityLabel.append(this.element('span','In-App-Auflösung'),quality);
    const targetLabel=this.element('label');targetLabel.append(this.element('span','Nativ / LAN'),target);
    controls.append(qualityLabel,targetLabel);advanced.append(controls,notice,linkBox);
    const startPlayback=async(mode)=>{
      if(pending||playback||closed)return;
      const destination=mode==='transcoded'?'browser':target.value;
      pending=true;native.disabled=true;transcoded.disabled=true;quality.disabled=true;target.disabled=true;state.textContent='Stream wird angefordert …';
      try{
        const result=await this.media('open',{kind:isLive?'live':'recording',mode,ids:[row.id],height:Number(quality.value)});
        if(closed||!dialog.isConnected){await this.media('close',{session:result.session}).catch(()=>{});return}
        playback=result;this.playSession=result.session;
        actions.hidden=true; resumeLabel.hidden=true; controls.hidden=true; advanced.hidden=false;
        state.textContent='';
        const relay=new URL(result.path,window.location.origin).href;
        const direct=this.element('a','Direktlink öffnen','direct-link');direct.href=result.url;direct.target='_blank';direct.rel='noopener noreferrer';
        linkBox.append(direct,this.button('Link kopieren',async()=>{
          try{await navigator.clipboard.writeText(result.url);state.textContent='Direktlink kopiert.'}
          catch(e){state.textContent='Kopieren nicht möglich. Direktlink per Rechtsklick kopieren.'}
        }));
        if(destination==='player'&&player){
          try{await this._hass.callService('media_player','play_media',{entity_id:player,media_content_id:result.url,media_content_type:'video'});state.textContent='Wiedergabe an den ausgewählten Player gesendet.'+(isLive?' Dialog während des Live-Streams offen lassen.':'')}
          catch(e){state.textContent='Player-Anfrage fehlgeschlagen: '+(e.message||e)}
        }else if(destination==='browser'){
          if(mode==='transcoded'&&await this.hlsComponent()){
            if(closed||!dialog.isConnected)return;
            mediaElement=this.element('ha-hls-player');mediaElement.url=relay;mediaElement.controls=true;mediaElement.playsInline=true;mediaElement.autoPlay=true;mediaElement.aspectRatio=16/9;
          }else{
            if(closed||!dialog.isConnected)return;
            mediaElement=this.element('video');mediaElement.src=relay;mediaElement.controls=true;mediaElement.playsInline=true;mediaElement.autoplay=true;
            mediaElement.addEventListener('error',()=>{state.textContent='Wiedergabe nicht unterstützt. Direktlink oder Kodi/VLC verwenden.';advanced.open=true});
          }
          mediaBox.append(mediaElement);
        }else{
          advanced.open=true;state.textContent='Originalstream: Link für VLC / Kodi bereit.'+(isLive?' Dialog während der Live-Wiedergabe offen lassen.':'');
        }
        if(closed||!dialog.isConnected)return;
        const video=()=>mediaElement?.videoElement||mediaElement?.shadowRoot?.querySelector('video')||(mediaElement?.tagName==='VIDEO'?mediaElement:null);
        const update=()=>{
          const v=video();
          if(v&&!seekDone&&v.readyState>0&&resume.checked&&!isLive&&saved>0){
            try{if(v.seekable?.length&&v.seekable.end(v.seekable.length-1)>=saved){v.currentTime=saved;seekDone=true}}catch(e){}
          }
          if(v&&Number.isFinite(v.currentTime)){
            pos.textContent='Abspielposition: '+this.timeLabel(v.currentTime)+(Number.isFinite(v.duration)?' / '+this.timeLabel(v.duration):'');
            if(save)save.disabled=!(v.currentTime>=1);
          }else if(player){
            const entity=this._hass?.states?.[player], a=entity?.attributes;
            if(a&&(a.media_content_id===result.url||a.media_content_id===relay)&&Number.isFinite(a.media_position)){
              const elapsed=entity.state==='playing'?Math.max(0,(Date.now()-Date.parse(a.media_position_updated_at))/1000):0;
              const value=a.media_position+(Number.isFinite(elapsed)?elapsed:0);
              pos.textContent='Player-Position: '+this.timeLabel(Number.isFinite(a.media_duration)?Math.min(value,a.media_duration):value);
            }
          }
        };
        let save=null;
        if(destination==='browser'&&!isLive&&[2,3].includes(row.state)){
          save=this.button('Position speichern',async()=>{
            const v=video();if(!v||!Number.isFinite(v.currentTime)||v.currentTime<1)return;
            try{const response=await this.media('save',{session:result.session,position:Math.floor(v.currentTime)});this.progressCache.set(row.id,{position:response.position,at:Date.now()});this.updateProgressCells();state.textContent='Wiedergabeposition auf TV Mosaic gespeichert.'}
            catch(e){state.textContent='Position nicht gespeichert: '+(e.message||e)}
          },true);
          save.className='position-save';positionRow.append(save);
        }
        tick=setInterval(update,1000);this.playPositionTimer=tick;
        this.playTimer=setInterval(()=>{this.media('keepalive',{session:result.session}).catch(()=>{state.textContent='Stream-Sitzung nicht mehr erreichbar.'})},30000);
        update();
      }catch(e){
        state.textContent='Wiedergabe konnte nicht gestartet werden: '+(e.message||e);
        if(playback){await this.releasePlayback();playback=null;mediaBox.replaceChildren();linkBox.replaceChildren()}
        actions.hidden=false;controls.hidden=false;native.disabled=false;transcoded.disabled=false;quality.disabled=false;target.disabled=false;resumeLabel.hidden=isLive||!(saved>0);advanced.open=true;
      }
      finally{pending=false}
    };
    const native=this.button('▶ Nativ / LAN',()=>startPlayback('native'));
    native.className='play-primary play-native';
    const transcoded=this.button('▶ Transcodiert / In App',()=>startPlayback('transcoded'));
    transcoded.className='play-primary';
    const nativeChoice=this.element('div',undefined,'play-choice');
    const nativeHint=this.element('div','Originalqualität · VLC / Kodi','muted');
    nativeChoice.append(native,nativeHint);
    target.addEventListener('change',()=>{
      nativeHint.textContent=target.value==='browser'?'Originalqualität · Browser-Test':target.value==='player'?'Originalqualität · Kodi / Player':'Originalqualität · VLC / Kodi';
    });
    const appChoice=this.element('div',undefined,'play-choice');
    appChoice.append(transcoded,this.element('div','Direkt in Home Assistant','muted'));
    actions.append(nativeChoice,appChoice);
    dialog.append(actions,resumeLabel,state,mediaBox,positionRow,advanced);
    this.shadowRoot.append(dialog);
    dialog.addEventListener('close',()=>{
      closed=true;this.playerDialog=null;if(tick!=null)clearInterval(tick);this.playPositionTimer=null;dialog.remove();this.infoOpen=false;
      this.releasePlayback().then(()=>{if(this.error)this.render()});
    },{once:true});
    dialog.showModal();transcoded.focus();
    if(this._hass)this.media('capabilities').then(reply=>{
      const caps=reply.caps||{}, protocol=isLive?caps.protocols:caps.pb_protocols;
      if(!closed&&!pending&&!playback&&Number.isInteger(protocol)&&!(protocol&16)){
        notice.textContent='Der Server meldet kein HLS. In-App-Wiedergabe kann fehlschlagen; Nativ / LAN verwenden.';advanced.open=true;
      }
    }).catch(()=>{});
  }
  rowButton(label, callback, disabled=false, danger=false) {
    const b=this.button(label,callback,disabled,danger);
    b.className=danger?'row-action danger':'row-info';
    return b;
  }
  async ask(title, rows, label, finalSlot = null) {
    const dialog=this.element('dialog'); const heading=this.element('h3',title);
    const list=this.element('ul',undefined,'preview');
    rows.forEach(r=>list.append(this.element('li',this.date(r.start)+' · '+r.channel+' · '+r.title+(r.episode_title?' – '+r.episode_title:''))));
    dialog.append(heading,list);
    const isFinal=finalSlot!==null;
    if(isFinal && finalSlot!==0 && finalSlot!==2) throw new Error('Ungültige Bestätigungsposition');
    // Identical three-column button grid in both steps. The first affirmative
    // button is always in the middle; the final one must be left or right.
    dialog.append(this.element('p',isFinal?
      'Experimentelle Software: Diese Aktion kann nicht rückgängig gemacht werden. Nur auf eigenes Risiko verwenden.':
      'Bitte die ausgewählten Termine oder Aufnahmen prüfen.','notice'));
    const actions=this.element('div',undefined,'confirm-actions');
    const activeSlot=isFinal?finalSlot:1;
    let safeButton;
    for(let slot=0;slot<3;slot++){
      let button;
      if(slot===activeSlot){
        button=this.button(label,()=>dialog.close('ok'),false,isFinal);
      } else {
        button=this.button(safeButton?'Zurück':'Abbrechen',()=>dialog.close('cancel'));
        if(!safeButton) safeButton=button;
      }
      actions.append(button);
    }
    dialog.append(actions); this.shadowRoot.append(dialog);
    return new Promise(resolve=>{
      dialog.addEventListener('close',()=>{const result=dialog.returnValue==='ok'?activeSlot:null;dialog.remove();resolve(result)},{once:true});
      dialog.showModal(); safeButton.focus();
    });
  }
  async perform(operation, ids) {
    if (this.busy || !ids.length || ids.length>100) return;
    this.busy=true; this.message=''; this.error=false; this.render();
    const verb={cancel:'Aufnahmetermine stornieren',delete:'Aufnahmen unwiderruflich löschen',stop:'Laufende Aufnahme abbrechen'}[operation];
    let completed=false;
    try {
      const prepared=await this.call('prepare',operation,{ids});
      if ((await this.ask('Bestätigung 1 von 2: '+verb,prepared.rows,'Weiter'))!==1) return;
      const confirmed=await this.call('confirm',operation,{token:prepared.token});
      const label={delete:'Löschen',stop:'Stoppen',cancel:'Stornieren'}[operation];
      if (confirmed.confirmation_slot!==0 && confirmed.confirmation_slot!==2) throw new Error('Bestätigungsposition fehlt; bitte Dashboard-Ressource und Integration aktualisieren.');
      const slot=await this.ask('Bestätigung 2 von 2: '+verb,prepared.rows,label,confirmed.confirmation_slot);
      if (slot===null) return;
      const reply=await this.call('execute',operation,{token:confirmed.token,confirmation_slot:slot});
      const succeeded=reply.results.filter(r=>r.ok), failed=reply.results.filter(r=>!r.ok);
      for(const row of succeeded) this.selected.delete(this.unified?({cancel:'planned',delete:'archive',stop:'active'}[operation]+':'+row.id):row.id);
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
      .kind-filters{display:flex;flex-wrap:wrap;gap:4px;align-items:center;margin:6px 0}
      button.kind-filter{font-size:.88rem;font-weight:600;line-height:1.2;padding:4px 10px;border-radius:999px;border:1px solid currentColor;white-space:nowrap}
      button.kind-filter.kind-active{color:var(--tvmosaic-active-color,var(--success-color,#237a32))}
      button.kind-filter.kind-planned{color:var(--tvmosaic-planned-color,var(--info-color,#1565c0))}
      button.kind-filter.kind-archive{color:var(--primary-text-color,#111)}
      button.kind-filter.kind-live{color:var(--tvmosaic-live-color,#e67e00)}
      button.kind-filter[aria-pressed="true"]{background:color-mix(in srgb,currentColor 13%,var(--card-background-color,#fff))}
      button.kind-filter[aria-pressed="false"]{color:var(--secondary-text-color,#777);background:transparent;border-color:var(--divider-color,#999);font-weight:400}
      button.kind-filter:focus-visible{outline:2px solid currentColor;outline-offset:2px}
      button{cursor:pointer} button:disabled{opacity:.45;cursor:default}
      .danger{color:var(--error-color,#b3261e);border-color:var(--error-color,#b3261e)}
      .server-info{display:flex;align-items:center;flex-wrap:wrap;gap:4px 10px;font-size:.72rem;color:var(--secondary-text-color);line-height:1.2;margin:-7px 0 8px}
      .storage-mini{display:inline-flex;align-items:center;gap:5px;white-space:nowrap;font-weight:600}
      .storage-ok{color:var(--tvmosaic-storage-ok-color,var(--info-color,#1565c0))}
      .storage-warning{color:var(--tvmosaic-storage-warning-color,var(--error-color,#b3261e))}
      .storage-track{width:86px;height:7px;background:var(--divider-color,#d6d6d6);border-radius:4px;overflow:hidden}
      .storage-fill{height:100%;background:currentColor;border-radius:4px}
      .storage-percent{font-variant-numeric:tabular-nums}
      .progress-wrap{display:flex;align-items:center;gap:4px;white-space:nowrap;min-width:70px}
      .progress-track{height:5px;width:42px;background:var(--divider-color,#ddd);border-radius:3px;overflow:hidden}
      .progress-fill{height:100%;background:var(--success-color,#237a32);border-radius:3px}
      .progress-text{font-size:.75rem}
      .player-dialog{width:min(94vw,850px);max-width:94vw;max-height:90vh;overflow:auto}
      .player-dialog h3{margin:0 0 3px;font-size:1.2rem}
      .player-dialog .info-heading{margin-bottom:8px}
      .play-primary{background:var(--primary-color,#1565c0);color:var(--text-primary-color,#fff);border:0;font-weight:600;min-width:120px;padding:8px 14px}
      .play-actions{display:flex;flex-wrap:wrap;gap:8px;align-items:stretch}
      .play-choice{display:flex;flex-direction:column;gap:3px;flex:1;min-width:min(100%,180px);text-align:center}
      .play-choice .muted{font-size:.76rem}
      .play-primary.play-native{background:var(--card-background-color,#fff);color:var(--primary-text-color,#111);border:1px solid var(--divider-color,#aaa)}
      .play-actions[hidden],.player-dialog label[hidden]{display:none}
      .play-advanced{margin-top:10px;font-size:.88rem;color:var(--secondary-text-color);border-top:1px solid var(--divider-color,#ddd);padding-top:7px}
      .play-advanced summary{cursor:pointer;font-weight:500;line-height:1.5}
      .player-position{display:flex;align-items:center;gap:8px;flex-wrap:wrap;margin:5px 0}
      button.position-save{font-size:.82rem;padding:3px 7px;border-radius:4px}
      .play-controls{display:flex;flex-wrap:wrap;gap:6px;margin:10px 0}
      .play-controls[hidden]{display:none}
      .play-controls label{margin:0}
      .play-controls select{font:inherit;background:var(--card-background-color,#fff);color:var(--primary-text-color);border:1px solid var(--divider-color);border-radius:6px;padding:4px}
      .player-dialog label{display:flex;gap:6px;align-items:center;margin:8px 0}
      .player-dialog label input{padding:0}
      .player-dialog .player-status{font-size:.84rem;margin:10px 0;overflow-wrap:anywhere}
      .media-box video,.media-box ha-hls-player{width:100%;max-height:58vh;display:block}
      .direct-link{color:var(--primary-color);font-weight:600}
      .programme-image{max-width:100%;max-height:180px;object-fit:contain;display:block;margin:10px auto}
      .scroll{overflow:auto;max-height:70vh} table{width:100%;border-collapse:collapse;font-size:.88rem;line-height:1.15}
      th,td{padding:${this.cellspacing}px 10px;text-align:left;border-bottom:1px solid var(--divider-color,#ddd);vertical-align:middle;line-height:1.15}
      td:last-child{white-space:nowrap}
      td button.row-action,td button.row-info{appearance:none;font-size:inherit;line-height:inherit;height:auto;min-height:0;padding:0;border:0;border-radius:2px;background:none;display:inline;white-space:nowrap;vertical-align:baseline;margin:0 4px 0 0}
      td button.row-action{color:var(--error-color,#b3261e);font-weight:700}
      td button.row-info{color:var(--secondary-text-color,#555);font-weight:600}
      td button.row-action:not(:disabled):hover,td button.row-info:not(:disabled):hover{text-decoration:underline;background:var(--divider-color,#ddd)}
      td button:focus-visible{outline:2px solid currentColor;outline-offset:2px}
      tr.kind-archive{color:var(--primary-text-color,#111)}
      tr.kind-planned{color:var(--tvmosaic-planned-color,var(--info-color,#1565c0))}
      tr.series-enabled{color:var(--tvmosaic-active-color,var(--success-color,#237a32))}
      tr.series-disabled{color:var(--secondary-text-color,#777)}
      tr.kind-live{color:var(--tvmosaic-live-color,#e67e00);font-weight:500}
      tr.kind-live .progress-fill{background:var(--tvmosaic-live-color,#e67e00)}
      tr.kind-active{color:var(--tvmosaic-active-color,var(--success-color,#237a32));font-weight:500}
      td input[type=checkbox],th input[type=checkbox]{width:13px;height:13px;min-width:0;min-height:0;padding:0;margin:0;box-sizing:border-box;vertical-align:middle}
      th{position:sticky;top:0;background:var(--secondary-background-color,#eee);white-space:nowrap;z-index:1}
      th button{border:0;background:none;padding:0;white-space:nowrap;font-weight:600;line-height:1.15;min-height:0;height:auto;margin:0}
      tbody tr:nth-child(even){background:var(--secondary-background-color,#f6f6f6)}
      tbody tr:hover{background:var(--table-row-alternative-background-color,var(--secondary-background-color,#eee))}
      .count,.muted{color:var(--secondary-text-color);font-size:.88rem}.message{white-space:pre-wrap;padding:10px;border-radius:8px;background:var(--secondary-background-color)}
      .error{color:var(--error-color,#b3261e)} .notice{font-size:.86rem;color:var(--secondary-text-color);border-inline-start:3px solid var(--warning-color,#e6a23c);padding:7px 10px;margin:6px 0 12px}.preview{max-height:40vh;overflow:auto;padding-left:22px}
      dialog{border:1px solid var(--divider-color,#aaa);border-radius:12px;padding:20px;width:min(90vw,540px);max-width:90vw;box-sizing:border-box;color:var(--primary-text-color);background:var(--card-background-color,#fff)}
      .confirm-actions{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:8px;margin-top:12px}.confirm-actions button{min-width:0;padding:10px 4px;overflow-wrap:anywhere}
      .info-dialog{width:75vw;max-width:75vw;max-height:85vh;overflow:auto}
      .info-heading{display:flex;justify-content:space-between;align-items:flex-start;gap:12px;position:sticky;top:0;z-index:2;background:var(--card-background-color,#fff);padding:4px 0 8px;margin-bottom:4px}
      .info-dialog h3{margin:0;font-size:1.2rem;overflow-wrap:anywhere;min-width:0}
      button.info-close{border:0;padding:0;line-height:1;font-size:1.65rem;min-width:32px;min-height:32px;flex-shrink:0;background:transparent;color:var(--primary-text-color);border-radius:50%}
      button.info-close:hover{background:var(--secondary-background-color,#eee)}
      button.info-close:focus-visible{outline:2px solid currentColor;outline-offset:2px}
      .episode-title{font-weight:600;margin-bottom:12px}
      .info-facts{display:grid;grid-template-columns:max-content minmax(0,1fr);gap:4px 16px;margin:12px 0}
      .info-facts dt{color:var(--secondary-text-color)}
      .info-facts dd{margin:0;overflow-wrap:anywhere}
      .info-description{white-space:pre-wrap;overflow-wrap:anywhere;line-height:1.45;margin:16px 0}
      @media(max-width:600px){.info-dialog{width:94vw;max-width:94vw}.info-facts{grid-template-columns: minmax(0,1fr) minmax(0,1.5fr)}}
      dialog::backdrop{background:#0007} input[type=checkbox]{accent-color:var(--primary-color)}
    `;root.append(style);
    const card=this.element('ha-card'); root.append(card);
    card.append(this.element('h2',this.config.title||(this.series?'TV Mosaic – Serienaufnahmen':this.live?'TV Mosaic – Live-TV':this.unified?'TV Mosaic – Aufnahmen & Live-TV':this.active?'TV Mosaic – Laufende Aufnahmen':this.archive?'TV Mosaic – Gespeicherte Aufnahmen':'TV Mosaic – Geplante Aufnahmen (4 Wochen)')));
    card.append(this.serverHeader());
    if(!this.series)card.append(this.element('p','Experimenteller Konzeptnachweis · Keine Garantie für Fehlerfreiheit · Nutzung auf eigenes Risiko. Wichtige Aufnahmen vorher sichern.','notice'));
    if(this.unified){
      const filters=this.element('div',undefined,'kind-filters');
      filters.setAttribute('role','group');filters.setAttribute('aria-label','Aufnahmen und Live-TV ein- oder ausblenden');
      for(const [kind,label] of [['active','Laufend'],['planned','Geplant'],['archive','Gespeichert'],['live','Live-TV']]){
        const enabled=this.visibleKinds.has(kind);
        const count=this.rows.filter(r=>this.kindOf(r)===kind).length;
        const showCount=kind!=='live'||(this.epgAvailable!==null&&!this.liveError);
        const b=this.button((enabled?'✓ ':'')+label+(showCount?' ('+count+')':''),()=>this.toggleKind(kind),this.busy);
        b.className='kind-filter kind-'+kind;b.setAttribute('data-kind',kind);
        b.setAttribute('aria-pressed',String(enabled));b.title=label+(enabled?' ausblenden':' einblenden');
        filters.append(b);
      }
      card.append(filters);
    }
    const toolbar=this.element('div',undefined,'toolbar');
    const results=this.element('div');
    if(!this.active){
      // A regular text input is recognized by HA versions that test input type
      // literally. inputMode preserves the search keyboard on mobile devices.
      const search=this.element('input');search.type='text';search.inputMode='search';
      search.placeholder=this.series?'Suchen nach Serie, Sender, Regel …':'Suchen nach Sender, Titel, Jahr …';search.value=this.query;search.disabled=this.busy;
      search.setAttribute('role','searchbox');search.setAttribute('aria-label',this.series?'Serienregeln durchsuchen':this.unified?'Aufnahmen und Live-TV durchsuchen':'Aufnahmen durchsuchen');
      this.isolateTextInput(search);
      search.addEventListener('input',()=>{this.query=search.value;this.page=0;this.renderResults(results)});
      toolbar.append(search);
    }
    toolbar.append(this.button('Aktualisieren',()=>this.load(),this.busy));
    if(!this.series&&!this.active&&!this.live){
      const selectedCount=this.selected.size;
      if(this.unified){
        for(const [kind,operation,label] of [['planned','cancel','stornieren'],['archive','delete','löschen']]){
          const ids=this.selection(kind);
          toolbar.append(this.button(ids.length+' ausgewählte '+label,()=>this.perform(operation,this.selection(kind)),this.busy||!ids.length||ids.length>100,true));
        }
      } else {
        toolbar.append(this.button(selectedCount+(this.archive?' ausgewählte löschen':' ausgewählte stornieren'),()=>this.perform(this.archive?'delete':'cancel',[...this.selected]),this.busy||!selectedCount||selectedCount>100,true));
      }
      toolbar.append(this.button('Auswahl aufheben',()=>{this.selected.clear();this.render()},this.busy||!selectedCount));
    }
    card.append(toolbar, results);
    this.renderResults(results);
  }
  renderResults(card) {
    // Updating only the results keeps the same focused input and cursor.
    card.replaceChildren();
    if(this.message) card.append(this.element('div',this.message,'message'+(this.error?' error':'')));
    if(this.listError && !this.busy){card.append(this.element('span','Karte v'+TVMOSAIC_CARD_VERSION,'muted'));return;}
    const filtered=this.filtered(), limit=50, pages=Math.max(1,Math.ceil(filtered.length/limit)); this.page=Math.min(this.page,pages-1);
    const visible=filtered.slice(this.page*limit,(this.page+1)*limit);
    if(this.unified&&this.visibleKinds.has('live')&&this.liveError&&!this.busy)card.append(this.element('div',this.liveError,'message error'));
    if((this.live||this.unified&&this.visibleKinds.has('live'))&&this.epgAvailable===false&&!this.busy)card.append(this.element('div','EPG derzeit nicht verfügbar; Sender können dennoch gewählt werden.','muted'));
    if(this.series&&this.timersAvailable===false&&!this.busy)card.append(this.element('div','Aufnahmetermine derzeit nicht verfügbar; Serienregeln werden trotzdem angezeigt.','muted'));
    this.applyProgress();
    const count=this.element('div',this.busy?'TV Mosaic wird abgefragt …':this.series?filtered.length+' von '+this.rows.length+' Serienregeln · '+this.rows.filter(r=>r.active===true).length+' aktiv':this.live?filtered.length+' von '+this.rows.length+' TV-Sendern':this.active?filtered.length+' laufende Aufnahmen · Aktualisierung alle 30 s':filtered.length+' von '+this.rows.length+(this.unified?' Einträgen':' Aufnahmen')+' · '+this.selected.size+' ausgewählt (max. 100 pro Vorgang)','count');card.append(count);
    const scroll=this.element('div',undefined,'scroll'), table=this.element('table'), thead=this.element('thead'), hr=this.element('tr'), body=this.element('tbody');
    if(!this.series&&!this.active&&!this.live){
      const th=this.element('th'), checkbox=this.element('input');checkbox.type='checkbox';checkbox.setAttribute('aria-label','Alle verfügbaren Aufnahmen dieser Seite auswählen');
      const eligible=visible.filter(r=>this.isSelectable(r));checkbox.checked=eligible.length>0&&eligible.every(r=>this.selected.has(this.rowKey(r)));
      checkbox.disabled=this.busy||!eligible.length;checkbox.addEventListener('change',()=>{eligible.forEach(r=>checkbox.checked?this.selected.add(this.rowKey(r)):this.selected.delete(this.rowKey(r)));this.render()});th.append(checkbox);hr.append(th);
    }
    const cols=this.columns();
    for(const [key,label] of cols){const th=this.element('th');th.setAttribute('aria-sort',this.sortKey===key?(this.direction===1?'ascending':'descending'):'none');th.append(this.button(label+(this.sortKey===key?(this.direction===1?' ↑':' ↓'):''),()=>this.sortBy(key),this.busy));hr.append(th)}
    hr.append(this.element('th','Aktion'));thead.append(hr);table.append(thead);
    for(const r of visible){
      const tr=this.element('tr',undefined,this.series?(r.active===true?'series-enabled':r.active===false?'series-disabled':'kind-series'):'kind-'+this.kindOf(r));
      if(!this.series&&!this.active&&!this.live&&this.kindOf(r)==='live'){tr.append(this.element('td'))}
      else if(!this.series&&!this.active&&!this.live){const td=this.element('td'), cb=this.element('input');cb.type='checkbox';cb.checked=this.selected.has(this.rowKey(r));cb.disabled=this.busy||!this.isSelectable(r);cb.setAttribute('aria-label','Auswählen: '+r.title);cb.addEventListener('change',()=>{cb.checked?this.selected.add(this.rowKey(r)):this.selected.delete(this.rowKey(r));this.render()});td.append(cb);tr.append(td)}
      for(const [key,,format] of cols){
        const td=this.element('td',key==='kind'?this.status(r):format?format(r[key],r):String(r[key]??'–'));
        if(key==='resume_percent'){td.setAttribute('data-progress-id',this.rowKey(r));this.progressCell(td,r)}
        if(key==='production_year'&&r.production_year_source)td.title=r.production_year_source==='short_desc'?'Produktionsangabe in EPG-Beschreibung':'Strukturiertes Jahresfeld';
        if(key==='episode_title'&&r.episode_title_source)td.title=r.episode_title_source==='short_desc'?'Episodentitel aus EPG-Beschreibung':'Strukturiertes Episodentitelfeld';
        tr.append(td);
      }
      const action=this.element('td');
      if(this.series){
        action.append(this.rowButton('ⓘ Info',()=>this.showSeriesInfo(r),this.busy));tr.append(action);body.append(tr);continue;
      }
      action.append(this.rowButton('ⓘ Info',()=>this.showInfo(r),this.busy));
      const kind=this.kindOf(r);
      if(kind==='live')action.append(this.rowButton('▶ Live',()=>this.showPlayback(r),this.busy||r.locked));
      else if(kind!=='planned'&&r.has_playback&&[0,2,3].includes(r.state))action.append(this.rowButton('▶ Play',()=>this.showPlayback(r),this.busy));
      if(kind==='live'){}
      else if(kind==='active') action.append(this.rowButton('Stoppen',()=>this.perform('stop',[r.id]),this.busy||r.state!==0,true));
      else if(kind==='planned') action.append(this.rowButton('Abbrechen',()=>this.perform('cancel',[r.id]),this.busy||!this.isSelectable(r),true));
      else action.append(this.rowButton('Löschen',()=>this.perform('delete',[r.id]),this.busy||!this.isSelectable(r),true));
      tr.append(action);body.append(tr);
    }
    table.append(body);scroll.append(table);card.append(scroll);
    if(!visible.length&&!this.busy)card.append(this.element('p',this.unified&&!this.visibleKinds.size?'Mindestens eine Aufnahmekategorie oder Live-TV einblenden.':this.unified?'Keine Einträge in dieser Ansicht.':this.series?'Keine Serienregeln in dieser Ansicht.':this.live?'Keine TV-Sender in dieser Ansicht.':this.active?'Derzeit keine laufenden Aufnahmen.':'Keine Aufnahmen in dieser Ansicht.'));
    const pagination=this.element('div',undefined,'toolbar');
    if(!this.active||pages>1) pagination.append(this.button('‹ Zurück',()=>{this.page--;this.render()},this.busy||this.page===0),this.element('span','Seite '+(this.page+1)+' / '+pages,'count'),this.button('Weiter ›',()=>{this.page++;this.render()},this.busy||this.page+1===pages));
    if(this.lastLoaded)pagination.append(this.element('span','Stand: '+this.lastLoaded.toLocaleTimeString('de-DE'),'muted'));
    pagination.append(this.element('span','Karte v'+TVMOSAIC_CARD_VERSION,'muted'));card.append(pagination);
    if(!this.busy&&!this.live&&!this.series)this.fetchProgress(visible);
  }
}
// A new element name bypasses a stale earlier definition in the same HA tab.
if(!customElements.get(TVMOSAIC_CARD_TAG))customElements.define(TVMOSAIC_CARD_TAG,TVMosaicRecordingsCard);
if(!customElements.get('tvmosaic-recordings-card'))customElements.define('tvmosaic-recordings-card',class extends TVMosaicRecordingsCard {});
window.customCards=window.customCards||[];
window.customCards.push({type:TVMOSAIC_CARD_TAG,name:'TV Mosaic Aufnahmen',description:'Aufnahmen, Live-TV und Serienregeln mit Sendungsinformationen'});
