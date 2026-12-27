(function (root) {
  'use strict';
  // The renderer keeps the original art identifiers. Rules and orders use V3 ids.
  const G = root.DeadDrop.V3;
  const art = {C:'cleaner',B:'bomber',S:'sniper',W:'warden',I:'inquisitor',A:'assassin'};
  const colors = {R:'red',Y:'yellow',B:'blue',K:'black',U:'black'};
  const sideName = ['ally','enemy'], sideText = ['己','敌'];
  const DD = {
    COLORS: ['red','yellow','blue','black'],
    COLOR_NAMES: {red:'强攻',yellow:'破防',blue:'架招',black:'暗箱',unknown:'未知'},
    DEFINITIONS: Object.entries(G.roles).map(([key,r]) => ({
      ...r,key,id:art[key],side:sideName[r.side],pos:r.p,code:(r.side?'O':'F')+' / 0'+r.p,
      names:[...'RYBK'].map(c=>r.cards[c]),effect:({C:'cover',B:'mine',S:'wire',W:'cover',I:'jam',A:'mine'})[key]
    }))
  };
  const $ = id => document.getElementById(id);
  const esc = str => String(str).replace(/[&<>"']/g, ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]));
  // Never import the unversioned keys shared by older releases.
  const unsaved=new Set();
  function matchAudioStatus(){
    $('matchSoundHint').textContent=!$('audioHint').hidden?$('audioHint').textContent:
      unsaved.size?$('storageHint').textContent:'音效与音量适用于所有对局。';
  }
  function storageStatus(key,failed){
    if(key.startsWith('lesson.'))return;
    if(failed)unsaved.add(key);else unsaved.delete(key);
    $('storageHint').textContent=unsaved.size?'浏览器限制了存储，未保存的偏好仅本次打开有效。':'设置会自动保存在当前浏览器。';
    matchAudioStatus();
  }
  const storage = {
    read(key){return localStorage.getItem('deaddrop.v3.'+key);},
    write(key,value){localStorage.setItem('deaddrop.v3.'+key,JSON.stringify(value));},
    get(key, fallback) {
      let value;
      try {value=this.read(key);}
      catch {storageStatus(key,true);return fallback;}
      try {return value===null?fallback:JSON.parse(value)??fallback;}
      catch {return fallback;}
    },
    set(key, value) {
      try {this.write(key,value);}
      catch {storageStatus(key,true);return;}
      storageStatus(key,false);
    }
  };
  const rates=[1,2.5,.65];
  const defaults={muted:false,volume:80,motion:true,speed:0};
  const settings={...defaults},stored=storage.get('settings',{});
  for(const key of ['muted','motion']){
    if(typeof stored[key]==='boolean')settings[key]=stored[key];
  }
  if(Number.isInteger(stored.speed)&&rates[stored.speed])settings.speed=stored.speed;
  if(Number.isInteger(stored.volume)&&stored.volume>=5&&stored.volume<=100&&stored.volume%5===0)settings.volume=stored.volume;
  function saveSettings(){storage.set('settings',settings);}
  let game, selected='cleaner', pending=null, hover=null, swapMode=false, swapSource=null;
  let toastTimer, reportChoice='all', lastReveal=new Set();
  let busy = false, generation = 0, audioContext = null, masterGain=null;
  let rateIndex=0, paused=false, skipping=false, finishShot=null;

  function syncSoundButton() {
    const {muted,volume}=settings;
    const level=muted?0:volume;
    for(const id of ['prefVolume','matchVolume'])$(id).value=level;
    for(const id of ['volumeValue','matchVolumeValue'])$(id).value=level+'%';
    $('matchAudio').checked=!muted;
    matchAudioStatus();
    $('testSound').disabled=muted;
    $('titleSound').textContent = muted ? '音效 · 关' : '音效 · 开';
    $('titleSound').title = muted ? '开启音效' : '关闭音效';
    $('titleSound').setAttribute('aria-pressed', !muted);
    $('prefAudio').checked = !muted;
    $('filmSound').innerHTML=icon(muted?'mute':'sound');
    $('filmSound').title=muted?'打开音效':'静音';
    $('filmSound').setAttribute('aria-pressed',String(!muted));
    $('soundBtn').title = muted ? '声音 关' : '声音 开';
    $('soundBtn').setAttribute('aria-label', $('soundBtn').title);
    $('soundBtn').innerHTML = icon(muted ? 'mute' : 'sound') + $('soundBtn').title;
    $('soundBtn').setAttribute('aria-pressed', !muted);
  }
  // Short non-musical transients. One envelope per contact, never one per frame.
  const playing=new Set();
  function silence(){
    for(const node of playing)node.stop();
    playing.clear();
  }
  function connectCue(source,volume,end){
    source.connect(volume);volume.connect(masterGain);
    playing.add(source);
    source.onended=()=>{playing.delete(source);source.disconnect();volume.disconnect();};
    source.start();source.stop(end);
  }
  function audioFailed(){
    silence();settings.muted=true;
    $('audioHint').hidden=false;
    syncSoundButton();
  }
  function sound(type) {
    if (settings.muted) return;
    try {
      if (!masterGain) {
        audioContext = new (root.AudioContext || root.webkitAudioContext)();
        masterGain=audioContext.createGain();
        masterGain.gain.value=settings.volume/100;
        masterGain.connect(audioContext.destination);
      }
      if (audioContext.state === 'suspended') audioContext.resume().catch(audioFailed);
      const now = audioContext.currentTime;
      const noise={mine:[.32,340,.22],shot:[.135,1750,.11],shatter:[.27,3800,.10],
        clash:[.14,2540,.08],push:[.18,860,.08],interrupt:[.17,1440,.085],deploy:[.085,1160,.065],
        edict:[.19,330,.21],fortress:[.25,570,.13],blackout:[.22,2050,.064],minefield:[.15,1100,.11],identity:[.16,860,.09]}[type];
      if(noise){
        const [length,hz,level]=noise,rate=audioContext.sampleRate;
        const buffer=audioContext.createBuffer(1,Math.ceil(rate*length),rate);
        const data=buffer.getChannelData(0);let last=0,seed=391;
        for(let i=0;i<data.length;i++){
          seed=seed*16807%2147483647;
          last+=(seed/1073741824-1-last)*Math.min(1,6*hz/rate);
          data[i]=last;
        }
        const src=audioContext.createBufferSource(),v=audioContext.createGain();
        src.buffer=buffer;
        v.gain.setValueAtTime(level,now);v.gain.exponentialRampToValueAtTime(.0001,now+length);
        connectCue(src,v,now+length);
        if(!['shatter','clash','interrupt','mine','shot','edict','fortress'].includes(type))return;
      }
      const tone = { mine:[94,.31,'triangle'],shot:[132,.092,'triangle'],edict:[149,.18,'triangle'],fortress:[84,.22,'triangle'],clash:[810,.21,'triangle'], shatter:[1330,.29,'sawtooth'], interrupt:[235,.24,'square'],select: [370, 0.035, 'sine'], flip: [730, 0.065, 'triangle'], stamp: [105, 0.16, 'triangle'], telegram: [890, 0.018, 'sine'], decrypt: [1120, 0.14, 'sine'], hit: [70, 0.17, 'triangle'] }[type] || [400, 0.04, 'sine'];
      const oscillator = audioContext.createOscillator(), gain = audioContext.createGain();
      oscillator.type = tone[2]; oscillator.frequency.setValueAtTime(tone[0], now);
      oscillator.frequency.exponentialRampToValueAtTime(tone[0] * (type === 'decrypt' ? 1.7 : 0.6), now + tone[1]);
      gain.gain.setValueAtTime(0.0001, now); gain.gain.exponentialRampToValueAtTime(0.035, now + 0.007); gain.gain.exponentialRampToValueAtTime(0.0001, now + tone[1]);
      connectCue(oscillator,gain,now+tone[1]+.02);
    } catch {audioFailed();}
  }
  function toast(message) { $('toast').textContent = message; $('toast').hidden = false; clearTimeout(toastTimer); toastTimer = setTimeout(() => { $('toast').hidden = true; }, 3200); }
  // All symbols share an inked 24-unit grid. The four suits also label the public deck.
  const paths = {
    gear: 'M10 1h4l.5 3 2 .9L19 3l3 3-2 2.5.9 2 3 .5v3l-3 .5-.9 2 2 2.5-3 3-2.5-2-2 .9L14 24h-4l-.5-3.1-2-.9L5 22l-3-3 2-2.5-.9-2L0 14v-3l3.1-.5.9-2L2 6l3-3 2.5 1.9 2-.9zM12 8a4.5 4.5 0 1 0 .01 0',
    red: 'M2 20 9 5h5L7 20zm8 0 7-15h5l-7 15z',
    yellow: 'M13 1 3 12h7l-3 11 14-14h-9l4-8z',
    blue: 'M12 1 22 5v6q-1 7-10 12Q3 18 2 11V5zm0 4v14q7-4 7-12z',
    black: 'M0 12Q12-5 24 12 12 29 0 12zm5 0q7 10 14 0Q12 2 5 12zm4 0a3 3 0 1 0 6 0 3 3 0 1 0-6 0',
    falcon: 'M0 3 9 6l3 4 2-3 5 1-3 1-2 4 10-9-6 9-6 3-3 5-1-6-5-4 6 1L2 7l6 2z',
    obsidian: 'M12 0l5 6-5 13L7 6zM5 5l5 16-9-9zm14 0 4 7-9 9z',
    lock: 'M6 10V7a6 6 0 0 1 12 0v3h3v12H3V10zm3 0h6V7a3 3 0 0 0-6 0zm2 4v5h2v-5z',
    stamp: 'M3 21h18v2H3zM8 6a4 4 0 1 1 8 0l-1 6 6 2v5H3v-5l6-2z',
    play: 'M6 3v18l15-9z',
    check: 'M2 12l3-3 5 5 9-10 3 3-12 13z',
    fast: 'M1 5v14l10-7zm11 0v14l11-7z'
  };
  const strokes = {
    flag: 'M5 22V3c4-4 9 5 15 0v11c-6 5-11-4-15 0',
    diamond: 'M12 1 23 12 12 23 1 12zM12 9l3 3-3 3-3-3z',
    folder: 'M2 20V5h7l2 2h10v3M2 20l3-10h18l-3 10z',
    sound: 'M3 9h4l5-5v16l-5-5H3zM16 8q4 4 0 8m3-11q7 7 0 14',
    mute: 'M3 9h4l5-5v16l-5-5H3zM16 9l6 6m-6 0 6-6',
    orders: 'M4 6h13v16H4zM8 2h13v16M8 11h5m-5 5h5',
    key: 'M10 14a6 6 0 1 1 3 2l-6 6H2v-5l2-2h3v-3zm5-7 1 1',
    signal: 'M8 16a6 6 0 0 1 0-9m8 0a6 6 0 0 1 0 9M5 19a10 10 0 0 1 0-15m14 0a10 10 0 0 1 0 15M12 21v-9m-1-1h2v2h-2z',
    target: 'M12 4a8 8 0 1 1-.01 0M2 12h5m10 0h5M12 2v5m0 10v5M11 12h2',
    pulse: 'M1 12h5l3-8 5 16 3-8h6',
    swap: 'M2 7h19l-5-5M22 17H3l5 5',
    repeat: 'M3 9a9 9 0 1 1 0 7M3 3v6h6',
    book: 'M2 4l10 2 10-2v15l-10 2-10-2zM12 6v15',
    file: 'M2 5h7l2 3h11v12H2zM6 12h12M6 16h8',
    plus: 'M5 12h14M12 5v14',
    next: 'M2 12h19l-7-7m7 7-7 7',
    mine: 'M12 5a7 7 0 1 0 .01 0M12 2v3m0 14v3M2 12h3m14 0h3M5 5l2 2m10 10 2 2M5 19l2-2M17 7l2-2m-8 7h2',
    cover: 'M2 20h20M4 17V7l8-4 8 4v10M9 9v8m6-8v8',
    gallery: 'M2 4h8v16H2zM12 5l6-1 4 15-6 1z'
  };
  function icon(key) {
    const stroke = strokes[key];
    if (!stroke && !paths[key]) return '<b class="unknown-mark">?</b>';
    return '<svg aria-hidden="true" viewBox="0 0 24 24" class="symbol" ' +
      (stroke ? 'fill="none" stroke="currentColor" stroke-width="1.85" stroke-linejoin="round" stroke-linecap="round"' : 'fill="currentColor" fill-rule="evenodd"') +
      '><path d="' + (stroke || paths[key]) + '"/></svg>';
  }
  document.querySelectorAll('[data-icon]').forEach(el => { el.innerHTML = icon(el.dataset.icon); });
  for (const [id, symbol] of Object.entries({galleryBtn:'gallery', helpBtn:'book', reportBtn:'file', matchPrefsBtn:'gear', restartBtn:'repeat', tutorialBtn:'play', homeBtn:'next'})) {
    $(id).insertAdjacentHTML('afterbegin', icon(symbol));
  }
  const sheet = { sniper:0, bomber:1, cleaner:2, warden:3, inquisitor:4, assassin:5 };
  function portrait(id) {
    const index = sheet[id];
    return '<div class="face" style="--x:' + (index % 3 * 50) + '%;--y:' + (index > 2 ? 100 : 0) + '%" aria-hidden="true"></div>';
  }
  // Keep the judge private. Everything shown to the player comes from the public projection.
  let state, view, lesson=null;
  const canPlanNow = () => !!game && !busy && view.phase === 'plan';
  const orderName = a => ({'-':'整备',x:'撤销黄牌','?':'未知'})[a.c] || G.roles[a.id].cards[a.c];
  function targetSide(a) {
    const side = G.roles[a.id].side;
    return (a.c==='K' && ['C','W'].includes(a.id)) || (a.c==='U' && a.id==='A') || a.c==='B' ? side : 1-side;
  }
  const targetLabel = a => a.t ? ' → '+sideText[targetSide(a)]+a.t : '';
  function describe(a,disclosed=!!view.orders || view.phase==='listen') {
    const c = a.skill || a.badge || a.c;
    const what = !a.id || (c==='K' && G.roles[a.id].side===1 && !disclosed && !a.skill)
      ? DD.COLOR_NAMES[colors[c] || 'unknown'] : orderName({...a,c});
    return (a.c==='?' && a.badge ? '? · ' : '') + what + targetLabel({...a,c});
  }
  function syncView() {
    view = G.view(state);
    const units = DD.DEFINITIONS.map(d=>{
      const u = view.units[d.key];
      const partner=['plan','listen'].includes(view.phase) && swap.includes(d.key) && swap.find(k=>k!==d.key);
      return {...d,pos:partner?view.units[partner].p:u.p,hp:u.hp,maxHp:u.max,alive:u.hp>0,ready:u.ready,ban:u.ban,observe:u.observe};
    });
    Object.assign(game, {units,round:lesson && view.phase==='ready'?lesson.index+1:view.round,beat:view.beat,result:view.result,
      phase:({plan:'planning',resolve:'resolving'})[view.phase] || view.phase,
      at:(side,pos)=>units.find(u=>u.alive && u.pos===pos && u.side===side),
      get:id=>units.find(u=>u.id===id),living:side=>units.filter(u=>u.side===side&&u.alive)});
    if (!(lesson?.row?.independent && view.phase==='plan' && !selected) && !game.get(selected)?.alive) selected = game.living('ally')[0]?.id || null;
  }
  function note(text,kind='info',round=game.round,beat=game.beat,warning=false) {
    game.logs.push({round,beat,kind,text,warning});
  }
  function intelText(info,disclosed) {
    if (info.blind) return '信号黑洞 · 指令和红框未知';
    const cards = info.cards.map(a=>(a.id?G.roles[a.id].name:'')+describe(a,disclosed));
    const danger = [1,2,3].filter(i=>info.frames[i]).map(i=>'己'+i+'×'+info.frames[i]);
    return cards.join('、')+' · '+(danger.join(' ') || '无直击锁定');
  }
  const specialText = side => view.used[side]?'已用':view.unlocked?'可用':'未开';
  const alertCauses={escape:'换位脱险',wire:'窃听交付',counter:'架招反击',shatter:'击破架招',close:'贴脸霰弹',ultimate:'动用杀手锏'};
  function renderAlert(){
    const status=view.read?'已被识破':view.alert===3?'下轮识破':'警戒';
    const meter=$('alerts');
    meter.classList.toggle('full',view.alert===3);
    meter.innerHTML=icon(view.read?'target':'signal')+'<b>'+status+'</b><span aria-hidden="true">'+[1,2,3].map(i=>
      '<i class="'+(i<=view.alert?'lit':'')+'"></i>').join('')+'</span><strong>'+view.alert+' / 3</strong>';
    const causes=view.events.filter(e=>e.type==='alert').map(e=>alertCauses[e.source]);
    const detail=view.read?'敌方中排隐藏，进攻偏好反转。本轮结束清零，不续期。':
      view.alert===3?'下轮进入识破，本轮敌令不变。':'满三格后，下轮敌方隐藏中排并改变进攻偏好。';
    $('alertDetail').innerHTML='<b>'+status+'　'+view.alert+' / 3</b><p>'+detail+'</p>'+
      '<p>本轮触发　'+(causes.join('、')||'暂无')+'</p>'+
      '<small>成功脱险、有效窃听、反击或破架招、完整贴脸命中、使用杀手锏，各计一格。</small>';
    if(view.phase!=='plan')meter.setAttribute('aria-expanded','false');
  }
  $('alerts').onclick=()=>{const b=$('alerts');b.setAttribute('aria-expanded',b.getAttribute('aria-expanded')!=='true');};
  document.addEventListener('pointerdown',e=>{if(!e.target.closest('.alert-bank'))$('alerts').setAttribute('aria-expanded','false');});
  document.addEventListener('keydown',e=>{if(e.key==='Escape')$('alerts').setAttribute('aria-expanded','false');});
  function showIntel() {
    const info=view.info;
    const poolEl=$('intentPool');
    poolEl.classList.toggle('blackout',info.blind);
    poolEl.innerHTML=info.blind?'<strong>'+icon('signal')+' 信号黑洞</strong><span>敌令与锁定次数未知</span>':info.cards.map((a,i)=>{
      const face=colors[a.c]||'unknown', owner=a.id?people(a.id):'匿名';
      const source=a.scanned?'窃听':a.seen?'观测':'';
      const label=[owner,describe(a),source].filter(Boolean).join(' · ');
      const badge=a.badge?'<i class="identified suit-'+colors[a.badge]+'">'+icon(colors[a.badge])+'</i>':'';
      const title=a.badge?'已辨':a.c==='-'?'整备':a.c==='U'?'专属':DD.COLOR_NAMES[face];
      const caption=(a.id?'敌'+a.p:'匿名')+(a.t?' → '+sideText[targetSide(a)]+a.t:source?' · '+source:'');
      return '<div class="intent-token suit-'+face+'" tabindex="0" role="img" aria-label="'+esc(label)+
        '" style="--tilt:'+((i-(info.cards.length-1)/2)*3)+'deg"><b>'+(a.c==='-'?'备':icon(face))+
        '<span>'+title+'</span></b><small>'+caption+'</small>'+badge+'<em>'+esc(label)+'</em></div>';
    }).join('');
    const locks=info.frames?.reduce((total,n)=>total+n,0);
    $('intelNote').textContent=info.blind?'信号中断':locks?'直击 × '+locks:'无直击';
    $('intelNote').classList.toggle('danger',!!locks);
    renderAlert();
    const ult=canPlanNow() && [...draft.values()].find(a=>a.c==='U');
    $('specialStatus').innerHTML='杀手锏　<b class="'+(ult?'reserved':'')+'">我'+(ult?' · '+orderName(ult):specialText(0))+'</b> / 敌'+specialText(1);
    $('specialStatus').title='双方各限一次，普通黑与杀手锏共用黑额度。';
  }
  // Filter complete engine solutions. A draft cannot consume a cooldown or seal a swap.
  let pool=[], swap=[], draft=new Map(), complete=null, selectable=new Map();
  const sameOrder=(a,b)=>a && b && a.id===b.id && a.c===b.c && a.t===b.t;
  function candidates(orders=draft, pair=swap) {
    const ult=[...orders.values()].find(a=>a.c==='U')?.id;
    return pool.filter(p=>p.swap.join()===pair.join() && p.orders.find(a=>a.c==='U')?.id===ult &&
      p.orders.every(a=>!orders.has(a.id)||sameOrder(a,orders.get(a.id))));
  }
  function legalCards(key){
    const other=new Map(draft);
    other.delete(key);
    const choices=new Map();
    function add(a){
      const list=choices.get(a.c)||[];
      if(!list.some(b=>b.t===a.t))list.push(a);
      choices.set(a.c,list);
    }
    for(const p of candidates(other)){
      const a=p.orders.find(o=>o.id===key);
      if(a.c!=='-')add(a);
    }
    const ult={id:key,c:'U',t:0};
    if(candidates(other.set(key,ult)).length)add(ult);
    return choices;
  }
  function updatePlans(){
    complete=null;selectable=new Map();
    if(!canPlanNow())return;
    const unit=game.get(selected);
    if(unit)selectable=legalCards(unit.key);
    complete=candidates().find(p=>p.orders.every(a=>a.c==='-' || draft.has(a.id)));
  }
  function guardSlots(u){return u.key==='C' && u.pos<3?[u.pos,u.pos+1]:[u.pos];}
  function computePreview(){
    const c=pending?.c || hover, u=game.get(selected);
    const targets=[],blue=[],plannedBlue=new Set();
    if(canPlanNow()){
      for(const a of selectable.get(c)||[]){
        if(a.c==='B')blue.push(...guardSlots(u));
        if(a.t)targets.push({side:sideName[targetSide(a)],pos:a.t});
      }
      for(const a of draft.values())if(a.c==='B')guardSlots(game.get(art[a.id])).forEach(t=>plannedBlue.add(t));
    }
    return {targets,blue,plannedBlue};
  }
  function displayedOrder(u){
    if(view.orders)return view.orders.find(a=>a.id===u.key);
    if(u.side==='enemy')return view.info.cards.find(a=>a.id===u.key);
    if(view.phase==='listen')return view.draft.orders.find(a=>a.id===u.key);
    return draft.get(u.key)||complete?.orders.find(a=>a.id===u.key);
  }
  function agentIntel(u){
    const clocks=u.hand.map(c=>{
      const cd=u.ready[c]-game.round;
      return '<div class="suit-'+colors[c]+'">'+icon(colors[c])+'<span>'+u.cards[c]+'</span><b>'+
        (cd>0?'第 '+u.ready[c]+' 轮恢复':'就绪')+'</b></div>';
    });
    const status=[u.ban>=game.round?'禁换至第 '+u.ban+' 轮末':'',!view.info.blind && u.observe===game.round?'观测生效':'',
      swap.includes(u.key)&&view.phase==='plan'?'试换位 · 本轮禁蓝':''].filter(Boolean);
    return '<aside class="agent-intel"><strong>'+u.name+'　'+u.hp+' / '+u.maxHp+'</strong>'+
      '<p>普通射程　'+u.range.join('、')+' 号槽</p>'+clocks.join('')+
      '<div class="suit-black">★<span>'+u.cards.U+'</span><b>'+specialText(G.roles[u.key].side)+'</b></div>'+
      (status.length?'<p>'+status.join(' · ')+'</p>':'')+'</aside>';
  }
  function renderBattle() {
    const {targets,blue,plannedBlue}=computePreview();
    const knownNow=new Set(view.info.cards.filter(a=>a.id).map(a=>a.id+a.c));
    const renderSlot=(side,pos)=>{
      const unit=game.at(side,pos), ally=side==='ally', slot=view.slots[ally?0:1][pos];
      const count=ally?view.info.frames?.[pos]:0;
      const warningText=count?'锁定 ×'+count:ally && view.info.blind?'预警未知':'';
      const protect=ally && blue.includes(pos), plannedGuard=ally && plannedBlue.has(pos);
      const isTarget=targets.some(t=>t.side===side && t.pos===pos);
      const classes=['agent-card',!ally&&'enemy',!unit&&'empty',unit&&selected===unit.id&&'selected',
        count&&'warned',isTarget&&'targetable',protect&&'protect-preview',plannedGuard&&'protected-active',
        unit&&swapSource===unit.id&&'swap-source',unit&&unit.hp*2<=unit.maxHp&&'wounded'].filter(Boolean).join(' ');
      const tag='<div class="position">0'+pos+'</div>'+(warningText?'<b class="threat '+(count?'':'risk')+'">'+icon(count?'target':'signal')+warningText+'</b>':'');
      const states=[];
      if(plannedGuard)states.push('<span class="guard">架招</span>');
      if(slot.cover)states.push('<span>'+icon('cover')+'工事 '+slot.cover.hp+'/'+slot.cover.max+'</span>');
      if(slot.mine)states.push('<span class="mine">'+icon('mine')+(slot.mine.field?'雷区':'雷')+' · '+(slot.mine.round<game.round?'本轮末':'下轮末')+'</span>');
      if(slot.wire)states.push('<span class="wire">'+icon('signal')+'窃听 '+(slot.wire.round===game.round?'待机':Math.min(2,slot.wire.round+3-game.round)+' 轮')+'</span>');
      if(unit && unit.ban>=game.round)states.push('<span class="mine">'+(unit.ban>game.round?'下轮禁换':'禁换')+'</span>');
      if(unit && unit.observe===game.round && !view.info.blind)states.push('<span class="wire">观测</span>');
      if(unit && swap.includes(unit.key) && view.phase==='plan')states.push('<span class="guard">禁蓝</span>');
      let inner,orderText='';
      if(unit){
        const action=displayedOrder(unit), color=action && colors[action.skill||action.badge||action.c];
        const flip=!ally && action && !lastReveal.has(action.id+action.c);
        orderText=pending?.id===unit.key?'待选目标':action?describe(action):ally?'待签发':'指令封存';
        const order=icon(color || (ally?'plus':'lock'))+'<span>'+esc(orderText)+'</span>';
        const hp=Array.from({length:unit.maxHp},(_,i)=>'<i class="'+(i>=unit.hp?'lost':'')+'"></i>').join('');
        const deck=[...'RYBK'].map((c,i)=>{
          const name=unit.names[i], remaining=unit.ready[c]-game.round;
          const title=name?name+(remaining>0?' · 第'+unit.ready[c]+'轮恢复':' · 就绪'):'无此牌';
          return '<span class="deck-light suit-'+colors[c]+(name?'':' absent')+(remaining>0?' waiting':'')+'" aria-label="'+title+'">'+
            (name?icon(colors[c]):'—')+(remaining>0?'<b class="wax">'+remaining+'</b>':'')+'</span>';
        }).join('');
        inner='<div class="agent-name"><h3>'+unit.name+'</h3><div class="health"><b>'+unit.hp+'</b>/'+unit.maxHp+'</div></div>'+
          '<div class="hp-bars">'+hp+'</div><div class="deck-lights">'+deck+'</div>'+
          '<div class="agent-order '+(color?'ordered suit-'+color:'unknown')+(flip?' reveal':'')+'">'+order+'</div>'+agentIntel(unit);
      }else inner=icon('plus')+'<strong>空槽</strong>';
      const label = (side === 'ally' ? '己方' : '敌方') + pos + '号槽 ' +
        (unit ? unit.name + ' HP ' + unit.hp + ' ' + orderText : '空槽') + ' ' + warningText;
      return '<div class="slot-wrap ' + side + '"><div role="button" tabindex="0" class="' + classes +
        '" data-side="'+side+'" data-pos="'+pos+'"'+(unit?' data-unit="'+unit.id+'"':'')+
        ' draggable="' + (!!unit && side === 'ally' && canPlanNow() && !pending && unit.ban<game.round && game.living(side).length > 1) + '" aria-label="' + esc(label) + '">' +
        '<div class="dossier">' + inner + '</div>' + tag + '<div class="slot-states">' + states.join('') + '</div></div></div>';
    };
    $('battlefield').classList.toggle('choosing',!!pending||swapMode);
    $('battlefield').innerHTML = [3, 2, 1].map(pos => renderSlot('ally', pos)).join('') +
      [1, 2, 3].map(pos => renderSlot('enemy', pos)).join('');
    ['ally','enemy'].forEach(side => {
      const alive = game.living(side).length;
      $(side+'Count').innerHTML = '<b>' + alive + '</b> / 3';
    });
    document.querySelectorAll('#battlefield .agent-order.reveal').forEach(el => {
      animated(el,[
        {transform:'rotateY(-90deg)',filter:'brightness(.4)'},{transform:'rotateY(0deg)'}
      ],busy && rates[rateIndex]>1 ? 130 : 410);
    });
    lastReveal = knownNow;
    prepareField();
  }
  const printRow = { cleaner:0, bomber:1, sniper:2, warden:0, inquisitor:1, assassin:2 };
  function illustration(unit, i) {
    const x = (i / 3 * 100).toFixed(5), y = printRow[unit.id] * 50;
    return '<span aria-hidden="true" class="illustration ' + unit.side + '" style="--card-x:' + x + '%;--card-y:' + y + '%"></span>';
  }
  // Only release log entries when the corresponding shot has finished rendering.
  // Reading history or resizing the radio must never advance the simulation.
  const radio = $('radio'), feed = $('reportStream'), grip = $('grip');
  const windowSizes = [1, 3, 6, 10];
  const prefs = storage.get('radio', {}) || {};
  let logSize = windowSizes.includes(prefs.rows) ? prefs.rows : 3;
  let radioAnchor = [prefs.x,prefs.y].every(v=>Number.isFinite(v)&&v>=0&&v<=1) ? { x:prefs.x, y:prefs.y } : null;
  let dragRadio = null, logGame = null, published = [], logRound = 0, unread = 0;
  function rememberRadio() {
    if(lesson)return;
    storage.set('radio', {rows:logSize, ...radioAnchor});
  }
  function radioPosition() {
    $('radioHome').hidden = !radioAnchor;
    radio.classList.toggle('floating', !!radioAnchor);
    if (!radioAnchor) {
      radio.style.removeProperty('left');
      radio.style.removeProperty('top');
      return;
    }
    const parent = $('desk').getBoundingClientRect();
    const panel = radio.getBoundingClientRect(), row = $('actionRow').getBoundingClientRect();
    const maxX = Math.max(0, parent.width - panel.width), maxY = Math.max(0, parent.height - panel.height);
    let x = Math.max(0,Math.min(maxX,radioAnchor.x * maxX));
    let y = Math.max(0,Math.min(maxY,radioAnchor.y * maxY));
    // A floating log must leave all three portraits, the seal and film controls clickable.
    const left = row.left - parent.left - panel.width - 6;
    const above = row.top - parent.top - panel.height - 6;
    const below = row.bottom - parent.top + 6;
    if (x > left && y > above && y < below) {
      const options = [[left,y],[x,above],[x,below]].filter(([a,b]) => a >= 0 && b >= 0 && b <= maxY);
      const cost = ([a,b]) => (a-x)**2 + (b-y)**2;
      if (options.length) [x,y] = options.sort((a,b) => cost(a)-cost(b))[0];
    }
    radio.style.left = x + 'px';
    radio.style.top = y + 'px';
  }
  function atLatest() {
    return feed.scrollHeight - feed.scrollTop - feed.clientHeight < 4;
  }
  function syncLatest() {
    const end = reportChoice === 'all' && $('radioFilter').value==='all' && atLatest();
    if (end) unread = 0;
    $('latest').hidden = end;
    $('latest').textContent = unread ? '↓ ' + (unread > 99 ? '99+' : unread) + ' 条新电报' : '↓ 最新';
  }
  function setRadioSize(rows) {
    const follow = atLatest();
    const oldTop = feed.scrollTop;
    const first = Array.from(feed.children).find(el => el.offsetTop + el.offsetHeight > oldTop);
    const offset = first ? oldTop - first.offsetTop : 0;
    logSize = rows;
    if(lesson && view?.phase==='ready' && rows>3){
      lesson.actions.add('report');
      renderLesson();
    }
    $('radioFilter').hidden=rows<=3;
    if(rows<=3 && $('radioFilter').value!=='all'){
      $('radioFilter').value='all';selectLog(reportChoice);
    }
    radio.dataset.rows = String(rows);
    radio.style.setProperty('--lines', rows);
    radio.classList.toggle('expanded', rows > 3);
    $('radioFold').hidden = rows <= 3;
    $('radioLess').disabled = rows === 1;
    $('radioMore').disabled = rows === 10;
    radioPosition();
    feed.scrollTop = follow ? feed.scrollHeight : first ? first.offsetTop + offset : oldTop;
    if(lesson?.number===1 && view?.phase==='ready' && rows===6){
      const start=feed.querySelector('.telegram.combat[title*="第2拍"][title*="→"]');
      if(start)feed.scrollTop=start.offsetTop;
    }
    syncLatest();
  }
  function dockRadio() {
    radioAnchor = null;
    radioPosition();
    rememberRadio();
  }
  function foldRadio() {
    radioAnchor = null;
    setRadioSize(Math.min(logSize,3));
    rememberRadio();
  }
  // Reading history should not leave the opponent obscured during targeting or playback.
  function clearFieldForAction() {
    if (logSize <= 3 && !radioAnchor) return;
    const log = radio.getBoundingClientRect(), board = $('battlefield').getBoundingClientRect();
    if (log.top < board.bottom && log.bottom > board.top) foldRadio();
  }
  $('radioFold').addEventListener('click',foldRadio);
  grip.addEventListener('pointerdown', event => {
    if (event.button !== 0 || event.target.closest('button,select') || dragRadio) return;
    dragRadio = { id:event.pointerId, x:event.clientX, y:event.clientY, box:radio.getBoundingClientRect() };
    grip.setPointerCapture(event.pointerId);
  });
  grip.addEventListener('pointermove', event => {
    if (event.pointerId !== dragRadio?.id) return;
    const dx = event.clientX - dragRadio.x, dy = event.clientY - dragRadio.y;
    if (Math.hypot(dx,dy) < 4 && !radio.classList.contains('moving')) return;
    radio.classList.add('moving');
    const desk = $('desk').getBoundingClientRect(), box = dragRadio.box;
    radioAnchor = {
      x: Math.max(0, Math.min(1,(box.left - desk.left + dx) / Math.max(1,desk.width - box.width))),
      y: Math.max(0, Math.min(1,(box.top - desk.top + dy) / Math.max(1,desk.height - box.height)))
    };
    radioPosition();
  });
  function releaseRadio(event) {
    if (event.pointerId !== dragRadio?.id) return;
    dragRadio = null;
    radio.classList.remove('moving');
    rememberRadio();
  }
  for (const name of ['pointerup','pointercancel','lostpointercapture']) grip.addEventListener(name,releaseRadio);
  grip.addEventListener('dblclick', event => { if (!event.target.closest('button,select')) dockRadio(); });
  $('radioHome').addEventListener('click',dockRadio);
  for (const [id,delta] of [['radioLess',-1],['radioMore',1]]) {
    $(id).addEventListener('click', () => {
      setRadioSize(windowSizes[windowSizes.indexOf(logSize) + delta]);
      rememberRadio();
    });
  }
  feed.addEventListener('scroll',syncLatest,{passive:true});
  root.addEventListener('resize', () => {
    const follow = $('latest').hidden;
    radioPosition();
    if (follow) feed.scrollTop = feed.scrollHeight;
    syncLatest();
  });
  function telegram(entry) {
    const round = String(entry.round).padStart(2,'0');
    const title = '第' + entry.round + '回合 · ' + (entry.beat ? '第' + entry.beat + '拍' : '规划') + '　' + entry.text;
    return '<div class="telegram ' + entry.kind + (entry.warning?' warn':'') + '" title="' + esc(title) + '"><span class="log-time">' +
      round + '<small>' + (entry.beat || '·') + '</small></span><span class="message">' + esc(entry.text) + '</span></div>';
  }
  function writeFeed(entries) {
    const group=$('radioFilter').value;
    const html=entries.filter(e=>(reportChoice==='all'||e.round===Number(reportChoice)) &&
      (group==='all'||e.kind===group||e.kind==='beat')).map(telegram).join('');
    if (html) feed.insertAdjacentHTML('beforeend',html);
  }
  function selectLog(choice) {
    reportChoice = choice;
    $('reportRound').value = choice;
    feed.replaceChildren();
    writeFeed(published);
    feed.scrollTop = choice === 'all' ? feed.scrollHeight : 0;
    syncLatest();
  }
  $('reportRound').addEventListener('change', () => selectLog($('reportRound').value));
  $('radioFilter').addEventListener('change',()=>selectLog(reportChoice));
  $('latest').addEventListener('click',()=>{$('radioFilter').value='all';selectLog('all');});
  feed.addEventListener('click',event=>{
    const row=event.target.closest('.telegram');
    if(!row || logSize>3)return;
    setRadioSize(6);
    feed.scrollTop=row.offsetTop-feed.clientHeight/3;
    syncLatest();
  });
  function renderReports() {
    if (logGame !== game) {
      logGame = game; published = []; logRound = unread = 0; reportChoice = 'all';
      feed.replaceChildren();
    }
    if (logRound !== game.round) {
      logRound = game.round;
      $('reportRound').innerHTML = '<option value="all">全部</option>' + Array.from({ length: game.round }, (_,i) =>
        '<option value="' + (game.round-i) + '">第' + (game.round-i) + '轮</option>').join('');
      $('reportRound').value = reportChoice;
    }
    const fresh = game.logs.slice(published.length);
    if (fresh.length) {
      const follow = reportChoice === 'all' && $('radioFilter').value==='all' && atLatest();
      published.push(...fresh);
      writeFeed(fresh);
      if (follow) feed.scrollTop = feed.scrollHeight;
      else unread += fresh.length;
    }
    syncLatest();
    document.querySelectorAll('[data-beat]').forEach(el => {
      const beat = Number(el.dataset.beat);
      el.classList.toggle('active', game.phase === 'resolving' && game.beat === beat);
      el.classList.toggle('passed', game.beat > beat || game.phase === 'between' || game.phase === 'finished');
    });
  }
  setRadioSize(logSize);

  const quotaSuit=c=>c==='U'?'K':c;
  const quotaLimit=c=>c==='R' && view.redLimitRound!==view.round?2:1;
  const quotaMembers=c=>[...draft.values()].filter(a=>quotaSuit(a.c)===quotaSuit(c));
  function renderQuota(){
    const cap=view.redLimitRound===view.round;
    $('teamQuota').innerHTML='<span>'+(cap?'本轮限红':'团队配额')+'</span>'+[...'RYBK'].map(c=>{
      const members=quotaMembers(c), used=members.length, max=quotaLimit(c);
      const label=DD.COLOR_NAMES[colors[c]]+'已选 '+used+'，上限 '+max+
        (used?' · '+members.map(a=>people(a.id)+' '+orderName(a)).join('、'):'')+(c==='K'?' · 杀手锏占用黑额度':'');
      return '<span class="suit-'+colors[c]+(used===max?' filled':'')+(pending&&quotaSuit(pending.c)===c?' aiming':'')+
        '" aria-label="'+label+'" title="'+label+'">'+icon(colors[c])+'<b>'+used+'/'+max+'</b></span>';
    }).join('');
    $('teamQuota').classList.toggle('restricted',cap);
  }
  function blockedBy(u,c){
    if(c==='U' && !view.unlocked)return '未解锁';
    if(c==='U' && view.used[0])return '已使用';
    if(u.ready[c]>game.round)return '冷却中';
    if(c==='B' && swap.includes(u.key))return '禁蓝';
    const others=quotaMembers(c).filter(a=>a.id!==u.key);
    if(others.length>=quotaLimit(c))return '额度满';
    if(!pool.some(p=>p.orders.some(a=>a.id===u.key && a.c===c)))return c==='K'?'无可选槽':'组合冲突';
    return '组合冲突';
  }
  function cardNote(u,c){
    if(c==='U' && !view.unlocked)return '有人阵亡或生命减至一半，次轮开放，最迟第 4 轮。';
    if(c==='U' && view.used[0])return '本局已使用';
    if(u.ready[c]>game.round)return '第 '+u.ready[c]+' 轮恢复';
    if(c==='B' && swap.includes(u.key))return '换位后禁蓝';
    if(!selectable.has(c)){
      const reason=blockedBy(u,c);
      if(reason==='额度满')return '额度已满 · '+quotaMembers(c).map(a=>people(a.id)+'已选'+orderName(a)).join('、');
      if(reason==='组合冲突')return '与整队方案冲突，可撤销其他指令或换位';
      return reason;
    }
    return c==='U'?'全队一次，占黑。轻虚弱使刷新后下轮仍未就绪的普通牌延后 1 轮。':c==='B'?'保护己'+guardSlots(u).join('/'):'可选'+sideText[targetSide({id:u.key,c})]+selectable.get(c).map(a=>a.t).join('/');
  }
  function specialCard(u){
    const name=u.cards.U, active=draft.get(u.key)?.c==='U', available=selectable.has('U');
    const stateText=active?'待盖章':available?'可发动':blockedBy(u,'U');
    const label=name+' · '+stateText+'。'+brief[u.key].U+' '+cardNote(u,'U');
    return '<button class="ultimate suit-black'+(active?' active':'')+'" data-c="U" data-color="black" aria-label="'+esc(label)+
      '" aria-pressed="'+active+'" aria-disabled="'+!available+'">'+
      '<span class="ult-rank">✦ 杀手锏 ✦</span><span class="ult-face" aria-hidden="true">'+portrait(u.id)+'</span>'+
      '<span class="ult-seal">'+(active?icon('check'):available?'★':icon('lock'))+'</span><strong>'+name+'</strong>'+
      '<span class="ult-cost">'+icon('black')+' 占黑 · 全队一次</span><b>'+stateText+'</b></button>';
  }
  function orderCard(u,c){
    const color=colors[c], i=DD.COLORS.indexOf(color), name=u.cards[c], remaining=u.ready[c]-game.round;
    const active=(pending||draft.get(u.key))?.c===c, note=cardNote(u,c);
    const range=selectable.has(c)?note.replace('可选','').replace('保护','护'):blockedBy(u,c);
    const cost=remaining>0?'第'+u.ready[c]+'轮':c==='Y'&&u.pos===1?'CD 1/2':c==='K'?'CD 2':'CD 1';
    return '<button class="command-card suit-'+color+(active?' active':'')+(remaining>0?' cooling':'')+
      '" data-c="'+c+'" data-color="'+color+'" aria-pressed="'+active+'" aria-label="'+name+'，'+note+'，'+brief[u.key][c]+
      '" aria-disabled="'+!selectable.has(c)+'"><span class="card-print">'+illustration(u,i)+'</span>'+
      '<span class="corner-suit">'+icon(color)+'</span><strong>'+name+'</strong>'+
      '<span class="spec"><b>'+range+'</b><b>'+cost+'</b></span>'+
      (remaining>0?'<span class="wax">'+remaining+'</span>':'')+'</button>';
  }
  function renderCommands(){
    $('skillHint').hidden=true;
    const unit=game.get(selected), active=canPlanNow();
    $('commander').hidden=!unit;
    $('commandCards').classList.toggle('aiming',!!pending);
    $('commandCards').innerHTML=active && unit?unit.hand.map(c=>orderCard(unit,c)).join('')+specialCard(unit):'';
    if(unit){
      $('commander').style.setProperty('--agent-col',sheet[unit.id]*50+'%');
      $('commander').style.setProperty('--hero-x',(printRow[unit.id]*50)+'%');
      const cancel=active && (draft.has(unit.key)||pending);
      $('commandTitle').innerHTML='<b>'+unit.name+'</b>'+(cancel?'<button id="clearOrder">'+(pending?'取消瞄准':'撤销指令')+'</button>':'<small>'+unit.code+'</small>');
    }
    $('planStatus').innerHTML=['sniper','bomber','cleaner'].map(id=>{
      const u=game.get(id),a=displayedOrder(u),done=u.alive && a && pending?.id!==u.key;
      const label=u.name+' · '+(!u.alive?'阵亡':done?describe(a):pending?.id===u.key?'选择目标':'待签发');
      return '<button class="roster'+(done?' done':'')+(!u.alive?' fallen':'')+'" data-select="'+id+
        '" title="'+label+'" aria-label="'+label+'" aria-pressed="'+(selected===id)+'" style="--hero-x:'+
        (sheet[id]*50)+'%"'+(!u.alive||!active?' disabled':'')+'><span></span>'+(done?icon('check'):'')+'</button>';
    }).join('');
    const btn=$('executeBtn');
    btn.disabled=!active || !complete || !!pending || swapMode;
    btn.title=btn.disabled?'完成整队指令后执行':'确认整队方案，整备者不出牌';
    btn.innerHTML=icon('stamp')+'盖章执行';
    $('swapBtn').disabled=!active || game.living('ally').filter(u=>u.ban<game.round).length<2;
    $('swapBtn').classList.toggle('active',swapMode);
    $('swapBtn').innerHTML=icon('swap')+(swapMode?'取消':swap.length?'重选':'换位');
    $('undoSwapBtn').hidden=!active || !swap.length;
    if(!active)return;
    renderQuota();
    const max=candidates()[0]?.orders.filter(a=>a.c!=='-').length;
    if(swapMode){
      $('fieldHint').textContent=swapSource?'再选另一名友军，换位双方禁蓝':'点两名存活友军换位 · Esc 取消';
      return;
    }
    const resting=game.living('ally').length-max;
    const reserve=!resting?'':!max?' · 全队整备':complete?
      ' · '+complete.orders.filter(a=>a.c==='-').map(a=>people(a.id)).join('、')+'整备':
      ' · 须行动 '+max+' 人，其余自动整备';
    const count='指令 '+draft.size+'/'+max+reserve;
    const ult=[...draft.values()].find(a=>a.c==='U');
    if(ult && !pending){
      $('lockHint').hidden=true;
      $('fieldHint').textContent=count+' · '+orderName(ult)+' 占黑 · 轻虚弱使刷新后下轮仍冷却的普通牌延后 1 轮';
      return;
    }
    $('fieldHint').textContent=pending?'为「'+unit.cards[pending.c]+'」点选高亮槽 · Esc 取消':
      count+
      (view.redLimitRound===game.round?' · 限一红':'')+(complete?' · 可以盖章':' · 选探员和手牌');
  }
  // Positions are projected until commit. Devices, warning frames and targets stay on the slots.
  let dragging=null, displacedGuard=null;
  function withoutOrder(key){
    draft.delete(key);
    if(!candidates().length){
      swap=[];displacedGuard=null;
      if(!candidates().length)draft.clear();
    }
  }
  function trySwap(pair,apply=false){
    const next=new Map(draft);
    if(displacedGuard && !next.has(displacedGuard.id) && ![...next.values()].some(a=>a.c==='B')){
      next.set(displacedGuard.id,displacedGuard);
    }
    let removed=null;
    for(const a of next.values())if(a.c==='B' && pair.includes(a.id)){
      removed=a;next.delete(a.id);
    }
    if(!candidates(next,pair).length){
      const guard=[...next.values()].find(a=>a.c==='B');
      if(!guard)return false;
      next.delete(guard.id);
      if(!candidates(next,pair).length)return false;
      removed=guard;
    }
    if(apply){
      if(lesson){
        if(pair.length)lesson.actions.add('swap:'+pair.join(''));
        else if(swap.length)lesson.actions.add('undoSwap:'+swap.join(''));
      }
      displacedGuard=removed;draft=next;swap=pair;
      pending=hover=dragging=swapSource=null;swapMode=false;
      swapAndRender();
      if(removed)toast('换位双方禁蓝，请重选指令');
    }
    return true;
  }
  function chooseSwap(first,second){
    const a=game.get(first), b=game.get(second);
    if(!canPlanNow() || !a?.alive || !b?.alive || a===b || a.side!=='ally' || b.side!=='ally')return;
    if([a,b].some(u=>u.ban>=game.round))return toast('该探员本轮禁止换位');
    if(!trySwap([a.key,b.key].sort(),true))toast('换位将减少可行动人数或与当前指令冲突');
  }
  function swapClick(id){
    if(!id)return toast('请选择存活友军');
    if(game.get(id).ban>=game.round)return toast('该探员本轮禁止换位');
    if(!swapSource||swapSource===id){swapSource=swapSource?null:id;render();return;}
    chooseSwap(swapSource,id);
  }
  $('swapBtn').onclick=()=>{
    if(!canPlanNow())return;
    clearFieldForAction();swapMode=!swapMode;pending=hover=swapSource=null;render();
  };
  $('undoSwapBtn').onclick=()=>{if(canPlanNow())trySwap([],true);};
  const allyAt=e=>e.target.closest('.agent-card[data-side="ally"][data-unit]')?.dataset.unit;
  $('battlefield').addEventListener('dragstart',e=>{
    dragging=allyAt(e);
    if(!canPlanNow()||!dragging||pending||game.get(dragging).ban>=game.round){
      dragging=null;e.preventDefault();return;
    }
    clearFieldForAction();
    e.dataTransfer.effectAllowed='move';
    e.dataTransfer.setData('text/plain',dragging);
  });
  $('battlefield').addEventListener('dragover',e=>{
    if(dragging && canPlanNow() && allyAt(e) && allyAt(e)!==dragging){
      e.preventDefault();e.dataTransfer.dropEffect='move';
    }
  });
  $('battlefield').addEventListener('drop',e=>{
    if(!dragging)return;
    e.preventDefault();
    const first=dragging;dragging=null;chooseSwap(first,allyAt(e));
  });
  $('battlefield').addEventListener('dragend',()=>{dragging=null;});
  function selectAgent(id){
    if(!canPlanNow()||!game.get(id)?.alive)return;
    if(swapMode)return swapClick(id);
    selected=id;pending=hover=null;
    clearFieldForAction();sound('select');render();
  }
  function issue(a){
    if(displacedGuard?.id===a.id || a.c==='B')displacedGuard=null;
    draft.set(a.id,a);
    pending=hover=null;
    sound('stamp');render();
  }
  function chooseCard(c){
    if(!canPlanNow()||swapMode)return;
    const unit=game.get(selected),list=selectable.get(c);
    if(!list && lesson?.number===3 && game.round===2 && unit.key==='S' && c==='K')
      return toast('窃听第 4 轮才恢复。上轮装的窃听器还在，留着黑额度给爆破手。');
    if(!list)return toast(cardNote(unit,c));
    clearFieldForAction();hover=null;
    if(pending?.c===c){pending=null;render();return;}
    if(!list[0].t){
      if(draft.get(unit.key)?.c===c){withoutOrder(unit.key);pending=null;render();}
      else issue(list[0]);
      return;
    }
    pending={id:unit.key,c};sound('select');render();
  }
  function clickSlot(el){
    if(!canPlanNow())return;
    const {side,pos,unit}=el.dataset;
    if(swapMode)return swapClick(side==='ally' && unit);
    if(pending){
      const order=selectable.get(pending.c)?.find(a=>a.t===Number(pos) && sideName[targetSide(a)]===side);
      if(order)return issue(order);
      if(lesson?.row.independent && pending.id==='S' && pending.c==='R' && side==='enemy' && pos==='1')
        return toast('敌 1 不在狙击手射程内。敌 2 和敌 3 都能选。');
      return toast('请选择高亮槽位，或按 Esc 取消瞄准');
    }
    if(side==='ally' && unit)selectAgent(unit);
    else if(lesson?.number===1 && draft.get('C')?.c==='B')toast('蓝牌已生效在草稿里，直接选下一名探员。');
  }
  $('battlefield').addEventListener('click',e=>{const el=e.target.closest('.agent-card');if(el)clickSlot(el);});
  $('battlefield').addEventListener('keydown',e=>{
    if(e.target.matches('.agent-card') && ['Enter',' '].includes(e.key)){e.preventDefault();clickSlot(e.target);}
  });
  $('planStatus').onclick=e=>{const btn=e.target.closest('[data-select]');if(btn)selectAgent(btn.dataset.select);};
  $('commandTitle').onclick=e=>{
    if(!canPlanNow()||!e.target.closest('#clearOrder'))return;
    if(!pending){
      const id=game.get(selected).key;
      if(lesson&&draft.has(id))lesson.actions.add('undo:'+orderCode(draft.get(id)));
      withoutOrder(id);
    }
    pending=hover=null;render();
  };
  $('commandCards').onclick=e=>{const btn=e.target.closest('[data-c]');if(btn)chooseCard(btn.dataset.c);};
  function hint(c){
    if(!canPlanNow() || swapMode || hover===c)return;
    hover=c;
    const el=$('skillHint'),u=game.get(selected);
    el.hidden=!c;
    if(c){
      el.className='suit-'+colors[c];
      const effect=c==='Y'?'基础伤害 · '+(selectable.get(c)||[]).map(a=>{
        const d=u.pos+a.t-1;
        return '敌'+a.t+' '+(d===1?'贴脸 2 伤可推':d===2?'中距 1 伤可拆掩':'远距 1 伤不拆掩');
      }).join(' ／ '):'';
      const intro={R:'强攻 1 伤，可压制黄牌。',B:'格挡一次红。',Y:'',K:'',U:''};
      el.innerHTML='<b>'+icon(colors[c])+u.cards[c]+'</b><span>'+
        ((!selectable.has(c)?'':effect)||intro[c]+brief[u.key][c])+'　'+cardNote(u,c)+'</span>';
    }
    renderBattle();
  }
  for(const event of ['mouseover','focusin'])$('commandCards').addEventListener(event,e=>hint(e.target.closest('[data-c]')?.dataset.c||null));
  for(const event of ['mouseleave','focusout'])$('commandCards').addEventListener(event,()=>hint(null));
  function publicRecord(){
    return {version:G.version,aiVersion:G.aiVersion,debug:!!game.debug,training:!!game.tutorial,
      visibility:'public',rounds:G.replay(state)};
  }
  function downloadRecord(record){
    if(record.visibility!=='public'||record.debug||!record.rounds.length)return;
    const url=URL.createObjectURL(new Blob([JSON.stringify(record,null,2)],{type:'application/json'}));
    const link=document.createElement('a');link.href=url;
    link.download='DEAD-DROP-3-PUBLIC-'+record.rounds.length+'.json';
    link.click();setTimeout(()=>URL.revokeObjectURL(url),2000);
  }
  const beatNames=['双方亮牌','暗箱布置','强攻与反击','霰弹与击退','引爆清理'];
  function render(){
    syncView();
    $('matchPrefsBtn').disabled=!canPlanNow();
    $('reportBtn').hidden=!!lesson;
    $('reportBtn').disabled=busy || (view.phase!=='finished' && view.round===1);
    $('toast').hidden=true;
    $('desk').classList.toggle('watching',busy);
    $('stage').classList.toggle('resolving',busy);
    $('filmControls').hidden=!busy;
    $('lockHint').hidden=view.info.blind || busy || game.phase==='finished' || !!pending || swapMode;
    $('stageTitle').textContent=busy?beatNames[game.beat]:'雨夜港区　/　07 号码头';
    const digits=String(game.round).padStart(2,'0');
    $('roundLabel').innerHTML='回合 <span>'+[...digits].map(d=>'<em>'+d+'</em>').join('')+'</span>';
    $('missionLabel').textContent=game.tutorial?'演练':'正式行动';
    $('sessionTag').textContent=(game.tutorial?'演练':'正式局')+' / '+$('alphaVersion').textContent;
    $('phaseLabel').textContent=({plan:'规划阶段',finished:'行动结束',listen:'全域监听',refresh:'选择刷新'})[view.phase]||beatNames[game.beat];
    $('fieldHint').textContent=busy?'整队指令已锁定':game.phase==='finished'?'行动已结束，可回看电报':'查看敌方意图和锁定槽位';
    renderEnd(); updatePlans(); showIntel(); renderBattle(); renderCommands(); renderReports(); speedLabel(); syncSoundButton(); renderLesson();
  }
  // 教学只负责对照练习目标。开轮、合法性、选择窗口和结算都由 V3 控制。
  const orderCode=a=>a?a.id+a.c+(a.t||''):'';
  function scenario(text){
    return {swap:[],orders:text.split(' ').map(a=>({id:a[0],c:a[1],t:Number(a[2]||0)}))};
  }
  function lessonDirectory(n){
    goHome();
    openBook($('startTraining'));
    selectLesson(n);
    lessonButtons[n-1].focus();
  }
  function look(no,text,focus){
    return lesson.read.has(no)?null:{no,text,focus,read:true};
  }
  function need(no,code,text,wrong){
    const id=code[0],actual=draft.get(id);
    if(orderCode(actual)===code)return null;
    const conflicts=quotaMembers(code[1]).filter(a=>a.id!==id);
    if(conflicts.length>=quotaLimit(quotaSuit(code[1]))){
      const other=conflicts[0];
      return {no,wrong:true,text:people(other.id)+'的「'+orderName(other)+'」占用了本次练习需要的额度，请先撤销这条指令。',
        focus:selected===art[other.id]&&!pending?'#clearOrder':'[data-unit="'+art[other.id]+'"]'};
    }
    const acting=game.get(selected)?.key===id;
    let focus='[data-unit="'+art[id]+'"]';
    if(acting && !swapMode){
      if(pending?.c===code[1]){
        const side=sideName[targetSide(pending)];
        focus='[data-side="'+side+'"][data-pos="'+code[2]+'"]';
      }else focus='[data-c="'+code[1]+'"]';
    }
    return {no,focus,text:actual && wrong?wrong:text,wrong:!!actual};
  }
  function lessonPrompt(){
    const row=lesson.row;
    if(!row.swap && swap.length)return {text:'这轮练习保持原阵型，请撤销换位。',focus:'#undoSwapBtn',wrong:true};
    const step=row.guide();
    if(step)return step;
    if(!complete || pending || swapMode)return {text:'完成当前选择，或按 Esc 取消，再核对整队指令。'};
    return {no:row.seal[0],text:row.seal[1],focus:'#executeBtn',seal:true};
  }
  function focusGuide(selector){
    document.querySelectorAll('.guide-focus').forEach(el=>el.classList.remove('guide-focus'));
    if(selector)document.querySelector(selector)?.classList.add('guide-focus');
  }
  function renderLesson(){
    if(!lesson)return;
    const {number,index,row}=lesson,review=view.phase==='ready';
    $('desk').classList.toggle('lesson-review',review);
    $('lessonSummary').hidden=!review;
    $('leaveLesson').hidden=busy;
    $('guideNext').hidden=$('guideHelp').hidden=true;
    let prompt;
    if(review){
      const last=index===lesson.rounds.length-1;
      $('phaseLabel').textContent='本轮小结';
      $('summaryHeading').textContent='第 '+(index+1)+' 轮　'+row.title;
      $('summaryNotes').replaceChildren(...lesson.notes.map(line=>{
        const p=document.createElement('p');p.textContent=line;return p;
      }));
      prompt=row.review?.()||{text:last?'练习目标已达成。':'本轮已结算。',next:last?'完成本课':'下一轮'};
    }else if(canPlanNow()){
      prompt=lessonPrompt();
      if(!prompt.seal){
        $('executeBtn').disabled=true;
        $('executeBtn').title='请先完成当前练习';
      }
      $('guideHelp').hidden=!prompt.help;
    }else{
      prompt={text:lesson.notes.at(-1)||row.watch||'看揭牌与四拍结算。'};
    }
    $('guideStep').textContent='第 '+number+' 课 · '+(prompt.no?String(prompt.no).padStart(2,'0'):row.title);
    $('guideText').textContent=prompt.text;
    $('tutorialBubble').classList.toggle('correction',!!prompt.wrong);
    focusGuide(prompt.focus);
    if(prompt.read||prompt.next){
      $('guideNext').hidden=false;
      $('guideNext').textContent=prompt.next||'继续';
    }
  }
  function resetLesson(){
    $('courseDone').close();
    const previous=lesson?.radio;
    lesson=null;
    if(previous){
      radioAnchor=previous.anchor;
      setRadioSize(previous.size);
    }
    $('desk').classList.remove('training','lesson-review');
    $('tutorialBubble').hidden=$('lessonSummary').hidden=true;
    $('guideText').textContent=$('guideStep').textContent=$('summaryHeading').textContent='';
    $('summaryNotes').replaceChildren();focusGuide();
  }
  function explainBeat(beat,events){
    const line=lesson.row.beats?.[beat-1];
    const text=typeof line==='function'?line(events):line;
    if(text)lesson.notes.push('第 '+beat+' 拍 · '+text);
  }
  function finishLesson(){
    if(view.phase!=='ready'||lesson.index+1!==lesson.rounds.length||$('courseDone').open)return;
    const n=lesson.number;
    courseIndex[n-1].done=true;
    storage.set(lessonKey(n),true);
    showProgress();
    $('courseTitle').textContent=lessonButtons[n-1].textContent+' · 已完成';
    $('courseProgress').textContent=$('lessonCount').textContent;
    $('courseNotice').textContent=storage.get(lessonKey(n),false)===true?
      '本课已在当前浏览器标记完成。演练不计入正式行动记录。':'浏览器未能保存完成标记，本次打开期间仍可查看。';
    $('courseGallery').hidden=n!==3;
    $('courseDone').showModal();
  }
  $('guideNext').onkeydown=e=>{
    if(e.repeat && ['Enter',' '].includes(e.key))e.preventDefault();
  };
  $('guideNext').onclick=e=>{
    if(!lesson||busy||e.detail>1||$('guideNext').hidden)return;
    const review=view.phase==='ready';
    const step=review?lesson.row.review?.():lessonPrompt();
    if(step?.read){
      lesson.read.add(step.no);
      if(review && logSize>3)foldRadio();
      renderLesson();return;
    }
    if(!review)return;
    clearFieldForAction();
    if(lesson.index+1===lesson.rounds.length)return finishLesson();
    lesson.index++;
    openRound();
  };
  $('guideHelp').onclick=()=>{
    if(!lesson||!canPlanNow())return;
    lesson.hints++;renderLesson();
  };
  $('leaveLesson').onclick=()=>{
    if(lesson)requestLeave('退出教学',()=>lessonDirectory(lesson.number));
  };
  function openRound(){
    if(lesson){
      lesson.row=lesson.rounds[lesson.index];
      if(lesson.row.independent)selected=null;
      lesson.read=new Set();lesson.actions=new Set();lesson.notes=[];lesson.hints=0;
      G.open(state,scenario(lesson.row.enemy));
    }else G.open(state);
    pool=G.plans(state);draft.clear();displacedGuard=dragging=null;swap=[];pending=hover=swapSource=null;swapMode=false;
    lastReveal.clear();
    syncView();
    note(intelText(view.info),'intel');
    if(view.read)note('已被识破 · 本轮中排隐藏，轮末清零','intel');
    publishEvents(view.events.filter(e=>e.type==='alert'||e.type==='exposure'));
    $('intentPool').classList.toggle('jd-blind',view.info.blind);
    render();
  }
  const verdicts={
    win:['行动成功','黑曜石全员退场，灰隼守住了港区。','胜利'],
    loss:['行动失败','灰隼全员退场，港区联络中断。','战败'],
    draw:['双方全灭','第四拍结束时，双方均无人生还。','平局']
  };
  function teamStats(rounds){
    const teams=['ally','enemy'].map(side=>({
      members:game.units.filter(u=>u.side===side),damage:0,guards:0,ultimate:'未使用'
    }));
    for(const {events} of rounds)for(const e of events){
      if(e.type==='hit')teams[G.roles[e.by].side].damage+=e.n;
      if(e.type==='guard')teams[G.roles[e.id].side].guards++;
      if(e.type==='ultimate')teams[G.roles[e.id].side].ultimate=G.roles[e.id].cards.U;
    }
    return teams.map(t=>({...t,alive:t.members.filter(u=>u.alive).length,hp:t.members.reduce((sum,u)=>sum+u.hp,0)}));
  }
  function resultTable(teams){
    const row=(label,value)=>'<tr><td>'+value(teams[0])+'</td><th scope="row">'+label+'</th><td>'+value(teams[1])+'</td></tr>';
    const roster=team=>team.members.map(u=>'<span class="survivor'+(u.alive?'':' retired')+'">'+
      portrait(u.id)+'<span>'+u.name+' · '+(u.alive?u.hp+' HP':'退场')+'</span></span>').join('');
    return '<thead><tr><th scope="col">灰隼 · 我方</th><th>战后统计</th><th scope="col">黑曜石 · 敌方</th></tr></thead><tbody>'+
      row('队员状态',roster)+row('存活人数',t=>t.alive)+row('剩余生命',t=>t.hp)+
      row('造成伤害',t=>t.damage)+row('格挡次数',t=>t.guards)+row('杀手锏',t=>t.ultimate)+'</tbody>';
  }
  // One write keeps the tally, the summaries and their public reports in sync.
  const recordKey='records',recordVersion=1,summaryLimit=100,detailLimit=20;
  const emptyLog=()=>({totals:{win:0,loss:0,draw:0},entries:[]});
  let savedLog=emptyLog(),pendingLog=emptyLog(),recordWarning='';
  function combineLogs(newer,older){
    const totals={};
    for(const key of Object.keys(verdicts))totals[key]=newer.totals[key]+older.totals[key];
    const entries=newer.entries.concat(older.entries).slice(0,summaryLimit).map((entry,i)=>{
      if(i<detailLimit || !entry.report)return entry;
      const {report,...summary}=entry;
      return summary;
    });
    return {totals,entries};
  }
  // Detect accidental changes even inside a nested event without reconstructing any orders.
  function logChecksum(log){
    const text=JSON.stringify(log);
    let sum=2166136261;
    for(let i=0;i<text.length;i++)sum=Math.imul(sum^text.charCodeAt(i),16777619);
    return sum>>>0;
  }
  function validLog({totals,entries}){
    const count=n=>Number.isSafeInteger(n)&&n>=0;
    const results=Object.keys(verdicts);
    if(!Array.isArray(entries)||!results.every(k=>count(totals[k])))return false;
    const total=results.reduce((n,k)=>n+totals[k],0);
    if(!count(total)||entries.length!==Math.min(summaryLimit,total))return false;
    const left={...totals};
    return entries.every(({at,result,rounds,teams,report},i)=>{
      if(!results.includes(result)||--left[result]<0||!count(at)||at>8640000000000000||!count(rounds)||!rounds)return false;
      if(!Array.isArray(teams)||teams.length!==2||!teams.every(t=>count(t.alive)&&t.alive<=3&&count(t.hp)&&count(t.damage)&&count(t.guards)))return false;
      if(i>=detailLimit)return report===undefined;
      return report?.visibility==='public'&&report.training===false&&report.debug===false&&
        Array.isArray(report.rounds)&&report.rounds.length===rounds&&report.rounds.at(-1).result===result&&
        report.rounds.every(r=>count(r.round)&&Array.isArray(r.events)&&r.events.every(e=>
          e.round===r.round&&count(e.beat)&&e.beat<=4&&/^[a-zA-Z]+$/.test(e.type)));
    });
  }
  function readLog(){
    let raw;
    try{raw=storage.read(recordKey);}
    catch{recordWarning='浏览器限制了本地记录。';return false;}
    recordWarning='';
    if(raw===null){savedLog=emptyLog();return true;}
    try{
      const data=JSON.parse(raw);
      if(data.version!==recordVersion){recordWarning='记录版本不兼容，原数据已保留。';return false;}
      if(data.checksum===logChecksum(data.log)&&validLog(data.log)){
        savedLog=data.log;return true;
      }
    }catch{/* A damaged value must never become an empty writable history. */}
    recordWarning='记录损坏，原数据已保留。';
    return false;
  }
  function flushLog(){
    if(!pendingLog.entries.length||!readLog())return;
    const log=combineLogs(pendingLog,savedLog);
    try{storage.write(recordKey,{version:recordVersion,checksum:logChecksum(log),log});}
    catch(error){
      recordWarning=error.name==='QuotaExceededError'?'本地存储空间不足。':'浏览器未能写入记录。';
      return;
    }
    savedLog=log;
    pendingLog=emptyLog();
  }
  function fileMatch(){
    if(!game||game.filed||game.tutorial||lesson||game.debug||view.phase!=='finished')return;
    const report=publicRecord();
    const teams=teamStats(report.rounds).map(({alive,hp,damage,guards})=>({alive,hp,damage,guards}));
    const single=emptyLog();
    single.totals[view.result]++;
    single.entries.push({at:game.finishedAt??Date.now(),result:view.result,rounds:report.rounds.length,teams,report});
    game.filed=true;
    pendingLog=combineLogs(single,pendingLog);
    flushLog();
  }
  root.addEventListener('pagehide',()=>{
    // The judge can finish during the last shot, before the animation has returned.
    if(game&&busy&&G.view(state).phase==='finished')syncView();
    fileMatch();
    flushLog();
  });
  function renderEnd(){
    const finished=view.phase==='finished';
    $('desk').classList.toggle('finished',finished);
    $('reviewActions').hidden=$('debrief').hidden=!finished;
    $('executeBtn').hidden=$('planStatus').hidden=finished;
    if(!finished)return;
    const [title,summary,label]=verdicts[view.result];
    $('resultDialog').dataset.result=view.result;
    $('verdict').textContent=label;
    $('resultRounds').textContent=view.round;
    $('outcome').textContent=$('resultTitle').textContent=title;
    const teams=teamStats(G.replay(state));
    $('summaryLine').textContent=summaryText(view.round,teams);
    $('resultEyebrow').textContent=game.tutorial?'TRAINING / 战术演练':'DEAD DROP / 行动结算';
    $('resultSummary').textContent=summary;
    if(game.filed&&pendingLog.entries.length)$('resultSummary').textContent=recordWarning+'本局未保存，请及时导出公开战报。';
    $('resultStats').innerHTML=resultTable(teams);
  }
  function summaryText(round,teams){
    return '第 '+round+' 轮结束　·　灰隼存活 '+teams[0].alive+' 人　·　黑曜石存活 '+teams[1].alive+' 人';
  }
  function showResult(){
    if(game && view.phase==='finished' && !$('resultDialog').open)$('resultDialog').showModal();
  }
  function startAgain(){
    if(!busy && game && view.phase==='finished')newGame(false);
  }
  $('reviewBtn').onclick=()=>$('resultDialog').close();
  $('returnResult').onclick=showResult;
  $('playAgain').onclick=$('newGameBtn').onclick=startAgain;
  function clearSession(){
    fileMatch();
    resetLesson();
    generation++;
    replayDialog.close();
    clearReplay();
    $('resultDialog').close();$('leaveDialog').close();decision.close();
    $('decisionList').replaceChildren();
    $('decisionHint').textContent=$('decisionIntel').textContent=$('decisionSummary').textContent='';
    decisionValue=displacedGuard=dragging=complete=hovered=null;
    pool=[];swap=[];draft.clear();selectable.clear();
    $('radioFilter').value='all';
    feed.replaceChildren();published=[];logGame=null;reportChoice='all';
    lastReveal.clear();clearTimeout(toastTimer);$('toast').hidden=true;
    $('outcome').textContent=$('summaryLine').textContent='';
    delete $('resultDialog').dataset.result;
    for(const id of ['resultTitle','resultEyebrow','resultSummary','resultStats','verdict','resultRounds'])$(id).replaceChildren();
    $('combatFx').replaceChildren();resetCamera();
  }
  function newGame(tutorial,course=0){
    if(busy)return;
    clearSession();
    busy=paused=skipping=swapMode=false;
    swapSource=hover=pending=swapTween=null;
    $('lobby').hidden=true; $('desk').hidden=false;
    $('menu').open=false;
    $('tutorialBtn').innerHTML=icon('play')+(course?'重学本课':'重新演练');
    $('resultDialog').close();
    selected='cleaner';rateIndex=course?defaults.speed:settings.speed;
    game={tutorial,seed:Date.now().toString(36),logs:[]};
    if(course){
      // 新局首个视图尚未建立。电报先归位，退出时恢复原布局。
      const radio={size:logSize,anchor:radioAnchor};
      radioAnchor=null;setRadioSize(3);
      lesson={number:course,index:0,rounds:courseIndex[course-1].roundsData,radio};
      $('desk').classList.add('training');$('tutorialBubble').hidden=false;
    }
    state=G.create(game.seed);
    radioPosition();
    openRound();
    if(tutorial&&!lesson)openQuickManual();
  }
  function speedLabel(){
    $('speedBtn').innerHTML=icon(rates[rateIndex]>1?'fast':'play')+rates[rateIndex]+'×';
    $('speedBtn').title='切换本局演出速度，当前 '+rates[rateIndex]+'×';
    for(const button of $('matchRates').children)button.setAttribute('aria-pressed',Number(button.value)===rateIndex);
    $('pauseBtn').textContent=paused?'继续':'暂停';
    $('pauseBtn').setAttribute('aria-pressed',paused);
  }
  // A pause freezes the local playhead only. Skipping still calls every step().
  function playhead(duration,draw){
    if(skipping||document.hidden)return Promise.resolve();
    return new Promise(resolve=>{
      let elapsed=0,previous=performance.now(),raf,timer,done=false;
      function finish(){
        if(done)return;
        done=true;cancelAnimationFrame(raf);clearTimeout(timer);
        if(finishShot===finish)finishShot=null;
        resolve();
      }
      function tickFrame(now){
        if(done)return;
        if(skipping||document.hidden)return finish();
        if(!paused){
          elapsed+=Math.max(0,now-previous)*rates[rateIndex];
          const t=clamp(elapsed/duration);
          if(draw){
            try{
              $('shotMeter').style.setProperty('--progress',String(t));
              draw(reduce.matches ? .56 : t,reduce.matches?500:elapsed,t);
            }
            catch(err){console.error('战斗镜头绘制失败',err);return finish();}
          }
          if(t>=1)return finish();
        }
        previous=now;
        raf=requestAnimationFrame(tickFrame);
      }
      function watch(){
        if(done)return;
        if(document.hidden||skipping||(!paused&&performance.now()-previous>1600))return finish();
        timer=setTimeout(watch,1800);
      }
      finishShot=finish;
      timer=setTimeout(watch,1800);tickFrame(previous);
    });
  }
  function interlude(ms){return playhead(ms,null);}
  // Consume only public events. The animation cursor never computes a hit, cost or choice.
  const people=id=>G.roles[id]?.name || '';
  const cueNames={shatter:'黄破蓝',interrupt:'红压黄',parry:'架招',counter:'反击'};
  function eventLine(e,history){
    const who=people(e.id),by=people(e.by),skill=e.c && G.roles[e.id]?.cards[e.c];
    switch(e.type){
      case 'alert': return '警戒 '+e.value+'/3 · '+alertCauses[e.source]+(e.value===3 && !(history||view).read?' · 下轮识破':'');
      case 'resetAlert': return '识破结束 · 警戒清零';
      case 'beat': return '第 '+e.beat+' 拍 · '+beatNames[e.beat];
      case 'edict': return e.removed.length?'镇压令 · 撤销'+people(e.removed[0].id)+'黄牌':'镇压令 · 无黄可封';
      case 'ultimate': return who+' · '+G.roles[e.id].cards.U;
      case 'reveal': return '揭牌 · '+e.orders.map(a=>people(a.id)+' '+describe(a,true)).join('、');
      case 'swap': return e.ids.map(people).join(' ↔ ');
      case 'edit': return e.before===e.after?'全域监听 · 保留原案':'全域监听 · 已改令';
      case 'hit': return by+' '+({mine:'雷击',counter:'反击',red:'强攻',yellow:'霰弹',wall:'撞墙'}[e.source]||'命中')+' → '+who+' −'+e.n;
      case 'death': return who+' 退场';
      case 'layer': return who+' 工事耐久 '+e.left;
      case 'guard': return who+' 为'+people(e.protected)+'格挡'+(e.counter?'并反击':'');
      case 'suppress': return by+' 压制了'+who+'的黄牌';
      case 'miss': return who+' 攻击落空';
      case 'yellow': return by+' '+['仅拆掩','贴脸','中距','远距'][e.form]+(e.demolish?' · 拆掩':'')+(e.shatter?' · 破架招':'')+(e.n?'':' · 0伤');
      case 'stance': return history ? who+' · '+G.roles[e.id].cards.B :
        who+' 架招 · '+(e.wide && game.get(art[e.id]).pos<3?'护自己及后一槽':'护自己');
      case 'fortify': return '工事展开 · 己'+e.t+' 耐久 '+e.hp;
      case 'field': return '连环雷区 · 敌'+e.t+(e.replaced?' 替换工事':' 布雷');
      case 'disarm': return '己'+e.t+' 已清雷';
      case 'deploy': return who+' · '+G.roles[e.id].cards.K+(e.t?' '+sideText[targetSide({...e,c:'K'})]+e.t+(e.ok?' 成功':' 失败'):' · 目标隐蔽');
      case 'identity': return '刺客与'+people(e.partner)+'互换';
      case 'explosion': return sideText[e.side]+e.t+(e.field?' 雷区':' 普通雷')+(e.reason==='end'?'到期':'触发')+(e.victim?'':' · 空槽');
      case 'wireRemoved': return sideText[e.side]+e.t+' 窃听移除';
      case 'push': return who+' 移至 '+e.to+' 号位'+(e.displaced?'，挤换'+people(e.displaced):'');
      case 'ban': return who+' 第 '+e.active+' 轮禁换';
      case 'observe': return who+' 下轮受观测';
      case 'redLimit': return '下轮最多一红';
      case 'cost': if(e.c!=='Y')return who+' '+skill+' · 第 '+e.until+' 轮恢复'; break;
      case 'yellowCost': return who+' '+skill+' · 第 '+e.until+' 轮恢复';
      case 'delay': case 'weakness': return (e.type==='weakness'?'轻虚弱 · ':'延时 · ')+who+' '+skill+' 延至第 '+e.until+' 轮';
      case 'refresh': return (e.team?'团队':who)+'刷新 '+DD.COLOR_NAMES[colors[e.c]]+' · '+e.changed.map(people).join('、');
      case 'refreshVoid': return who+' 无可刷新牌';
      case 'exposure': return e.cleared.length?'阵地暴露 · 已移除有人槽工事 '+e.cleared.length+' 处':'阵地暴露 · 无工事可移除，继续检查';
      case 'idle': if(e.warning)return '再一轮无人失血，随后开轮移除有人槽工事'; break;
      case 'result': return '行动结束 · '+verdicts[e.result][0];
    }
  }
  // 复盘只读结算时已公开的事件。开轮、监听、揭牌分别使用各自的情报快照。
  function replayLine(e,context){
    switch(e.type){
      case 'intel': return (e.read?'开轮 · 已被识破':'开轮情报')+'　'+intelText(e.info,false);
      case 'listen': return '全域监听　'+intelText(e.info,true);
      case 'shot': return people(e.id)+' 射击 → '+people(e.victim)+'（'+e.t+' 号槽）';
      case 'mineComboKill': return people(e.id)+' 被连锁雷击倒';
      case 'idle': if(!e.warning)return '本轮双方共失去 '+e.lost+' 点生命'; break;
      case 'cost': if(e.c==='Y')return people(e.id)+' · '+G.roles[e.id].cards.Y+' 进入冷却'; break;
    }
    return eventLine(e,context);
  }
  const replayDialog=$('replayDialog'), roundPicker=$('replayRound'), replayLog=$('replayLog');
  const periods=['开轮与亮牌',...beatNames.slice(1)];
  let report=null;
  function renderReplay(beat=-1){
    const index=roundPicker.selectedIndex, {events}=report.rounds[index];
    const context={read:events.find(e=>e.type==='intel')?.read};
    $('prevRound').disabled=index===0;
    $('nextRound').disabled=index===report.rounds.length-1;
    for(const button of $('replayBeats').children)button.setAttribute('aria-pressed',Number(button.value)===beat);
    replayLog.innerHTML=periods.map((name,i)=>{
      if(beat!==-1 && i!==beat)return '';
      const lines=events.filter(e=>e.beat===i && e.type!=='beat').map(e=>{
        const text=replayLine(e,context);
        return text?'<li data-event="'+esc(e.type)+'">'+esc(text)+'</li>':'';
      }).join('');
      return '<section><h3>'+(i?'第 '+i+' 拍　':'')+name+'</h3><ul>'+(lines||'<li>本拍无公开行动</li>')+'</ul></section>';
    }).join('');
    replayLog.scrollTop=0;
  }
  function openReplay(){
    if(!game || lesson || busy || replayDialog.open || !['plan','finished'].includes(view.phase))return;
    const record=publicRecord();
    if(!record.rounds.length)return;
    showReplay(record);
  }
  function showReplay(record,historyLabel=''){
    report=record;
    roundPicker.replaceChildren(...report.rounds.map(r=>new Option('第 '+r.round+' 轮',r.round)));
    roundPicker.selectedIndex=report.rounds.length-1;
    const label=historyLabel||(report.training?'演练':'正式局');
    $('replayScope').textContent=label+' · 已结算 '+report.rounds.length+' 轮，仅显示当时已知情报';
    $('returnReplay').textContent=historyLabel?'返回记录':$('resultDialog').open?'返回结算':'返回战场';
    if(!historyLabel&&!$('resultDialog').open)$('menu').querySelector('summary').focus({preventScroll:true});
    renderReplay();
    replayDialog.showModal();
    roundPicker.focus();
  }
  function clearReplay(){
    report=null;
    roundPicker.replaceChildren();
    replayLog.replaceChildren();
    $('replayScope').textContent='';
  }
  $('replayBeats').innerHTML=['整轮',...periods].map((name,i)=>
    '<button value="'+(i-1)+'">'+(i>1?'0'+(i-1)+' ':'')+name+'</button>').join('');
  $('replayBeats').onclick=e=>{
    if(report && e.target.matches('button'))renderReplay(Number(e.target.value));
  };
  roundPicker.onchange=()=>renderReplay();
  $('prevRound').onclick=()=>{roundPicker.selectedIndex--;renderReplay();};
  $('nextRound').onclick=()=>{roundPicker.selectedIndex++;renderReplay();};
  $('reportBtn').onclick=$('resultReplay').onclick=openReplay;
  $('closeReplay').onclick=$('returnReplay').onclick=()=>replayDialog.close();
  replayDialog.onclose=()=>{if(!replayDialog.open)clearReplay();};
  $('savePublic').onclick=()=>{if(replayDialog.open && report)downloadRecord(report);};
  function publishEvents(events){
    for(const e of events){
      const line=eventLine(e);
      if(!line)continue;
      const kind=['alert','resetAlert','edit','reveal','edict','observe','ultimate','redLimit'].includes(e.type)?'intel':
        ['cost','yellowCost','delay','weakness','refresh','refreshVoid'].includes(e.type)?'cost':
        e.type==='beat'?'beat':e.type==='result'?'result':'combat';
      note(line,kind,e.round,e.beat,e.type==='idle' && e.warning);
    }
    renderReports();
  }
  const printAtlas=new Image();
  printAtlas.src='assets/agents-v5.png';
  // The side cuts use the same illustration as the dossier. Flip only when a subject changes side.
  function sideCut(ctx,id,edge,w,h,alpha,ink){
    if(!printAtlas.naturalWidth||!alpha||!(id in sheet))return;
    const i=sheet[id],x=Math.min(w*.22,h*.86),inset=(1-alpha)*x*.4;
    ctx.save();ctx.globalAlpha*=alpha;ctx.translate(edge===1?-inset:w+inset,0);ctx.scale(edge,1);
    ctx.beginPath();ctx.moveTo(0,h*.05);ctx.lineTo(x,h*.05);ctx.lineTo(x*.56,h*.96);ctx.lineTo(0,h*.96);
    ctx.fillStyle='#10141c';ctx.fill();ctx.strokeStyle=ink;ctx.lineWidth=3;ctx.stroke();ctx.clip();
    const d=h*1.17;
    if(i>=3){ctx.translate(x,0);ctx.scale(-1,1);}
    ctx.drawImage(printAtlas,(i%3)*512+6,Math.floor(i/3)*512+6,500,500,(x-d)*.5,-d*.03,d,d);
    ctx.restore();
  }
  function signatureFx(ctx,paint,id,a,targets,t,w,h,removed,preview=false){
    const fade=Math.min(1,t*6,(1-t)*6),r=h*.225,mid=w/2;
    const hue={C:'#ffce70',B:'#ff8745',S:'#63f6d6',W:'#ff674b',I:'#dd8bff',A:'#ec96ff'}[id];
    const ally=sheet[art[id]]<3, edge=id==='B'||!ally?1:-1;
    const u=ease(progress(t,.16,.74)),swing=Math.sin(Math.PI*u);
    ctx.save();ctx.globalAlpha=fade;ctx.lineCap='round';
    if(!preview)sideCut(ctx,art[id],edge,w,h,fade,hue);
    if(id==='S'||id==='I'){
      const listen=id==='S', x=listen?a.x:mid, y=h*.49;
      const sweep=(t*1.6-.7)*Math.PI;
      ctx.save();ctx.translate(x,y);ctx.strokeStyle=hue;
      for(let i=0;i<5;i++){
        const p=(u+i/5)%1;
        ctx.globalAlpha=fade*(1-p);
        if(listen)paint.ring(0,0,p*h*1.44,hue,2,-.9,.9);
        else{
          ctx.save();ctx.rotate(t*6+i*2);ctx.scale(1,.47);
          paint.ring(0,0,(1-p)*h*.72,hue,4,0,Math.PI*1.73);ctx.restore();
        }
      }
      ctx.globalAlpha=fade;
      if(listen){
        ctx.rotate(sweep);ctx.beginPath();ctx.moveTo(0,0);ctx.arc(0,0,w,-.18,0);ctx.closePath();
        ctx.fillStyle='#70ffe02a';ctx.fill();ctx.strokeStyle='#88ffe477';ctx.stroke();
      }else{
        const g=ctx.createRadialGradient(0,0,1,0,0,r*1.4);
        g.addColorStop(0,'#020309');g.addColorStop(.45,'#060313');g.addColorStop(.58,hue);g.addColorStop(1,'#21063300');
        ctx.fillStyle=g;ctx.fillRect(-2*r,-2*r,4*r,4*r);
        for(let i=0;i<22;i++){
          ctx.fillStyle=i%3?'#b567ff8c':'#ff534b';
          ctx.fillRect(r*2*Math.sin(i*43+t*6),r*Math.cos(i*1.6),r*.7,1+i%3);
        }
      }
      ctx.restore();
    }else if(id==='C'||id==='B'){
      targets.forEach((p,i)=>{
        const armed=id==='B',v=progress(t,.17+i*.073,.68+i*.07);
        const x=between(a.x,p.x,v),y=between(a.y,p.y+p.h*.35,v)-Math.sin(Math.PI*v)*r*1.31;
        if(armed){
          ctx.save();ctx.setLineDash([6,7]);ctx.strokeStyle=hue+'b8';ctx.lineWidth=2;
          ctx.beginPath();ctx.moveTo(a.x,a.y);ctx.quadraticCurveTo((a.x+p.x)/2,h*.045,p.x,p.y+p.h*.35);ctx.stroke();ctx.restore();
          paint.ring(x,y,r*.16,'#181823',12);paint.ring(x,y,r*.18,hue,4);
          paint.ring(p.x,p.y+p.h*.35,r*(.52-.18*v),hue,2,-.7+u*3,4.7+u*3);
          paint.spark(x,y,r*.52,hue,progress(v,.75,1));
        }else{
          const hh=p.h*.7*ease(v),base=p.y+p.h*.43;
          ctx.save();ctx.translate(p.x,base);ctx.strokeStyle=hue;ctx.lineWidth=2;
          for(let j=-1;j<=1;j++){
            const top=-hh*(1-.12*Math.abs(j)),left=(j-.5)*r*.58;
            ctx.fillStyle='#172634b6';ctx.fillRect(left,top,r*.57,-top);ctx.strokeRect(left,top,r*.57,-top);
            ctx.fillStyle=hue;ctx.fillRect(left+2,top+4,r*.57-4,3);
          }
          ctx.restore();paint.spark(p.x,base-hh,r*.55,hue,progress(v,.34,1));
        }
      });
    }else if(id==='W'){
      ctx.save();ctx.translate(mid,h*.54);ctx.rotate(-.18);ctx.scale(1.42-.42*u,1.42-.42*u);
      ctx.fillStyle='#32120fbe';ctx.beginPath();ctx.arc(0,0,r,0,tau);ctx.fill();
      paint.ring(0,0,r,'#ff6243',5);paint.ring(0,0,r*.9,hue,1);
      ctx.fillStyle='#ffda52';ctx.beginPath();ctx.moveTo(-r*.51,0);ctx.lineTo(r*.17,-r*.73);ctx.lineTo(r*.07,-r*.11);ctx.lineTo(r*.53,-r*.11);
      ctx.lineTo(-r*.19,r*.68);ctx.lineTo(-r*.1,0);ctx.fill();
      ctx.strokeStyle=hue;ctx.lineWidth=8;ctx.beginPath();ctx.moveTo(-.7*r,-.7*r);ctx.lineTo(.7*r,.7*r);ctx.stroke();ctx.restore();
      if(!preview)paint.tag({x:mid,y:h*.85},removed?people(removed)+' · 黄牌撤销':'无黄可封',hue,fade,0,17);
    }else if(id==='A'){
      ctx.save();ctx.translate(a.x,a.y);ctx.scale(1,.46);
      for(let j=0;j<7;j++)paint.ring(0,0,r*(1+swing+j*.06),j%2?'#b36aff':hue,2,t*10+j,t*10+j+1.7);
      ctx.restore();
      paint.spark(a.x,a.y,r*1.6,hue,progress(t,.15,.92));
    }
    if(!preview){
      const size=Math.min(37,h*.104),x=mid,y=h*.139;
      ctx.translate(x,y);ctx.rotate(-.033);
      ctx.fillStyle='#080b12eb';ctx.beginPath();
      ctx.moveTo(-4*size,-.72*size);ctx.lineTo(4*size,-.86*size);ctx.lineTo(3*size,-.24*size);
      ctx.lineTo(3.8*size,.66*size);ctx.lineTo(-4*size,.82*size);ctx.lineTo(-3.3*size,.38*size);ctx.fill();
      paint.tag({x:0,y:0},'✦ '+G.roles[id].cards.U+' ✦',hue,1,0,size,false);
    }
    ctx.restore();
  }
  function listenStrip(){
    const el=$('listener'),box=el.getBoundingClientRect();
    if(!box.width||!box.height)return;
    const ctx=fit(el,box),paint=film(ctx),start=performance.now();
    const a={x:box.width*.31,y:box.height*.5,h:box.height,r:box.height*.29,dir:1};
    function frame(now){
      if(!decision.open||el.hidden||view.phase!=='listen')return;
      const t=reduce.matches?.52:Math.min(.77,(now-start)/1990);
      ctx.clearRect(0,0,box.width,box.height);
      sideCut(ctx,'sniper',1,box.width,box.height,1,'#65eedb');
      paint.model('sniper',a,'listen',t,now);
      signatureFx(ctx,paint,'S',a,[],t,box.width,box.height,null,true);
      if(!reduce.matches&&t<.77)requestAnimationFrame(frame);
    }
    frame(start);
  }
  function beatShots(events,beat){
    const list=[], orders=view.orders;
    const cast=(a,targets)=>({actor:art[a.id],color:colors[a.c],targets:targets||[{side:sideName[targetSide(a)],pos:a.t}]});
    const add=(type,casts,hits=[])=>list.push({type,casts,hits,special:!!cueNames[type]});
    const hit=e=>({kind:'damage',target:art[e.id],source:art[e.by],amount:e.n,cause:e.source});
    // Build the visual queue in event order. A concealed device has no destination.
    const ultimate=(id,targets=[],extra={})=>{
      list.push({type:signature[id],ultimate:id,casts:[{actor:art[id],color:'black',ultimate:id,targets}],hits:[],...extra});
    };
    if(beat===1){
      // Listener plays in the mandatory choice. Blackout and edict replay only after disclosure.
      if(orders.some(o=>o.c==='U'&&o.id==='I'))ultimate('I');
      if(orders.some(o=>o.c==='U'&&o.id==='W')){
        const removed=view.events.find(e=>e.type==='edict')?.removed[0];
        ultimate('W',[],{removed:removed?.id});
      }
    }
    const stances=events.filter(e=>e.type==='stance').map(e=>{
      const u=game.get(art[e.id]);
      const targets=[u.pos];if(e.wide&&u.pos<3)targets.push(u.pos+1);
      return cast({id:e.id,c:'B'},targets.map(pos=>({side:u.side,pos})));
    });
    if(stances.length)add('defend',stances);
    for(const [i,e] of events.entries()){
      if(e.type==='identity'){
        ultimate('A',[],{move:{side:'enemy',target:'assassin',from:e.from,to:e.to,other:art[e.partner],reason:'identity'}});
      }else if((e.type==='fortify'||e.type==='field')&&e.t===3){
        const ally=e.type==='fortify',side=ally?'ally':'enemy';
        ultimate(ally?'C':'B',[1,2,3].map(pos=>({side,pos})),{tiles:events.filter(x=>x.type===e.type),side});
      }else if(e.type==='deploy'){
        const a={id:e.id,c:'K',t:e.t};
        add('deploy',[e.t?cast(a):{...cast(a,[]),hidden:true}]);
        list.at(-1).build=e;
      }else if(e.type==='explosion'){
        const side=sideName[e.side];
        add('mine',[],[{kind:e.victim?'damage':'explosion',cause:'mine',amount:e.n,
          pos:e.t,side,target:art[e.victim],reason:e.reason,field:e.field}]);
      }else if(e.type==='push'){
        const side=sideName[G.roles[e.id].side];
        list.push({type:'push',casts:[],hits:[],move:{target:art[e.id],other:art[e.displaced],
          side,to:e.to,from:e.to-1,reason:e.reason}});
      }else if(e.type==='death'&&list.length){
        (list.at(-1).deaths??=[]).push(art[e.id]);
      }else if(e.type==='layer'&&list.length){
        list.at(-1).layer=e;
      }else if(e.type==='shot'){
        const a=orders.find(o=>o.id===e.id);
        const impact=events.find(h=>h.type==='hit'&&h.source==='red'&&h.by===e.id);
        const suppressed=events.some(h=>h.type==='suppress'&&h.by===e.id);
        const next=events[i+1]?.type==='layer'?events[i+2]:events[i+1];
        const blocked=next?.type==='guard'&&next.protected===e.victim;
        const yellow=orders.find(o=>o.id===e.victim&&o.c==='Y');
        const d=yellow?game.get(art[yellow.id]).pos+yellow.t-1:0;
        add(suppressed?'interrupt':blocked?'parry':'attack',[cast(a)],impact?[{...hit(impact),d}]:
          [{kind:'block',source:art[e.id],target:art[e.victim],cover:!blocked,guard:blocked&&art[next.id]}]);
      }else if(e.type==='yellow'){
        const a=orders.find(o=>o.id===e.by);
        add(e.shatter?'shatter':'attack',[cast(a)],[{...hit(e),kind:e.n?'damage':'zero',brokeCover:e.demolish,form:e.form}]);
      }else if(e.type==='miss'){
        const a=orders.find(o=>o.id===e.id);
        add('attack',[cast(a)],[{kind:'miss',side:sideName[targetSide(a)],pos:a.t}]);
      }else if(e.type==='hit' && !['red','yellow','mine'].includes(e.source)){
        add(e.source==='counter'?'counter':e.source==='wall'?'wall':'mine',[],[hit(e)]);
      }
    }
    return list;
  }
  function clearCue(){
    $('shotInfo').hidden=true;
    $('shotMeter').style.setProperty('--progress','0');
    delete $('combatFx').dataset.shot;
  }
  function describeShot(shot,index,total){
    const cast=shot.casts[0],event=shot.hits[0];
    const actor=cast?.actor||shot.move?.target||event?.source||event?.target;
    const title=shot.ultimate?G.roles[shot.ultimate].cards.U:
      shot.type==='mine'?(event.field?'连环雷区':'地雷引爆') :
      shot.type==='push'?({chain:'连锁击退',retreat:'闪身后撤'})[shot.move.reason]||'击退':
      shot.type==='defend'?shot.casts.map(c=>nameOf(c)).join(' / '):
      cast?nameOf(cast)+(cueNames[shot.type]?'  ·  '+cueNames[shot.type]:''):cueNames[shot.type]||'撞墙';
    const tone=shot.type==='mine'?'#ff9d57':light[shot.type==='counter'?'counter':cast?.color]||'#ffce81';
    $('shotInfo').parentElement.style.setProperty('--cue',tone);
    $('shotFace').hidden=!actor||shot.casts.length>1;
    $('shotFace').innerHTML=actor?portrait(actor):'';
    $('shotName').textContent=(actor&&shot.casts.length<2?definition(actor).name+'　':'')+title;
    $('shotNumber').textContent=String(index+1).padStart(2,'0')+' / '+String(total).padStart(2,'0');
    $('shotInfo').hidden=false;
    $('stageTitle').textContent=beatNames[game.beat];
    $('combatFx').dataset.shot=shot.type;
    return shot.ultimate?2100:shot.special?1960:({defend:1160,deploy:1370,push:820,mine:1150})[shot.type]||1240;
  }
  async function playBeat(events,beat){
    if(skipping)return;
    clearCue();
    const shots=beatShots(events,beat);
    const titles=beat===1?view.orders.filter(a=>a.c==='U'||a.c==='K').map(a=>orderName(a)):[];
    $('stageTitle').textContent=beatNames[beat]+(titles.length?' · '+titles.join(' / '):'');
    if(!shots.length||titles.length)await interlude(titles.length?900:460);
    const board=positions();
    for(const [index,shot] of shots.entries()){
      if(skipping)break;
      const duration=describeShot(shot,index,shots.length);
      let sounded=false,fired=false;
      const onset=({mine:.19,shatter:.406,interrupt:.396,counter:.56,push:.22})[shot.type]||.46;
      const cue=({shatter:'shatter',interrupt:'interrupt',counter:'clash',parry:'clash',mine:'mine',defend:'flip',push:'push',deploy:'deploy'})[shot.type]||
        (shot.ultimate?shot.type:shot.hits[0]?.kind==='miss'?'flip':'hit');
      await timeline($('combatFx'),duration,(paint,t,time,ctx,elapsed)=>{
        if(!fired&&elapsed>.25&&['red','yellow'].includes(shot.casts[0]?.color)){fired=true;sound('shot');}
        filmFrame(ctx,paint,board,shot,t,time);
        if(!sounded&&elapsed>=onset){sounded=true;sound(cue);}
      });
      finishVisual(board,shot);
      delete $('combatFx').dataset.shot;
      resetCamera();
    }
  }
  function lockActions(locked){
    busy=locked;paused=skipping=false;swapTween=null;
    clearCue();
    $('menu').open=false;
    for(const id of ['restartBtn','tutorialBtn','homeBtn','galleryBtn','helpBtn','reportBtn','matchPrefsBtn'])$(id).disabled=locked;
    $('filmControls').hidden=!locked;
  }
  // Only engine-authorized complete plans and refresh colors are offered here.
  // The dialog owns one decision. A second refresh requires a new selection.
  const decision=$('decision');
  let decisionValue=null;
  function decisionOptions(){
    if(view.phase==='listen'){
      const original=G.key(view.draft);
      return view.choice.map(p=>{
        const value=G.key(p);
        if(value===original)return {value,label:'保留原案',note:'不修改任何指令',original:true};
        const changed=p.orders.find(a=>!view.draft.orders.some(b=>sameOrder(a,b)));
        const prior=view.draft.orders.find(a=>a.id===changed.id);
        return {value,label:people(changed.id)+' · '+describe(changed),note:'原令　'+describe(prior)};
      }).sort((a,b)=>Number(!!b.original)-Number(!!a.original));
    }
    return view.choice.map(c=>{
      const affected=Object.values(view.units).filter(u=>!u.side && u.hp>0 &&
        (view.reward.team || u.id===view.reward.id) && u.ready[c]>view.round+1);
      return {value:c,label:'刷新 · '+DD.COLOR_NAMES[colors[c]],
        note:affected.map(u=>people(u.id)+' '+G.roles[u.id].cards[c]).join('、')};
    });
  }
  function selectDecision(button){
    decisionValue=button?.dataset.value || null;
    for(const el of $('decisionList').children)el.setAttribute('aria-pressed',el===button);
    const correction=button && lesson?.row.decisionError?.(decisionValue);
    $('confirmDecision').disabled=!button||!!correction;
    if(correction){$('decisionSummary').textContent=correction;return;}
    $('decisionSummary').textContent=button?'已选　'+button.firstElementChild.textContent:'请选择一个牌色';
  }
  function requestDecision(){
    paused=skipping=false;
    render();
    $('filmControls').hidden=true;
    clearCue();
    const listen=view.phase==='listen', options=decisionOptions();
    $('decisionTitle').textContent=listen?'全域监听':view.reward.team?'首次反击 · 全队刷新':people(view.reward.id)+' · 个人刷新';
    $('decisionRound').textContent='第 '+view.round+' 轮';
    $('decisionHint').textContent=listen
      ?options.length>1?'站位与整备名单已锁定。可改一名队友的一条普通指令，也可保留原案。':'没有可修改的指令。查看情报后，确认保留原案。'
      :'选择一个颜色，将对应冷却提前至下一轮。后续轻虚弱仍会生效。';
    if(lesson?.row.decision)$('decisionHint').textContent=lesson.row.decision;
    $('decisionIntel').textContent=listen?'敌令　'+intelText(view.info):'';
    if(listen){
      note('全域监听 · '+intelText(view.info),'intel');
      renderReports();
    }
    $('decisionList').innerHTML=options.map(o=>'<button type="button" data-value="'+esc(o.value)+'"><b>'+
      esc(o.label)+'</b><small>'+esc(o.note)+'</small></button>').join('');
    $('confirmDecision').textContent=listen?'确认指令':'确认刷新';
    selectDecision(listen?$('decisionList').firstElementChild:null);
    $('listener').hidden=!listen;
    decision.showModal();
    if(listen){listenStrip();sound('decrypt');}
    $('decisionList').scrollTop=0;
    $('decisionList').firstElementChild.focus({preventScroll:true});
  }
  decision.addEventListener('cancel',e=>e.preventDefault());
  $('decisionList').onclick=e=>{
    const button=e.target.closest('[data-value]');
    if(decision.open && button)selectDecision(button);
  };
  $('confirmDecision').onclick=()=>{
    if(!decision.open || !decisionValue || $('confirmDecision').disabled || !['listen','refresh'].includes(view.phase))return;
    const choice=decisionValue,refresh=view.phase==='refresh',offset=view.events.length;
    decisionValue=null;
    $('confirmDecision').disabled=true;
    G.choose(state,choice);
    decision.close();
    if(refresh)publishEvents(G.log(state).slice(offset));
    advance();
  };
  function advance(){
    syncView();
    if(view.phase==='ready'){
      lockActions(false);
      if(lesson){
        if(logSize!==3||radioAnchor){radioAnchor=null;setRadioSize(3);}
        render();
      }else openRound();
      return;
    }
    if(view.phase==='finished'){
      lockActions(false);
      game.finishedAt=Date.now();
      fileMatch();
      render();selectLog('all');showResult();return;
    }
    if(['refresh','listen'].includes(view.phase)){requestDecision();return;}
    if(view.phase==='resolve')resolveRound(generation);
  }
  async function resolveRound(token){
    render();
    publishEvents(view.events.slice(view.events.findIndex(e=>e.type==='intel')+1).filter(e=>!e.beat));
    sound('flip');
    for(const el of $('intentPool').children)animated(el,[{transform:'rotateY(85deg)'},{transform:'rotateY(0)'}],440);
    await interlude(840);
    while(token===generation && view.phase==='resolve'){
      const beat=view.beat+1;
      game.beat=beat;
      $('phaseLabel').textContent=$('stageTitle').textContent=beatNames[beat];
      renderReports();
      const events=G.step(state);
      try{await playBeat(events,beat);}
      catch(error){console.error('演出失败，继续结算',error);clearCue();resetCamera();}
      if(token!==generation)return;
      publishEvents(events);
      syncView();
      if(lesson)explainBeat(beat,events);
      if(view.phase==='resolve'){render();await interlude(lesson?.row.beats?.[beat-1]?1650:210);}
    }
    if(token===generation)advance();
  }
  $('executeBtn').onclick=()=>{
    if(!canPlanNow() || !complete || pending || swapMode || (lesson&&!lessonPrompt().seal))return;
    clearFieldForAction();
    lockActions(true);$('executeBtn').disabled=true;
    try{G.commit(state,complete);}
    catch(error){lockActions(false);render();toast(error.message);return;}
    advance();
  };
  $('speedBtn').onclick=()=>{
    if(!busy||skipping||view.phase!=='resolve')return;
    rateIndex=(rateIndex+1)%rates.length;speedLabel();
  };
  $('pauseBtn').onclick=()=>{if(busy&&!skipping){paused=!paused;if(paused)silence();speedLabel();}};
  $('skipBtn').onclick=()=>{
    if(!busy||skipping||view.phase!=='resolve')return;
    skipping=true;paused=false;silence();finishShot?.();
  };
  // Catalogue order follows the engine's red, yellow, blue, black card order.
  // These names select artwork only. Outcomes always come from step.events.
  const signature={C:'fortress',B:'minefield',S:'listen',W:'edict',I:'blackout',A:'identity'};
  const moveOf=c=>signature[c.ultimate]||techniques[c.actor][DD.COLORS.indexOf(c.color)];
  const techniques = {
    cleaner:    [null, 'breach', 'escort', 'repair'],
    bomber:     ['scatter', 'shock', null, 'charge'],
    sniper:     ['scope', null, 'veil', 'wire'],
    warden:     ['salvo', 'ram', 'bastion', 'curtain'],
    inquisitor: [null, 'ray', 'psyche', 'jam'],
    assassin:   ['hunt', 'blink', null, 'trip']
  };
  const light = {red:'#d4554e',yellow:'#c89b4f',blue:'#6392b4',black:'#8e7ca6',counter:'#ddd5c5'};
  const clamp = v => Math.min(1,Math.max(0,v));
  const progress = (v,a,b) => clamp((v-a)/(b-a));
  const tau = Math.PI*2;
  const reduce = root.matchMedia('(prefers-reduced-motion: reduce)');
  // Local model space: boots at y=0, forward is +x. Mirror only at the stage boundary.
  const actors = (() => {
    const ink='#0a0c0f', edge='#d8d0c0', chalk='#ece5d6', steel='#7d858d';
    const uniforms = {
      cleaner:    ['#14171c','#262b32','#545b64','#8b939b','#cfc6b7','#7e776c'],
      bomber:     ['#171a1f','#2c3138','#5a6068','#968e82','#cbc1b0','#7e756a'],
      sniper:     ['#12151a','#242930','#505760','#a8a092','#d8d0c2','#867f74'],
      warden:     ['#121418','#262b32','#5c636d','#b62d28'],
      inquisitor: ['#13151a','#242930','#525861','#b22c27','#d7cfc1','#877f76'],
      assassin:   ['#111317','#22262c','#4e545d','#a42823','#c9c0b0','#787066']
    };
    const paths=new Map();
    const rad=Math.PI/180;
    const rotate=([x,y],a)=>[x*Math.cos(a*rad)-y*Math.sin(a*rad),x*Math.sin(a*rad)+y*Math.cos(a*rad)];
    const plus=([x,y],[u,v])=>[x+u,y+v];
    const mix=(a,b,t)=>a+(b-a)*t;
    const blend=(a,b,t)=>[mix(a[0],b[0],t),mix(a[1],b[1],t)];
    const smooth=x=>x*x*(3-2*x);
    const ramp=(t,a,b)=>smooth(progress(t,a,b));
    const pulse=(t,a,b,c,d)=>ramp(t,a,b)*(1-ramp(t,c,d));
    const roleScale={cleaner:1,bomber:.98,sniper:.98,warden:1.055,inquisitor:.99,assassin:.99};
    const rests={
      // forward lean, hip height, boot spread, trigger hand, barrel angle, off hand
      cleaner:    [ 4,102,27, [22,19],  30, [21,23]],
      bomber:     [ 6, 98,30, [ 6,18], -16, [34,10]],
      sniper:     [ 3,102,24, [ 9,19],  26, [31,26]],
      warden:     [ 6, 99,31, [16,14], -12, [31,22]],
      inquisitor: [-3,105,19, [21,21], -22, [25,-6]],
      assassin:   [14, 91,35, [ 5,25],  18, [34,14]]
    };
    // Every action sets independent contacts for both hands and boots.
    // The common pose blends to the chosen technique, then returns to rest.
    function pose(id,k,t,clock,hit=0,guard=0,counter=0) {
      const phase=clock*.0028+sheet[id]*1.761;
      const breath=Math.sin(phase), sway=Math.cos(phase*.84);
      const [pitch,height,spread,grip,angle,free]=rests[id];
      const p={shift:0, lift:0, hip:[breath*.8,-height-breath*.95], pitch:pitch+.8*sway,
        head:1.4*breath, hand:plus(grip,[sway,1.5*breath]), angle:angle+sway*1.9,
        off:plus(free,[0,sway*1.2]), rear:[-spread,-8], lead:[spread,-9], boot:0,
        flex:3*sway, shield:7, roll:0, flash:0, prop:'', hide:false, open:false,
        step:0, blade:0, eyes:Math.cos(phase*.61)>.9985};
      const wind=pulse(t,.01,.17,.17,.37), thrust=pulse(t,.16,.385,.55,.95);
      const fire=pulse(t,.02,.20,.59,.96), brace=pulse(t,.015,.215,.69,.98);
      const recoil=(start,len=.19)=>pulse(t,start,start+.046,start+.06,start+len);
      // Hold the weapon in world space while the hips rotate.
      const aim=(a,x,y,deg)=>{p.hand=blend(p.hand,[x,y],a);p.angle=mix(p.angle,deg,a);};
      const reach=(a,x,y)=>{p.off=blend(p.off,[x,y],a);};
      const step=(a,d,h=0)=>{p.lead[0]+=a*d;p.lead[1]-=h*Math.sin(Math.PI*a);};
      // Stagger idle gestures. Keep both soles grounded and shoulders driving the grips.
      if(!k && !hit && !guard && !counter){
        const a=Math.pow((1+Math.sin(phase*.58))/2,5);
        if(id==='sniper'){aim(a,17,2,12);p.head-=6*a;p.pitch+=4*a;}
        if(id==='cleaner'){aim(a,14,9,-19);p.head+=5*a;reach(a,23,7);}
        if(id==='bomber'){aim(a,7,11,-30);p.pitch-=6*a;p.hip[1]+=3*a;p.head-=4*a;}
        if(id==='warden'){p.shield-=9*a;reach(a,40,20);p.head+=4*a;}
        if(id==='inquisitor'){reach(a,21,-15);p.head+=8*a;p.pitch-=3*a;}
        if(id==='assassin'){p.hip[1]+=6*a;p.pitch+=5*a;aim(a,12,22,4);p.blade-=18*a;}
      }
      function throwGear(prop,low) {
        p.prop=prop;
        const lift=low?17:-32;
        const release=pulse(t,.19,.34,.46,.82);
        aim(wind,-28,lift,-83);aim(release,46,low?28:-14,0);
        reach(fire,10,32);
        p.pitch+=-wind*18+release*20;
        p.hip[0]+=12*release-6*wind;
        p.hip[1]+=(low?29:10)*fire;
        p.head-=9*release;p.open=t>.3&&t<.76;
        p.hide=t>.025&&t<.865;
        if(t>=.30)p.prop='';
        step(fire,12,10);
        p.flex+=wind*17-release*30;
      }
      switch(k) {
        case 'fortress': {
          const slam=pulse(t,.28,.42,.62,.96);
          p.hide=true;p.prop='can';aim(wind,4,-34,-55);aim(slam,28,43,15);
          reach(fire,45,-6);p.pitch+=-16*wind+26*slam;p.hip[1]+=39*slam;
          p.rear=blend(p.rear,[-5,-8],slam);step(brace,16,9);p.flex-=35*slam;break;
        }
        case 'minefield':
          p.hide=true;p.prop='relay';aim(wind,-18,-24,-35);aim(thrust,46,-3,18);
          reach(fire,22,22);p.open=t>.39&&t<.68;p.pitch+=22*thrust-20*wind;
          p.hip[1]+=18*thrust;step(brace,21,12);p.flex-=26*fire;break;
        case 'listen':
          p.hide=true;p.prop='relay';aim(brace,-6,-19,-16);
          reach(brace,39,6);p.head+=17*brace;p.pitch+=10*brace;
          p.hip[1]+=31*brace;p.rear=blend(p.rear,[-16,-8],brace);p.flex+=32*brace;break;
        case 'edict':
          reach(brace,34,36);p.shield+=32*wind-7*thrust;
          aim(wind,41,-2,0);aim(thrust,8,-42,-85);p.head-=21*thrust;
          p.hip[1]+=16*wind;p.pitch-=13*thrust;step(brace,12,8);break;
        case 'blackout':
          p.prop='screen';reach(brace,32,-15);aim(wind,8,-11,0);aim(thrust,39,-38,-60);
          p.pitch-=15*thrust;p.head-=12*thrust;p.open=true;
          step(brace,24,13);p.flex-=43*thrust;break;
        case 'identity':
          p.hip[1]+=28*wind;p.pitch+=38*wind-9*thrust;p.flex-=55*fire;
          p.lift=thrust*.094;aim(fire,38,-8,-38);reach(fire,-31,8);p.blade=164*fire;
          p.rear[1]-=34*thrust;p.lead[1]-=13*thrust;p.roll=-8*thrust;break;
        case 'breach': {
          const kick=recoil(.42,.28);
          p.step=pulse(t,.15,.43,.59,.95)*.72;
          p.hip[1]+=wind*19+thrust*8;p.pitch+=wind*20+thrust*7-kick*22;
          aim(wind,4,13,45);aim(thrust,38-kick*13,-8-kick*7,-23*kick);
          reach(thrust,52,-12);p.flash=kick;step(fire,17,14);
          p.rear[1]-=wind*19;p.flex+=thrust*31;break;
        }
        case 'escort':
          aim(brace,6,14,-46);reach(brace,61,-5);
          p.hip[1]+=18*brace;p.hip[0]+=10*brace;p.pitch+=9*brace;
          p.open=true;p.shield-=16*brace;step(brace,19,8);break;
        case 'repair':
          throwGear('can',true);reach(thrust,31,24);p.pitch+=9*thrust;
          p.rear=blend(p.rear,[-17,-8],fire);p.hip[1]+=16*fire;break;
        case 'scatter': {
          const kick=recoil(.245,.29);
          aim(fire,12-10*kick,1-kick*3,-14*kick);
          p.pitch+=13*fire-18*kick;p.head+=3*fire;
          p.hip[1]+=13*fire;p.hip[0]-=7*kick;
          p.flash=kick;p.pump=pulse(t,.52,.67,.69,.81);step(fire,17,7);break;
        }
        case 'shock': {
          const kick=recoil(.23,.32);
          aim(fire,18-kick*11,9,-24-12*kick);
          p.hip[0]-=14*fire;p.hip[1]+=22*fire;p.pitch+=12*fire-19*kick;
          p.flash=kick;step(fire,10,8);p.head-=10*fire;break;
        }

        case 'charge': throwGear('mine',true);p.rear[0]+=fire*29;p.pitch+=15*fire;break;
        case 'scope': {
          const kick=recoil(.265,.26);
          aim(fire,9-8*kick,1,-5*kick);p.hip[1]+=33*fire;p.hip[0]-=4*fire;
          p.rear=blend(p.rear,[-42,-8],fire);step(fire,21,9);
          p.pitch+=13*fire-5*kick;p.head+=12*fire;p.flash=kick;p.kneel=fire;break;
        }

        case 'veil':
          p.hip[1]+=35*brace;p.pitch+=25*brace;p.head-=12*brace;
          p.shift=-.11*brace;p.flex+=40*brace;aim(brace,3,18,4);
          p.rear=blend(p.rear,[-52,-9],brace);p.lead=blend(p.lead,[40,-9],brace);break;
        case 'wire':
          throwGear('relay',false);reach(fire,9,-23);p.head+=14*fire;
          p.pitch-=9*thrust;break;
        case 'salvo': {
          const kick=recoil(.19,.155)+recoil(.34,.15)+recoil(.49,.19);
          aim(fire,31-7*kick,-1,-10*kick);reach(fire,35,35);
          p.shield+=fire*16;p.pitch+=8*fire-3*kick;p.hip[1]+=14*fire;
          p.flash=kick;step(fire,10,7);break;
        }
        case 'ram':
          p.step=pulse(t,.14,.50,.63,.97);
          reach(thrust,57,11);p.shield-=19*thrust;aim(wind,-4,18,40);aim(thrust,32,-3,-8);p.flash=recoil(.46,.22);
          p.hip[1]+=14*fire;p.hip[0]+=15*thrust;p.pitch+=15*thrust;
          p.rear[1]-=23*thrust;step(thrust,13,19);break;
        case 'bastion':
          reach(brace,41,14);p.shield-=8*brace;
          p.hip[0]+=10*brace;p.hip[1]+=25*brace;aim(brace,17,21,40);
          p.pitch+=8*brace;step(brace,16,11);break;
        case 'curtain':
          p.hip[1]+=11*brace;reach(wind,29,-22);reach(thrust,45,27);
          p.shield+=wind*39-thrust*9;
          aim(brace,42,-26,-52);p.head-=16*wind;step(brace,14,9);break;
        case 'ray':
          aim(wind,11,-22,-33);aim(thrust,46,-8,0);reach(fire,-7,28);
          p.flash=recoil(.35,.27);p.pitch+=-10*wind+19*thrust;p.hip[0]+=7*thrust;
          p.flex-=36*thrust;step(fire,14,5);break;
        case 'psyche':
          aim(brace,37,-13,-56);reach(brace,39,10);
          p.pitch-=7*brace;p.head+=12*brace;p.open=true;
          p.hip[1]+=7*brace;step(brace,15,8);break;
        case 'jam':
          aim(brace,8,-25,-58);reach(brace,32,6);p.prop='screen';
          p.head+=13*brace;p.pitch+=5*brace;
          p.angle+=Math.sin(t*21)*8*brace;break;
        case 'hunt': {
          const kick=recoil(.33,.22);
          p.hip[1]+=wind*28+thrust*12;p.step=thrust*.44;
          p.pitch+=wind*17-10*thrust-kick*9;p.flex-=36*thrust;
          aim(wind,3,28,-90);aim(thrust,45,-12-kick*7,-kick*17);
          reach(thrust,-23,31);p.blade=111*thrust;p.flash=kick;
          step(thrust,14,18);p.rear[1]-=thrust*14;break;
        }
        case 'blink': {
          const kick=recoil(.36,.23);
          p.step=pulse(t,.12,.37,.51,.83)*.83;p.lift=Math.sin(fire*Math.PI)*.083;
          aim(wind,-16,-23,-110);aim(thrust,42-kick*6,2,-kick*19);reach(fire,-13,25);
          p.pitch+=-18*wind+16*thrust;p.flex-=36*thrust;p.flash=kick;
          p.hip[1]+=23*thrust;p.rear[1]-=thrust*21;step(fire,13,10);break;
        }
        case 'trip':
          throwGear('trip',true);p.flex-=16*fire;
          p.rear[0]-=18*fire;p.lead[0]+=12*fire;p.hip[0]-=13*fire;
          p.pitch+=7*fire;reach(fire,-24,16);break;
      }
      if(counter>0){
        aim(counter,id==='sniper'?9:39,-5,-4);reach(counter,32,16);
        p.pitch+=10*counter;p.flash=Math.max(counter,p.flash);
        if(id==='inquisitor')p.open=true;
      }
      if (guard) {p.hip[0]-=6*guard;p.pitch-=6*guard;p.off[0]-=7*guard;}
      if (hit) {
        p.pitch-=24*hit;p.head-=16*hit;p.hip[0]-=10*hit;p.hip[1]+=9*hit;
        p.angle-=23*hit;p.flex+=23*hit;p.eyes=true;
      }
      return p;
    }
    function draw(ctx,id,point,k,t,clock,response={},target) {
      const p=pose(id,k,t,clock,response.hit,response.guard,response.counter);
      const [dark,mid,lit,accent,skin,shade]=uniforms[id];
      const brute=id==='warden', punk=id==='bomber', rogue=id==='assassin';
      const femme=id==='inquisitor', scout=id==='sniper', chief=id==='cleaner';
      const longGun=(scout||punk)&&!p.hide;
      const direction=point.dir || (sheet[id]<3?1:-1);
      const h=point.h, unit=h/230*roleScale[id];
      const gap=target ? target.x-point.x : 0;
      const travel=Math.sign(gap)*Math.max(0,Math.abs(gap)-unit*(k==='breach'?92:105))*p.step*(1-(point.close||0)*.84);
      const x=point.x+travel+direction*h*p.shift;
      const floor=point.y+h*.478-h*p.lift;
      function path(d) {
        if (!paths.has(d)) paths.set(d,new Path2D(d));
        return paths.get(d);
      }
      function part(d,color,outline=ink,w=2.2) {
        const trace=path(d);
        if(color){ctx.fillStyle=color;ctx.fill(trace);}
        if(outline){ctx.lineWidth=w;ctx.strokeStyle=outline;ctx.stroke(trace);}
      }
      const paint=(d,c)=>part(d,c,null);
      const seam=(d,c=ink,w=1.5)=>part(d,null,c,w);
      function dot(x,y,r,c,ry=r) {
        ctx.beginPath();ctx.ellipse(x,y,r,ry,0,0,tau);ctx.fillStyle=c;ctx.fill();
      }
      function at(pos,angle,fn,sx=1,sy=1) {
        ctx.save();ctx.translate(pos[0],pos[1]);ctx.rotate(angle*rad);ctx.scale(sx,sy);fn();ctx.restore();
      }
      function face() {
        if (brute) {
          // Cold War riveted matte dark-steel riot helmet with unlit shadowed eye slit
          part('M-24 -14L-25 -32Q-22 -49 -3 -50L15 -47L25 -37L25 -19L19 -3L8 2L-8 0Z',dark);
          paint('M-22 -31L-17 -41L-4 -48L14 -45L22 -37L9 -41L-7 -40L-15 -31Z',lit);
          seam('M-19 -39Q-3 -49 16 -43',edge,1.8);
          // Heavy riveted brow band
          part('M-25 -34L25 -36L26 -27L-24 -25Z',mid);
          seam('M-22 -31L22 -33',lit,1.4);
          dot(-16,-30,1.6,edge);dot(-4,-31,1.6,edge);dot(10,-32,1.6,edge);dot(20,-32,1.6,edge);
          // Deep dark unlit visor slit (NO glowing LED)
          part('M-18 -27L24 -29L24 -20L-17 -19Z',ink);
          seam('M-14 -26L21 -28','#495059',1.1);
          // Bolted lower steel faceplate
          part('M-13 -19L23 -20L20 -4L9 2L-6 -1Z',mid);
          paint('M-9 -17L10 -18L6 -5L-3 -3Z',lit);
          seam('M8 -18L6 -1',ink,1.8);
          dot(-6,-11,1.5,ink);dot(16,-12,1.5,ink);
          // Rear neck skirt guard
          part('M-27 -27L-17 -28L-12 -11L-18 -4L-28 -11Z',mid);
          seam('M-26 -24L-25 -12',lit,1.3);return;
        }
        if(rogue){
          // Deep charcoal rain hood + matte black cloth mask + cold natural shadowed male eyes (NO cybernetic eye)
          part('M-30 -4L-28 -26Q-24 -45 -8 -50L12 -47L28 -28L22 -7L7 5L-12 7Z',mid);
          paint('M-27 -17L-22 -37L-8 -48L11 -45L20 -35L-4 -41L-18 -31Z',lit);
          seam('M-24 -28Q-16 -46 8 -46',edge,1.8);
          // Deep hood shadow interior
          part('M-19 -14L2 -36L26 -28L19 -4L3 4Z',ink);
          // Brow & cold deep-set natural eyes
          paint('M-5 -27L17 -26L15 -16L-6 -16Z',shade);
          paint('M-2 -25L15 -24L13 -19L-2 -19Z',skin);
          seam('M-4 -25L7 -24L16 -25',ink,2.8);
          if(!p.eyes){
            part('M1 -21L13 -21L11 -18L3 -18Z',chalk,ink,1.1);
            dot(8,-20,1.6,ink);
          } else seam('M1 -20L12 -20',ink,1.8);
          // Matte charcoal cloth lower-face mask
          part('M-11 -15L11 -18L22 -12L17 -1L7 5L-6 1Z',dark);
          paint('M-6 -14L10 -16L19 -12L6 -11L-1 -6Z','#343a42');
          seam('M-4 -9L15 -10',ink,1.4);
          part('M-30 -2L-22 -24L-3 -38L-14 -10L-10 6Z',dark);return;
        }
        if(scout) {
          // Dark sleek high ponytail (no cyan glow, no gold tie)
          at([-12,-36],p.flex*.58-4,()=>{
            part('M1 -1Q-20 -11 -29 10Q-39 32 -60 25Q-50 34 -32 30L-44 37Q-21 35 -17 15L-8 7Z',dark);
            paint('M-52 30Q-32 29 -25 12Q-20 2 -10 0L-18 8L-26 25Z',lit);
            seam('M-48 28Q-30 28 -24 10L-15 1',edge,1.2);
          });
          dot(-13,-36,4.2,'#2f353d');
        }
        if(femme){
          // Ash-silver chin-length bob back layer
          part('M-24 2L-23 -32Q-20 -48 0 -47Q22 -46 23 -24L25 1L9 -2L-14 5Z','#b5aea4');
          paint('M-21 -23L-4 -26L15 -25L23 0L3 -4L-21 2Z','#6c6864');
        }
        part('M-10 -21L10 -16L5 6L-11 8Z',shade);
        part('M-16 -28L-9 -38L10 -38L19 -31L19 -21L23 -14L19 -13L18 -4L11 0L0 -3L-10 -12L-18 -17Z',skin);
        paint('M-16 -28L-6 -27L-3 -14L9 -4L1 -4L-8 -10L-17 -17Z M9 -20L16 -23L18 -18L14 -16Z',shade);
        seam('M20 -14L16 -13L17 -17',shade,1.15);
        part('M-10 -18Q-15 -26 -18 -20Q-19 -14 -12 -12',skin,ink,1.3);
        if(chief) {
          // Cleaner: weathered charcoal beard + swept-back graying dark hair
          paint('M-12 -18L-3 -7L8 -6L13 -10L19 -10L18 -3L12 1L2 -1L-8 -8Z','#2d3138');
          seam('M1 -6L7 -2M-4 -10L4 -5','#6c6e70',1.3);
          seam('M5 -19L2 -10',shade,1.6);
          part('M-14 -14L-24 -28L-20 -36L-24 -41L-11 -40L-14 -45L5 -47Q21 -49 24 -38L18 -31L6 -35L-5 -30L-10 -14Z',dark);
          paint('M-20 -37L-8 -41L12 -43L21 -39L3 -40L-12 -35L-4 -35L-11 -25L-20 -30L-15 -32Z','#8f9496');
          seam('M-19 -38L-8 -43L8 -45',edge,1.8);
        } else if(punk) {
          // Bomber: tousled dark charcoal hair + vintage matte iron blast goggles on forehead + stubble grin
          paint('M-11 -16L-2 -6L11 -6L18 -9L17 -2L9 1L-6 -7Z','#3c3d40');
          part('M-13 -21L-19 -22L-23 -34L-17 -38L-20 -44L-7 -43L-6 -48L6 -45L13 -48L17 -43L23 -43L19 -36L23 -32L14 -29L2 -32Z',dark);
          paint('M-20 -41L-7 -41L4 -44L14 -44L19 -39L9 -37L-10 -36Z',lit);
          seam('M-18 -40L-4 -44L12 -45',edge,1.5);
          // Matte dark leather goggle strap & iron goggle rims
          seam('M-21 -28L17 -35',ink,5.2);
          seam('M-20 -28L16 -35','#3a3f46',2.2);
          for(const gx of [1,16]) {
            dot(gx,-34,9.2,ink);dot(gx,-34,7.4,'#525860');
            dot(gx+1,-35,5.4,'#181c21');seam('M'+(gx-3)+' -36L'+(gx+1)+' -39',edge,1.7);
          }
          part('M5 -10L16 -9Q10 -4 5 -10',chalk,ink,1.1);
        } else if(scout){
          // Sniper: sleek dark hair + matte dark earpiece
          part('M-12 -15L-22 -22Q-27 -42 -8 -45L5 -46Q22 -44 22 -28L17 -29L15 -34L10 -28L-3 -21L2 -31L-9 -23Z',ink);
          paint('M-22 -28L-18 -39L-8 -43L11 -43L-4 -40L-15 -32L-13 -38Z',lit);
          seam('M-22 -31Q-18 -45 1 -45',edge,1.5);
          dot(-13,-18,4.6,ink);dot(-13,-18,2,'#5e656d');seam('M-12 -15L-5 -8L3 -8',ink,1.7);
        } else {
          // Inquisitor: pale ash-silver bob with neat bangs + thin dark-iron round spectacles
          part('M-24 0L-23 -30Q-17 -49 3 -46Q18 -43 22 -26L10 -26L8 -35L7 -26L-4 -25L-8 1L-18 3L-19 -14L-20 2Z','#d8d1c5');
          paint('M-23 0L-22 -25L-17 -35L-18 -9L-13 -23L-11 -7L-9 -23L-8 -1L-17 2L-19 -14L-20 2Z','#8f8b84');
          seam('M-18 -28Q-15 -44 2 -44L12 -40',chalk,2.4);
          seam('M-7 -27L-3 -39M3 -26L4 -36','#78746e',1);
        }
        seam('M4 -24L14 -22L16 -23',ink,chief||punk?2.5:1.6);
        part(p.eyes?'M4 -19L14 -18':'M4 -20L15 -20L12 -17L8 -17Z',chalk,ink,1.3);
        if(!p.eyes)dot(11,-19,1.7,ink);
        if(!punk)seam('M10 -9L17 -9',femme?'#7a3130':ink,1.6);
        if(femme){
          seam('M-7 -21L2 -20M15 -19L23 -20','#2a2e34',1.4);
          part('M1 -19A6.6 6.6 0 1 0 14.2 -19A6.6 6.6 0 1 0 1 -19M17.5 -19A3.4 5.8 0 1 0 24.3 -19A3.4 5.8 0 1 0 17.5 -19',null,'#2a2e34',1.5);
          seam('M3 -20L7 -23',chalk,1.4);
        }
      }
      // Solve a two-link limb between a shoulder/hip and the hand/foot contact.
      function joint(a,b,length,bend) {
        const x=b[0]-a[0], y=b[1]-a[1], d=Math.max(1,Math.hypot(x,y));
        const offset=Math.sqrt(Math.max(0,length*length-d*d*.25))*bend/d;
        return [(a[0]+b[0])*.5-y*offset,(a[1]+b[1])*.5+x*offset];
      }
      function limb(a,b,width,fn) {
        const dx=b[0]-a[0],dy=b[1]-a[1];
        at(a,Math.atan2(-dx,dy)/rad,fn,width,Math.max(.1,Math.hypot(dx,dy)/44));
      }
      function leg(near) {
        const hip=plus(p.hip,[near?-8:8,0]), boot=near?p.rear:p.lead;
        const knee=joint(hip,boot,53,near?-0.66:-.96);
        if(near&&p.kneel) {
          knee[0]=mix(knee[0],-8,p.kneel);knee[1]=mix(knee[1],-12,p.kneel);
        }
        const width=brute ? 1.38 : femme ? .76 : scout ? .86 : punk ? 1.08 : .96;
        limb(hip,knee,width,()=>{
          part('M-11 -3L6 -7L12 0L10 25L7 45L-6 45L-11 30L-9 25Z',near?mid:dark);
          paint('M-9 5L-3 13L-5 30L6 36L-4 38L-6 44L-10 31Z M11 12L5 17L9 6Z',dark);
          if(!femme) {
            part('M-11 12L9 15L8 24L-11 21Z',ink);
            if(near)part('M-13 10L-1 11L-2 27L-13 25Z',dark,ink,1.5);
            seam('M-10 14L-3 15',lit,1.8);
          }
          seam('M-10 4L-11 12M-8 27L-5 38',edge,1.4);
        });
        limb(knee,boot,width,()=>{
          part('M-7 -5L8 -3L8 12L6 42L-6 45L-9 16Z',near?dark:ink);
          paint('M-8 9L-4 17L-5 34L-7 27Z M3 15L7 12L5 36L-1 30Z',near?mid:dark);
          if(!femme){
            part('M-6 -5L5 -8L10 -1L8 8L-3 11L-8 6Z',near?mid:dark);
            seam('M-5 -4L4 -6L8 -2',edge,1.6);
            seam('M-7 26L5 25M-7 31L4 30',ink,1.9);
          }else seam('M-6 0L-3 36',lit,1.8);
        });
        at(boot,near?0:p.boot,()=>{
          part('M-8 -6L6 -7L10 -1L20 3L21 8L-9 8Z',near?dark:ink);
          paint('M-6 -5L5 -4L12 2L1 0Z',mid);
          seam('M-6 6L19 6M11 1L18 3',lit,1.5);
        },width,1);
      }
      function tails(){
        if(chief||femme||rogue||brute){
          at(plus(p.hip,[-9,-28]),p.flex*.48+p.pitch*.32,()=>{
            part('M-9 -4Q-16 28 -54 74L-31 68L-20 77L2 48L10 28L15 1Z',dark);
            paint('M-10 9L-46 68L-26 58L-4 28L-17 62L-8 52L6 21Z',mid);
            seam('M-10 3Q-21 43 -52 71L-24 61',edge,1.5);
          });
        }
        if(scout||rogue){
          at(plus(p.hip,rotate([-10,-54],p.pitch)),p.flex*.85,()=>{
            part('M2 -7Q-22 -16 -40 4L-72 9Q-57 17 -41 14L-56 26L-36 20L-10 6L4 4Z',scout?'#8f8b82':'#8a2420');
            paint('M-58 12L-39 10L-18 -3L-7 -4L-30 12Z',scout?'#4f4e4b':'#4a1413');
            seam('M0 -6Q-18 -13 -40 5L-64 9',scout?edge:'#b83832',2.2);
          });
        }
      }
      function torso() {
        part('M-19 4L-24 -54L-12 -62L7 -62L22 -49L18 -30L13 -16L17 2Z',dark);
        paint('M-15 -52L-4 -60L15 -52L20 -40L12 -24L14 -5L-6 -5Z',mid);
        if(chief||femme){
          // High-collared heavy dark charcoal wool trench / double-breasted officer coat (matte dark buttons, NO gold/cyan)
          part('M-11 -59L12 -58L7 -22Z','#1d2127');
          part('M-17 4L-27 -50L-16 -57L-24 -73L-5 -66L8 -26L1 6Z',mid);
          paint('M-16 -60L-9 -60L3 -33L-13 -49L-7 -51Z',lit);
          seam('M-23 -70L-8 -65L4 -34',edge,1.7);
          part('M10 -55L19 -61L23 -47L14 -44L19 -39L7 -25Z',mid);
          seam('M13 -49L18 -47L9 -31',lit,1.4);
          part('M-16 -9L14 -9L24 18L12 24L5 8L-3 29L-22 36Z',dark);
          paint('M-15 -4L-4 -3L-10 21L-19 31Z',mid);
          // Matte dark coat buttons
          for(const [bx,by] of [[-2,-38],[-2,-24],[6,-37],[6,-23]]){
            dot(bx,by,2.6,ink);dot(bx-.5,by-.5,1.2,lit);
          }
        }
        if (brute||punk) {
          part('M-24 -56L1 -65L25 -51L26 -30L13 -12L-23 -16L-30 -35Z',mid);
          part('M-13 -54L19 -54L25 -38L17 -26L-12 -30Z',dark);
          paint('M-12 -53L16 -52L22 -42L4 -44L-10 -39Z',lit);
          seam('M-10 -41L12 -39L21 -42',edge,1.7);
          if(brute){
            // Heavy dark collar gorget & riveted breastplate
            part('M-22 -55L-25 -70L-2 -65L16 -59L21 -53L2 -48Z',dark);
            seam('M-21 -67L0 -61L16 -56',edge,1.8);
          } else {
            // Bomber: high dark charcoal utility collar + dark tactical harness straps (no orange tubes)
            part('M-21 -54L-25 -69L-7 -63L4 -49L-12 -45Z',mid);
            seam('M-23 -67L-8 -61',edge,1.6);
            seam('M-8 -55L8 -22',ink,6.5);seam('M-8 -55L8 -22','#3d434b',2.5);
          }
          for(let j=0;j<4;j++) at([-15+9*j,-21],-5,()=>{
            part('M-4 -7L4 -7L4 8L-4 8Z',dark,ink,1.6);
            seam('M-3 -3L2 -3',steel,1.8);
          });
        }
        if(scout||rogue) {
          part('M-21 -56L13 -53L18 -40L-12 -14L-23 -30Z',mid);
          seam('M-19 -30L8 -51M-6 -13L15 -31',ink,4.5);
          seam('M-18 -32L7 -52',lit,1.6);
          if(scout){
            for(let j=0;j<3;j++) at([-10+5*j,-31-4*j],-33,()=>seam('M0 -4L0 4',steel,2.1));
          } else {
            paint('M-19 -60L9 -53L21 -31L11 -35L2 -25Z',dark);
            seam('M-16 -56L8 -50',edge,1.4);
          }
        }
        part('M-19 -14L16 -12L17 -4L-18 -3Z',ink);
        part('M2 -12L11 -11L11 -5L2 -5Z',lit,ink,1.2);
        part('M-20 -15L-9 -15L-8 -1L-20 0Z',mid);
        seam('M-17 -10L-12 -10',steel,2);
      }
      function limbArm(near,shoulder,hand) {
        const elbow=joint(shoulder,hand,36,near?1:.8);
        const width=(brute ? 1.38 : punk ? 1.1 : femme ? .78 : scout ? .86 : .96)*(near ? 1 : .93);
        limb(shoulder,elbow,width,()=>{
          part('M-10 -6L4 -11L12 -3L10 17L8 32L11 37L6 45L-8 42L-10 33L-8 28L-13 9Z',near?mid:dark);
          paint('M-10 2L-3 -7L5 -6L-6 1L-9 15Z M-9 29L7 19L-4 32L5 32L-8 39Z',near?lit:mid);
          if(!femme) {
            part('M-14 5L-6 -6L6 -6L11 5L10 17L-9 20Z',brute?mid:dark);
            seam('M-13 6L-6 -3L4 -5',edge,1.7);
            if(brute){dot(-6,7,1.4,edge);dot(5,6,1.4,edge);}
          }else seam('M-11 5L-6 -6L2 -9',edge,1.5);
        });
        limb(elbow,hand,width,()=>{
          // Full sleeves for bomber; matte dark-red leather gauntlet for inquisitor; dark charcoal coat sleeves for all others
          part('M-8 -4L5 -6L10 3L8 29L5 43L-5 43L-10 11Z',femme?'#7c201d':dark);
          paint('M-7 -2L1 -3L6 12L1 30L-5 24Z',femme?'#a82c27':near?mid:dark);
          part('M-9 25L8 23L7 35L-7 37Z',femme?'#8f2420':ink);
          seam('M-6 28L5 27',femme?'#c4433d':lit,2.2);
        });
      }
      function glove(hand,angle,open) {
        at(hand,angle,()=>{
          part(open?'M-6 -4L0 -12L4 -12L4 -7L15 -6L18 -3L9 3L2 6L-7 6Z':'M-7 -4L-2 -9L7 -8L9 1L3 6L-6 4Z',femme?'#9e2622':dark,ink,1.7);
          seam('M-3 -5L4 -5M1 -1L6 -1',femme?'#cc524b':lit,1.3);
        });
      }
      function shield() {
        // Cold War rectangular riveted dark-steel ballistic shield with viewport & single weathered matte dry-blood red horizontal stripe
        part('M-10 -58L28 -61L35 -54L36 46L29 55L-9 57L-14 48L-14 -50Z',ink);
        part('M-8 -55L26 -58L32 -52L33 44L27 52L-7 54L-11 46L-11 -48Z',mid);
        paint('M9 -56L26 -57L32 -51L32 44L26 51L9 52Z',dark);
        seam('M-8 -51L-9 48M27 -53L28 45',edge,1.7);
        // Rivets around rim
        for(const [rx,ry] of [[-5,-49],[24,-51],[-5,46],[24,45]])dot(rx,ry,1.7,edge);
        // Recessed reinforced viewport slit
        part('M-3 -39L26 -40L27 -27L-3 -26Z',ink);
        seam('M-2 -38L25 -39',lit,1.4);
        // Single weathered matte dry-blood dark red horizontal stripe
        part('M-10 -12L33 -14L33 4L-10 6Z','#9e2622',ink,1.2);
        paint('M-8 -10L12 -11L12 3L-8 4Z','#b62d28');
      }
      function dagger(){
        // Classic matte dark-steel straight military trench dagger
        part('M-10 -3L7 -4L10 -10L13 -4L46 -5L49 -1L44 4L13 4L10 9L7 3L-9 3Z',steel);
        paint('M13 -3L45 -4L47 -1L13 0Z',chalk);
        seam('M12 1L43 1',ink,1.3);
        part('M-10 -3L8 -4L8 3L-10 3Z',dark,ink,1.5);
      }
      function device() {
        if(p.prop==='can'){
          part('M-7 -15L7 -15L8 -3L6 8L-7 8L-9 -4Z',mid);
          seam('M-6 -7L6 -7M1 -16L9 -17',edge,2.2);
        } else if(p.prop==='relay'){
          part('M-10 -13L7 -13L8 5L-8 5Z',dark);
          seam('M5 -12L5 -24M-6 -8L3 -8',steel,2.2);
        } else {
          dot(0,-5,12,ink);dot(0,-5,9.5,lit);dot(0,-5,7.5,dark);
          dot(0,-5,3.5,'#b62d28');
        }
      }
      const barrel=chief?38:brute?54:scout?104:punk?78:rogue||k==='ray'?38:17;
      function weapon(){
        if(rogue&&k!=='hunt'&&k!=='blink'){dagger();return;}
        if(femme&&k!=='ray')return;
        part('M-4 -9L6 -9L3 10L-9 10Z',mid);
        if(longGun||brute) {
          part('M-27 -18L-18 -16L-6 -14L45 -15L48 -7L10 -3L1 -6L-13 -8L-27 -2Z',dark);
          paint('M-26 -15L-8 -12L-25 -8Z',lit);
          part('M12 -7L24 -7L27 9L15 11Z',mid);
          seam('M-3 -11L42 -12',lit,2.8);
          if(scout){
            part('M38 -14L96 -14L96 -9L38 -8Z',dark);
            part('M88 -16L104 -16L104 -7L87 -7Z',ink);
            part('M0 -27L10 -26L13 -24L26 -24L32 -28L40 -28L40 -16L32 -16L27 -19L8 -19L1 -18Z',dark);
            seam('M1 -25L8 -24M32 -26L39 -26M48 -14L86 -14',edge,1.6);
          }else if(punk){
            part('M34 -17L78 -17L78 -10L70 -10L70 -4L36 -4Z',mid);
            seam('M38 -15L75 -15',edge,2.2);
            seam('M40 -8L68 -8',ink,2.4);
            at([-11*(p.pump||0),0],0,()=>{
              part('M26 -11L51 -11L50 -1L25 0Z','#45372e');
              seam('M31 -9L31 -2M36 -9L36 -2M41 -9L41 -2M46 -9L46 -2',ink,2);
            });
          }else{
            part('M38 -16L54 -15L54 -8L38 -7Z',ink);
            seam('M30 -11L46 -11',steel,2.3);
          }
        }else{
          part('M-8 -16L28 -16L33 -14L38 -14L38 -7L22 -7L17 -4L-3 -5Z',mid);
          seam('M-6 -14L28 -14',edge,1.8);seam('M3 -10L16 -10',ink,2);
        }
        if(p.flash>.07){
          at([barrel,-12],0,()=>{
            paint('M-1 0L12 -15L11 -5L38 0L13 4L18 12L5 7Z','#c89b4f');
            paint('M0 0L13 -4L24 0L8 3Z',chalk);
          },p.flash,p.flash);
        }
      }
      const shoulders=plus(p.hip,rotate([0,-54],p.pitch));
      const far=plus(shoulders,[12,2]), near=plus(shoulders,[-13,1]);
      const hand=plus(shoulders,p.hand);
      const support=longGun ? plus(hand,rotate([scout?37:32-11*(p.pump||0),-4],p.angle)) : plus(shoulders,p.off);
      const gripEnd=plus(hand,rotate([p.hide?8:barrel,p.hide?-5:-11],p.angle));
      ctx.save();
      ctx.lineCap='round';ctx.lineJoin='round';
      ctx.translate(x,floor+h*p.lift);ctx.scale(unit*direction,unit);
      // Grounded dark ink contact shadow (no neon reflection dots)
      dot(0,0,54,'#05070a90',4.8);dot(0,0,38,'#030508c0',2.8);
      ctx.translate(0,-p.lift*h/unit-102);ctx.rotate(rad*p.roll);ctx.translate(0,102);
      tails();
      if(scout||rogue)at(shoulders,p.pitch*.25+p.flex*1.6,()=>{
        part('M-7 -10Q-32 -3 -44 -11L-62 -10L-52 -6L-66 -2Q-47 -3 -35 3L-11 7Z',scout?'#8b877e':'#8a2420');
        seam('M-56 -9Q-47 -11 -35 -6L-15 -4',scout?edge:'#b83832',1.5);
      });
      leg(false);leg(true);
      if(punk)at(shoulders,p.pitch,()=>{
        // Grounded dark charcoal tactical demolition pack (no bright orange cylinders)
        part('M-15 -4L-32 -6L-38 4L-39 34L-20 40L-13 21Z',dark);
        part('M-34 5L-21 7L-21 31L-35 29Z',mid,ink,1.4);
        seam('M-34 15L-21 16M-34 23L-21 24',steel,1.5);
        seam('M-33 1Q-24 -22 -16 -9L-15 11',edge,1.4);
      });
      limbArm(false,far,support);
      if(rogue)at(support,12+p.blade,dagger,.78,.78);
      if(femme&&p.prop==='screen'){
        // Vintage dark-iron military field radio / jammer box (no glowing pink tablet)
        at(support,-14,()=>{
          part('M-12 -19L12 -19L13 5L-12 5Z',dark);
          part('M-9 -15L9 -15L9 -4L-9 -4Z','#1f252c',steel,1.2);
          seam('M8 -19L11 -34',steel,1.7);
          seam('M-6 -9L-2 -9L0 -12L3 -7L6 -9',edge,1.3);
          dot(-5,1,2,steel);dot(4,1,2,steel);
        });
      }
      glove(support,k==='jam'?-21:0,p.open||k==='escort');
      at(p.hip,p.pitch,torso,brute ? 1.2 : punk ? 1.07 : femme ? .84 : .98,1);
      const neck=plus(shoulders,rotate([3,-9],p.pitch));
      const headScale=brute?.82:.77;
      at(neck,p.head+p.pitch*.25,face,headScale,headScale);
      if(scout||rogue){
        at(neck,p.pitch*.34,()=>{
          part('M-20 -5L-4 -1L15 -4L13 5L4 9L-17 5Z',scout?'#969186':'#962622');
          seam('M-14 -1L2 4L11 1',scout?'#5c5952':'#571614',1.8);
        });
      }
      if(scout)at(neck,p.head+p.pitch*.25,()=>{
        dot(-8,-16,5,ink);dot(-8,-16,2,steel);
        seam('M-9 -15Q-4 -4 12 -7',ink,2);
      },headScale,headScale);
      if(brute)at(support,p.shield,shield);
      if(!p.hide)at(hand,p.angle,weapon);
      limbArm(true,near,hand);
      if(brute||chief||rogue)at(near,p.pitch*.5,()=>{
        part('M-11 -7L2 -12L13 -4L7 8L-11 5Z',mid);
        seam('M-11 -7L2 -11L10 -6',edge,1.6);
        if(brute){dot(-4,-2,1.4,edge);dot(5,-1,1.4,edge);}
      });
      if(p.hide&&p.prop&&!p.open)at(hand,p.angle,device);
      glove(hand,p.angle,p.open);
      ctx.restore();
      return {x:x+direction*unit*gripEnd[0],y:floor+gripEnd[1]*unit,
        center:{x:x+direction*unit*shoulders[0],y:floor+(shoulders[1]+26)*unit},r:point.r,h};
    }
    return {draw,pose};
  })();
  // A single continuous pier. The six invisible input regions follow the same
  // coordinates as the cast. A swap moves the actors, never the ground markings.
  function paintPier(ctx,w,h) {
    const surface=h*.751;
    const grad=(y,end,stops)=>{
      const g=ctx.createLinearGradient(0,y,0,end);
      for(const [at,color] of stops)g.addColorStop(at,color);
      return g;
    };
    const box=(x,y,width,height,color)=>{
      ctx.fillStyle=color;ctx.fillRect(x,y,width,height);
    };
    const line=(x,y,ex,ey,color,weight=1)=>{
      ctx.beginPath();ctx.moveTo(x,y);ctx.lineTo(ex,ey);ctx.strokeStyle=color;ctx.lineWidth=weight;ctx.stroke();
    };
    let salt=41;
    function noise(){salt=(salt*16807)%2147483647;return salt/2147483647;}
    box(0,0,w,h,grad(0,h,[[0,'#080a0d00'],[.46,'#0d101400'],[.74,'#181c2238'],[1,'#090b0e']]));
    // Subtle dark-charcoal ground depth without teal/orange spotlights.
    for(const side of [1,-1]){
      const x=w*(side===1 ? .22 : .78);
      const glow=ctx.createRadialGradient(x,h*.56,4,x,h*.56,w*.32);
      glow.addColorStop(0,side===1?'rgba(205,214,210,.06)':'rgba(196,120,112,.06)');glow.addColorStop(1,'rgba(10,12,15,0)');
      box(0,0,w,h,glow);
    }
    // Weathered iron bollards and sagging mooring lines behind the agents.
    const unit=Math.min(w/1280,h/265);
    for(let i=0;i<=9;i++){
      const x=(i+.08)*w/9.16, next=x+w/9.16;
      const high=surface-(24+3*Math.cos(i))*unit;
      if(i<9&&i!==4){
        ctx.beginPath();ctx.moveTo(x,high+3);ctx.quadraticCurveTo((x+next)/2,surface+2,next,high+5);
        ctx.strokeStyle='rgba(8,10,13,.86)';ctx.lineWidth=1.8*unit;ctx.stroke();
      }
      box(x-3.5*unit,high,7*unit,surface-high,'#101317');
      box(x-5.5*unit,high-3*unit,11*unit,4.5*unit,'#0a0c0f');
      box(x-4.5*unit,high-3*unit,9*unit,1.1*unit,'rgba(244,238,226,.22)');
      if(i===1||i===8){
        const tint=i<5?'rgba(220,226,222,.55)':'rgba(200,55,48,.78)';
        box(x-2*unit,high-5.5*unit,4*unit,3.5*unit,tint);
        const glint=ctx.createRadialGradient(x,high-4,0,x,high-4,16*unit);
        glint.addColorStop(0,i<5?'rgba(220,226,222,.2)':'rgba(200,55,48,.32)');glint.addColorStop(1,'rgba(0,0,0,0)');
        box(x-16*unit,high-20*unit,32*unit,34*unit,glint);
      }
    }
    box(0,surface,w,h-surface,grad(surface,h,[[0,'#171b20'],[.22,'#1e2329'],[.66,'#101318'],[1,'#090b0e']]));
    line(0,surface,w,surface,'rgba(244,238,226,.22)',1.3);
    for(let i=-11;i<=11;i++){
      const dx=i*w/17;
      line(w/2+dx,surface,w/2+dx*1.6,h,'rgba(5,7,9,.72)',1.4);
      line(w/2+dx+1,surface,w/2+dx*1.6+1,h,'rgba(244,238,226,.06)');
    }
    for(const y of [.78,.84,.94]){
      line(0,y*h,w,y*h,'rgba(5,7,9,.72)',1.6);
      line(0,y*h+1.4,w,y*h+1.4,'rgba(244,238,226,.06)');
    }
    for(let i=0;i<w;i++){
      const x=noise()*w,y=surface+noise()*(h-surface);
      box(x,y,noise()*28*unit,.5+noise()*1.3,i%4?'rgba(10,12,16,.28)':'rgba(244,238,226,.05)');
    }
    for(const x of [.1,.23,.45,.55,.77,.90]){
      const tint=x<.5?'rgba(216,224,220,.08)':'rgba(210,192,184,.07)';
      for(let i=0;i<36;i++){
        const d=noise(), v=w*x+(noise()-.5)*unit*34;
        box(v,surface+d*(h-surface),unit*(3+noise()*16),unit*.85,tint);
      }
    }
    box(0,0,w,h,grad(0,h,[[0,'rgba(6,8,10,.22)'],[.84,'rgba(6,8,10,0)'],[1,'rgba(8,10,13,.84)']]));
  }
  function weather(ctx,w,h,ms){
    ctx.clearRect(0,0,w,h);
    ctx.lineWidth=1;
    const beacon=w*.438,origin=h*.173;
    const beam=ctx.createLinearGradient(beacon,0,w*.78,0);
    beam.addColorStop(0,'rgba(244,238,226,.16)');beam.addColorStop(1,'rgba(244,238,226,0)');
    const y=(.12+.13*Math.sin(ms*.00041))*h;
    ctx.beginPath();ctx.moveTo(beacon,origin);ctx.lineTo(w*.78,y-h*.095);ctx.lineTo(w*.78,y+h*.13);
    ctx.fillStyle=beam;ctx.fill();
    ctx.fillStyle='#101317';ctx.fillRect(beacon-3,origin,4,h*.263);
    ctx.fillRect(beacon-8,origin-4,10,7);
    ctx.save();ctx.shadowColor='#c83730';ctx.shadowBlur=9;
    ctx.fillStyle='#e0564d';ctx.fillRect(beacon-1,origin-3,3,5);ctx.restore();
    ctx.beginPath();
    for(let i=0;i<Math.floor(w*.105);i++){
      const speed=.15+(i%9)*.025;
      const x=(w+((i*71.19-ms*speed*.29)%w))%w;
      const y=(i*97.331+ms*speed)%h;
      const len=4+i%11;ctx.moveTo(x,y);ctx.lineTo(x-3,y+len);
    }
    ctx.strokeStyle='rgba(244,238,226,.12)';ctx.stroke();
    for(let i=0;i<21;i++){
      const x=w*((i*23.89)%1),y=h*(.79+((i*13.13)%1)*.2);
      const f=(ms*.00087+i*.41)%1;
      ctx.beginPath();ctx.ellipse(x,y,1+f*13,1+f*1.6,0,0,tau);
      ctx.strokeStyle='rgba(244,238,226,'+(.16*(1-f))+')';ctx.stroke();
    }
  }
  function fieldPoint(side,pos,width,height) {
    const dir=side==='ally'?1:-1;
    const column=.096+.152*(3-pos);
    const h=Math.min(height*.81,width*.157)*(1-(pos-1)*.035);
    const floor=height*(.911-.019*(pos-1));
    return {x:width*(dir===1?column:1-column),y:floor-h*.475,h,r:h*.292,dir};
  }
  function footmark(ctx,b,tone,elapsed,mode){
    const floor=b.y+b.h*.475;
    const angle=mode==='guard'?0:elapsed*.0017;
    ctx.save();ctx.translate(b.x,floor);ctx.scale(1,.21);
    ctx.lineWidth=3;ctx.strokeStyle=tone;ctx.shadowColor=tone;ctx.shadowBlur=8;
    const size=b.h*(mode==='target' ? .43 : .35);
    ctx.beginPath();ctx.arc(0,0,size,0,tau);ctx.fillStyle=tone+'23';ctx.fill();ctx.stroke();
    ctx.lineWidth=4;
    for(let i=0;i<4;i++){
      const start=angle+i*Math.PI*.5;
      ctx.beginPath();ctx.arc(0,0,size+6,start,start+.73);ctx.stroke();
    }
    ctx.restore();
  }
  function marker(ctx,b,tint,ms){
    const x=b.x,y=b.y-b.h*.473+Math.sin(ms*.004)*2;
    ctx.fillStyle=tint;ctx.beginPath();ctx.moveTo(x-7,y-7);ctx.lineTo(x+7,y-7);ctx.lineTo(x,y);ctx.fill();
  }
  let field=null, lastBreath=0, restingFrame=0, hovered=null, swapTween=null;
  let galleryActors=[];
  function fit(canvas,box) {
    const scale=Math.min(2,root.devicePixelRatio||1);
    const width=Math.round(box.width*scale),height=Math.round(box.height*scale);
    if(!width||!height)return null;
    if(canvas.width!==width||canvas.height!==height){canvas.width=width;canvas.height=height;}
    const ctx=canvas.getContext('2d');
    if(!ctx)return null;
    ctx.setTransform(width/box.width,0,0,height/box.height,0,0);
    ctx.clearRect(0,0,box.width,box.height);
    return ctx;
  }
  function prepareField(){
    const box=$('combatFx').getBoundingClientRect();
    if(!box.width||!box.height)return;
    if(!field||field.w!==box.width||field.h!==box.height||field.dpr!==root.devicePixelRatio){
      const ground=fit($('quay'),box),air=fit($('weather'),box),ctx=fit($('ensemble'),box);
      if(!ctx||!ground||!air)return;
      field={ground,air,ctx,w:box.width,h:box.height,dpr:root.devicePixelRatio};
      paintPier(ground,field.w,field.h);
    }
    field.board=positions();
    drawIdle(performance.now());
    scheduleFrame();
  }
  function drawIdle(now){
    if(!field)return;
    const {w,h,ctx,air,board}=field;
    const clock=reduce.matches?500:now;
    if(!paused)weather(air,w,h,clock);
    if($('combatFx').firstElementChild)return;
    ctx.clearRect(0,0,w,h);
    for(const b of Object.values(board.slots)){
      paintDevice(ctx,b,board.devices[b.key],clock);
      const has=key=>b.el.classList.contains(key);
      if(!busy){
        if(has('warned'))footmark(ctx,b,'#c83730',clock,'alarm');
        if(has('selected')||has('swap-source')||(hovered===b.key&&!has('empty')))footmark(ctx,b,'#e6dfd1',clock,'select');
        if(has('protect-preview')||has('protected-active'))footmark(ctx,b,'#6ea0c4',clock,'guard');
        if(has('targetable')||has('decryptable'))footmark(ctx,b,'#d4a656',clock,'target');
      }
    }
    for(const [id,b] of Object.entries(board.byId)){
      let p=b;
      if(swapTween){
        const prev=swapTween.points[id];
        const f=progress(now,swapTween.start,swapTween.start+swapTween.ms);
        if(f===1)swapTween=null;
        else if(prev&&prev.x!==b.x) {
          const u=f*f*(3-2*f);
          p={...b,x:prev.x+(b.x-prev.x)*u,y:prev.y+(b.y-prev.y)*u+(b.x>prev.x?7:-19)*Math.sin(Math.PI*u)};
        }
      }
      actors.draw(ctx,id,p,'',0,clock);
      if(!busy&&b.el.classList.contains('selected')&&!b.el.classList.contains('warned'))marker(ctx,p,'#f4eee2',clock);
      if(!busy&&(b.el.classList.contains('targetable')||b.el.classList.contains('decryptable'))){
        ctx.save();ctx.translate(b.x,b.y);ctx.strokeStyle='#f4eee2';ctx.lineWidth=1.8;
        const r=b.h*.115;
        ctx.beginPath();ctx.arc(0,0,r,0,tau);
        for(let i=0;i<4;i++){ctx.rotate(Math.PI*.5);ctx.moveTo(r*.45,0);ctx.lineTo(r*1.45,0);}
        ctx.stroke();ctx.restore();
      }
    }
  }
  function scheduleFrame(){
    if((game||$('gallery').open)&&!restingFrame&&!reduce.matches&&!document.hidden)restingFrame=requestAnimationFrame(breathe);
  }
  function breathe(now){
    restingFrame=0;
    if(document.hidden||reduce.matches||(!game&&!$('gallery').open))return;
    if(now-lastBreath>(swapTween?12:44)){
      lastBreath=now;
      if(!$('gallery').open)drawIdle(now);
      else if(!$('exampleFx').firstElementChild){
        for(const {ctx,id,pos,box} of galleryActors){
          ctx.clearRect(0,0,box.width,box.height);
          actors.draw(ctx,id,pos,'',0,now);
        }
      }
    }
    scheduleFrame();
  }
  const modelCanvas=(id,facing)=>'<canvas class="puppet" aria-hidden="true" data-actor="'+id+'" data-facing="'+facing+'"></canvas>';
  function dimensions(id,width,height,facing) {
    const h=Math.min(height*.934,width*(id==='sniper'?1.02:1.16));
    const dir=facing||(sheet[id]<3?1:-1);
    const dx=({sniper:-.072,bomber:-.064,cleaner:-.044,warden:-.065,inquisitor:.008,assassin:-.035}[id])*dir;
    return {x:width*(.5+dx),y:height*.965-.475*h,h,r:h*.29,dir};
  }
  function restStage(stage){
    galleryActors=[];
    for(const canvas of stage.querySelectorAll('canvas.puppet')){
      const id=canvas.dataset.actor,box=canvas.getBoundingClientRect();
      const ctx=fit(canvas,box);
      if(!ctx)continue;
      const pos=dimensions(id,box.width,box.height,Number(canvas.dataset.facing));
      galleryActors.push({ctx,id,pos,box});
      actors.draw(ctx,id,pos,'',0,reduce.matches?500:performance.now());
    }
    scheduleFrame();
  }
  function refreshModels(){
    if(document.hidden)return;
    if(game)prepareField();
    if($('gallery').open)restStage($('examples'));
  }
  $('battlefield').addEventListener('pointerover',event=>{
    const card=event.target.closest('.agent-card');
    hovered=card?.dataset.unit ? card.dataset.side+card.dataset.pos : null;
    if(reduce.matches)drawIdle(500);
  });
  $('battlefield').addEventListener('pointerleave',()=>{hovered=null;if(reduce.matches)drawIdle(500);});
  root.addEventListener('resize',refreshModels);
  document.addEventListener('visibilitychange',refreshModels);
  reduce.addEventListener?.('change',refreshModels);
  function film(ctx) {
    function line(points, tone, width=2, fill=false) {
      ctx.beginPath();
      points.forEach(([x,y], i) => i ? ctx.lineTo(x,y) : ctx.moveTo(x,y));
      ctx.lineWidth=width; ctx.strokeStyle=tone;
      if (fill) {ctx.closePath(); ctx.fillStyle=fill; ctx.fill();}
      ctx.stroke();
    }
    function ring(x,y,r,tone,w=2,start=0,end=tau) {
      ctx.beginPath(); ctx.arc(x,y,r,start,end); ctx.lineWidth=w; ctx.strokeStyle=tone; ctx.stroke();
    }
    function flare(x,y,r,tone) {
      if (r<=0) return;
      const grad=ctx.createRadialGradient(x,y,0,x,y,r);
      grad.addColorStop(0,'#fffbd9'); grad.addColorStop(.19,tone); grad.addColorStop(1,tone+'00');
      ctx.fillStyle=grad; ctx.fillRect(x-r,y-r,r*2,r*2);
    }
    function spark(x,y,r,tone,p) {
      if (p<=0 || p>=1) return;
      ctx.save();
      ctx.globalAlpha *= 1-p;
      flare(x,y,r*(1-p),tone);
      for(let i=0;i<18;i++){
        const a=i*2.4, n=r*(.7+Math.sin(i*39)*.35), d=n*(.32+p);
        const vx=Math.cos(a), vy=Math.sin(a);
        line([[x+vx*d,y+vy*d],[x+vx*(d+n*.24),y+vy*(d+n*.24)+p*p*8]],i%3?tone:'#fffcd0',1+i%3);
      }
      ring(x,y,r*Math.sqrt(p),tone,3*(1-p));
      ctx.restore();
    }
    function sight(x,y,r,tone) {
      ring(x,y,r,tone); ring(x,y,r*.66,tone,1);
      for(let i=0;i<4;i++) {
        const a=i*tau/4, dx=r*Math.cos(a),dy=r*Math.sin(a);
        line([[x+.35*dx,y+.35*dy],[x+1.25*dx,y+1.25*dy]],tone,2);
      }
    }
    function shield(k,x,y,r,tone,t) {
      ctx.save();ctx.translate(x,y);
      const f=clamp(t*5), s=r*(.5+.5*f);
      ctx.globalAlpha*=f*(1-progress(t,.65,1));
      ctx.shadowColor=tone;ctx.shadowBlur=9;
      if(k==='dodge'){
        for(let i=-1;i<=1;i++) {
          const dx=s*(i*.54+.42*Math.sin(t*tau));
          line([[dx+s*.2,-s],[dx-s*.45,0],[dx+s*.2,s]],tone,5);
        }
      } else if(k==='veil' || k==='psyche'){
        for(let j=0;j<6;j++) {
          const a=t*4+j*tau/6;
          ring(0,0,s*(k==='veil'?1.1:.94),tone,3,a,a+.84);
        }
        if(k==='veil') sight(0,0,s*.65,'#c8d8e4');
        else {
          ctx.beginPath();ctx.ellipse(0,0,s*.8,s*.42,0,0,tau);ctx.stroke();
          ring(0,0,s*.25,'#d4e0e8',2.5);flare(0,0,s*.25,tone);
        }
      } else if(k==='curtain'){
        ctx.globalAlpha *= .8;
        for (let i=-3;i<=3;i++) {
          const v=s*i*.34;
          const top=-s*(1-.17*Math.abs(i));
          const h=(s-top)*clamp(t*6-.25*Math.abs(i));
          line([[v,top],[v,top+h]],tone,6);
          line([[v+3,top],[v+3,top+h]],'#ddd5c5',1);
        }
        ring(0,0,s*1.26,tone,2,.05,-.05+tau);
      } else if(k==='bastion'){
        for(let j=-2;j<=2;j++){
          const h=s*(1-.085*Math.abs(j)),left=j*s*.4;
          line([[left-s*.18,h],[left-s*.18,-h],[left+s*.18,-h],[left+s*.18,h],[left-s*.18,h]],tone,2,tone+'44');
        }
      } else {
        const path=[[0,-1],[.87,-.65],[.75,.34],[0,1.09],[-.75,.34],[-.87,-.65],[0,-1]];
        line(path.map(([a,b])=>[a*s,b*s]),tone,3,tone+'45');
        line([[-s*.43,0],[-s*.09,s*.34],[s*.46,-s*.33]],'#e6dfd1',3.5);
      }
      ctx.restore();
    }
    function deploy(k,a,b,r,tone,t) {
      const p=progress(t,.06,.49), u=progress(t,.29,1);
      const x=a.x+(b.x-a.x)*p, y=a.y+(b.y-a.y)*p-Math.sin(Math.PI*p)*r;
      if(p>0&&p<1&&k!=='jam'){
        const prev=Math.max(0,p-.16);
        line([[a.x+(b.x-a.x)*prev,a.y+(b.y-a.y)*prev-Math.sin(Math.PI*prev)*r],[x,y]],tone+'cf',2);
        flare(x,y,r*.35,tone);
        ctx.save();ctx.translate(x,y);ctx.rotate(p*tau*1.65);
        const d=Math.max(4,r*.15);
        if(k==='repair'||k==='wire'){
          line([[-d*.67,-d],[d*.67,-d],[d*.67,d],[-d*.67,d]],'#d8d0c0',1.5,'#191e25');
          line([[-d*.6,-d*.4],[d*.6,-d*.4]],k==='wire'?'#8ab8a8':'#c89b4f',2.2);
        }else{
          ring(0,0,d*.75,'#0b0d10',d*.63);
          ring(0,0,d*.46,'#be332c',d*.45);
        }
        ctx.restore();
      }
      if (!u) return;
      ctx.save(); ctx.translate(b.x,b.y);
      ctx.globalAlpha*=Math.sin(u*Math.PI);
      if(k==='repair'||k==='curtain'){
        const lift=ease(progress(u,0,.45));
        ctx.scale(k==='curtain'?-1:1,1);
        for(let j=-1;j<=1;j++){
          const x=j*r*.54, y=r*(1.08-lift*(1.06-.16*Math.abs(j)));
          line([[x-r*.27,r*1.22],[x-r*.27,y],[x+r*.25,y],[x+r*.25,r*1.22]],'#9ba2a8',2,'#171b21ec');
          line([[x-r*.23,y+3],[x+r*.19,y+3]],'#ddd5c5',2);
          if(j===0){line([[-r*.18,y+r*.48],[r*.18,y+r*.48]],'#8ab8a8',3.5);line([[0,y+r*.3],[0,y+r*.66]],'#8ab8a8',3.5);}
        }
        spark(r*(u*1.5-.75),r*.23,r*.52,'#c89b4f',u);
      }else if(k==='wire'||k==='jam'){
        for(let i=0;i<4;i++){
          const radius=r*((u+i*.25)%1)*1.46;
          if(k==='wire') {ring(0,0,radius,tone,3,-.85,.85);ring(0,0,radius,tone,3,Math.PI-.85,Math.PI+.85);}
          else ring(0,0,radius,'#9f8bb8',1.7);
        }
        if(k==='wire') {line([[0,0],[0,r*.64]],'#e6dfd1',3.5);flare(0,0,r*.25,tone);}
        else for(let i=0;i<14;i++){
          const yy=r*Math.sin(i*6.8+u*5),xx=Math.cos(i*4+u*14)*r*.74;
          line([[xx-r*.65,yy],[xx+r*.65,yy]],i%2?tone:'#c85a53',i%3+1);
        }
      } else {
        ctx.rotate(u*.65);
        for(let i=0;i<8;i++){
          ctx.rotate(tau/8);line([[0,r*.48],[0,r*.76]],tone,4);
        }
        ring(0,0,r*.51,'#101418',9);ring(0,0,r*.52,tone,3);
        flare(0,0,r*.43,'#c83730'); ring(0,0,r*(.6+u*.54),tone,2);
        if(k==='trip') line([[-r*1.52,0],[r*1.52,0]],'#be332c',1.8);
      }
      ctx.restore();
    }

    function attackFx(k,a,b,r,tone,t) {
      if(t>=1)return;
      const dir=Math.sign(b.x-a.x)||1;
      const aim=progress(t,0,.28), flight=progress(t,.19,.55), hit=progress(t,.55,1);
      const focus=k==='scope'||k==='sabot';
      if (focus && t<.56) {
        ctx.save();ctx.shadowColor='#111';ctx.shadowBlur=5;
        sight(b.x,b.y,r*(1.3-.75*aim),tone);
        line([[a.x,a.y],[b.x,b.y]],tone+'ab',1);
        ctx.restore();
      }
      {
        if(k==='hunt'&&t<.68){
          sight(b.x,b.y,r*(.92-.48*aim),'#c83730');
          line([[a.x,a.y],[b.x,b.y]],'#c83730aa',1.6);
        }
        if(k==='blink'&&hit<.75)for(let j=0;j<4;j++){
          const x=b.x-dir*r*(1-flight)*2;
          line([[x-dir*r*.84,b.y+r*(j*.3-.38)],[x,b.y+r*(j*.2-.31)]],'#c89b4f',2);
        }
        const spread=['scatter','breach','ram','blink'].includes(k),wave=k==='shock',laser=k==='ray';
        const n=spread?7:k==='burst'?3:k==='salvo'?5:k==='counter'?2:1;
        const weight=wave?6:focus?4:laser?5:2;
        for(let i=0;i<n;i++){
          const off=i-(n-1)/2;
          const f=progress(t,.16+i*.022,.52+i*.019);
          if(f<=0 || f>=1) continue;
          const point=p=>[a.x+(b.x-a.x)*p, a.y+(b.y-a.y)*p + off*(spread?11*p:5)+
            Math.sin(p*Math.PI)*(wave?-r*1.5:dir*r*.36)];
          const trail=laser||focus?0:Math.max(0,f-(spread ? .13 : .27));
          const start=point(trail),end=point(f);
          const grad=ctx.createLinearGradient(...start,...end);
          grad.addColorStop(0,tone+'00');grad.addColorStop(1,tone);
          line([start,point((trail+f)/2),end],grad,weight+4);
          line([start,point((trail+f)/2),end],'#f0e8d5',weight*.68);
          flare(...end,wave?17:9,tone);
        }
        if(k==='salvo' && t>.14 && t<.54) {
          ctx.save();
          ctx.translate(b.x,b.y);
          ctx.rotate(t*2);
          for(let i=0;i<4;i++) {
            ctx.rotate(tau/4);
            const d=r*(1.3-t);
            line([[-d*.7,-d],[-d,-d],[-d,-d*.7]],tone,3);
          }
          ctx.restore();
        }
        if(laser && t>.44 && t<.69){
          const w=1-Math.abs(t-.565)*8;
          line([[a.x,a.y],[b.x,b.y]],tone,11*w);line([[a.x,a.y],[b.x,b.y]],'#f0e8d5',4.5*w);
        }
        if(k==='sabot' && hit>0 && hit<.55)
          line([[b.x,b.y],[b.x+dir*hit*r*2,b.y]],tone,4);
        if(wave && hit) {
          ring(b.x,b.y,r*1.65*Math.sqrt(hit),tone,(1-hit)*5);
          flare(b.x,b.y,r*1.5*(1-hit),'#c87242');
        }
        spark(a.x,a.y,r*.53,tone,progress(t,.06,.4));
      }
      spark(b.x,b.y,r*(k==='shock'?1.3:.85),tone,hit);
    }
    function tag(point,txt,tone,alpha,dy,size=14,background=true) {
      ctx.save();
      ctx.globalAlpha*=clamp(alpha);
      ctx.textAlign='center';ctx.textBaseline='middle';
      ctx.font='900 '+size+'px "Microsoft YaHei",sans-serif';
      const w=ctx.measureText(txt).width*.5+10;
      const x=point.x,y=point.y+dy;
      if(background) {
        ctx.fillStyle='#091017ee';ctx.fillRect(x-w,y-size*.92,w*2,size*1.84);
        ctx.fillStyle=tone;ctx.fillRect(x-w,y+size*.92-2,w*2,2);
      }else{
        ctx.lineWidth=5;ctx.strokeStyle='#110e0c';ctx.strokeText(txt,x,y);
      }
      ctx.fillStyle=tone;ctx.fillText(txt,x,y);ctx.restore();
    }
    function cast(c,a,targets,t){
      const k=moveOf(c),tone=light[c.color],r=a.r;
      ctx.save();
      if(c.color==='blue'){
        if(targets.length===2) line(targets.map(p=>[p.x,p.y]),'#69d6ffbb',3);
        targets.forEach(b=>shield(k,b.x,b.y,r,tone,t));
      }else if(c.color==='black'){
        if(c.hidden){
          if(k==='jam')deploy(k,a,a,r,tone,t);
          else if(t>.24&&t<.9){ring(a.x,a.y,r*.42,tone,2);flare(a.x,a.y,r*.35,'#f05649');}
        }
        else deploy(k,a,targets[0]||a,r,tone,t);
      }else attackFx(k,a,targets[0],r,tone,t);
      ctx.restore();
    }
    function model(...args){return actors.draw(ctx,...args);}
    function trail(id,point,k,t,clock,target){
      ctx.save();
      for(const lag of [.115,.059]){
        ctx.globalAlpha=lag>.1 ? .12 : .25;
        actors.draw(ctx,id,point,k,t-lag,clock,{},target);
      }
      ctx.restore();
    }
    function strike(k,a,b,r,tone,t){
      if(t<.295||t>.85)return;
      const dir=Math.sign(b.x-a.x)||1,swipe=progress(t,.30,.56),after=progress(t,.46,.85);
      ctx.save();ctx.translate(b.x,b.y);ctx.scale(dir,1);
      ctx.globalAlpha*=1-after;
      if(k==='slash'){
        ctx.rotate(-.55);
        for(let i=-1;i<=1;i++) {
          const x=i*r*.41,top=-r*(1.3-.15*i),end=top+2.54*r*swipe;
          line([[x,top],[x+r*.26,(top+end)/2],[x,end]],tone,8);
          line([[x,top],[x+r*.24,(top+end)/2],[x,end]],'#fffbea',2);
        }
      } else {
        for(let j=0;j<3;j++) {
          const d=r*((swipe-1)*1.8-.22*j);
          line([[d-r*.46,-r*.68],[d,0],[d-r*.46,r*.68]],j===0?'#ffefcb':tone,j===0?4:2);
        }
        if(after>0)ring(0,0,r*1.45*Math.sqrt(after),tone,3);
      }
      ctx.restore();
      spark(b.x,b.y,r,tone,after);
    }
    return {cast,tag,spark,attackFx,ring,model,trail,strike};
  }

  function stageAction(paint,roster,active,hits,t,clock) {
    const ease=(a,b)=>{const x=progress(t,a,b);return x*x*(3-2*x);};
    const transient=(start,end)=>ease(start,start+.056)*(1-ease(start+.065,end));
    const melee=['breach','ram','hunt','blink'];
    const members=Object.entries(roster).map(([id,point])=>{
      const act=active.find(row=>row.c.actor===id);
      const k=act?moveOf(act.c):'';
      const target=act?.targets[0];
      const contact=hits.filter(e=>e.target===id);
      const time=contact.some(e=>e.cause==='counter') ? .685 : active.length ? .47 : .25;
      const hurt=contact.some(e=>e.kind==='damage');
      const block=contact.some(e=>e.kind==='block');
      const counter=hits.some(e=>e.cause==='counter'&&e.source===id);
      const response={hit:hurt?transient(time,time+.27):0,guard:block?transient(time,time+.25):0,
        counter:counter?ease(.46,.57)*(1-ease(.66,.92)):0};
      return {id,point,act,k,target,response};
    });
    // Keep dashing fighters in front. All positions are visual copies only.
    members.sort((a,b)=>Number(melee.includes(a.k))-Number(melee.includes(b.k)));
    const origins={};
    for(const {id,point,act,k,target,response} of members){
      const phase=act ? progress(t,0,act.c.color==='blue' ? .99 : .92) : 0;
      if(melee.includes(k)&&phase>.19&&phase<.56&&!reduce.matches){
        paint.trail(id,point,k,phase,clock,target);
      }
      origins[id]=paint.model(id,point,k,phase,clock,response,target);
    }
    for(const {c,a,targets} of active){
      const origin=origins[c.actor];
      const k=moveOf(c);
      const atHand=c.color!=='blue'&&k!=='jam'&&k!=='curtain';
      const source=atHand?origin:a;
      if(!source)continue;
      if(c.ultimate)continue;
      if(c.color==='black'){
        const toss=(k==='curtain'||k==='jam') ? .04 : .24;
        if(t>toss)paint.cast(c,source,targets,progress(t,toss,.975));
      }else if(c.color==='blue'){
        paint.cast(c,a,targets,t);
      }else if(melee.includes(k)){
        const b=targets[0];
        if(k==='ram'||k==='breach')paint.strike(k,origin.center,b,a.r,light[c.color],t);
        const pull=k==='hunt'?.23:k==='blink'?.28:.36;
        if(t>pull)paint.cast(c,origin,targets,progress(t,pull,.65));
      }else{
        const delayed=k==='ray';
        const start=delayed ? .225 : .10;
        if(t>start)paint.cast(c,source,targets,progress(t,start,delayed ? .72 : .80));
      }
    }
    for(const e of hits){
      if(e.cause!=='counter'||t<.47)continue;
      const a=origins[e.source],b=roster[e.target];
      if(a&&b)paint.attackFx('counter',a,b,a.r,light.counter,progress(t,.47,.91));
    }
  }

  async function timeline(layer,duration,draw){
    layer.replaceChildren();
    const canvas=document.createElement('canvas');
    const box=layer.getBoundingClientRect();
    if(!box.width||!box.height||document.hidden)return;
    const ctx=fit(canvas,box);
    if(!ctx)return;
    layer.append(canvas);
    const battle=layer===$('combatFx');
    const stage=battle?$('stage'):$('galleryStage');
    stage.classList.add('performing');
    ctx.lineCap='round';ctx.lineJoin='round';
    const paint=film(ctx);
    try{
      if(battle){
        await playhead(duration,(t,time,elapsed)=>{
          ctx.clearRect(0,0,box.width,box.height);
          draw(paint,t,time,ctx,elapsed);
        });
      }else{
        await new Promise(resolve=>{
          let frame,timer;
          const start=performance.now();
          function finish(){clearTimeout(timer);cancelAnimationFrame(frame);resolve();}
          function loop(now){
            if(document.hidden||!canvas.isConnected)return finish();
            const t=clamp((now-start)/duration);
            if(t>=1)return finish();
            ctx.clearRect(0,0,box.width,box.height);
            try{draw(paint,reduce.matches ? .52 : t,reduce.matches ? 500 : now,ctx);}
            catch(error){console.error('图鉴绘制失败',error);return finish();}
            frame=requestAnimationFrame(loop);
          }
          timer=setTimeout(finish,duration+180);loop(start);
        });
      }
    }finally{
      canvas.remove();
      if(!layer.firstElementChild)stage.classList.remove('performing');
    }
  }
  function anchor(portraitElement, layer, id, facing) {
    const rect=portraitElement.getBoundingClientRect(), base=layer.getBoundingClientRect();
    const pos=id?dimensions(id,rect.width,rect.height,facing):{x:rect.width/2,y:rect.height/2,h:rect.height,r:Math.min(rect.width,rect.height)*.3};
    pos.x+=rect.x-base.x;pos.y+=rect.y-base.y;
    return pos;
  }
  function positions(){
    const slots={},byId={};
    const box=$('combatFx').getBoundingClientRect();
    $('battlefield').querySelectorAll('.agent-card').forEach(el=>{
      const {side,pos,unit}=el.dataset,key=side+pos;
      const point=fieldPoint(side,Number(pos),box.width,box.height);
      Object.assign(point,{el,key});
      slots[key]=point;
      if(unit)byId[unit]=point;
    });
    const devices={};
    for(const [key,b] of Object.entries(slots)){
      const tile=view.slots[b.dir===1?0:1][Number(b.el.dataset.pos)];
      devices[key]={hp:tile.cover?.hp||0,mine:!!tile.mine,wire:!!tile.wire};
    }
    return {slots,byId,devices,initial:{...byId},width:box.width,height:box.height};
  }
  // Only update the shot's local snapshot. The engine has already settled the entire beat.
  function finishVisual(board,shot){
    const {devices,byId,slots}=board;
    if(shot.move){
      const m=shot.move;
      byId[m.target]=slots[m.side+m.to];
      if(m.other)byId[m.other]=slots[m.side+m.from];
      // Move only nameplates. The fixed slot number and equipment never follow a fighter.
      for(const id of [m.target,m.other]){
        if(!id||!board.initial[id])continue;
        const origin=board.initial[id],el=origin.el.querySelector('.dossier');
        el.style.translate=(byId[id].x-origin.x)+'px 0';
      }
    }
    const e=shot.hits[0], build=shot.build;
    if(e?.cause==='mine')devices[e.side+e.pos].mine=false;
    if(e?.brokeCover||shot.layer){
      const key=byId[e.target]?.key;
      if(key)devices[key].hp=shot.layer?.left||0;
    }
    if(shot.tiles)for(const tile of shot.tiles){
      devices[shot.side+tile.t]={hp:tile.hp||0,mine:shot.ultimate==='B',wire:shot.ultimate==='B'&&devices[shot.side+tile.t].wire};
    }
    if(build?.ok){
      const trg=shot.casts[0].targets[0],device=devices[trg.side+trg.pos];
      if(['C','W'].includes(build.id))device.hp=device.hp?view.slots[G.roles[build.id].side][build.t].cover?.max||3:3;
      if(build.id==='S')device.wire=true;
      if(['A','B'].includes(build.id))device.mine=true;
    }
    for(const id of shot.deaths||[]){
      delete byId[id];
      if(board.initial[id])board.initial[id].el.querySelector('.dossier').style.visibility='hidden';
    }
  }
  function paintDevice(ctx,b,device,clock){
    if(!device.hp&&!device.mine&&!device.wire)return;
    const s=b.h/210;
    ctx.save();ctx.translate(b.x+b.dir*b.h*.302,b.y+b.h*.431);ctx.scale(b.dir*s,s);
    const box=(x,y,w,h,c)=>{ctx.fillStyle=c;ctx.fillRect(x,y,w,h);};
    const pulse=Math.sin(clock*.006)>.12;
    if(device.hp){
      // Riveted matte dark-steel ballistic cover plate. Notches show remaining durability.
      ctx.rotate(.065);
      box(-22,-48,43,54,'#0a0c0f');box(-19,-45,37,49,'#31373e');
      box(-18,-42,33,35,'#191e24');box(-18,-45,35,3,'#8b929a');
      for(let i=0;i<3;i++)box(-15,-36+i*10,27,5,i<device.hp?'#d4ccb9':'#11151a');
      box(-24,-6,46,7,'#474d56');box(-22,-5,43,1,'#b8b1a3');
    }
    if(device.mine){
      box(-19,-8,39,12,'#07090c');box(-16,-10,33,8,'#545b63');box(-13,-13,27,8,'#1b1d22');
      ctx.shadowBlur=4;ctx.shadowColor='#be332c';box(-5,-12,10,3,pulse?'#e6dfd1':'#b62d28');
    }
    if(device.wire){
      box(-26,-19,10,21,'#161b21');box(-24,-32,2,17,'#7d858d');box(-24,-16,6,6,'#8e7ca6');
      ctx.strokeStyle='#9f8bb8';ctx.lineWidth=1.5;
      for(const r of [7,12,17]){ctx.beginPath();ctx.arc(-23,-30,r,3.74,5.73);ctx.stroke();}
    }
    ctx.restore();
  }
  function mineBurst(ctx,paint,b,t,e){
    const u=progress(t,.13,.9),r=b.r,x=b.x,y=b.y+b.h*.415;
    ctx.save();ctx.globalAlpha=Math.sin(Math.PI*u);
    ctx.translate(x,y);
    for(let i=0;i<14;i++){
      const a=(i*2.4)%Math.PI,d=r*(.4+(i%6)*.39)*Math.sqrt(u);
      ctx.save();ctx.translate(Math.cos(a)*d,-Math.sin(a)*d+r*.41*u*u);ctx.rotate(a+u*8);
      ctx.fillStyle=['#c87242','#e6dfd1','#be332c','#23262c'][i%4];
      ctx.fillRect(-4,-9,8,16);ctx.restore();
    }
    const g=ctx.createRadialGradient(0,0,0,0,0,r*1.6);
    g.addColorStop(0,'#f4eee2');g.addColorStop(.25,'#c87a42c8');g.addColorStop(1,'#be332c00');
    ctx.fillStyle=g;ctx.fillRect(-r*2,-r*2,r*4,r*4);ctx.restore();
    paint.tag(b,({end:'到期',field:'旧雷',chain:'连爆',retreat:'后撤'})[e.reason]||'移位触雷','#d4a656',Math.sin(Math.PI*t),b.h*.29,17);
  }
  function swapAndRender(){
    const before=positions();
    if(!reduce.matches)swapTween={points:before.byId,start:performance.now(),ms:380};
    render();
    const current=positions();
    for(const [id,b] of Object.entries(current.byId)){
      const prev=before.byId[id];
      if(prev&&prev.x!==b.x) animated(b.el.querySelector('.dossier'),[
        {transform:'translateX('+(prev.x-b.x)+'px)',opacity:.3},{transform:'none',opacity:1}
      ],350);
    }
    sound('flip');
  }
  function animated(el,frames,ms,delay=0) {
    if(!reduce.matches && el && el.animate) el.animate(frames,{duration:ms,delay,easing:'ease-out'});
  }
  // Catalogue previews need only the public definitions, never a live match.
  const definition = id => DD.DEFINITIONS.find(u => u.id === id);
  const nameOf = c => definition(c.actor).names[DD.COLORS.indexOf(c.color)];
  function ease(v){v=clamp(v);return v*v*(3-2*v);}
  function between(a,b,u){return a+(b-a)*u;}
  function movePoint(a,b,t){
    const p={...a};
    for(const k of ['x','y','h','r'])p[k]=between(a[k],b[k],t);
    return p;
  }
  function subjectIds(shot,board){
    const ids=new Set(shot.casts.map(c=>c.actor));
    for(const e of shot.hits){
      if(e.source&&e.cause!=='mine')ids.add(e.source);
      if(e.target)ids.add(e.target);
    }
    for(const c of shot.casts)for(const trg of c.targets){
      const id=Object.keys(board.byId).find(id=>board.byId[id].key===trg.side+trg.pos);
      if(id)ids.add(id);
    }
    if(shot.move){ids.add(shot.move.target);if(shot.move.other)ids.add(shot.move.other);}
    return ids;
  }
  function drawImpact(ctx,kind,b,r,local,tint){
    if(!b||local<=0||local>=1)return;
    const p=local;
    ctx.save();ctx.translate(b.x,b.y);
    ctx.globalAlpha=1-ease(progress(p,.54,1));
    ctx.lineJoin='round';ctx.lineWidth=2;
    const shield=kind==='shatter'||kind==='parry';
    const c=shield?'#79ddff':'#ffca54';
    ctx.shadowColor=c;ctx.shadowBlur=9;ctx.strokeStyle=c;ctx.fillStyle=shield?'#166bc078':'#dd981b7a';
    for(const side of [-1,1]){
      ctx.save();ctx.scale(side,1);
      const split=kind==='parry'?0:ease(progress(p,.36,.91));
      ctx.translate(r*split*.97,r*split*.4);ctx.rotate(split*.52);
      ctx.beginPath();
      if(shield){
        ctx.moveTo(0,-r);ctx.lineTo(r*.82,-r*.67);ctx.lineTo(r*.66,r*.44);ctx.lineTo(0,r*1.03);
      }else{
        ctx.moveTo(0,-r*.85);ctx.lineTo(r*.6,-r*.85);ctx.lineTo(r*.6,r*.85);ctx.lineTo(0,r*.85);
      }
      if(split>0){
        ctx.lineTo(-side*r*.13,r*.27);ctx.lineTo(side*r*.12,-r*.05);
        ctx.lineTo(-side*r*.07,-r*.39);
      }
      ctx.closePath();ctx.fill();ctx.stroke();ctx.restore();
    }
    if(p>.35){
      const v=progress(p,.35,1);
      ctx.shadowColor=tint;
      for(let i=0;i<23;i++){
        const a=i*2.4,d=r*(.6+v*(1.58+.39*Math.sin(i*73)));
        ctx.save();ctx.rotate(a);ctx.translate(d,0);ctx.rotate(v*3*i);
        ctx.fillStyle=i%2?c:'#ffe2ab';ctx.beginPath();
        ctx.moveTo(-3,0);ctx.lineTo(2,-r*.085);ctx.lineTo(3,r*.13);ctx.closePath();ctx.fill();ctx.restore();
      }
      ctx.beginPath();ctx.strokeStyle=tint;ctx.lineWidth=4;
      if(kind==='parry')ctx.arc(0,0,r*(.75+.74*v),0,tau);
      else{ctx.moveTo(-r*1.2,r);ctx.lineTo(r*1.2,-r);}
      ctx.stroke();
    }
    ctx.restore();
  }
  function titleClash(ctx,w,h,kind,t,tone,impact) {
    const alpha=ease(progress(t,.29,.42))*(1-ease(progress(t,.79,.92)));
    if(!alpha)return;
    const sub={shatter:(impact.brokeCover?'拆掩破架':'架招击破')+'  ·  蓝牌延时',
      interrupt:impact.d===1?'贴脸降为中距':impact.d===2?'中距降为仅拆掩':'压制  ·  远距不降级',
      parry:!impact.guard||impact.guard===impact.target?'正面格挡  ·  0 伤':definition(impact.guard).name+'掩护  ·  0 伤',
      counter:'直接伤害  ·  '+impact.amount+' 伤'};
    const size=Math.max(22,Math.min(47,h*.143,w*.044));
    ctx.save();ctx.globalAlpha=alpha;
    ctx.translate(w*.5,h*.24);
    const pop=1+.11*Math.exp(-14*Math.max(0,t-.42));
    ctx.scale(pop,pop);
    const width=size*2.84;
    const g=ctx.createLinearGradient(-width,0,width,0);
    g.addColorStop(0,'#05070a00');g.addColorStop(.35,'#05070aeb');g.addColorStop(.65,'#05070aeb');g.addColorStop(1,'#05070a00');
    ctx.fillStyle=g;ctx.fillRect(-width,-size*.89,width*2,size*2.05);
    ctx.textAlign='center';ctx.textBaseline='middle';
    ctx.font='italic 1000 '+size+'px "Microsoft YaHei",sans-serif';
    ctx.lineWidth=5;ctx.strokeStyle='#080b12';ctx.fillStyle=tone;
    ctx.strokeText(cueNames[kind],0,-size*.13);ctx.fillText(cueNames[kind],0,-size*.13);
    ctx.fillStyle='#fff3ce';ctx.font='bold '+Math.max(13,size*.46)+'px "Microsoft YaHei",sans-serif';
    ctx.fillText(sub[kind],0,size*.75);
    ctx.restore();
  }
  function hitTime(shot,t){
    if(shot.type==='counter')return between(.31,1,t);
    if(!shot.special)return t;
    // Decelerate into contact and hold the break before either fighter recovers.
    if(t<.37)return t*.47/.37;
    if(t<.67)return .47+(t-.37)*.24;
    return .542+(t-.67)*(.458/.33);
  }
  function filmFrame(ctx,paint,board,shot,t,clock) {
    const {width:w,height:h}=board,kind=shot.type;
    const first=shot.hits[0],special=shot.special;
    const color=kind==='counter'?'counter':kind==='parry'?'blue':shot.casts[0]?.color||'yellow';
    const tone=light[color], actionTime=hitTime(shot,t);
    const focus=ease(progress(t,0,.205))*(1-ease(progress(t,.775,1)));
    const punch=special?focus:0;
    const subject=subjectIds(shot,board);
    const roster={}, slots={...board.slots};
    for(const [id,b] of Object.entries(board.byId)){
      let point=b;
      if(punch&&subject.has(id)){
        const centre={...b,x:w*.5-b.dir*Math.min(w*.228,h*.78),y:h*.504,h:h*.955,r:h*.276};
        point=movePoint(b,centre,punch);point.close=punch;
        slots[b.key]=point;
      }
      if(shot.move&&(id===shot.move.target||id===shot.move.other)){
        const dest=id===shot.move.target?shot.move.to:shot.move.from;
        const f=ease(progress(t,.06,.89));
        point=movePoint(b,slots[shot.move.side+dest],f);
        point.y+=(id===shot.move.target?-h*.1:h*.034)*Math.sin(Math.PI*f);
      }
      roster[id]=point;
    }
    const locate=trg=>slots[trg.side+trg.pos];
    const active=shot.casts.map(c=>({c,a:roster[c.actor],targets:c.targets.map(locate)}));
    // Frame the attack without changing the simulation's slot identities.
    ctx.save();
    if(punch){
      ctx.fillStyle='rgba(3,7,14,'+(.64*punch)+')';ctx.fillRect(0,0,w,h);
      const gl=ctx.createRadialGradient(w/2,h*.53,0,w/2,h*.52,w*.49);
      gl.addColorStop(0,tone+'47');gl.addColorStop(.8,tone+'0a');gl.addColorStop(1,'#01030800');
      ctx.globalAlpha=punch;ctx.fillStyle=gl;ctx.fillRect(0,0,w,h);ctx.globalAlpha=1;
      ctx.fillStyle='#03060ae0';ctx.fillRect(0,0,w,h*.04*punch);ctx.fillRect(0,h-h*.035*punch,w,h*.035*punch);
      ctx.strokeStyle=tone+'61';ctx.lineWidth=1;ctx.beginPath();
      for(let i=0;i<26;i++){
        const sign=i%2?1:-1,y=(i*51.34)%h;
        const len=w*(.066+.11*Math.sin(i*4.31+t*7));
        ctx.moveTo(w/2+sign*w*.54,y);ctx.lineTo(w/2+sign*(w*.45-len),between(y,h*.52,.25));
      }
      ctx.globalAlpha=punch;ctx.stroke();ctx.globalAlpha=1;
    }
    if(!special)for(const [key,b] of Object.entries(board.slots))paintDevice(ctx,b,board.devices[key],clock);
    const focusCast={};
    for(const [id,b] of Object.entries(roster)){
      if(!subject.size||subject.has(id)){focusCast[id]=b;continue;}
      ctx.globalAlpha=1-focus*(special ? .89 : .44);
      actors.draw(ctx,id,b,'',0,clock);ctx.globalAlpha=1;
    }
    for(const [id,b] of Object.entries(focusCast)){
      if(!subject.has(id))continue;
      ctx.globalAlpha=focus;
      footmark(ctx,b,shot.casts.some(c=>c.actor===id)||id===first?.source?tone:'#ffccb1',clock,'focus');
      ctx.globalAlpha=1;
    }
    stageAction(paint,focusCast,active,shot.hits,actionTime,clock);
    if(shot.move){
      const m=shot.move,b=roster[m.target],from=slots[m.side+m.from],to=slots[m.side+m.to];
      if(b){
        const v=Math.sin(t*Math.PI);
        ctx.save();ctx.globalAlpha=v;
        ctx.strokeStyle=m.reason==='identity'?'#dc96ff':'#ffdba2';ctx.lineWidth=3;
        ctx.setLineDash([h*.07,h*.024]);ctx.lineDashOffset=-t*h*.42;
        ctx.beginPath();ctx.moveTo(from.x,from.y+h*.23);ctx.quadraticCurveTo((from.x+to.x)/2,b.y-h*.3,to.x,to.y+h*.23);ctx.stroke();
        ctx.restore();
        paint.tag(b,({chain:'连锁击退',retreat:'闪身后撤',identity:'身份互换'})[m.reason]||(m.other?'击退挤换':'击退'),m.reason==='identity'?light.black:'#ffdb86',v,-b.h*.4,18);
      }
    }
    if(shot.build?.ok===false)paint.tag(active[0].targets[0],'部署失败','#ffd493',Math.sin(t*Math.PI),-h*.18,18);
    if(shot.layer||first?.brokeCover){
      const b=roster[first.target];
      if(b)paint.spark(b.x+b.dir*b.h*.29,b.y+b.h*.31,b.r,'#ffb948',progress(t,.36,.97));
    }
    if(special){
      const b=roster[first.target];
      const source=first.source, defender=first.guard||first.target;
      for(const id of [source,defender]){
        const edge=sheet[id]<3?1:-1;
        sideCut(ctx,id,edge,w,h,punch,id===source?tone:'#a8d6ef');
      }
      if(kind!=='counter')drawImpact(ctx,kind,b,h*.201,progress(t,.21,.793),tone);
      else if(t>.35&&t<.84){
        const u=progress(t,.35,.84);
        ctx.save();ctx.globalAlpha=Math.sin(Math.PI*u);
        paint.ring(b.x,b.y,h*(.39-.2*u),tone,4,-u*tau,4-u*tau);
        paint.spark(b.x,b.y,b.r*1.5,tone,progress(u,.28,.96));ctx.restore();
      }
      titleClash(ctx,w,h,kind,t,tone,first);
    }
    const hitMoment=special?(kind==='counter' ? .515 : .395):kind==='mine'||kind==='wall' ? .23 : .46;
    const p=progress(t,hitMoment,.96);
    for(const e of shot.hits){
      const b=e.cause==='mine'?locate(e):roster[e.target]||locate(e);
      if(!b)continue;
      if(e.cause==='mine'||e.cause==='wall'){
        if(e.cause==='mine')mineBurst(ctx,paint,b,t,e);
        paint.spark(b.x,b.y,b.r*1.7,e.cause==='mine'?'#ff842a':'#ffcf44',progress(t,.17,.96));
      }
      const amount=e.kind==='miss'?'落空':e.kind==='explosion'?'空槽':e.kind==='block'?(e.cover?'掩体吸收':'格挡'):
        (e.brokeCover?'毁掩体  ':'')+(e.amount?'−'+e.amount:'0 伤');
      const alpha=Math.min(1,p*8,(1-p)*7);
      const size=special?Math.min(44,h*.165):Math.min(29,h*.126);
      if(alpha)paint.tag(b,amount,e.kind==='block'?'#a5edff':'#ffe399',alpha,-h*(.068+.14*p),size,false);
    }
    if(shot.ultimate){
      const a=active[0];
      signatureFx(ctx,paint,shot.ultimate,a.a,a.targets,t,w,h,shot.removed);
    }
    if(!special&&!shot.ultimate&&shot.type!=='push'){
      for(const row of active){
        const title=DD.DEFINITIONS.find(u=>u.id===row.c.actor).names[DD.COLORS.indexOf(row.c.color)];
        paint.tag(row.a,title,light[row.c.color],Math.min(1,t*9,(1-t)*6),-row.a.h*.447,Math.max(13,Math.min(18,h*.063)));
      }
    }
    ctx.restore();
    return punch;
  }
  function resetCamera(){
    $('harbor').style.transform='';
    $('scene').style.transform='';
    $('combatFx').style.transform='';
  }
  let dossierId='cleaner', sampleColor='yellow', slowPreview=false;
  const brief={
    C:{Y:'贴脸推人，工事可吸收击退。',B:'保护本人及身后一槽，共享一次格挡。',K:'新建耐久 3 的工事，或修复受损工事。',U:'己方三槽建造工事，已有工事回满。'},
    B:{R:'伤到出黄者，黄牌冷却额外延长 1 轮。',Y:'霰弹推人时不移动槽上的装置。',K:'埋雷 2 伤，位移触发或下轮末引爆，可追加击退。',U:'引爆敌方旧雷，再布三雷，位移触发 2 伤，到期 1 伤。'},
    S:{R:'在己 3 造成伤害，可观测目标下一轮牌色。',B:'保护自身，首次反击先全队刷新再个人刷新。',K:'窃听敌槽，在后两轮开局查明指令与目标。',U:'查看全部敌令，可修改另一人一条普通指令。'},
    W:{R:'伤到出黄者，灰隼下轮最多一红。',Y:'完整贴脸实际推人后，目标下轮禁换位。',B:'保护本人及身后一槽，共享一次格挡。',K:'在本人或符合条件的友军槽建造或修复工事。',U:'监听改牌结束后撤掉对方普通黄，撤牌不付冷却。'},
    I:{Y:'拆掉工事后清除本方同号槽的窃听。',B:'保护自身，成功反击后标记攻击者。',K:'定点干扰，并遮蔽一份符合条件的颜色。',U:'遮蔽本轮意图与预警，全域监听仍能查明。'},
    A:{R:'伤到强攻开始时生命不超过一半的角色，使其下轮禁换位。',Y:'前排可打任意存活槽，贴脸推人后自身后退。',K:'在有人的对方槽位埋雷。',U:'与一名队友互换，原槽本轮避开红黄直击。'}
  };
  function detailFor(unit,color){
    const intro={red:'强攻 1 伤，无遮护命中可压制黄牌。',yellow:'贴脸 2 伤可推，中远距 1 伤。前两档可拆掩，远距不穿工事。',blue:'挡一次红，直接保护自己可反击 1 伤。',black:''};
    return intro[color]+brief[unit.key]['RYBK'[DD.COLORS.indexOf(color)]];
  }
  function previewSkill(){
    const unit=definition(dossierId);
    const special=sampleColor==='ultimate';
    const color=special?'black':sampleColor;
    const jam=!special&&color==='black'&&unit.effect==='jam';
    const guard=color==='blue';
    const escort=guard&&['cleaner','warden'].includes(unit.id);
    const cover=special?['C','A'].includes(unit.key):color==='black'&&unit.effect==='cover';
    const peer=special&&unit.key==='A'?'warden':escort||cover?(unit.side==='ally'?'bomber':'assassin'):unit.side==='ally'?'warden':guard?'bomber':'cleaner';
    const left=unit.side==='ally';
    const facing=id=>escort||cover?(left?1:-1):(id===unit.id)===left?1:-1;
    const sample=id=>'<div class="sample'+(id===peer&&(escort||cover)?' support':'')+'" data-agent="'+id+'"><div class="portrait">'+modelCanvas(id,facing(id))+'</div><strong>'+definition(id).name+'</strong></div>';
    $('examples').innerHTML=sample(left?unit.id:peer)+sample(left?peer:unit.id);
    $('characterPrint').innerHTML='<div class="portrait">'+portrait(dossierId)+'</div><div class="print-title"><small>'+
      (left?'灰隼':'黑曜石')+'　'+unit.code+'</small><strong>'+unit.name+'</strong></div>';
    $('skillInfo').textContent=special?'杀手锏  /  '+brief[unit.key].U:detailFor(unit,color);
    $('dossierSpecial').setAttribute('aria-pressed',special);
    $('gallerySkills').querySelectorAll('button').forEach(btn=>btn.classList.toggle('active',btn.dataset.demo===sampleColor));
    const caption=$('courseDone').open?courseTips[unit.key]:brief[unit.key].U;
    $('dossierSpecial').innerHTML='<strong>★ '+unit.cards.U+'</strong>　'+caption+' 全队一次，占黑。<b>▶ 演示</b>';
    restStage($('examples'));
    const layer=$('exampleFx');
    const getPos=id=>anchor($('examples').querySelector('[data-agent="'+id+'"] .portrait'),layer,id,facing(id));
    const a=getPos(unit.id),b=getPos(peer);
    const roster={[unit.id]:a,[peer]:b};
    const c={actor:unit.id,color,ultimate:special?unit.key:null};
    layer.dataset.action=moveOf(c);
    if(special){
      const w=layer.clientWidth,h=layer.clientHeight;
      const markers=[.24,.5,.76].map(f=>({...b,x:w*f,h:h*.7}));
      let sounded=false;
      timeline(layer,slowPreview?4700:2350,(paint,t,clock,ctx)=>{
        if(!sounded&&t>.41){sounded=true;sound(unit.key==='S'?'decrypt':signature[unit.key]);}
        const f=unit.key==='A'?ease(progress(t,.14,.86)):0;
        const actor=movePoint(a,b,f),other=movePoint(b,a,f);
        actor.y-=Math.sin(Math.PI*f)*h*.095;
        paint.model(peer,other,'',0,clock);
        paint.model(unit.id,actor,signature[unit.key],t,clock);
        signatureFx(ctx,paint,unit.key,actor,markers,t,w,h,null,true);
        paint.tag({x:w*.5,y:h*.13},unit.cards.U,light.black,1,0,18);
      });return;
    }
    const targets=guard?(escort?[a,b]:[a]):jam?[]:[b];
    const previewHits=guard&&!escort?[
      {source:peer,target:unit.id,kind:'block'},{source:unit.id,target:peer,kind:'damage',cause:'counter'}
    ]:color==='red'||color==='yellow'?[{source:unit.id,target:peer,kind:'damage'}]:[];
    const demonstration=[{c,a,targets}];
    if(guard&&!escort)demonstration.push({c:{actor:left?peer:'bomber',color:'red'},a:b,targets:[a]});
    let impact=false;
    timeline(layer,slowPreview?3550:1800,(paint,t,clock)=>{
      stageAction(paint,roster,demonstration,previewHits,t,clock);
      if(jam)paint.tag(b,'下轮干扰',light.black,Math.sin(t*Math.PI),0,15);
      if(!impact&&t>.45){impact=true;sound(color==='black'?'decrypt':guard?'flip':'hit');}
      paint.tag(a,nameOf(c),light[color],Math.min(t*12,(1-t)*8),-a.h*.49,14);
    });
  }
  function showDossier(){
    const unit=definition(dossierId);
    $('galleryTabs').innerHTML=DD.DEFINITIONS.map(u=>'<button data-role="'+u.id+'" class="'+(u.id===dossierId?'active':'')+'"><div class="portrait">'+portrait(u.id)+'</div>'+u.name+'</button>').join('');
    $('gallerySkills').innerHTML=unit.names.map((skill,i)=>{
      const color=DD.COLORS[i];
      return skill?'<button class="suit-'+color+(color===sampleColor?' active':'')+'" data-demo="'+color+'">'+illustration(unit,i)+'<span>'+icon(color)+' '+DD.COLOR_NAMES[color]+' / CD '+(i===3?2:i===1?'1/2':1)+'</span>'+skill+'</button>':'';
    }).join('');
    previewSkill();
  }
  $('galleryBtn').addEventListener('click',()=>{
    if(busy) return;
    dossierId=selected||'cleaner';sampleColor=DD.COLORS[definition(dossierId).names.findIndex(Boolean)];
    $('gallery').showModal();showDossier();
  });
  $('closeGallery').addEventListener('click',()=>$('gallery').close());
  $('gallery').addEventListener('close',()=>{
    $('exampleFx').replaceChildren();galleryActors=[];
    $('galleryStage').classList.remove('performing');
    if(sampleColor==='ultimate')sampleColor=DD.COLORS[definition(dossierId).names.findIndex(Boolean)];
    if(!game && !$('agentsPage').hidden) renderFile();
  });
  $('galleryTabs').addEventListener('click',event=>{
    const el=event.target.closest('[data-role]');
    if(!el) return;
    dossierId=el.dataset.role;
    const unit=definition(dossierId);
    sampleColor=DD.COLORS[unit.names.findIndex(Boolean)];
    showDossier();
  });
  $('gallerySkills').addEventListener('click',event=>{
    const el=event.target.closest('[data-demo]');
    if(!el) return;
    sampleColor=el.dataset.demo;
    $('gallerySkills').querySelectorAll('button').forEach(btn=>btn.classList.toggle('active',btn===el));
    previewSkill();
  });
  $('dossierSpecial').addEventListener('click',()=>{sampleColor='ultimate';previewSkill();});
  $('replaySkill').addEventListener('click',previewSkill);
  $('slowSkill').addEventListener('click',()=>{
    slowPreview=!slowPreview;
    $('slowSkill').setAttribute('aria-pressed',slowPreview);
    previewSkill();
  });

  function applyAudio(){
    if(settings.muted)silence();
    if(masterGain)masterGain.gain.value=settings.muted?0:settings.volume/100;
    if(!settings.muted)$('audioHint').hidden=true;
    syncSoundButton();
    saveSettings();
  }
  function changeVolume(event){
    const level=event.target.valueAsNumber;
    if(level>0)settings.volume=level;
    settings.muted=level===0;
    applyAudio();
  }
  function toggleSound() {
    settings.muted=!settings.muted;
    applyAudio();
    if(!paused)sound('select');
  }
  $('filmSound').addEventListener('click',toggleSound);
  $('soundBtn').addEventListener('click',toggleSound);
  function openQuickManual(){
    if(!game||busy||document.querySelector('dialog[open]'))return;
    // 返回常驻菜单按钮，原本的下拉项会随菜单收起。
    $('menu').querySelector('summary').focus({preventScroll:true});
    quickReader.show(0);
    $('helpDialog').showModal();
    $('quickChapters').firstElementChild.focus({preventScroll:true});
  }
  $('helpBtn').onclick=openQuickManual;
  const matchPrefs=$('matchPrefs');
  $('matchPrefsBtn').onclick=()=>{
    if(!canPlanNow()||document.querySelector('dialog[open]'))return;
    $('menu').querySelector('summary').focus({preventScroll:true});
    $('matchRadioRow').hidden=!!lesson;
    $('matchRadio').textContent='归位至 3 行';
    $('speedNote').textContent=(lesson?'每课从 1× 开始。':'新对局默认 '+rates[settings.speed]+'×。')+'切速仅影响本局。';
    matchPrefs.showModal();
    $('matchAudio').focus({preventScroll:true});
  };
  $('matchAudio').onchange=toggleSound;
  $('matchVolume').oninput=changeVolume;
  $('matchRates').onclick=e=>{
    const button=e.target.closest('button');
    if(!button||!matchPrefs.open)return;
    rateIndex=Number(button.value);
    speedLabel();
  };
  $('matchRadio').onclick=()=>{
    if(lesson||!matchPrefs.open)return;
    resetRadioLayout();
    $('matchRadio').textContent='已归位 · 3 行';
  };
  $('closePrefs').onclick=$('backToGame').onclick=()=>matchPrefs.close();
  $('closeHelpBtn').onclick=$('returnToMatch').onclick=()=>$('helpDialog').close();
  $('helpDialog').onkeydown=e=>{
    if(!['ArrowLeft','ArrowRight'].includes(e.key))return;
    e.preventDefault();
    quickReader.move(e.key==='ArrowRight'?1:-1);
  };
  $('menu').addEventListener('click',e=>{if(e.target.closest('button'))$('menu').open=false;});
  document.addEventListener('keydown',event=>{
    if(event.key!=='Escape'||!game||document.querySelector('dialog[open]'))return;
    if($('menu').open){$('menu').open=false;return;}
    if(logSize>3||radioAnchor){foldRadio();return;}
    if(canPlanNow()){pending=hover=swapSource=null;swapMode=false;render();}
  });
  // Lobby, field manual and dossier exist independently of the battle clock.
  let launching = false, lastMenuButton = $('startAction');
  const lobby = $('lobby'), title = $('titleScreen'), folio = $('folio');
  const choices = [...$('mainChoices').querySelectorAll('button')];
  const pages = {training:$('trainingPage'), agents:$('agentsPage'), manual:$('manualPage'), records:$('recordsPage'), settings:$('settingsPage')};
  const motionEnabled = () => $('prefMotion').checked && !reduce.matches;
  function syncPreferences(){
    $('prefMotion').checked=settings.motion;
    $('prefSpeed').value=String(settings.speed);
  }
  syncPreferences();
  $('prefSpeed').onchange=e=>{
    settings.speed=Number(e.target.value);
    saveSettings();
  };
  $('prefAudio').onchange=toggleSound;
  $('titleSound').onclick=toggleSound;
  $('prefVolume').oninput=changeVolume;
  $('testSound').onclick=()=>sound('stamp');
  $('prefMotion').onchange=e=>{
    settings.motion=e.target.checked;
    syncAmbience();saveSettings();
  };
  function resetRadioLayout(){
    radioAnchor=null;
    setRadioSize(3);
    rememberRadio();
  }
  $('resetRadio').onclick=resetRadioLayout;
  $('resetPrefs').onclick=()=>$('resetDialog').showModal();
  $('cancelReset').onclick=()=>$('resetDialog').close();
  $('confirmReset').onclick=()=>{
    if(!$('resetDialog').open||game)return;
    Object.assign(settings,defaults);
    syncPreferences();applyAudio();syncAmbience();resetRadioLayout();
    $('resetDialog').close();
  };

  // The rain has its own timebase. No game RNG or combat canvas is used here.
  const rain = $('titleRain');
  rain.width=1600; rain.height=900;
  const rainCtx=rain.getContext('2d');
  let rainFrame=0, rainTime=0;
  // Restrained harbor ambience aligned with the rough-brush watchtower scene:
  // drifting mist, searchlight beam dust/breathing, chimney smoke, water shimmer, ripples, and 3-layer slanted rain.
  function rainLoop(now) {
    rainFrame=requestAnimationFrame(rainLoop);
    if (now-rainTime<30) return;
    rainTime=now;
    const ctx=rainCtx, t=now*.001;
    ctx.clearRect(0,0,1600,900);

    // 1. Slow drifting harbor fog bands across midground & crane base
    ctx.save();
    for(let i=0;i<7;i++){
      const span=1780, speed=11+i*2.6;
      const x=((i*271+t*speed)%span)-180;
      const y=470+(i*37)%185+Math.sin(t*.28+i*1.7)*10;
      const rx=210+(i%3)*75, ry=46+(i%2)*22;
      const alpha=(.028+(i%3)*.012)*Math.min(1,Math.max(0,(x-180)/420));
      if(alpha<=.002)continue;
      ctx.save();
      ctx.translate(x,y);
      ctx.scale(1,ry/rx);
      const g=ctx.createRadialGradient(0,0,0,0,0,rx);
      g.addColorStop(0,'rgba(224,220,210,'+alpha.toFixed(4)+')');
      g.addColorStop(1,'rgba(224,220,210,0)');
      ctx.fillStyle=g;
      ctx.beginPath();ctx.arc(0,0,rx,0,tau);ctx.fill();
      ctx.restore();
    }
    ctx.restore();

    // 2. Watchtower searchlight breathing + rain/dust illuminated strictly inside the beam cone
    ctx.save();
    ctx.beginPath();
    ctx.moveTo(1344,202);
    ctx.lineTo(540,655);
    ctx.lineTo(1065,718);
    ctx.lineTo(1352,226);
    ctx.closePath();
    const beamPulse=.06+.05*Math.sin(t*.85)+.02*Math.sin(t*2.4);
    const beamGrad=ctx.createLinearGradient(1342,208,760,670);
    beamGrad.addColorStop(0,'rgba(248,240,224,'+(beamPulse*1.45).toFixed(3)+')');
    beamGrad.addColorStop(.55,'rgba(235,228,214,'+(beamPulse*.85).toFixed(3)+')');
    beamGrad.addColorStop(1,'rgba(225,220,210,0)');
    ctx.globalCompositeOperation='screen';
    ctx.fillStyle=beamGrad;
    ctx.fill();
    ctx.clip();
    // Luminous rain streaks catching the searchlight
    ctx.strokeStyle='rgba(250,244,230,.34)';
    ctx.lineWidth=1.15;
    ctx.beginPath();
    for(let i=0;i<30;i++){
      const fall=now*(1.05+(i%5)*.08);
      const y=195+((i*137+fall*.62)%540);
      const x=560+((i*211+1400-((fall*.23)%900))%840);
      const len=22+(i%14);
      ctx.moveTo(x,y);ctx.lineTo(x-len*.36,y+len);
    }
    ctx.stroke();
    // Slowly drifting atmospheric mist motes inside the beam
    for(let i=0;i<18;i++){
      const p=(t*(.11+(i%4)*.025)+i*.17)%1;
      const x=1310-p*620+Math.sin(t*.7+i*2.1)*18;
      const y=225+p*415+Math.cos(t*.5+i*1.4)*14;
      const r=1.4+(i%3)*1.1;
      ctx.fillStyle='rgba(250,244,230,'+(.18*Math.sin(p*Math.PI)).toFixed(3)+')';
      ctx.beginPath();ctx.arc(x,y,r,0,tau);ctx.fill();
    }
    ctx.restore();

    // 3. Far-right industrial chimney smoke drifting quietly upward-right
    ctx.save();
    for(let i=0;i<8;i++){
      const p=(t*.14+i*.125)%1;
      const sx=1538+(i%2)*28+p*55+Math.sin(t*.6+i)*6;
      const sy=412-p*115;
      const r=10+p*34;
      const a=.075*Math.sin(p*Math.PI);
      const g=ctx.createRadialGradient(sx,sy,0,sx,sy,r);
      g.addColorStop(0,'rgba(180,178,172,'+a.toFixed(4)+')');
      g.addColorStop(1,'rgba(180,178,172,0)');
      ctx.fillStyle=g;
      ctx.beginPath();ctx.arc(sx,sy,r,0,tau);ctx.fill();
    }
    ctx.restore();

    // 4. Living dark harbor water shimmer & quiet monochrome rain ripples
    ctx.save();
    ctx.globalCompositeOperation='screen';
    for(let i=0;i<14;i++){
      const wy=658+i*10.5;
      const drift=Math.sin(t*(1.05+(i%4)*.24)+i*1.7)*(14+(i%3)*8);
      const wx=825+((i*53)%220)-110+drift;
      const ww=46+((i*29)%95);
      const a=.065+.055*Math.sin(t*(1.4+(i%3)*.35)+i*2.1);
      ctx.fillStyle='rgba(238,232,218,'+a.toFixed(3)+')';
      ctx.fillRect(wx-ww*.5,wy,ww,1.6+(i%2)*.7);
    }
    // Faint crimson beacon reflection pulse on far-right water
    const bCycle=(t%4.6)/4.6;
    const bGlow=bCycle<.45?Math.pow(Math.sin(bCycle/.45*Math.PI),2):0;
    if(bGlow>.04){
      ctx.fillStyle='rgba(205,52,44,'+(.14*bGlow).toFixed(3)+')';
      ctx.fillRect(1378,660,28,2);
      ctx.fillRect(1384,672,16,1.5);
    }
    ctx.restore();

    // Quiet raindrop ripples landing on the dark water surface
    ctx.save();
    for(let i=0;i<18;i++){
      const p=(t*(.48+(i%4)*.08)+i*.19)%1;
      const rx=120+(i*257)%980;
      const ry=672+(i*61)%190;
      const rad=3+p*20;
      ctx.strokeStyle='rgba(220,216,206,'+(.22*(1-p)*(1-p)).toFixed(3)+')';
      ctx.lineWidth=.9;
      ctx.beginPath();
      ctx.ellipse(rx,ry,rad,rad*.14,0,0,tau);
      ctx.stroke();
    }
    ctx.restore();

    // 5. Three-layer slanted ink-chalk rain aligned to the painted rain angle (dx/dy ≈ -0.36)
    const layers=[
      {n:110,spd:.68,w:.75,len:13,col:'rgba(214,210,200,.13)'},
      {n:54, spd:1.08,w:1.05,len:23,col:'rgba(232,226,214,.22)'},
      {n:18, spd:1.52,w:1.45,len:36,col:'rgba(244,238,226,.28)'}
    ];
    for(const L of layers){
      ctx.strokeStyle=L.col;
      ctx.lineWidth=L.w;
      ctx.beginPath();
      for(let i=0;i<L.n;i++){
        const fall=now*L.spd*(1+(i%7)*.04);
        const y=(i*239+fall)%970-40;
        const x=(i*1019+1920-((fall*.36)%1920))%1920-120;
        const len=L.len+(i%11);
        ctx.moveTo(x,y);ctx.lineTo(x-len*.36,y+len);
      }
      ctx.stroke();
    }
    ctx.globalAlpha=1;
  }
  function syncAmbience(){
    cancelAnimationFrame(rainFrame);
    const active=motionEnabled()&&!lobby.hidden&&!title.hidden&&!document.hidden&&!launching;
    title.classList.toggle('animated-port',active);
    rain.hidden=!active;
    $('titleArt').style.removeProperty('translate');
    if(active && rainCtx)rainFrame=requestAnimationFrame(rainLoop);
  }
  reduce.addEventListener?.('change',syncAmbience);
  document.addEventListener('visibilitychange',syncAmbience);
  title.addEventListener('pointermove',e=>{
    if(!title.classList.contains('animated-port'))return;
    const box=title.getBoundingClientRect();
    $('titleArt').style.translate=(.5-(e.clientX-box.left)/box.width)*.65+'% '+(.5-(e.clientY-box.top)/box.height)*.65+'%';
  });
  title.addEventListener('pointerleave',()=>$('titleArt').style.removeProperty('translate'));

  function highlight(button) {
    choices.forEach(el=>el.classList.toggle('current',el===button));
  }
  for(const button of choices) {
    button.addEventListener('pointerenter',()=>highlight(button));
    button.addEventListener('focus',()=>highlight(button));
    if(button.dataset.book)button.addEventListener('click',()=>openBook(button));
  }
  $('mainChoices').addEventListener('pointerleave',()=>highlight(
    choices.includes(document.activeElement)?document.activeElement:$('startAction')));
  $('mainChoices').addEventListener('keydown',event=>{
    const i=choices.indexOf(event.target);
    if(i<0||!['ArrowUp','ArrowDown'].includes(event.key))return;
    event.preventDefault();
    choices[(i+(event.key==='ArrowDown'?1:-1)+choices.length)%choices.length].focus();
  });

  const recordTime=new Intl.DateTimeFormat('zh-CN',{year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',hour12:false});
  const perPage=5;
  let listed=[],pageIndex=0;
  function showRecords(){
    const readable=readLog();
    const {totals,entries}=combineLogs(pendingLog,savedLog);
    listed=entries;
    const uncertain=!readable&&!entries.length;
    for(const k of Object.keys(verdicts))$(k+'Count').textContent=uncertain?'—':totals[k];
    $('recordCount').textContent=uncertain?'未读取':(totals.win+totals.loss+totals.draw)+' 局';
    const latest=entries[0];
    $('recordTitle').textContent=latest?verdicts[latest.result][0]:uncertain?'无法读取战绩':'暂无行动记录';
    $('recordSummary').textContent=latest?summaryText(latest.rounds,latest.teams):uncertain?'仍可正常开始行动。':'完成一场正式行动后，可在这里查看结果。';
    const hint=$('recordHint');
    hint.classList.toggle('warning',!readable||!!pendingLog.entries.length);
    hint.textContent=pendingLog.entries.length?(recordWarning||'本地写入失败，请检查存储空间。')+'未保存的战绩仅本页有效。':
      recordWarning||'本地保留最近 '+summaryLimit+' 局摘要和 '+detailLimit+' 局公开复盘。演练不计入。';
    showRecordPage(0);
  }
  function showRecordPage(index){
    const pages=Math.ceil(listed.length/perPage);
    pageIndex=Math.max(0,Math.min(index,pages-1));
    $('prevRecords').disabled=!pageIndex;
    $('nextRecords').disabled=pageIndex+1>=pages;
    $('recordPage').textContent=pages?(pageIndex+1)+' / '+pages:'—';
    const start=pageIndex*perPage;
    $('recordList').innerHTML=listed.slice(start,start+perPage).map(({at,result,rounds,teams,report},i)=>{
      const pair=key=>teams.map(t=>t[key]).join(' / ');
      const time=recordTime.format(at),label=verdicts[result][2];
      return '<div class="record-row"><b class="'+result+'">'+label+'</b><div><time>'+time+'</time>　'+rounds+' 轮'+
        '<p>存活 '+pair('alive')+'　·　伤害 '+pair('damage')+'</p></div>'+
        (report?'<button aria-haspopup="dialog" aria-label="'+time+' '+label+' 战报复盘" value="'+(start+i)+'">战报复盘 →</button>':
          '<small>仅摘要 · 不再保留复盘</small>')+'</div>';
    }).join('')||'<div class="empty-log">'+icon('falcon')+(recordWarning?'本页暂无可读记录':'尚未完成正式行动')+'</div>';
  }
  $('prevRecords').onclick=()=>showRecordPage(pageIndex-1);
  $('nextRecords').onclick=()=>showRecordPage(pageIndex+1);
  $('recordList').onclick=e=>{
    const button=e.target.closest('button');
    if(!button||game||folio.hidden||pages.records.hidden||replayDialog.open)return;
    const entry=listed[Number(button.value)];
    if(entry?.report)showReplay(entry.report,'历史 · '+recordTime.format(entry.at));
  };
  function openBook(button){
    if(launching || game)return;
    lastMenuButton=button;
    const key=button.dataset.book;
    $('bookHeading').textContent=button.querySelector('b').textContent;
    title.hidden=true;
    folio.hidden=false;
    for(const [name,page] of Object.entries(pages))page.hidden=name!==key;
    if(key==='training')selectLesson(1);
    if(key==='agents')renderFile();
    if(key==='records')showRecords();
    if(key==='manual')bookReader.show(0);
    if(key==='settings'){$('settingsPage').querySelector('.preferences').scrollTop=0;}
    syncAmbience();
    if(motionEnabled())animated(folio,[{opacity:.25,transform:'translateY(2%)'},{opacity:1,transform:'none'}],240);
    $('closeBook').focus({preventScroll:true});
    sound('flip');
  }
  function closeBook(){
    folio.hidden=true;
    title.hidden=false;
    syncAmbience();
    lastMenuButton.focus({preventScroll:true});
  }
  $('closeBook').addEventListener('click',()=>{sound('flip');closeBook();});
  document.addEventListener('keydown',e=>{
    if(game||launching||folio.hidden||document.querySelector('dialog[open]'))return;
    if(e.key==='Escape'){e.preventDefault();closeBook();}
    if(!pages.records.hidden&&['ArrowLeft','ArrowRight'].includes(e.key)){
      e.preventDefault();showRecordPage(pageIndex+(e.key==='ArrowLeft'?-1:1));
    }
    if(!$('manualPage').hidden&&['ArrowLeft','ArrowRight'].includes(e.key)){
      e.preventDefault();bookReader.move(e.key==='ArrowRight'?1:-1);
    }
  });
  const entries=[...$('manualSource').content.children];
  function manualReader(nav,pane){
    let current=0;
    const buttons=entries.map((entry,i)=>{
      const button=document.createElement('button');
      button.textContent=entry.querySelector('h3').textContent;
      button.setAttribute('aria-controls',pane.id);
      button.onclick=()=>show(i);
      nav.append(button);
      return button;
    });
    function show(index){
      if(!entries[index])return;
      current=index;
      buttons.forEach((button,i)=>button.setAttribute('aria-pressed',i===index));
      const content=entries[index].cloneNode(true);
      const ref=document.createElement('small');
      const source=document.createElement('a');
      source.textContent='查原文 · 第 '+content.dataset.ref+' 节 ↗';
      source.href='rules.html#q='+encodeURIComponent(content.dataset.term);
      source.target='_blank';
      source.rel='noopener';
      ref.append(source);
      content.querySelector('h3').append(ref);
      pane.replaceChildren(content);
      pane.scrollTop=0;
      if(nav.id==='chapters'){
        $('pageNo').textContent=String(index+1).padStart(2,'0')+' / '+String(entries.length).padStart(2,'0');
        $('prevChapter').disabled=!index;
        $('nextChapter').disabled=index===entries.length-1;
        if(motionEnabled())animated(pane,[{opacity:0,transform:'translateX(3%)'},{opacity:1,transform:'none'}],180);
      }
    }
    function move(delta){
      const index=current+delta;
      if(!entries[index])return;
      show(index);
      if(nav.contains(document.activeElement))buttons[index].focus({preventScroll:true});
    }
    nav.onkeydown=e=>{
      if(!['ArrowUp','ArrowDown','Home','End'].includes(e.key))return;
      e.preventDefault();
      const index=e.key==='Home'?0:e.key==='End'?entries.length-1:
        (buttons.indexOf(e.target)+(e.key==='ArrowDown'?1:-1)+buttons.length)%buttons.length;
      show(index);buttons[index].focus({preventScroll:true});
    };
    return {show,move};
  }
  const quickReader=manualReader($('quickChapters'),$('quickText'));
  const bookReader=manualReader($('chapters'),$('chapterText'));
  $('prevChapter').onclick=()=>bookReader.move(-1);
  $('nextChapter').onclick=()=>bookReader.move(1);

  function renderFile(){
    const u=definition(dossierId);
    const roster=$('fileRoster');
    $('factions').querySelectorAll('button').forEach(btn=>btn.setAttribute('aria-pressed',btn.dataset.faction===u.side));
    if(roster.dataset.side!==u.side){
      roster.dataset.side=u.side;
      roster.innerHTML=DD.DEFINITIONS.filter(a=>a.side===u.side).map(a=>
        '<button data-agent="'+a.id+'" aria-label="'+a.name+'" title="'+a.name+'"><span class="portrait">'+portrait(a.id)+'</span>'+icon('check')+'</button>').join('');
    }
    roster.querySelectorAll('button').forEach(btn=>btn.setAttribute('aria-pressed',btn.dataset.agent===u.id));
    $('filePortrait').innerHTML=portrait(u.id);
    $('fileName').textContent=u.name;
    $('fileCode').textContent=u.code;
    $('fileFacts').innerHTML='<span>'+icon('pulse')+' 生命 '+u.hp+'</span><span>'+icon('flag')+
      ' 初始站位 '+u.pos+'</span><span>'+icon('target')+' 射程 '+(u.side==='ally'?'敌 ':'己 ')+u.range.join(' / ')+'</span>';
    $('fileSkills').innerHTML=u.names.map((name,i)=>{
      if(!name)return '';
      const c=DD.COLORS[i];
      return '<button class="suit-'+c+'" data-skill="'+c+'" title="'+esc(detailFor(u,c))+'">'+
        illustration(u,i)+'<b>'+name+'</b></button>';
    }).join('');
    selectSample(sampleColor);
  }
  function selectSample(color){
    sampleColor=color;
    for(const btn of $('fileSkills').children)btn.setAttribute('aria-pressed',btn.dataset.skill===color);
    $('fileHint').textContent=DD.COLOR_NAMES[color]+'　/　冷却 '+(color==='black'?2:color==='yellow'?'1/2':1)+' 回合';
  }
  function selectPerson(unit){
    dossierId=unit.id;
    sampleColor=DD.COLORS[unit.names.findIndex(Boolean)];
    sound('flip');renderFile();
  }
  $('factions').addEventListener('click',e=>{
    const side=e.target.closest('button')?.dataset.faction;
    if(side && definition(dossierId).side!==side)selectPerson(DD.DEFINITIONS.find(u=>u.side===side));
  });
  $('fileRoster').addEventListener('click',e=>{
    const id=e.target.closest('button')?.dataset.agent;
    if(id)selectPerson(definition(id));
  });
  $('fileSkills').addEventListener('click',e=>{
    const color=e.target.closest('button')?.dataset.skill;
    if(color){sound('select');selectSample(color);}
  });
  $('playDemo').addEventListener('click',()=>{
    $('gallery').showModal();showDossier();
  });

  function launch(tutorial,course=0){
    if(game||launching)return;
    if(!folio.hidden)closeBook();
    launching=true;
    const motion=motionEnabled();
    title.inert=true;
    syncAmbience();
    $('launchScreen').firstElementChild.textContent=tutorial?'战术演练':'行动批准';
    $('launchScreen').hidden=!motion;
    function enter(){
      lobby.classList.remove('departing');
      $('launchScreen').hidden=true;
      title.inert=false;
      launching=false;
      newGame(tutorial,course);
      if(motion)animated($('desk'),[{opacity:0},{opacity:1}],260);
    }
    sound('stamp');
    if(!motion){enter();return;}
    lobby.classList.add('departing');
    setTimeout(enter,1240);
  }
  const courseIndex=[
    {rounds:1,intro:'你有三名探员。试着挡住前排的火力，再让两名队友还击。'},
    {rounds:4,intro:'换位能把队友救出红框，也会让两人失去架招。试着用工事补上这个缺口。'},
    {rounds:5,intro:'先拆工事，再把敌人推入雷区。遇到看不见的敌令，试试全域监听。'}
  ];
  courseIndex[0].roundsData=[{
    title:'守住前排',enemy:'WR1 IY2 AR3',
    guide(){
      const first=look(1,"你指挥左侧的灰隼。第四拍结束时，消灭敌队并保住至少一人就赢了。双方全灭为平局。",'#battlefield')||look(2,"从中线向外数，双方最靠前的都是 1 号槽。两边的 2 号槽各有一处工事。",'.agent-card[data-side="ally"][data-pos="2"]')||
        look(3,"三个红框，各有一次直击。红框告诉你打哪里，不能告诉你是红牌还是黄牌。",'#intentPool');
      if(first)return first;
      const trial=orderCode(draft.get('B'))==='BR2',undone=lesson.actions.has('undo:BR2');
      if(!draft.has('C')&&trial&&!undone)
        return need(4,'CB','重新给清道夫架招，再撤掉爆破手这一枪。');
      const guard=need(4,'CB',"先守前排。选清道夫，点蓝色的双格架招。它能护自己和身后一格，两人共挡一次红牌。",'这轮请改用双格架招，保护前排。');
      if(guard)return guard;
      if(!undone){
        if(!trial)return need(5,'BR2',"选爆破手的压制射击，先瞄准敌 2。亮起的槽位才在射程内。",'先试瞄敌 2，练习撤令后再改目标。');
        return {no:6,text:"敌 2 有工事。试着撤销这一枪，看看红牌额度有没有归还。",focus:selected==='bomber'&&!pending?'#clearOrder':'[data-unit="bomber"]'};
      }
      return need(7,'BR1',"现在把这一枪移到没有工事的敌 1。",'这次改打没有工事的敌 1。')||need(8,'SR3',"选后排狙击手，用观测射击打敌 3。",'观测射击要瞄准敌 3。');
    },
    seal:[9,"本轮最多两红、一黄、一蓝、一黑。你用了两红一蓝。确认无误就盖章。"],watch:"先看谁挡住了子弹，再看双方生命变化。",
    beats:['这一拍没有装置变化。','蓝挡住了打向自己的红牌，还反击了一次。',
      '远距霰弹穿不过工事，连耐久也没扣。','没有可刷新的非蓝冷却。本轮只损失了狙击手 1 点生命。'],
    review(){
      if(!lesson.actions.has('report'))return {no:11,text:"看电报。执法官少了两点血，一点来自射击，一点来自反击。你能找到这两条吗？"+'　点电报右上角「＋」展开。',focus:'#radioMore'};
      return look(11,"看电报。执法官少了两点血，一点来自射击，一点来自反击。你能找到这两条吗？",'#reportStream')||{no:12,text:"这三张牌下轮都在冷却，第 3 轮恢复。你已经独立完成了第一次下令。",next:'完成本课'};
    }
  }];
  courseIndex[1].roundsData=[{
    title:'把前排推向后方',enemy:'WR2 IB AY3',
    guide:()=>look(1,"双方 1 号槽正面相对。射程决定能不能打，距离决定霰弹打成什么样。",'#battlefield')||
      need(2,'CY1',"攻击者槽号加目标槽号，再减一。1 对 1 是贴脸，1 对 2 是中距，距离 3 起算远距。",'这一枪要练贴脸击退，请改打敌 1。')||
      need(3,'BR2',"用爆破手的红牌打敌 2，观察工事先掉什么。",'这次用爆破手的红牌试试敌 2 的工事。')||
      need(4,'SK3',"给下一轮留条线索。让狙击手把窃听器装在敌 3。",'窃听器装到没有工事的敌 3。'),
    seal:[5,"盖章后，盯住敌 1 和敌 2 的人名与工事。"],
    beats:['窃听器装在敌 3，接下来两轮检查这个槽。','两边的中槽工事各挡一枪，耐久都剩 1。',
      "执法官退到敌 2，讯问官被挤到敌 1。工事还留在原槽。",'执法官贴脸受伤 2，刺客的远距黄打掉狙击手 1 血。警戒升到 1。']
  },{
    title:'换人，红框不动',enemy:'WB IY1 AK3',swap:'BC',
    guide(){
      const current=swap.join(''),again=lesson.actions.has('undoSwap:BC')&&lesson.read.has(8);
      if(current && current!=='BC')return {no:7,text:'请撤销换位。把爆破手放到己 1，清道夫放到己 2。',focus:'#undoSwapBtn',wrong:true};
      if(!current){
        const focus=swapMode?'[data-unit="'+(swapSource==='cleaner'?'bomber':'cleaner')+'"]':'#swapBtn';
        return {no:again?10:7,text:again?"再换一次，保留这次阵型。让清道夫在己 1 给爆破手建工事。":"只有己 1 被直击锁定。先点换位，再点清道夫和爆破手。",focus};
      }
      if(!again){
        return look(8,"红框留在己 1，工事留在己 2。换位双方本轮禁蓝，清道夫也不能架招了。",'#battlefield')||{no:9,text:"点撤销换位。现在还没盖章，试一次不会增加警戒。",focus:'#undoSwapBtn'};
      }
      return need(10,'CK1','让清道夫在己 1 给爆破手建工事。','工事建在己 1，别点清道夫自己的槽。')||
        need(11,'BY2',"爆破手现在站在己 1。用黄牌打敌 2，试试中距拆掩体。",'爆破手黄牌瞄准敌 2 的工事。')||
        need(12,'SR3',"让狙击手打敌 3。先别把问号猜成某张牌，揭牌后再核对。",'用观测射击瞄准敌 3。');
    },
    seal:[12,'确认换位和三条指令，盖章执行。'],
    beats:['己 1 建起耐久 3 的工事。窃听确认刺客在己 3 布雷。',"执法官帮身后的刺客挡了这一枪。替队友挡红不会反击。",
      '双方新旧工事各被拆掉一处。清道夫的黑牌推迟到第 6 轮恢复。',"己 1 的工事挡住了击退，爆破手仍受 1 伤。清道夫成功脱险，警戒满格，下轮识破。"]
  },{
    title:'两人争一张蓝',enemy:'WY1 IK3 AR3',
    guide(){
      if(draft.get('C')?.c==='B')return {no:16,wrong:true,text:'这也是合法方案。本题要练狙击手反击，先撤销清道夫的蓝。',
        focus:selected==='cleaner'?'#clearOrder':'[data-unit="cleaner"]'};
      return look(15,"清道夫和狙击手各只剩蓝牌，全队却只有一个蓝额度。谁来挡这枪？",'#teamQuota')||need(16,'SB',"先让狙击手架招。再看清道夫，他本轮得整备了。")||need(17,'BR2',"爆破手用红牌瞄准敌 2。把火力压在没有工事的槽上。",'让爆破手用红牌瞄准敌 2。');
    },
    seal:[17,'两人就绪，清道夫整备。盖章执行。'],
    beats:['讯问官发动信号干扰，目标隐蔽。',"狙击手挡住了射向自己的红牌，反击 1 点。爆破手打中出黄的执法官，压低了他的霰弹威力。","中距黄受压后只能拆工事。己 1 没有工事，所以这一枪没造成伤害。","蓝挡得住红，挡不住雷。狙击手还剩 1 血，但他的首次反击赢得一次全队刷新。"],
    decision:"蓝挡得住红，挡不住雷。狙击手还剩 1 血，但他的首次反击赢得一次全队刷新。"+' '+"选『刷新 · 暗箱』，让清道夫下轮就能修工事，再点『确认刷新』。",
    decisionError:c=>c!=='K'?'这个颜色能刷新，但修工事需要黑牌。请改选暗箱。':'',
    review:()=>({text:'暗箱刷新生效，清道夫下轮就能修工事。狙击手没有可用的个人刷新，识破结束。',next:'下一轮'})
  },{
    title:'现场修复与破架招',enemy:'WR2 IB AY2',
    guide(){
      const special=[...draft.values()].find(a=>a.c==='U');
      if(special)return {no:22,text:'这次保留全队机会，请撤销专属，改用普通黑牌。',wrong:true,focus:'[data-unit="'+art[special.id]+'"]'};
      return need(22,'CK2',"三个问号，己 2 却有两次锁定。用刚刷新的黑牌修复这里的工事。",'这次练修复。选已有工事、只剩 1 点耐久的己 2。')||
        need(23,'BY1',"爆破手在前排。黄牌瞄准敌 1，狙击手红牌瞄准敌 2。",'用爆破手的黄牌贴脸打敌 1。')||need(23,'SR2',"爆破手在前排。黄牌瞄准敌 1，狙击手红牌瞄准敌 2。",'狙击手打敌 2。');
    },
    seal:[23,'修复己 2，火力分给敌 1 和敌 2。确认后盖章。'],
    beats:['清道夫把己 2 的工事从 1 点修到 2 点。','狙击手命中执法官，执法官还剩 1 血。',"预置工事只能修回 2 点。它先挡了一发红，又挡住远距霰弹。","贴脸黄击碎蓝牌，仍能伤 1 点并把人推走。贴脸和碎蓝各加一格警戒。"],
    review:()=>({no:25,text:'讯问官退到敌 2，执法官回到敌 1。你保住了三名队员。',next:'完成本课'})
  }];
  courseIndex[2].roundsData=[{
    title:'拆出布雷点',enemy:'WR2 IB AY3',
    guide(){
      if(draft.get('B')?.c==='K')return {no:3,wrong:true,text:'本轮黑额度交给窃听。要埋雷，先等这轮的黄牌拆掉工事。',focus:'[data-unit="bomber"]'};
      return need(1,'CY2',"敌 2 有工事，不能直接布雷。让清道夫用中距霰弹把它拆掉。",'这次要拆的是敌 2 的工事。撤掉清道夫的指令，改瞄中槽。')||
        need(2,'BR2',"再让爆破手向敌 2 开一枪。红比黄先到，先看工事怎么挡。",'爆破手的红牌也打敌 2。')||need(3,'SK3',"窃听跟槽走。让狙击手在敌 3 装窃听器，接下来两轮开局各有一次侦听机会。",'在敌 3 安装窃听器。');
    },
    seal:[3,'确认两枪都瞄向中槽，窃听器装在敌 3。盖章执行。'],
    beats:['窃听器装在敌 3。','两边中槽工事都剩 1 点耐久。',"红牌打掉一点耐久。中距黄拆掉剩下的工事，也击碎了蓝牌。讯问官没掉血，槽位已经空出装置位。",'刺客远距黄打掉狙击手 1 血。讯问官蓝牌到第 4 轮恢复。']
  },{
    title:'把雷埋在有人站的地方',enemy:'WB IY1 AR2',
    guide:()=>look(5,"问号上的红徽记来自窃听。刺客瞄准己 2。问号和徽记合起来只算一张牌。",'#intentPool')||need(6,'CB',"清道夫在己 1，双格架招能护到己 2。",'请用清道夫的蓝牌保护己 2。')||
      need(7,'BK2',"爆破手把雷放在敌 2。人站在原地不会引爆，强制移入才会踩雷。",'雷要埋在击退的落点。要把敌 1 推进敌 2，就选敌 2。')||
      need(8,'SR3',"狙击手从己 3 射击敌 3。若伤到对手，下轮还能观测这个人。",'观测射击瞄准敌 3。'),
    seal:[8,'看好敌 2 的雷和己 2 的工事，盖章执行。'],
    beats:['雷埋在敌 2，站在原地没有触发。','工事被打穿，清道夫替爆破手挡下这一枪。狙击手命中并观测刺客。',
      '蓝牌已经消耗，讯问官的黄牌让清道夫失去 1 血。',"雷还在讯问官脚下。下一轮试着把前排推到这里，别等它自然到期。"]
  },{
    title:'连锁击退',enemy:'WR2 IK1 AY3',
    guide:()=>look(10,"窃听送来最后一份情报。警戒满了，识破从下轮开始。观测和窃听查到同一人也只记一张牌。",'#alerts')||need(11,'CY1',"前排又能出黄了。用清道夫贴脸打敌 1，把他推向敌 2 的雷。",'推动前排需要清道夫打敌 1。')||
      need(12,'BR2',"让爆破手红牌打敌 2。红牌先到，这一枪会打击退前的占位者。",'爆破手的红牌仍打敌 2。')||need(13,'SB',"狙击手用蓝牌护住自己。黄能破蓝，远距黄遇蓝的伤害也会变化。",'让狙击手用蓝牌保护自己。'),
    seal:[13,'盖章执行。警戒已满，敌方本轮已经封存，不会重新出牌。'],
    beats:['讯问官发动信号干扰，目标隐蔽。','先开火，后击退。爆破手和讯问官各失去 1 血。',
      "先看执法官的血条，再看落点。贴脸扣 2，踩雷再扣 2。他还活着，所以再退一格。"+' 刺客的远距黄打碎了狙击手的蓝牌，伤害为 0。',"同一串击退最多追加一次。雷已经消耗，第四拍不会再炸。"+' 窃听器到期，狙击手蓝牌推迟到第 6 轮恢复。']
  },{
    title:'黑洞里的一次改令',enemy:'WB IU AR2',
    guide(){
      const intro=look(16,"黑洞遮住了意图和红框。没有显示预警，也可能有人正被瞄准。",'#intentPool')||look(17,"有人阵亡或生命降至一半及以下，双方下轮解锁杀手锏，最晚第 4 轮开放。每队全局只有一次。",'#specialStatus');
      if(intro)return intro;
      const other=[...draft.values()].find(a=>a.id!=='S' && quotaSuit(a)==='K');
      if(other)return {no:18,wrong:true,text:other.c==='U'?'三种专属共用一次机会。盖章前先撤销，再选狙击手的全域监听。':'请先撤销普通黑牌，把黑额度留给全域监听。',
        focus:'[data-unit="'+art[other.id]+'"]'};
      return need(18,'SU',"这次把机会交给狙击手。选全域监听，它占用他的行动和全队黑额度。",'请改选狙击手的专属全域监听。')||need(19,'CB',"清道夫架招，爆破手黄牌先瞄准敌 2。盖章后就不能换位或退还监听。")||
        need(19,'BY2',"清道夫架招，爆破手黄牌先瞄准敌 2。盖章后就不能换位或退还监听。",'先瞄敌 2。等监听传回情报，再决定要不要换目标。');
    },
    seal:[19,'盖章确认初稿，进入监听窗口。'],
    decision:"敌令已查明。刺客红牌打己 2，清道夫能挡。执法官在敌 3 架招，只护自己。讯问官用了黑洞。"+' '+"试把爆破手的目标改到敌 1，打击讯问官。只改目标也用掉这一次改令。你也可以保留原案打刺客。"+' 站位已经锁定，选好后点「确认指令」。',
    beats:["监听结束了，狙击手这轮不会再开枪。两队的杀手锏机会都已用完。",'清道夫替爆破手挡住刺客的红牌，没有反击。',
      events=>events.some(e=>e.type==='hit'&&e.id==='I')?'中距黄打到讯问官，3 血降到 2。':'远距黄打到刺客，3 血降到 2。',
      "轻虚弱只推迟下轮仍在冷却的普通牌。狙击手的蓝从第 6 轮推迟到第 7 轮，红牌下轮照常可用。"+' 讯问官的普通黑牌也推迟到第 7 轮，警戒清零。']
  },{
    title:'独立考题',enemy:'WR2 IB AK3',independent:true,
    guide(){
      const c=orderCode(draft.get('C')),b=orderCode(draft.get('B')),s=orderCode(draft.get('S'));
      if(c && c!=='CK2')return {no:24,text:'保持原阵型，把工事建在红框里。',wrong:true};
      if(b==='BR1')return {no:24,text:'这一枪能打，但本题要绕开架招。改瞄敌 2。',wrong:true};
      if((b && b!=='BR2')||(s && !['SR2','SR3'].includes(s)))
        return {no:24,text:'这次需要两张红牌，黑额度留给建工事。',wrong:true};
      if(c&&b&&s)return null;
      if(c&&b)return {no:25,text:"最后一枪打谁？让狙击手和爆破手一起打刺客，还是分出一枪打后排的执法官？"};
      const help=['先看己方哪一槽有红框。','清道夫能在己 2 建工事。敌 1 亮了蓝，看看两名射手还有哪些目标。'];
      return {no:24,text:lesson.hints?help[lesson.hints-1]:"最后一次由你下令。不换位，给被锁定的位置建工事。再安排两发红牌，避开已明示的蓝牌。",help:lesson.hints<help.length};
    },
    seal:[25,'两枪同拍结算，盖章前仍可改瞄。确认执行。'],
    beats:['己 2 建起 3 点耐久的新工事。刺客用了埋雷，目标隐蔽。',
      events=>{
        const killed=id=>events.some(e=>e.type==='death' && e.id===id);
        const result=killed('A')?'上一轮的霰弹加上这两枪，正好击倒刺客。':
          killed('W')?(view.units.A.hp===1?'刺客剩 1 血，后排的执法官被击倒。':'爆破手打伤刺客，狙击手击倒了执法官。'):
          '两枪集中，刺客从 3 血降到 1 血。';
        return "新工事先升起，替爆破手挡了一枪，还剩 2 点耐久。"+' '+result;
      },'没有黄牌，无额外伤害或位移。','第四拍结束，灰隼三人仍有 4、3、3 血。'],
    review:()=>({no:27,text:"你的队员全都活着，演练目标完成。接下来可以自由演练，或另开一场正式行动。",next:'完成本课'})
  }];
  const courseTips={
    C:'工事展开能一次建修己方三槽，已有工事只修回原上限。',
    B:'连环雷区先炸旧雷，再补三枚新雷。新雷踩中伤 2，到期伤 1。',
    S:'全域监听看清已封存的敌令，只能改另一人的一条普通指令。',
    W:'镇压令撤掉监听改令后仍保留的普通黄。被撤掉的黄不新开冷却。',
    I:'信号黑洞遮住本轮意图和预警。全域监听仍能查明敌令。',
    A:'身份互换后，锁定刺客原槽的直击落空。槽上的雷依然有效。'
  };
  const lessonKey=n=>'lesson.'+n;
  const lessonButtons=[...$('lessonList').children];
  function showProgress(){
    const count=courseIndex.filter(item=>item.done).length;
    $('lessonCount').textContent='课程完成　'+count+' / '+courseIndex.length;
    $('recommended').hidden=count===courseIndex.length;
    lessonButtons.forEach((button,i)=>{
      const done=courseIndex[i].done;
      button.classList.toggle('passed',done);
      button.setAttribute('aria-label',button.textContent+(done?'，已完成':'，未完成'));
    });
  }
  function selectLesson(n){
    const item=courseIndex[n-1];
    lessonButtons.forEach((b,i)=>b.setAttribute('aria-pressed',i===n-1));
    $('lessonNo').textContent='LESSON  0'+n+'　/　'+item.rounds+' 轮';
    $('lessonName').textContent=lessonButtons[n-1].textContent;
    $('lessonIntro').textContent=item.intro;
    $('enterLesson').disabled=!item.roundsData;
    $('enterLesson').textContent=item.done?'重学本课':item.roundsData?'开始本课':'暂未开放';
    $('enterLesson').onclick=item.roundsData?()=>launch(true,n):null;
  }
  lessonButtons.forEach((button,i)=>{
    button.onclick=()=>selectLesson(i+1);
    button.onkeydown=e=>{
      if(!['ArrowUp','ArrowDown'].includes(e.key))return;
      e.preventDefault();
      const next=(i+(e.key==='ArrowUp'?2:1))%3;
      lessonButtons[next].focus();selectLesson(next+1);
    };
  });
  $('freeDrill').onclick=()=>launch(true);
  $('startAction').addEventListener('click',()=>launch(false));
  $('recordStart').addEventListener('click',()=>launch(false));
  showRecords();
  function goHome(){
    if(busy)return;
    clearSession();
    $('menu').open=false;
    $('toast').hidden=true;
    $('desk').hidden=true;
    game=logGame=state=view=null;
    field=swapTween=null;
    published=[];
    cancelAnimationFrame(restingFrame);restingFrame=0;
    lastMenuButton=$('startAction');
    lobby.hidden=false;
    closeBook();
  }
  const leaveDialog=$('leaveDialog');
  function requestLeave(label,proceed){
    if(!game || busy || leaveDialog.open)return;
    if(game.phase==='finished')return proceed();
    $('leaveTitle').textContent='放弃本局，'+label+'？';
    $('leaveAction').textContent=label;
    $('leaveAction').onclick=()=>{
      if(!leaveDialog.open || busy)return;
      leaveDialog.close();
      proceed();
    };
    // The clicked button disappears when the menu folds. Restore focus to the gear on cancel.
    $('menu').querySelector('summary').focus({preventScroll:true});
    leaveDialog.showModal();
  }
  $('keepPlaying').onclick=()=>leaveDialog.close();
  $('homeBtn').onclick=()=>requestLeave('返回主菜单',goHome);
  $('restartBtn').onclick=()=>requestLeave('开始新行动',()=>newGame(false));
  $('tutorialBtn').onclick=()=>requestLeave(lesson?'重学本课':'重新演练',()=>newGame(true,lesson?.number));
  $('resultHome').addEventListener('click',goHome);
  courseIndex.forEach((item,i)=>item.done=storage.get(lessonKey(i+1),false)===true);
  showProgress();
  $('backToCourses').onclick=()=>{if($('courseDone').open)lessonDirectory(lesson.number);};
  $('courseDone').oncancel=e=>{e.preventDefault();$('backToCourses').click();};
  $('repeatCourse').onclick=()=>{if($('courseDone').open)newGame(true,lesson.number);};
  $('afterDrill').onclick=()=>{if($('courseDone').open)newGame(true);};
  $('courseGallery').onclick=()=>{
    if(!$('courseDone').open)return;
    dossierId='sniper';sampleColor='ultimate';
    $('gallery').showModal();showDossier();
  };
  syncSoundButton();
  syncAmbience();
})(window);
