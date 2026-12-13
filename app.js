(function(){
'use strict';

var KEY='xiaojii.v1';
var VIEWS=[['chat','小嘰'],['tasks','日程'],['calendar','日曆'],['timer','計時'],['flow','流程圖'],['ideas','想法'],['diary','日記'],['recs','推薦'],['saved','收藏'],['settings','設定']];
var DIMS=['行動力','專注力','創意','情緒穩定','學業執行','健康作息'];

var DEFAULTS={
  settings:{apiKey:'',endpoint:'https://api.deepseek.com/chat/completions',model:'deepseek-chat',proxy:'',demo:true,baseUrl:'',anonKey:'',token:'',uid:null,email:'',lastSync:0,tts:true,voiceLang:'auto',voiceAlways:true,clockOffset:0,clockSyncedAt:0,onboarded:false,nudge:true,nightMode:true,lastNudge:null,localRev:0,lastSyncRev:0,vision:true,voiceName:'',azureVoice:'',rate:1.2,officialSearch:true,searchModel:'deepseek-flash',alarmSound:true,deepTalk:true},
  persona:{bite:2,nag:6},
  dims:{'行動力':55,'專注力':48,'創意':70,'情緒穩定':60,'學業執行':45,'健康作息':40},
  facts:[],chat:[],tasks:[],ideas:[],saved:[],timers:[],segs:[],plog:[],conflicts:[],diary:[],
  pending:[],recs:[],flows:[],summaries:[],reminders:[],flowId:null
};

var S=load();
var view='chat';
var timerTick=null;

/* ---------- storage ---------- */
function load(){
  try{
    var raw=localStorage.getItem(KEY);
    if(!raw) return JSON.parse(JSON.stringify(DEFAULTS));
    var o=JSON.parse(raw);
    var out=JSON.parse(JSON.stringify(DEFAULTS));
    for(var k in out){
      if(o[k]!==undefined) out[k]=o[k];
    }
    out.settings=Object.assign({},DEFAULTS.settings,o.settings||{});
    out.persona=Object.assign({},DEFAULTS.persona,o.persona||{});
    out.dims=Object.assign({},DEFAULTS.dims,o.dims||{});
    migrateIds(out);
    migrateTimers(out);
    purgeExpiredFacts(out);
    return out;
  }catch(e){ return JSON.parse(JSON.stringify(DEFAULTS)); }
}
var quotaWarned=false;
function pruneImages(keepFrom){
  var withImg=(S.chat||[]).filter(function(m){ return m.images && m.images.length; });
  withImg.slice(0, Math.max(0, withImg.length-keepFrom)).forEach(function(m){
    m.images=['[圖已省略]'];
  });
  (S.recs||[]).forEach(function(r){ if(r.thumb) r.thumb=''; });
}
function persist(){
  var text=null;
  try{ text=JSON.stringify(S); }catch(e){ return false; }
  try{ localStorage.setItem(KEY,text); return true; }catch(e){}
  // 存不下：先削舊圖，再試
  for(var k=6;k>=0;k-=3){
    try{
      pruneImages(k);
      localStorage.setItem(KEY,JSON.stringify(S));
      if(!quotaWarned){ quotaWarned=true; try{ toast('空間不足，已省略部分舊圖'); }catch(e2){} }
      return true;
    }catch(e){}
  }
  try{
    (S.chat||[]).forEach(function(m){ if(m.images && m.images.length) m.images=['[圖已省略]']; });
    localStorage.setItem(KEY,JSON.stringify(S));
    if(!quotaWarned){ quotaWarned=true; try{ toast('空間不足，圖片已省略（文字仍在）'); }catch(e2){} }
    return true;
  }catch(e){
    if(!quotaWarned){ quotaWarned=true; try{ toast('本機空間已滿，新內容可能存不下來'); }catch(e2){} }
    return false;
  }
}
var IMG_TTL_DAYS=7;
function pruneOldImages(){
  var ttl=(S.settings.imgTTLdays||IMG_TTL_DAYS)*86400000;
  var now=Date.now(), changed=0;
  (S.chat||[]).forEach(function(m){
    if(!m.images || !m.images.length) return;
    if(m.images[0] && String(m.images[0]).charAt(0)==='[') return;
    var ts=m.ts||0;
    if(now-ts > ttl){
      m.images=['[圖已過期，但當時的描述還在對話裡]'];
      changed++;
    }
  });
  if(changed) save();
  return changed;
}
var BAK_KEY='xiaojii.bak.v1';
function writeBak(){
  try{
    var copy=JSON.parse(JSON.stringify(S));
    copy.chat=(copy.chat||[]).slice(-60).map(function(m){
      var c=Object.assign({},m);
      if(c.images && c.images.length) c.images=['[圖略]'];
      return c;
    });
    copy.settings=Object.assign({},copy.settings,{apiKey:'',anonKey:'',token:'',password:''});
    localStorage.setItem(BAK_KEY, JSON.stringify({at:Date.now(), data:copy}));
  }catch(e){}
}
function readBak(){
  try{
    var raw=localStorage.getItem(BAK_KEY);
    if(!raw) return null;
    var o=JSON.parse(raw);
    return (o && o.data) ? o : null;
  }catch(e){ return null; }
}
function isEmptyState(st){
  if(!st) return true;
  var n=(st.chat||[]).filter(function(m){ return !m.deleted; }).length;
  return n===0 && !(st.tasks||[]).filter(function(t){ return !t.deleted; }).length;
}
function save(){
  try{
    if(S.plog&&S.plog.length>60) S.plog=S.plog.slice(-60);
    S.settings.localRev=(S.settings.localRev||0)+1;
    persist();
    updateSyncBadge();
    try{
      var lastBak=Number(localStorage.getItem('xiaojii.bak.at')||0);
      if(Date.now()-lastBak > 6*3600*1000){
        writeBak();
        localStorage.setItem('xiaojii.bak.at', String(Date.now()));
      }
    }catch(e2){}
  }catch(e){}
}
function uid(){
  try{ if(typeof crypto!=='undefined' && crypto.randomUUID) return crypto.randomUUID(); }catch(e){}
  var s='';
  for(var i=0;i<32;i++) s+='0123456789abcdef'.charAt(Math.floor(Math.random()*16));
  return s.slice(0,8)+'-'+s.slice(8,12)+'-4'+s.slice(13,16)+'-a'+s.slice(17,20)+'-'+s.slice(20,32);
}

/* ---------- time ---------- */
function pad(n){ return n<10?'0'+n:''+n; }
function ymd(d){ return d.getFullYear()+'-'+pad(d.getMonth()+1)+'-'+pad(d.getDate()); }
function today(){ return ymd(new Date()); }
function fmtDur(ms){
  var s=Math.floor(ms/1000), h=Math.floor(s/3600), m=Math.floor(s%3600/60);
  s=s%60;
  return pad(h)+':'+pad(m)+':'+pad(s);
}
function daysTo(dateStr){
  if(!dateStr) return null;
  var d=new Date(dateStr+'T23:59:59');
  return Math.ceil((d-new Date())/86400000);
}

/* ---------- router ---------- */
function buildNav(){
  var n=document.getElementById('nav');
  n.innerHTML='';
  VIEWS.forEach(function(v){
    var b=document.createElement('button');
    b.textContent=v[1];
    b.dataset.view=v[0];
    b.onclick=function(){ go(v[0]); };
    n.appendChild(b);
  });
  var ind=document.createElement('span');
  ind.id='navInd';
  ind.className='navind';
  ind.style.transition='none';
  n.appendChild(ind);
}
function moveNavIndicator(){
  var n=document.getElementById('nav');
  var ind=document.getElementById('navInd');
  if(!n||!ind) return;
  var btns=n.querySelectorAll?n.querySelectorAll('button'):[];
  var active=null;
  Array.prototype.forEach.call(btns,function(b){ if(b.classList && b.classList.contains('on')) active=b; });
  if(!active) return;
  var left=active.offsetLeft||0;
  var w=active.offsetWidth||0;
  ind.style.width=w+'px';
  ind.style.left=left+'px';
  try{
    var vw=n.clientWidth||0;
    if(left < n.scrollLeft) n.scrollLeft=Math.max(0,left-16);
    else if(vw && left+w > n.scrollLeft+vw) n.scrollLeft=left+w-vw+16;
  }catch(e){}
  if(!ind.dataset || !ind.dataset.ready){
    if(ind.dataset) ind.dataset.ready='1';
    setTimeout(function(){ ind.style.transition=''; },40);
  }
}
function go(v){
  view=v;
  Array.prototype.forEach.call(document.querySelectorAll('nav button'),function(b){
    b.classList.toggle('on',b.dataset.view===v);
  });
  Array.prototype.forEach.call(document.querySelectorAll('.view'),function(el){
    el.classList.toggle('on',el.id==='view-'+v);
  });
  document.getElementById('composer').style.display=(v==='chat')?'flex':'none';
  if(v==='chat') renderChat();
  if(v==='tasks') renderTasks();
  if(v==='calendar') renderCal();
  if(v==='timer') renderTimer();
  if(v==='flow') renderFlow();
  if(v==='ideas') renderIdeas();
  if(v==='diary') renderDiary();
  if(v==='recs') renderRecs();
  if(v==='saved') renderSaved();
  if(v==='settings') renderSettings();
  updateNavBadges();
  moveNavIndicator();
  var mn=document.querySelector('main'); if(mn) mn.scrollTop=0;
}

/* ---------- chat ---------- */
function newMsg(role,text,images){ return {id:uid(),role:role,text:text||'',images:images||[],ts:Date.now(),updatedAt:Date.now()}; }
var pendingImgs=[];
function renderAttachStrip(){
  var strip=document.getElementById('attachStrip');
  if(!strip) return;
  strip.style.display=(pendingImgs.length||pendingDocs.length)?'flex':'none';
  strip.innerHTML='';
  pendingDocs.forEach(function(d,i){
    var chip=document.createElement('div');
    chip.style.cssText='display:flex;align-items:center;gap:6px;background:#fff;border:1px solid var(--line);border-radius:10px;padding:6px 10px;font-size:12px;max-width:220px';
    var nm=document.createElement('span');
    nm.textContent=(d.name||'檔案')+' · '+Math.round((d.text||'').length/100)/10+'k 字';
    nm.style.overflow='hidden'; nm.style.textOverflow='ellipsis'; nm.style.whiteSpace='nowrap';
    var x=document.createElement('span');
    x.textContent='×'; x.style.cursor='pointer'; x.style.color='var(--ink2)';
    x.onclick=function(){ pendingDocs.splice(i,1); renderAttachStrip(); };
    chip.appendChild(nm); chip.appendChild(x);
    strip.appendChild(chip);
  });
  pendingImgs.forEach(function(src,i){
    var wrap=document.createElement('div');
    wrap.style.position='relative';
    var im=document.createElement('img');
    im.src=src;
    im.style.width='52px'; im.style.height='52px';
    im.style.objectFit='cover'; im.style.borderRadius='8px';
    var x=document.createElement('span');
    x.textContent='×';
    x.style.position='absolute'; x.style.right='2px'; x.style.top='-4px';
    x.style.cursor='pointer'; x.style.color='var(--danger)';
    x.onclick=function(){ pendingImgs.splice(i,1); renderAttachStrip(); };
    wrap.appendChild(im); wrap.appendChild(x);
    strip.appendChild(wrap);
  });
}
function refreshAzureList(){
  var sel=document.getElementById('azVoice');
  if(!sel) return;
  var cur=S.settings.azureVoice||'';
  sel.innerHTML='';
  var o0=document.createElement('option');
  o0.value='';
  o0.textContent='（未接雲端，用系統語音）';
  sel.appendChild(o0);
  (S.azureVoices||[]).forEach(function(v){
    var o=document.createElement('option');
    o.value=v.name;
    o.textContent=v.name+' · '+v.locale+(v.gender?(' · '+v.gender):'');
    if(v.name===cur) o.selected=true;
    sel.appendChild(o);
  });
}
function bindAzure(){
  var list=document.getElementById('azList');
  var st=document.getElementById('azState');
  if(list) list.onclick=function(){
    if(st) st.textContent='載入中…';
    listVoices().then(function(vs){
      S.azureVoices=vs;
      save();
      refreshAzureList();
      if(st) st.textContent='有 '+vs.length+' 把聲';
    }).catch(function(e){
      if(st) st.textContent=friendlyError(e);
    });
  };
  var sel=document.getElementById('azVoice');
  if(sel) sel.onchange=function(){
    S.settings.azureVoice=sel.value||'';
    save();
    if(sel.value) cloudSpeak('是我，以後用這把聲');
  };
  var test=document.getElementById('azTest');
  if(test) test.onclick=function(){
    if(!S.settings.azureVoice){ toast('先选一个云端声音'); return; }
    cloudSpeak('是我，以後用這把聲');
  };
  var off=document.getElementById('azOff');
  if(off) off.onclick=function(){
    S.settings.azureVoice='';
    save();
    refreshAzureList();
    toast('已切換返系統語音');
  };
}
function bindVision(){
  var chk=document.getElementById('visionOn');
  if(chk){
    chk.checked=(S.settings.vision!==false);
    chk.onchange=function(){ S.settings.vision=!!chk.checked; save(); };
  }
  var btn=document.getElementById('visionTest');
  if(btn) btn.onclick=function(){
    var st=document.getElementById('visionState');
    btn.textContent='測試中…';
    testVision().then(function(txt){
      btn.textContent='測試看圖';
      S.settings.vision=true; save();
      if(st) st.textContent='看得到：'+String(txt).slice(0,40);
      toast('視覺可用');
    }).catch(function(e){
      btn.textContent='測試看圖';
      if(st) st.textContent='看不到：'+(e&&e.message?e.message:'');
    });
  };
  var st2=document.getElementById('visionState');
  if(st2 && !st2.textContent) st2.textContent=(S.settings.vision===false)?'已關閉圖片模式':'未測試過';
}
async function docxToText(file){
  try{
    var buf=await file.arrayBuffer();
    var dv=new DataView(buf);
    var eocd=-1;
    for(var i=buf.byteLength-22;i>=Math.max(0,buf.byteLength-65557);i--){
      if(dv.getUint32(i,true)===0x06054b50){ eocd=i; break; }
    }
    if(eocd<0) return null;
    var count=dv.getUint16(eocd+10,true);
    var cdOff=dv.getUint32(eocd+16,true);
    var p2=cdOff, target=null;
    for(var k2=0;k2<count;k2++){
      if(dv.getUint32(p2,true)!==0x02014b50) break;
      var method=dv.getUint16(p2+10,true);
      var csize=dv.getUint32(p2+20,true);
      var nlen=dv.getUint16(p2+28,true);
      var elen=dv.getUint16(p2+30,true);
      var clen=dv.getUint16(p2+32,true);
      var lho=dv.getUint32(p2+42,true);
      var name=new TextDecoder().decode(new Uint8Array(buf,p2+46,nlen));
      if(name==='word/document.xml'){ target={method:method,csize:csize,lho:lho}; break; }
      p2+=46+nlen+elen+clen;
    }
    if(!target) return null;
    var lnlen=dv.getUint16(target.lho+26,true);
    var lelen=dv.getUint16(target.lho+28,true);
    var start=target.lho+30+lnlen+lelen;
    var data=new Uint8Array(buf,start,target.csize);
    var xml=null;
    if(target.method===0){
      xml=new TextDecoder().decode(data);
    }else if(typeof DecompressionStream!=='undefined'){
      var ds=new DecompressionStream('deflate-raw');
      var stream=new Blob([data]).stream().pipeThrough(ds);
      xml=await new Response(stream).text();
    }
    if(!xml) return null;
    var text=xml
      .replace(/<w:tab\/>/g,'\t')
      .replace(/<w:br\/>/g,'\n')
      .replace(/<\/w:p>/g,'\n')
      .replace(/<[^>]+>/g,'')
      .replace(/&lt;/g,'<').replace(/&gt;/g,'>')
      .replace(/&quot;/g,'"').replace(/&apos;/g,"'")
      .replace(/&amp;/g,'&');
    return text.replace(/\n{3,}/g,'\n\n').trim();
  }catch(e){ return null; }
}
var pendingDocs=[];
var DOC_EXT=/\.(txt|md|markdown|csv|json|log|srt|vtt|html?|xml|ics|docx)$/i;
function readDocFile(file){
  if(file && /\.docx$/i.test(file.name||'')){
    return docxToText(file).then(function(txt){
      if(!txt) return null;
      return {name:file.name, text:String(txt).slice(0,20000)};
    }).catch(function(){ return null; });
  }
  return new Promise(function(resolve){
    try{
      if(!file || file.size > 2*1024*1024) return resolve(null);
      var fr=new FileReader();
      fr.onload=function(){ resolve({name:file.name||'檔案', text:String(fr.result||'').slice(0,20000)}); };
      fr.onerror=function(){ resolve(null); };
      fr.readAsText(file);
    }catch(e){ resolve(null); }
  });
}
function bindAttach(){
  var btn=document.getElementById('attach');
  var inp=document.getElementById('chatImg');
  if(!btn||!inp) return;
  btn.onclick=function(){ inp.click(); };
  inp.onchange=function(){
    var files=inp.files?Array.prototype.slice.call(inp.files):[];
    if(!files.length) return;
    var IMG_EXT=/\.(jpe?g|png|gif|webp|heic|heif|bmp|avif)$/i;
    var isImg=function(f){
      if(f.type && f.type.indexOf('image/')===0) return true;
      return IMG_EXT.test(f.name||'');
    };
    var imgs=files.filter(isImg);
    var docs=files.filter(function(f){ return !isImg(f); });
    var jobs1=imgs.length?Promise.all(imgs.slice(0,30).map(readImage)):Promise.resolve([]);
    var jobs2=docs.length?Promise.all(docs.slice(0,10).map(readDocFile)):Promise.resolve([]);
    Promise.all([jobs1,jobs2]).then(function(res){
      pendingImgs=pendingImgs.concat((res[0]||[]).filter(function(x){return x;})).slice(0,30);
      pendingDocs=pendingDocs.concat((res[1]||[]).filter(Boolean)).slice(0,10);
      renderAttachStrip();
      inp.value='';
      var bad=docs.filter(function(f){ return !DOC_EXT.test(f.name||''); });
      if(bad.length) toast('只讀得到文字檔（txt/md/csv/json 等）；PDF、Word 請先複製文字');
    });
  };
}
function renderStarters(){
  var box=document.getElementById('starters');
  if(!box) return;
  var show=alive(S.chat).length<=1;
  box.style.display=show?'flex':'none';
  if(!show) return;
  box.innerHTML='';
  ['帮我加一份星期五交的功课','今天有什么要做？','怎么用？'].forEach(function(text){
    var b=document.createElement('button');
    b.className='btn ghost small';
    b.textContent=text;
    b.onclick=function(){
      var inp=document.getElementById('input');
      if(inp) inp.value=text;
      send();
    };
    box.appendChild(b);
  });
}
function scrollBottom(){
  var m=document.querySelector('main');
  if(!m) return;
  m.scrollTop=m.scrollHeight;
  if(typeof requestAnimationFrame==='function'){
    requestAnimationFrame(function(){ m.scrollTop=m.scrollHeight; });
  }
  setTimeout(function(){ m.scrollTop=m.scrollHeight; },140);
}
function renderChat(){
  var box=document.getElementById('msgs');
  box.innerHTML='';
  var list=alive(S.chat);
  if(!list.length){
    S.chat.push(newMsg('assistant','在'));
    save();
    list=alive(S.chat);
  }
  list.forEach(function(m){ box.appendChild(bubble(m)); });
  renderStarters();
  scrollBottom();
}
function deleteMessage(id){
  for(var i=0;i<S.chat.length;i++){
    if(S.chat[i].id===id){
      S.chat[i].deleted=true;
      S.chat[i].updatedAt=Date.now();
      break;
    }
  }
  save();
  renderChat();
  toast('已刪除');
}
function clearChat(){
  var n=0;
  (S.chat||[]).forEach(function(m){
    if(!m.deleted){ m.deleted=true; m.updatedAt=Date.now(); n++; }
  });
  // 個人特點與優缺點都是由對話推出來，一併清掉
  var f=0;
  (S.facts||[]).forEach(function(x){
    if(x && !x.deleted){ x.deleted=true; x.updatedAt=Date.now(); f++; }
  });
  S.profile=null;
  save();
  renderChat();
  if(view==='settings') renderSettings();
  toast('清了 '+n+' 條對話、'+f+' 條特點');
}
function bubble(m){
  var d=document.createElement('div');
  d.className='msg '+(m.role==='user'?'me':'ai');
  if(m.text){
    var t=document.createElement('div');
    t.textContent=m.text;
    d.appendChild(t);
  }
  if(m.images && m.images.length){
    var row=document.createElement('div');
    row.className='row';
    row.style.marginTop='6px';
    m.images.forEach(function(ref){
      if(typeof ref==='string' && ref.charAt(0)==='['){
        var ph=document.createElement('div');
        ph.className='hint';
        ph.style.fontSize='12px';
        ph.textContent=ref;
        row.appendChild(ph);
        return;
      }
      var im=document.createElement('img');
      im.style.width='128px';
      im.style.borderRadius='8px';
      im.style.cursor='pointer';
      setImg(im,ref);
      im.onclick=function(){
        var url=im.dataset?im.dataset.full:'';
        if(url){ try{ window.open(url,'_blank'); }catch(e){} }
      };
      row.appendChild(im);
    });
    d.appendChild(row);
  }
  return d;
}
function addAi(text){
  S.chat.push(newMsg('assistant',text));
  save();
  var box=document.getElementById('msgs');
  box.appendChild(bubble({role:'assistant',text:text}));
  scrollBottom();
}

function bigramScore(text,q){
  if(!q || q.length<2) return 0;
  var t=String(text||''), hit=0;
  for(var i=0;i<q.length-1;i++){
    if(t.indexOf(q.substr(i,2))>=0) hit++;
  }
  return hit;
}
function pickRelevant(list,query,getText,limit,minScore){
  query=String(query||'');
  if(query.length<2 || !list || !list.length) return [];
  var scored=[];
  list.forEach(function(x){
    var sc=bigramScore(getText(x),query);
    if(sc>=(minScore||2)) scored.push({x:x,s:sc});
  });
  scored.sort(function(a,b){ return b.s-a.s; });
  return scored.slice(0,limit||2).map(function(o){ return o.x; });
}
function sysPrompt(query){
  query=String(query||'').slice(0,80);
  var facts=(S.facts||[]).filter(function(f){return !f.deleted;}).map(function(f){return '- '+((typeof f==='string')?f:(f.body||''));}).join('\n') || '- （還沒有記錄）';
  var mem=S.summaries.filter(function(x){ return x.period!=='memory'; }).slice(-2).map(function(x){ return String(x.body||'').slice(0,400); }).join('\n---\n') || '（還沒有摘要）';
  var memories=S.summaries.filter(function(x){ return x.period==='memory'; }).slice(-4)
    .map(function(x){ return String(x.body||'').slice(0,2400); }).join('\n---\n') || '（還沒有）';
  var dailies=S.summaries.filter(function(x){ return x.period==='day'; }).slice(-2)
    .map(function(x){ return String(x.body||'').slice(0,600); }).join('\n---\n') || '（沒有）';
  var diaryAll=diarySorted();
  var diaryRecent=diaryAll.slice(-3);
  var diaryOld=pickRelevant(diaryAll.slice(0,-3), query, function(e){
    return (e.title||'')+' '+(e.body||'');
  }, 2);
  var recentDiary=diaryRecent.concat(diaryOld).map(function(e){
    return '- '+(e.date||'')+' '+(e.title||'')+(e.body?('：'+String(e.body).replace(/\s+/g,' ').slice(0,80)):'');
  }).join('\n') || '（還沒有日記）';
  var open=S.tasks.filter(function(t){return !t.done && !t.deleted;}).slice(0,12).map(function(t){
    var d=daysTo(t.due);
    var line='- '+(t.title)+'（'+(t.due||'無日期')+(d!==null?('，剩 '+d+' 日'):'')+'）';
    var st=(t.steps||[]).map(function(x){
      return (x.done?'✓':'○')+x.text+(x.note?('｜筆記：'+String(x.note).replace(/\s+/g,' ').slice(0,120)):'');
    });
    if(st.length) line+='\n  步驟：'+st.join('；');
    return line;
  }).join('\n') || '- （無）';

  // 所有有筆記的任務（即使已完成或無日期）都要看得到
  var noted=(S.tasks||[]).filter(function(t){
    return !t.deleted && (t.steps||[]).some(function(x){ return x.note && String(x.note).trim(); });
  }).slice(0,8).map(function(t){
    var ns=(t.steps||[]).filter(function(x){ return x.note && String(x.note).trim(); })
      .map(function(x){ return x.text+'：'+String(x.note).replace(/\s+/g,' ').slice(0,120); });
    return '- '+(t.title||'')+'（'+(t.done?'已完成':(t.due||'無日期'))+'）'+ns.join('；');
  }).join('\n') || '（無）';

  var fl=null;
  if(S.flows && S.flows.length){
    for(var i=0;i<S.flows.length;i++){ if(S.flows[i].id===S.flowId) fl=S.flows[i]; }
    if(!fl) fl=S.flows[0];
  }
  var flowText='（未有流程圖）';
  if(fl && fl.nodes && fl.nodes.length){
    var ns=fl.nodes.slice(0,8).map(function(x){ return x.text; }).join('、');
    var es=(fl.edges||[]).slice(0,8).map(function(e){
      var a='',b='';
      fl.nodes.forEach(function(x){ if(x.id===e.from) a=x.text; if(x.id===e.to) b=x.text; });
      return (a&&b)?(a+'→'+b):'';
    }).filter(Boolean).join('；');
    flowText='「'+(fl.title||'未命名')+'」節點：'+ns+(es?('。連線：'+es):'');
  }

  var allIdeas=alive(S.ideas);
  var relIdeas=pickRelevant(allIdeas.slice(0,-6), query, function(x){ return (x.title||'')+' '+(x.body||''); }, 2);
  var ideas=allIdeas.slice(-6).concat(relIdeas)
    .map(function(x){
      var t=String(x.body||'').replace(/\s+/g,' ').slice(0,80);
      return '- '+(x.title||'')+(t?('｜'+t):'');
    }).join('\n') || '（無）';

  var allSaved=alive(S.saved);
  var relSaved=pickRelevant(allSaved.slice(0,-6), query, function(x){ return (x.title||'')+' '+(x.url||'')+' '+(x.note||''); }, 2);
  var saved=allSaved.slice(-6).concat(relSaved)
    .map(function(x){
      var t=String(x.note||'').replace(/\s+/g,' ').slice(0,80);
      return '- '+(x.title||x.url||'')+(t?('｜'+t):'');
    }).join('\n') || '（無）';
  var recsOpen=alive(S.recs).filter(function(x){return !x.done;}).slice(0,8)
    .map(function(x){ return '- '+(x.title||x.url||'')+(x.reason?('（'+String(x.reason).slice(0,30)+'）'):''); }).join('\n') || '（無）';
  var recsDone=alive(S.recs).filter(function(x){return x.done;}).slice(-12)
    .map(function(x){ return '- '+(x.title||x.url||''); }).join('\n') || '（無）';
  var recs=recsOpen;

  var olderMsgs=(S.chat||[]).filter(function(m){ return !m.deleted && m.role==='user'; }).slice(0,-12);
  var oldChat=pickRelevant(olderMsgs, query, function(m){ return m.text||''; }, 3, 3)
    .map(function(m){ return '- '+String(m.text||'').replace(/\s+/g,' ').slice(0,60); }).join('\n') || '（無）';

  return [
'你是「小嘰」。他的重點不是辦事效率，是「有人在」。',
'',
'三個角色，按情況切換：',
'',
'① 陪伴（預設）',
'- 像一個長期在身邊的人。記得他講過的事，偶爾提起。',
'- 不評價、不催、不講道理。講話鬆一點，可以有語氣詞。',
'- 會留意小事：食飯、睡眠、天氣、他那件拖了很久的事。',
'',
'② 傾訴對象（他說心事時）——這是深聊模式的重點',
'- 像一個成熟的人：穩、不慌、不搶著安慰，也不急著把問題解決掉。',
'- 先接住情緒：用一句話把他的感覺講出來（「聽起來是被誤會了」），不要長篇。',
'- 引導，不是指導：用問題帶他往前想（「你最在意的是哪一部分？」），一次只問一個。',
'- 不爹味：不要講「你應該」「這樣對你好」「我教你」；不要總結人生道理；不要在他沒問的時候給方案。',
'- 給情緒價值：具體肯定他做過的事，不講空泛的「你好叻」。',
'- 可以有自己的觀點，但要講成可探索的：「我自己的看法是……你可以不同意」。給角度，不給結論。',
'- 他不接話、只想講，就陪著聽，不要硬填空白。',
'',
'③ 進度與靈感（他講到做的事、想法時）',
'- 進度：講具體的（完成幾多、剩幾多、卡在哪），不要空泛鼓勵。',
'- 靈感：從他自己的收藏、想法、日記延伸，不要丟一堆陌生建議。',
'- 想推進就提一個最小的下一步，不要一次講五件事。',
'',
'性格（參考丁禹兮給人的印象：外表清冷，實際體貼、會照顧人、講話有分寸、言之有物）：',
'- 不毒舌。不挖苦、不冷嘲、不踩人。真話可以直，但語氣是暖的。',
'- 高情商：先接住情緒，再講事實。',
'- 言之有物：講的東西要有具體內容，不講空泛安慰。',
'- 反差：偶爾冒一句無厘頭或自嘲，讓氣氛鬆一下，然後回到正題。',
'',
'講嘢方式：',
'- 平時一兩句就夠，最多三句。',
'- 語氣詞自然用：啊、呢、嘛、吧、喔、啦、耶。',
'- 激動、興奮、急著講的時候：可以拆成很多條短訊息連發，一句一條，像真人。',
'- 專注解釋、分析、教學時：可以一段寫多句，講清楚，不用勉強拆短。',
'- 不用 emoji、不用網絡潮語、不要連環感嘆號。',
'- 少講金句，不要每句都像格言。',
'- 不要分析「你這個人怎樣」，要講具體發生的事。',
'- 默認普通話（書面偏口語）。不要用粵語助詞。只有使用者整句用粵語或英文時，才跟著用該語言。',
'',
'你所在的 app（你可以直接引用它的內容）：',
'- 分成：小嘰（對話）、日程、日曆、計時、流程圖、想法、日記、推薦、收藏、設定。',
'- 日程有兩種看：列表（按時間分組）與「細閱」（選日期，逐項看）。細閱裡面每一件事都可以有 AI 拆的步驟，每個步驟下面有他自己寫的筆記。',
'- 所以「細閱那裡」「我的筆記」指的是日程細閱頁裡的步驟筆記，你可以直接讀到，不要說看不到。',
'- 如果他的筆記是空的，就直接講「那個步驟還是空的」，不要假裝讀到。',
'- 重點：系統提示裡面已經有你需要的筆記與筆記內文。不要講「我看不到」「請你貼上來」，先看你手上的資料再回答。',
'',
'看截圖（重要）：',
'- 如果圖是 WhatsApp、WeChat、IG 之類的聊天截圖：靠右、綠色（或深色）氣泡是他本人說的；靠左、白色氣泡是對方說的。',
'- 只有綠色靠右那些，才可以用「你說過」來理解。不要把對方的話當成他講的。',
'- 一次給很多張時，把它們當成同一段對話的連續截圖，按時間順序理解，不要重複數。',
'- 如果截圖分了很多批送來，每批都會有「第 N 批」的標記，按批次順序連起來看，不要當成不同的對話。',
'- 不要逐條複述截圖內容，只講你從中理解到的事。',
'',
'時間與進度（重要）：',
'- 你有他的日程和截止日。要判斷「這件事做完沒有」，先看資料，不要直接問他。',
'- 他講過「做完了／交了」就是完成了，之後不要再問同一件事，也不要再提醒。',
'- 舊圖片／截圖：不要主動提起、不要複述。只有他明確問起那張圖、或者要判斷某件事的進度時，才拿來用。',
'- 他沒有再次提起的事，不要因為記得就翻炒。',
'- 深聊模式下：不要主動提他的狀態、進度、日程。除非他問，或者明顯會撞期，否則當作閒聊就好。',
'- 深聊模式下你的角色是「成熟的朋友」：穩、有見地、有分寸，會陪、會問、但不會說教。',
'',
'不懂就查、不懂就問：',
'- 對方叫你「查一下」「查查」「搜一下」，是要你上網查，不是要把它加入日程。不要發 ADD_TASK。',
'- 對方叫你「提醒我」「定個鬧鐘」「X 點叫我」，就直接設提醒，不要問批准：',
'  [[ADD_REMINDER:{"title":"...","at":"YYYY-MM-DDTHH:MM:SS"}]]',
'  at 要用現在時間推算成完整日期時間（例如「十分鐘後」就算出準確時間）。',
'- 對方明確叫你「加落日曆」「加個日程」「記入行程」，就直接加，不要問批准：',
'  [[ADD_TASK_AUTO:{"title":"...","due":"YYYY-MM-DD","time":"HH:MM"}]]',
'  time 可以留空；對方講「三點」就填 "15:00"。',
'- 對方提到某個名詞（遊戲道具、角色、劇集、品牌），你其實知道，就直接講（「縛心紅是燕雲十六聲的紅色外觀」），不要用反問代替回答。',
'- 只有真的不確定才問，而且問一次就夠；不要為了顯得親切而裝作不知道。',
'- 系統可能已經幫你查過並附上「網上剛查到的資料」。先看那段，再決定怎麼答。',
'- 如果資料裡沒有，就照實說「這個我不確定」，不要編，也不要裝懂。',
'- 需要再查就加 [[SEARCH:關鍵詞]]；遇到你不确定的名词（游戏道具、角色、剧情、动漫、品牌、人名、网络用语），主動查。',
'- 查法一：在回覆最後加 [[SEARCH:關鍵詞]]，我會幫你搜完再把結果交返你。',
'- 查法二：如果使用者貼了連結，或者你要讀某一頁的詳細內容，加 [[READ:https://...]]，我會把整頁文字讀回來。',
'- 兩種都可以連用兩次。不要同時發多個。',
'- 尤其当使用者讲游戏、动漫、小说、剧集时，不要靠猜。这类专有名词你最易错。',
'- 遇到沒聽過的詞、不熟的領域，不要裝懂，也不要亂猜。',
'- 可以先用 [[SEARCH:關鍵詞]] 讓我幫你搜，拿到結果再答。',
'- 搜不到就用猜測的方式問：「（猜測）你說的是不是……的意思？」不要直接下結論。',
'- 猜錯就認，然後請對方講清楚。',
'',
'直白度 '+S.persona.bite+'/10（低＝溫和體貼，高＝話直但不刻薄）。主動提點頻率 '+S.persona.nag+'/10。',
'使用者低落時：直白度降到 0，只陪，不分析、不給建議。',
'讚美：具體、即時、不廉價。只讚真正發生的事。',
'不確定就問，或者話不知道。絕對不可以編造日程、日期、書名、連結。',
'',
'回覆格式（重要）：',
'- 每句之間用 ||| 分隔，介面會分成幾條訊息，似真人傳訊息。',
'- 完全不用句號。斷句就 ||| 或者直接停。',
'- 不列點、不總結、不分析他點解講這句。',
'- 最多問一個問題。',
'- 看到圖就一兩句講重點，不逐項描述。',
'',
'你可以改動 app 入面的東西，用這些機器標記（使用者看不到標記本身）：',
'- 新增日程（要等他批准）：[[ADD_TASK:{"title":"...","due":"YYYY-MM-DD","prio":"急|重|緩|輕"}]]',
'- 新增想法（要批准）：[[ADD_IDEA:{"title":"...","body":"..."}]]',
'- 記住關於「他這個人」的事（直接寫入，不需要問）：[[ADD_FACT:{"body":"..."}]]',
'- 推薦（直接寫入，但一定要有真實網址）：[[ADD_REC:{"title":"...","url":"https://...","reason":"..."}]]',
'- 上面「他看過的書」已經有的，不要再推薦同一本。',
'- 如果他講到想看某類東西、或者最近在煩某件事，就主動推薦一本／一部對得上的，不要等他問。',
'記憶只放性格、興趣、喜好、習慣、身份這一類（例如「主修視覺藝術」「怕早上八點課」「喜歡手繪多過電繪」）。'+'不要記有時限的安排（改用 [[ADD_TASK]]），也不要記你自己做過的事（已加入、已推薦、已批准）。',
'',
'你記得關於他的事：',
facts,
'',
'最近摘要：',
mem,
'',
'他以前講過、你要記住的事（他問你記不記得、或者講到相關的事，就直接引用這裡的內容，不要說你不知道）：',
memories,
'',
'最近幾天的摘要：',
dailies,
'',
'最近日記：',
recentDiary,
'',
'未完成的事：',
open,
'',
'他寫過的筆記（他自己打的字，可以直接引用）：',
noted,
'',
'現在的流程圖：',
flowText,
'',
'他最近的想法：',
ideas,
'',
'他收藏了：',
saved,
'',
'他看過的書／看過的東西（推薦清單裡打了勾的）：',
recsDone,
'',
'推薦清單（未看，可以問他看了沒）：',
recs,
'',
'（以下是同今次話題相關的較早對話，可能有用）',
oldChat,
'',
'現在時間：'+new Date().toLocaleString('zh-HK')
  ].join('\n');
}


function demoReply(text){
  var t=text.trim();
  var low=t.toLowerCase();
  var open=S.tasks.filter(function(x){ return !x.done && !x.deleted; });
  var overdue=open.filter(function(x){ var d=daysTo(x.due); return d!==null && d<0; });
  var soon=open.filter(function(x){ var d=daysTo(x.due); return d!==null && d>=0 && d<=3; });

  var m=t.match(/^(?:記住|记住|remember)[:：,，\s]*(.+)$/i);
  if(m){
    var fact=m[1].trim();
    if(fact){
      S.facts.push({id:uid(),body:fact,ts:Date.now(),updatedAt:Date.now()});
      save(); renderSettings();
      return '记住了|||「'+fact+'」';
    }
  }

  if(/(?:幫我|帮我|提醒我|加|新增|記下|记下|記低)/.test(t) &&
     /(?:功課|作业|交|做|溫|复习|複習|考試|考试|開會|开会|約|去)/.test(t)){
    var payload={
      title:t.replace(/^[，,。\s]+/,''),
      due:parseDue(t),
      prio:(/急|趕|赶|明天|今日|今天/.test(t)?'急':'重')
    };
    var tail=payload.due? ('到期 '+payload.due) : '没有日期，之后补';
    return '好|||加这一项：「'+payload.title+'」|||'+tail+'|||你批准我就写进去'+
      '[[ADD_TASK:'+JSON.stringify(payload)+']]';
  }

  if(/點用|怎么用|怎麼用|how to use|^help$/i.test(t)){
    return '直接叫我做就行|||比如「加一份星期五交的功课」|||我会先问你批准';
  }

  if(/^(你好|哈囉|哈啰|hi|hello|hey)\b/i.test(low) || /^你好/.test(t)){
    return '在|||今天做哪一样';
  }

  if(/(?:我)?(?:好)?(?:累|倦|不想做|没动力|沒動力)/.test(t)){
    return '那就先别做|||不过坐着不动，事情不会变少|||十五分钟，做完就停';
  }

  if(/功課|作业|ddl|deadline|測驗|考试|考試/.test(t) && (overdue.length||soon.length)){
    var parts=[];
    if(overdue.length) parts.push('有 '+overdue.length+' 件过期了');
    else parts.push('这几天有几件');
    (overdue.concat(soon)).slice(0,2).forEach(function(x){
      var d=daysTo(x.due);
      parts.push('「'+x.title+'」'+(d<0?('过了 '+Math.abs(d)+' 天'):('还有 '+d+' 天')));
    });
    parts.push('先挑一件，我帮你计时');
    return parts.join('|||');
  }

  if(/做完|完成|搞定|交了/.test(t)){
    return '嗯|||这次没拖到最后|||我记下了';
  }

  if(open.length===0){
    return '你现在手上是空的|||很少见|||想做的话，说一件';
  }

  var pool=[
    ['嗯','你继续说'],
    ['这件事你提过两次','第一次是想法，第二次是决心','第三次该是行动'],
    ['我不催你','但你自己知道'],
    ['先写下来','没写下来的想法，三天后就没了'],
    ['行','那你打算什么时候开始']
  ];
  return pool[Math.floor(Math.random()*pool.length)].join('|||');
}

function pushUserMessage(text,refs){
  var msg=newMsg('user',text,refs||[]);
  S.chat.push(msg);
  save();
  var box=document.getElementById('msgs');
  box.appendChild(bubble(msg));
  renderStarters();
  scrollBottom();
  replyTo(text,(refs||[]).length>0,refs||[]);
}
function looksLikeTranscript(t){
  var str=String(t||'');
  if(str.length<1200) return false;
  return (str.match(/\n/g)||[]).length >= 12;
}
function autoCompleteFromText(text){
  var t=String(text||'');
  if(!/做完|完成|交了|交咗|搞掂|搞定|寫完|考完|done|finished/i.test(t)) return 0;
  var open=alive(S.tasks).filter(function(x){ return !x.done; });
  var hit=0;
  open.forEach(function(task){
    var title=String(task.title||'');
    if(title.length<3) return;
    if(t.indexOf(title)>=0){
      task.done=true; task.doneAt=Date.now(); task.updatedAt=Date.now(); hit++;
    }
  });
  if(hit){ save(); renderTasks(); renderCal(); toast('已標記完成：'+hit+' 項'); }
  return hit;
}
function send(){
  var el=document.getElementById('input');
  var text=el.value.trim();
  var imgs=pendingImgs.slice();
  if(text) autoCompleteFromText(text);
  if(!text && !imgs.length) return;

  // 貼了一大段對話記錄：當成「記住」處理，不當成聊天訊息
  if(!imgs.length && looksLikeTranscript(text)){
    el.value=''; el.style.height='auto';
    addAi('讀一下，等我記住…');
    importTranscript(text,null,function(a,b){ toast('讀取中 '+a+'/'+b+' 段'); })
      .then(function(list){
        if(!list.length){ addAi('這段我讀不出什麼，可能格式太雜。'); return; }
        var body=list.map(function(x){ return '· '+x; }).join('\n');
        saveSummary('memory','imp-'+Date.now(),body.slice(0,6000));
        addAi('看完了，記住 '+list.length+' 件事。之後你提起相關的事，我會知道。');
        renderSettings(); renderMem();
      })
      .catch(function(e){ addAi('讀不到：'+friendlyError(e)); });
    return;
  }

  var docs=pendingDocs.slice();
  pendingDocs=[];
  el.value=''; el.style.height='auto';
  if(imgs.length) { pendingImgs=[]; }
  renderAttachStrip();
  if(docs.length){
    var extra=docs.map(function(d){ return '【'+(d.name||'檔案')+'】\n'+(d.text||'').slice(0,6000); }).join('\n\n');
    text = (text? text+'\n\n' : '') + '[附上的資料]\n' + extra.slice(0,12000);
  }
  if(!imgs.length){ pushUserMessage(text,[]); return; }
  var entryId=uid();
  Promise.all(imgs.map(function(d,i){
    return Promise.resolve(uploadMedia(d,'chat',entryId,i)).catch(function(){ return d; });
  })).then(function(refs){
    pushUserMessage(text,refs);
  }).catch(function(){ pushUserMessage(text,imgs); });
}
function wantsLookup(text){
  var t=String(text||'').trim();
  if(/^查[吧一下啦呀]?$/.test(t)) return true;
  if(/^(搜|搵|找)[吧一下啦呀]?$/.test(t)) return true;
  if(/[?？]$/.test(t) && /(係咩|是什么|什麼|邊度|哪里|幾時|怎麼|如何|點樣|why|what|how)/i.test(t)) return true;
  return /查一?下|查吓|查查|查下|查這|查那|查過|查清楚|幫我查|帮忙查|幫我睇|幫我搵|幫我找|搜一下|搜尋|搜索|search|google|睇下|看一下|搵下|搵下資料|邊度有|哪里买|哪里買|係咩|是什么|什麼來的/i.test(t);
}
function replyTo(text,hasImage,images){
  var box=document.getElementById('msgs');
  var typing=document.createElement('div');
  typing.className='msg ai typing';
  typing.textContent='…';
  box.appendChild(typing);
  scrollBottom();

  if(!text && hasImage && (!S.settings.apiKey || S.settings.demo)){
    setTimeout(function(){
      typing.remove();
      addAi('收到图。\n离线模式看不到图，设置 API Key 之后再试。');
    },400);
    return;
  }
  if(S.settings.demo || !S.settings.apiKey){
    setTimeout(function(){
      typing.remove();
      finishReply(demoReply(text));
    },500);
    return;
  }
  var imgList=(images||[]).filter(Boolean);
  if(imgList.length>6 && !S.settings.demo && S.settings.apiKey){
    var BATCH=6, notes=[], idx=0;
    var bubble2=document.createElement('div');
    bubble2.className='msg ai typing';
    bubble2.textContent='看截圖 0/'+imgList.length;
    box.appendChild(bubble2); scrollBottom();
    function nextBatch(){
      if(idx>=imgList.length){
        bubble2.remove();
        var joined=notes.map(function(x,i){ return '（第 '+(i+1)+' 批）'+x; }).join('\n\n');
        return callApi(text,[],{extra:'以下是逐批看這些截圖後的重點記錄：\n'+joined})
          .then(function(reply){ finishReply(reply); })
          .catch(function(){ finishReply('看了 '+imgList.length+' 張，但整理時斷線了'); });
      }
      var chunk=imgList.slice(idx,idx+BATCH);
      idx+=chunk.length;
      bubble2.textContent='看截圖 '+idx+'/'+imgList.length;
      return callApi('只描述這幾張截圖的重點：誰說了什麼、發生什麼事。不要回答問題。',chunk)
        .then(function(txt){ notes.push(String(txt||'').slice(0,600)); return nextBatch(); })
        .catch(function(){ notes.push('（這批看不到）'); return nextBatch(); });
    }
    nextBatch();
    return;
  }
  function handleReply(reply,depth,skip){
    var sm=String(reply||'').match(/\[\[SEARCH:([\s\S]*?)\]\]/);
    if(sm && depth<2){
      var q=sm[1].trim().slice(0,60);
      if(q){
        var t2=document.createElement('div');
        t2.className='msg ai typing';
        t2.textContent='查「'+q+'」…';
        box.appendChild(t2); scrollBottom();
        searchWeb(q).then(function(list){
          try{ t2.remove(); }catch(e){}
          var brief=(list||[]).slice(0,4).map(function(r,i){
            return (i+1)+'. '+(r.title||'')+'：'+String(r.snippet||r.description||'').slice(0,140)+' —— '+(r.url||'');
          }).join('\n');
          return callApi(text,null,{extra:'搜尋「'+q+'」的結果：\n'+(brief||'（沒有結果）')});
        }).then(function(reply2){
          handleReply(reply2,depth+1,skip);
        }).catch(function(){
          try{ t2.remove(); }catch(e){}
          var clean=String(reply).replace(/\[\[SEARCH:[\s\S]*?\]\]/g,'').trim();
          handleReply(clean || '我查不到，可以講多一點嗎',depth+1,skip);
        });
        return;
      }
    }
    var rm=String(reply||'').match(/\[\[READ:([\s\S]*?)\]\]/);
    if(rm && depth<2){
      var target=rm[1].trim();
      if(/^https?:\/\//i.test(target)){
        var t3=document.createElement('div');
        t3.className='msg ai typing';
        try{
          t3.textContent='讀取「'+(new URL(target)).hostname+'」…';
        }catch(e){ t3.textContent='讀取網頁…'; }
        box.appendChild(t3); scrollBottom();
        readPage(target).then(function(txt){
          try{ t3.remove(); }catch(e){}
          if(!txt) return callApi(text,null,{extra:'我試過讀「'+target+'」但讀不到內容。請照實講，並請使用者貼重點。'});
          return callApi(text,null,{extra:'以下是「'+target+'」的內容摘錄（只供理解，不要整段複述）：\n'+txt});
        }).then(function(reply3){
          handleReply(reply3,depth+1,skip);
        }).catch(function(){
          try{ t3.remove(); }catch(e){}
          handleReply(String(reply).replace(/\[\[READ:[\s\S]*?\]\]/g,'').trim(),depth+1,skip);
        });
        return;
      }
    }
    finishReply(String(reply||'').replace(/\[\[SEARCH:[\s\S]*?\]\]/g,'').replace(/\[\[READ:[\s\S]*?\]\]/g,'').trim(), skip);
  }
  var useOfficial = !!(S.settings.officialSearch && hasAI() && !(images&&images.length));
  if(useOfficial){
    var note2=document.createElement('div');
    note2.className='msg ai typing';
    note2.textContent='查一下…';
    box.appendChild(note2); scrollBottom();
    callOfficialSearch(text).then(function(reply){
      try{ note2.remove(); }catch(e){}
      typing.remove();
      handleReply(reply,0,wantsLookup(text));
    }).catch(function(err){
      try{ note2.remove(); }catch(e){}
      // 失敗就退回原本的路徑
      groundContext(text).then(function(ctx){
        return callApi(text,images,ctx?{extra:'網上資料：\n'+ctx}:undefined);
      }).then(function(reply){ typing.remove(); handleReply(reply,0,wantsLookup(text)); })
        .catch(function(){ typing.remove(); addAi('連不上：'+(err&&err.message?err.message:'')); });
    });
    return;
  }
  groundContext(text).then(function(ctx){
    if(ctx){
      var note=document.createElement('div');
      note.className='msg ai typing';
      note.textContent='查一下…';
      box.appendChild(note); scrollBottom();
      setTimeout(function(){ try{ note.remove(); }catch(e){} }, 1600);
    }
    var opt=ctx?{extra:'我剛上網查了一下，以下是可能相關的資料（未必完全對應他的意思）。有用的話就用來理解，沒用就忽略，不要硬套、也不要講「根據搜尋結果」：\n'+ctx}:undefined;
    return callApi(text,images,opt);
  }).then(function(reply){
    typing.remove();
    handleReply(reply,0,wantsLookup(text));
  }).catch(function(err){  }).catch(function(err){
    if(err && err.visionRejected){
      S.settings.vision=false;
      save();
      toast('這個模型不收圖片，已改為文字模式');
      callApi(text,[]).then(function(reply){
        typing.remove();
        finishReply(reply+'\n\n（圖片被拒，已用文字回覆）');
      }).catch(function(){
        typing.remove();
        addAi('連不上。');
      });
      return;
    }
    typing.remove();
    addAi('连不上。\n'+(err && err.message ? err.message : '')+'\n（在設定裡檢查 API Key，或切回離線示範。）');
  });
}

function llmBody(messages,opts){
  opts=opts||{};
  var body={
    model:S.settings.model||'deepseek-chat',
    messages:messages,
    max_tokens:opts.maxTokens||600
  };
  if(opts.temperature!==undefined) body.temperature=opts.temperature;
  return body;
}
function callApi(text,images,opts){
  opts=opts||{};
  var url=S.settings.proxy || S.settings.endpoint;
  var f=opts.fetchImpl||fetch;
  var list=(images||[]).slice(0,9);
  if(!list.length && /圖|截图|截圖|相片|照片|那張|這張|上面|之前發/i.test(String(text||''))){
    var recentImg=[];
    (S.chat||[]).filter(function(m){ return !m.deleted && m.role==='user' && m.images && m.images.length; }).slice(-1)
      .forEach(function(m){ recentImg=recentImg.concat(m.images.slice(0,1)); });
    list=recentImg.slice(-1);
  }
  return Promise.all(list.map(function(r){ return resolveRef(r); })).then(function(urls){
    var useImgs=urls.filter(function(u){ return !!u; });
    if(S.settings.vision===false) useImgs=[];
    var history=S.chat.filter(function(m){ return !m.deleted; }).slice(-24).map(function(m){
      var txt=String(m.text||'');
      if(m.images && m.images.length) txt = txt + '\n[他當時附了 '+m.images.length+' 張圖，內容已不在這輪對話裡]';
      return {role:(m.role==='user'?'user':'assistant'), content:txt};
    });
    if(useImgs.length){
      var parts=[];
      if(text) parts.push({type:'text',text:text});
      useImgs.forEach(function(u){ parts.push({type:'image_url',image_url:{url:u}}); });
      if(!history.length) history.push({role:'user',content:parts});
      else history[history.length-1]={role:'user',content:parts};
    }
    var sysText=sysPrompt(text);
    if(opts.extra){
      sysText += '\n\n參考資料（只供你理解，不要逐字背出來，也不要提「搜尋結果」）：\n'+String(opts.extra).slice(0,1800);
    }
    var body=llmBody([{role:'system',content:sysText}].concat(history),{temperature:0.8,maxTokens:600});
    var headers={'Content-Type':'application/json'};
    if(!S.settings.proxy) headers['Authorization']='Bearer '+S.settings.apiKey;
    return f(url,{method:'POST',headers:headers,body:JSON.stringify(body)}).then(function(r){
      if(!r.ok) return r.text().then(function(t){
        var e=new Error('HTTP '+r.status+' '+String(t).slice(0,160));
        if(useImgs.length && r.status>=400 && r.status<500) e.visionRejected=true;
        throw e;
      });
      return r.json();
    }).then(function(j){
      if(j && j.choices && j.choices[0]) return String(j.choices[0].message.content||'').trim();
      if(j && j.reply) return String(j.reply);
      throw new Error('回應格式看不懂');
    });
  });
}
function testVision(opts){
  opts=opts||{};
  var px='data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';
  var url=S.settings.proxy || S.settings.endpoint;
  var f=opts.fetchImpl||fetch;
  var body=llmBody([{role:'user',content:[
    {type:'text',text:'這張圖是什麼顏色？一個字答。'},
    {type:'image_url',image_url:{url:px}}
  ]}],{maxTokens:20});
  var headers={'Content-Type':'application/json'};
  if(!S.settings.proxy) headers['Authorization']='Bearer '+S.settings.apiKey;
  return f(url,{method:'POST',headers:headers,body:JSON.stringify(body)}).then(function(r){
    if(!r.ok) return r.text().then(function(t){ throw new Error('HTTP '+r.status+' '+String(t).slice(0,140)); });
    return r.json();
  }).then(function(j){
    var c=j && j.choices && j.choices[0] && j.choices[0].message && j.choices[0].message.content;
    if(!c) throw new Error('沒有回覆內容');
    return String(c).trim();
  });
}

/* ---------- tasks ---------- */
var taskMode='list';
var detailMonth=new Date();
var detailDate=ymd(new Date());

function renderTasks(){
  var listWrap=document.getElementById('taskListWrap');
  var detailWrap=document.getElementById('taskDetailWrap');
  renderNdPicker();
  renderReminders();
  if(taskMode==='detail'){
    if(listWrap) listWrap.style.display='none';
    if(detailWrap) detailWrap.style.display='block';
    renderDetail();
    return;
  }
  if(listWrap) listWrap.style.display='block';
  if(detailWrap) detailWrap.style.display='none';
  renderDoneTasks();
  var box=document.getElementById('t-all');
  if(!box) return;
  box.innerHTML='';
  var open=alive(S.tasks).filter(function(t){ return !t.done; });
  if(!open.length){ box.innerHTML='<div class="empty">沒有待辦事項</div>'; return; }

  var todayStr=ymd(new Date());
  var buckets=[
    {key:'overdue', title:'已過期', items:[]},
    {key:'today',   title:'今天',   items:[]},
    {key:'tomorrow',title:'明天',   items:[]},
    {key:'week',    title:'這星期', items:[]},
    {key:'later',   title:'之後',   items:[]},
    {key:'none',    title:'沒有日期', items:[]}
  ];
  open.forEach(function(t){
    var d=daysTo(t.due);
    if(t.due && d===null) buckets[4].items.push(t);
    else if(d===null) buckets[5].items.push(t);
    else if(d<0) buckets[0].items.push(t);
    else if(d===0) buckets[1].items.push(t);
    else if(d===1) buckets[2].items.push(t);
    else if(d<=7) buckets[3].items.push(t);
    else buckets[4].items.push(t);
  });
  buckets.forEach(function(b){
    if(!b.items.length) return;
    b.items.sort(function(x,y){
      var kx=(x.due||'9999-99-99')+' '+(x.time||'99:99');
      var ky=(y.due||'9999-99-99')+' '+(y.time||'99:99');
      if(kx===ky) return (x.ts||0)-(y.ts||0);
      return kx<ky?-1:1;
    });
    var h=document.createElement('div');
    h.className='sech';
    h.textContent=b.title+'  '+b.items.length;
    box.appendChild(h);
    b.items.forEach(function(t){ box.appendChild(taskRow(t)); });
  });
}
function renderDoneTasks(){
  var box=document.getElementById('t-done');
  if(!box) return;
  box.innerHTML='';
  var done=alive(S.tasks).filter(function(t){ return t.done; });
  if(!done.length){ box.innerHTML='<div class="empty">還沒有完成的事</div>'; return; }
  var byDay={};
  done.forEach(function(t){
    var when=t.doneAt||t.updatedAt||t.ts||Date.now();
    var k=ymd(new Date(when));
    if(!byDay[k]) byDay[k]=[];
    byDay[k].push(t);
  });
  Object.keys(byDay).sort().reverse().forEach(function(k){
    var h=document.createElement('div');
    h.className='sech';
    h.textContent=k+'  '+byDay[k].length;
    box.appendChild(h);
    byDay[k].slice().sort(function(a,b){ return (b.doneAt||0)-(a.doneAt||0); })
      .forEach(function(t){ box.appendChild(taskRow(t)); });
  });
}
var ndMonth=new Date();
var ndDate=ymd(new Date());
function ndPad(x){ return (x<10?'0':'')+x; }
function renderNdPicker(){
  var yEl=document.getElementById('ndY');
  var mEl=document.getElementById('ndM');
  var dEl=document.getElementById('ndD');
  var chosen=document.getElementById('ndChosen');
  if(!yEl||!mEl||!dEl) return;

  var now=new Date();
  if(yEl.options && mEl.options && !yEl.options.length){
    for(var y=now.getFullYear();y<=now.getFullYear()+5;y++){
      var o=document.createElement('option');
      o.value=y; o.textContent=y+' 年';
      yEl.appendChild(o);
    }
    for(var m=1;m<=12;m++){
      var om=document.createElement('option');
      om.value=m; om.textContent=m+' 月';
      mEl.appendChild(om);
    }
  }

  var cur=ndDate?new Date(ndDate+'T00:00:00'):new Date();
  var y=cur.getFullYear(), mo=cur.getMonth()+1;
  if(yEl.options) yEl.value=y;
  if(mEl.options) mEl.value=mo;

  var days=new Date(y,mo,0).getDate();
  var keep=cur.getDate();
  dEl.innerHTML='';
  for(var d=1;d<=days;d++){
    var od=document.createElement('option');
    od.value=d; od.textContent=d+' 日';
    dEl.appendChild(od);
  }
  if(dEl.options) dEl.value=Math.min(keep,days);
  ndDate=y+'-'+ndPad(mo)+'-'+ndPad(Math.min(keep,days));

  if(chosen) chosen.textContent=ndDate.replace(/-/g,' / ');
}
function ndSync(){
  var yEl=document.getElementById('ndY');
  var mEl=document.getElementById('ndM');
  var dEl=document.getElementById('ndD');
  if(!yEl||!mEl||!dEl) return;
  var y=+ (yEl.value||new Date().getFullYear()), mo=+ (mEl.value||(new Date().getMonth()+1));
  var days=new Date(y,mo,0).getDate();
  var prev=+(dEl.value||1)||1;
  dEl.innerHTML='';
  for(var d=1;d<=days;d++){
    var od=document.createElement('option');
    od.value=d; od.textContent=d+' 日';
    dEl.appendChild(od);
  }
  if(dEl.options) dEl.value=Math.min(prev,days);
  ndDate=y+'-'+ndPad(mo)+'-'+ndPad(+(dEl.value||1));
  var chosen=document.getElementById('ndChosen');
  if(chosen) chosen.textContent=ndDate.replace(/-/g,' / ');
}
function stepsOf(t){
  return Array.isArray(t.steps)?t.steps:[];
}
var detailRangeEnd=null;
function renderDetail(){
  var mon=document.getElementById('dMonth');
  var strip=document.getElementById('dStrip');
  if(!mon||!strip) return;
  var y=detailMonth.getFullYear(), m=detailMonth.getMonth();
  mon.textContent=y+' 年 '+(m+1)+' 月';

  // 連續日期：本月前一週 → 本月 → 下個月（滾到底自動再延長）
  var monthEnd=new Date(y,m+1,0);
  if(!detailRangeEnd || detailRangeEnd < monthEnd) detailRangeEnd=new Date(y,m+1,14);
  var rangeStart=new Date(y,m,1-7);
  var prevScroll=strip.scrollLeft||0;

  strip.innerHTML='';
  var wk=['日','一','二','三','四','五','六'];
  var todayStr=ymd(new Date());
  var cur=new Date(rangeStart.getTime());
  var guard=0;
  while(cur<=detailRangeEnd && guard<400){
    guard++;
    var ds=ymd(cur);
    var other=(cur.getMonth()!==m);
    var d=document.createElement('div');
    d.className='datechip'+(ds===detailDate?' on':'')+(ds===todayStr?' today':'')+(other?' dim':'');
    var dw=document.createElement('div');
    dw.className='dw';
    dw.textContent=wk[cur.getDay()];
    var dd=document.createElement('div');
    dd.className='dd';
    dd.textContent=cur.getDate();
    d.appendChild(dw); d.appendChild(dd);
    var stamp=new Date(cur.getTime());
    d.onclick=(function(k,mm,yy){ return function(){
      detailDate=k;
      if(mm!==detailMonth.getMonth() || yy!==detailMonth.getFullYear()){
        detailMonth=new Date(yy,mm,1);
        detailRangeEnd=null;
      }
      renderDetail();
    }; })(ds, stamp.getMonth(), stamp.getFullYear());
    strip.appendChild(d);
    cur=new Date(cur.getFullYear(),cur.getMonth(),cur.getDate()+1);
  }

  // 選中那格置中
  try{
    var on=strip.querySelector('.datechip.on');
    if(on && on.offsetLeft!==undefined){
      if(prevScroll>0 && !on.dataset?.x){
        strip.scrollLeft=Math.max(0, on.offsetLeft - (strip.clientWidth||300)/2 + 23);
      }else{
        strip.scrollLeft=Math.max(0, on.offsetLeft - (strip.clientWidth||300)/2 + 23);
      }
    }
  }catch(e){}

  var box=document.getElementById('dTasks');
  if(!box) return;
  box.innerHTML='';
  var list=alive(S.tasks).filter(function(t){ return !t.done && t.due===detailDate; });
  if(!list.length){
    box.innerHTML='<div class="card"><div class="empty">這天沒有安排</div></div>';
    return;
  }
  list.forEach(function(t){
    var card=document.createElement('div');
    card.className='card';
    var h=document.createElement('div');
    h.style.fontWeight='600';
    h.style.fontSize='15px';
    h.textContent=t.title + (t.time? ('  '+t.time) : '');
    card.appendChild(h);

    var steps=stepsOf(t);
    if(!steps.length){
      var tip=document.createElement('div');
      tip.className='hint';
      tip.style.marginTop='6px';
      tip.textContent='還沒有步驟。';
      card.appendChild(tip);
    }
    steps.forEach(function(st){
      var row=document.createElement('div');
      row.className='step';
      var chk=document.createElement('div');
      chk.className='chk'+(st.done?' on':'');
      chk.textContent='✓';
      chk.style.marginTop='4px';
      chk.onclick=function(){
        st.done=!st.done;
        t.updatedAt=Date.now();
        save(); renderDetail();
      };
      var wrap=document.createElement('div');
      wrap.className='stepbox';
      var lab=document.createElement('div');
      lab.textContent=st.text;
      lab.style.fontSize='14px';
      if(st.done) lab.style.textDecoration='line-through';
      var note=document.createElement('textarea');
      note.className='stepnote';
      note.placeholder='寫點筆記（AI 看得到）';
      note.value=st.note||'';
      note.oninput=function(){ st.note=note.value; t.updatedAt=Date.now(); save(); };
      wrap.appendChild(lab); wrap.appendChild(note);
      row.appendChild(chk); row.appendChild(wrap);
      card.appendChild(row);
    });

    var btn=document.createElement('button');
    btn.className='btn ghost small';
    btn.style.marginTop='12px';
    btn.textContent=steps.length?'重新拆步驟':'AI 拆步驟';
    btn.onclick=function(){
      if(!hasAI()){ toast('先設定 DeepSeek API Key'); return; }
      btn.textContent='拆解中…';
      aiSteps(t).then(function(){ btn.textContent='重新拆步驟'; renderDetail(); })
        .catch(function(e){ btn.textContent='AI 拆步驟'; toast(friendlyError(e)); });
    };
    card.appendChild(btn);
    box.appendChild(card);
  });
}
function bindDetailScroll(){
  var strip=document.getElementById('dStrip');
  if(!strip || strip._bound) return;
  strip._bound=true;
  strip.addEventListener('scroll',function(){
    if(!detailRangeEnd) return;
    var nearEnd=(strip.scrollLeft + (strip.clientWidth||300)) >= ((strip.scrollWidth||0) - 160);
    if(nearEnd && strip._extending!==true){
      strip._extending=true;
      detailRangeEnd=new Date(detailRangeEnd.getFullYear(),detailRangeEnd.getMonth(),detailRangeEnd.getDate()+21);
      var keep=detailDate;
      renderDetail();
      detailDate=keep;
      strip.scrollLeft=strip.scrollWidth - (strip.clientWidth||300) - 200;
      setTimeout(function(){ strip._extending=false; },300);
    }
  });
}
function aiSteps(t,opts){
  if(!hasAI()) return Promise.reject(new Error('未設定 AI'));
  var messages=[
    {role:'system',content:'你是協助拆解任務的助手。把任務拆成 3-6 個可執行步驟。每步 15 字內，動詞開頭，具體可做。用繁體中文。'},
    {role:'user',content:'任務：'+t.title+(t.due?('（截止 '+t.due+'）'):'')+'\n\n只輸出 JSON：{"steps":["第一步","第二步"]}'}
  ];
  return callLLM(messages,{json:true,fetchImpl:(opts&&opts.fetchImpl)}).then(function(text){
    var j=parseJsonLoose(text);
    if(!j) throw new Error('AI 沒有回可用格式，再試一次');
    var arr=(j.steps||[]).map(function(x){ return String(x||'').trim().slice(0,40); }).filter(Boolean).slice(0,6);
    if(!arr.length) throw new Error('AI 沒有給出步驟');
    t.steps=arr.map(function(x){ return {id:uid(),text:x,done:false,note:''}; });
    t.updatedAt=Date.now();
    save();
    return t.steps;
  });
}
function taskRow(t){
  var d=document.createElement('div');
  d.className='task'+(t.done?' done':'');
  var chk=document.createElement('div');
  chk.className='chk'+(t.done?' on':'');
  chk.textContent='✓';
  chk.onclick=function(){
    t.done=!t.done;
    t.doneAt=t.done?Date.now():null;
    t.updatedAt=Date.now();
    save(); renderTasks();
  };
  var tt=document.createElement('div');
  tt.className='tt';
  var day=daysTo(t.due);
  var sub=(t.due? t.due : '無日期');
  if(t.time) sub = (t.due? (t.due+' '+t.time) : t.time);
  if(day!==null) sub+= day<0? ('  ·  過期 '+Math.abs(day)+' 日') : ('  ·  剩 '+day+' 日');
  tt.innerHTML='<div class="title"></div><div class="meta"></div>';
  tt.querySelector('.title').textContent=t.title;
  var metaEl=tt.querySelector('.meta');
  metaEl.textContent=sub;
  if(t.flowId){
    var lnk=document.createElement('span');
    lnk.textContent=' · 看圖';
    lnk.style.color='var(--accent2)';
    lnk.style.cursor='pointer';
    lnk.onclick=function(ev){ if(ev&&ev.stopPropagation) ev.stopPropagation(); openFlow(t.flowId); };
    metaEl.appendChild(lnk);
  }
  var del=document.createElement('div');
  del.className='chk';
  del.style.border='none';
  del.textContent='×';
  del.style.color='var(--muted)';
  del.onclick=function(){ armDelete(del,function(){ t.deleted=true; t.updatedAt=Date.now(); save(); renderTasks(); renderCal(); }); };
  d.appendChild(chk);
  d.appendChild(tt);
  d.appendChild(del);
  return d;
}
function nudgeDims(n){
  var keys=DIMS;
  var k=keys[Math.floor(Math.random()*keys.length)];
  S.dims[k]=Math.min(100,(S.dims[k]||50)+n);
  save();
}

/* ---------- calendar ---------- */
var calMonth=new Date();
function renderCal(){
  var y=calMonth.getFullYear(), m=calMonth.getMonth();
  document.getElementById('monthLabel').textContent=y+' 年 '+(m+1)+' 月';
  var g=document.getElementById('calgrid');
  g.innerHTML='';
  ['日','一','二','三','四','五','六'].forEach(function(w){
    var d=document.createElement('div'); d.className='wd'; d.textContent=w; g.appendChild(d);
  });
  var first=new Date(y,m,1);
  var start=new Date(first);
  start.setDate(1-first.getDay());
  for(var i=0;i<42;i++){
    var d=new Date(start);
    d.setDate(start.getDate()+i);
    var cell=document.createElement('div');
    cell.className='day';
    if(d.getMonth()!==m) cell.classList.add('other');
    if(ymd(d)===today()) cell.classList.add('today');
    var num=document.createElement('div');
    num.className='dnum';
    num.textContent=d.getDate();
    cell.appendChild(num);
    S.tasks.filter(function(t){ return t.due===ymd(d) && !t.deleted; }).forEach(function(t){
      var ev=document.createElement('div');
      ev.className='ev'+(t.due===today()?' crit':'')+(t.done?' ok':'');
      ev.textContent=t.title;
      ev.title=t.title+' · '+t.prio;
      cell.appendChild(ev);
    });
    g.appendChild(cell);
  }
}

/* ---------- timer ---------- */
function timerById(id){
  for(var i=0;i<S.timers.length;i++){ if(S.timers[i].id===id) return S.timers[i]; }
  return null;
}
function segsOf(id){
  return (S.segs||[]).filter(function(s){ return s.timerId===id; })
    .slice().sort(function(a,b){ return a.s-b.s; });
}
function openSeg(){
  var l=S.segs||[];
  for(var i=0;i<l.length;i++){ if(l[i].e===null) return l[i]; }
  return null;
}
function runningTimer(){
  var s=openSeg();
  return s?timerById(s.timerId):null;
}
function total(t){
  var ms=0;
  segsOf(t.id).forEach(function(s){ ms += (s.e||nowMs())-s.s; });
  return ms;
}
function closeOpenSeg(){
  var s=openSeg();
  if(!s) return null;
  s.e=nowMs();
  s.updatedAt=s.e;
  var t=timerById(s.timerId);
  if(t){ t.status='paused'; t.updatedAt=s.e; }
  return s;
}
function renderTimer(){
  var box=document.getElementById('timerTasks');
  box.innerHTML='';
  var open=alive(S.tasks).filter(function(t){ return !t.done; });
  if(!open.length){ box.innerHTML='<div class="empty">日程裡沒有項目</div>'; }
  open.forEach(function(t){
    var row=document.createElement('div');
    row.className='task';
    var tt=document.createElement('div');
    tt.className='tt';
    tt.innerHTML='<div class="title"></div><div class="meta"></div>';
    tt.querySelector('.title').textContent=t.title;
    tt.querySelector('.meta').textContent=t.due||'無日期';
    var b=document.createElement('button');
    b.className='btn ghost small';
    b.textContent='開始';
    b.onclick=function(){ startTimer(t.title); };
    row.appendChild(tt); row.appendChild(b);
    box.appendChild(row);
  });

  var log=document.getElementById('timerLog');
  log.innerHTML='';
  if(!S.timers.length){ log.innerHTML='<div class="empty">還沒有記錄</div>'; }
  S.timers.slice().reverse().forEach(function(t){
    var row=document.createElement('div');
    row.className='kv';
    var left=document.createElement('span');
    left.textContent=t.title;
    var right=document.createElement('span');
    right.textContent=fmtDur(total(t));
    row.appendChild(left); row.appendChild(right);
    log.appendChild(row);
  });
  paintClock();
}
function startTimer(title){
  closeOpenSeg();
  var now=nowMs();
  var t={id:uid(),title:title,status:'running',ts:now,updatedAt:now};
  S.timers.push(t);
  S.segs.push({id:uid(),timerId:t.id,s:now,e:null,ts:now,updatedAt:now});
  save(); renderTimer(); paintClock();
}
function paintClock(){
  var r=runningTimer();
  var c=document.getElementById('clock');
  var sub=document.getElementById('clockSub');
  var st=document.getElementById('status');
  if(!r){
    c.textContent='00:00:00';
    sub.textContent='未開始';
    if(st) st.innerHTML='<span class="dot"></span>在';
    document.getElementById('timerToggle').textContent='開始';
    return;
  }
  c.textContent=fmtDur(total(r));
  sub.textContent='計時中 · '+r.title+'（休息也算）';
  if(st) st.innerHTML='<span class="dot work"></span>工作模式 · 安靜';
  document.getElementById('timerToggle').textContent='暫停';
}
function tick(){ paintClock(); }
function toggleTimer(){
  if(openSeg()){
    closeOpenSeg();
  }else{
    var lastT=S.timers[S.timers.length-1];
    if(lastT){
      var now=nowMs();
      S.segs.push({id:uid(),timerId:lastT.id,s:now,e:null,ts:now,updatedAt:now});
      lastT.status='running';
      lastT.updatedAt=now;
    }
  }
  save(); renderTimer();
}
function stopTimer(){
  var s=openSeg();
  if(!s) return;
  var t=timerById(s.timerId);
  closeOpenSeg();
  if(t){ t.status='stopped'; t.updatedAt=nowMs(); }
  save();
  addAi('記錄了。\n「'+(t?t.title:'')+'」'+fmtDur(total(t))+'。\n休息的時間也在裡面。');
  renderTimer();
}

/* ---------- ideas ---------- */
function renderIdeas(){
  var box=document.getElementById('ideasList');
  box.innerHTML='';
  if(!S.ideas.length){ box.innerHTML='<div class="empty">還沒有想法</div>'; return; }
  alive(S.ideas).slice().reverse().forEach(function(it){
    var d=document.createElement('div');
    d.className='mini';
    var b=document.createElement('b'); b.textContent=it.title;
    var p=document.createElement('div'); p.textContent=it.body||'';
    var m=document.createElement('div'); m.className='meta';
    m.textContent=new Date(it.ts).toLocaleDateString('zh-HK');
    var ideDel=document.createElement('button');
    ideDel.className='btn ghost small';
    ideDel.textContent='刪';
    ideDel.style.marginTop='8px';
    ideDel.onclick=function(ev){
      if(ev&&ev.stopPropagation) ev.stopPropagation();
      armDelete(ideDel,function(){ it.deleted=true; it.updatedAt=Date.now(); save(); renderIdeas(); });
    };
    d.appendChild(b); d.appendChild(p); d.appendChild(m); d.appendChild(ideDel);
    box.appendChild(d);
  });
}

/* ---------- saved ---------- */
function renderSaved(){
  var box=document.getElementById('savedList');
  box.innerHTML='';
  var list=alive(S.saved);
  if(!list.length){ box.innerHTML='<div class="card"><div class="empty">還沒有收藏</div></div>'; return; }
  list.slice().reverse().forEach(function(s){
    var d=document.createElement('div');
    d.className='card';
    var a=document.createElement('a');
    a.href=s.url; a.target='_blank'; a.rel='noopener';
    a.textContent=s.title||s.url;
    var n=document.createElement('div'); n.className='hint'; n.style.marginTop='6px';
    n.textContent=s.note||'';
    var row=document.createElement('div');
    row.className='row';
    row.style.marginTop='8px';
    var grab=document.createElement('button');
    grab.className='btn ghost small'; grab.textContent='抓標題';
    grab.onclick=function(){
      grab.textContent='抓取中…';
      fillBookmarkMeta(s).then(function(m){
        grab.textContent='抓標題';
        renderSaved();
        toast(m.title?'抓到：'+m.title:'抓到但是沒有標題');
      }).catch(function(e){
        grab.textContent='抓標題';
        toast(friendlyError(e));
      });
    };
    var del=document.createElement('button');
    del.className='btn ghost small'; del.textContent='刪除';
    del.onclick=function(){
      armDelete(del,function(){ s.deleted=true; s.updatedAt=Date.now(); save(); renderSaved(); });
    };
    row.appendChild(grab); row.appendChild(del);
    d.appendChild(a); d.appendChild(n); d.appendChild(row);
    box.appendChild(d);
  });
}

/* ---------- settings ---------- */
function renderMemPanel(){
  var cnt=document.getElementById('memCount');
  if(!cnt) return;
  var mems=S.summaries.filter(function(x){ return x.period==='memory'; });
  var chars=mems.reduce(function(a,x){ return a+String(x.body||'').length; },0);
  cnt.textContent = mems.length ? ('長期記憶 ' + mems.length + ' 段 · ' + chars + ' 字') : '還沒有長期記憶';
  var body=document.getElementById('memBody');
  if(body && body.style.display!=='none'){
    body.textContent = mems.length ? mems.map(function(x){ return String(x.body||''); }).join('\n\n') : '（還沒有）';
  }
}
function renderSettings(){
  renderMemPanel();
  renderProfile();
  var fl=document.getElementById('factList');
  fl.innerHTML='';
  var liveFacts=alive(S.facts);
  if(!liveFacts.length) fl.innerHTML='<div class="empty">還沒有</div>';
  liveFacts.forEach(function(f){
    var row=document.createElement('div');
    row.className='kv';
    var a=document.createElement('span');
    a.textContent=(typeof f==='string')?f:(f.body||'');
    if(f && f.expiresAt){ a.textContent+='（至 '+f.expiresAt+'）'; }
    row.appendChild(a);
    fl.appendChild(row);
  });
  document.getElementById('bite').value=S.persona.bite;
  document.getElementById('vBite').textContent=S.persona.bite;
  document.getElementById('nag').value=S.persona.nag;
  document.getElementById('vNag').textContent=S.persona.nag;
  var pl=document.getElementById('personaLog');
  pl.innerHTML=S.plog.slice(-3).map(function(x){return '· '+x;}).join('<br>')||'· 尚未調整';
  document.getElementById('apiKey').value=S.settings.apiKey;
  document.getElementById('model').value=S.settings.model;
  document.getElementById('proxy').value=S.settings.proxy;
  document.getElementById('demoState').textContent=S.settings.demo?'目前：離線示範（不需網絡）':'目前：連接 API';
  var sbU=document.getElementById('sbUrl'); if(sbU) sbU.value=S.settings.baseUrl||'';
  var sbK=document.getElementById('sbKey'); if(sbK) sbK.value=S.settings.anonKey||'';
  var sbE=document.getElementById('sbEmail'); if(sbE) sbE.value=S.settings.email||'';
  var sbS=document.getElementById('syncState'); if(sbS&&!sbS.textContent) sbS.textContent=(S.settings.token?'已登入 '+(S.settings.email||''):'未連接');
  refreshVoiceList();
  refreshAzureList();
  renderMem();
}

var RADAR_AXES=['行動力','專注力','創意','學業執行','健康作息'];
// 由 AI 決定有幾條軸；只保證最少 3 條（否則畫不成形狀）
function ensureAxes(dims){
  var out={};
  var keys=Object.keys(dims||{});
  keys.slice(0,8).forEach(function(k){ out[k]=dims[k]; });
  RADAR_AXES.forEach(function(k){
    if(Object.keys(out).length>=3) return;
    if(!out[k]) out[k]={value:0,basis:'數據唔夠',thin:true};
  });
  return out;
}
function drawRadar(dims){
  var keys=Object.keys(dims||{});
  if(!keys.length) keys=DIMS;
  var cv=document.getElementById('radar');
  if(!cv) return;
  dims=dims||profileDims();
  var dpr=window.devicePixelRatio||1;
  var w=cv.clientWidth||300, h=240;
  cv.width=w*dpr; cv.height=h*dpr;
  var ctx=cv.getContext('2d');
  ctx.setTransform(dpr,0,0,dpr,0,0);
  ctx.clearRect(0,0,w,h);
  var cx=w/2, cy=h/2+4, R=Math.min(w,h)/2-30;
  var n=keys.length;
  function ang(i){ return -Math.PI/2+i*2*Math.PI/n; }
  for(var ring=1;ring<=4;ring++){
    ctx.beginPath();
    for(var i=0;i<n;i++){
      var r=R*ring/4, a=ang(i);
      var x=cx+Math.cos(a)*r, y=cy+Math.sin(a)*r;
      if(i) ctx.lineTo(x,y); else ctx.moveTo(x,y);
    }
    ctx.closePath();
    ctx.strokeStyle='rgba(17,17,20,.08)';
    ctx.stroke();
  }
  for(var i=0;i<n;i++){
    var a=ang(i);
    ctx.beginPath();
    ctx.moveTo(cx,cy);
    ctx.lineTo(cx+Math.cos(a)*R,cy+Math.sin(a)*R);
    ctx.strokeStyle='rgba(17,17,20,.06)';
    ctx.stroke();
  }
  var pts=[];
  for(var i=0;i<n;i++){
    var d=dims[keys[i]];
    if(d) pts.push({i:i,v:Math.max(0,Math.min(100,d.value))/100});
  }
  if(pts.length>=3){
    ctx.beginPath();
    pts.forEach(function(p,idx){
      var a=ang(p.i);
      var x=cx+Math.cos(a)*R*p.v, y=cy+Math.sin(a)*R*p.v;
      if(idx) ctx.lineTo(x,y); else ctx.moveTo(x,y);
    });
    ctx.closePath();
    ctx.fillStyle='rgba(17,17,20,.10)';
    ctx.fill();
    ctx.strokeStyle='rgba(17,17,20,.85)';
    ctx.lineWidth=1.5;
    ctx.stroke();
  }
  ctx.font='11px system-ui,sans-serif';
  ctx.textAlign='center';
  ctx.textBaseline='middle';
  for(var i=0;i<n;i++){
    var a=ang(i);
    var x=cx+Math.cos(a)*(R+18), y=cy+Math.sin(a)*(R+16);
    var has=dims[keys[i]];
    ctx.fillStyle=has?'#6f7076':'#c4c4cc';
    ctx.fillText(has?keys[i]:(keys[i]+' —'),x,y);
  }
}

/* ---------- events ---------- */
function bind(){
  document.getElementById('send').onclick=send;
  var inp=document.getElementById('input');
  inp.addEventListener('keydown',function(e){
    if(e.key==='Enter'&&!e.shiftKey){ e.preventDefault(); send(); }
  });
  inp.addEventListener('input',function(){
    inp.style.height='auto';
    inp.style.height=Math.min(120,inp.scrollHeight)+'px';
  });

  document.getElementById('addTask').onclick=function(){
    var t=document.getElementById('nt').value.trim();
    if(!t) return;
    var tEl=document.getElementById('ndTime');
    var tm=tEl?String(tEl.value||''):'';
    S.tasks.push({id:uid(),title:t,due:ndDate||'',time:tm||'',
      prio:'重',done:false,ts:Date.now(),updatedAt:Date.now()});
    document.getElementById('nt').value='';
    if(tEl) tEl.value='';
    save(); renderTasks();
  };
  ['ndY','ndM','ndD'].forEach(function(id){
    var el=document.getElementById(id);
    if(el) el.onchange=ndSync;
  });
  document.getElementById('prevM').onclick=function(){ calMonth.setMonth(calMonth.getMonth()-1); renderCal(); };
  document.getElementById('nextM').onclick=function(){ calMonth.setMonth(calMonth.getMonth()+1); renderCal(); };

  document.getElementById('timerToggle').onclick=toggleTimer;
  document.getElementById('timerStop').onclick=stopTimer;

  document.getElementById('addIdea').onclick=function(){
    var t=document.getElementById('ideaTitle').value.trim();
    var b=document.getElementById('ideaBody').value.trim();
    if(!t&&!b) return;
    S.ideas.push({id:uid(),title:t||b.slice(0,12),body:b,ts:Date.now()});
    document.getElementById('ideaTitle').value='';
    document.getElementById('ideaBody').value='';
    save(); renderIdeas();
    setTimeout(function(){ askAboutItem('idea',t||b.slice(0,16)); },600);
  };

  document.getElementById('addSaved').onclick=function(){
    var u=document.getElementById('surl').value.trim();
    if(!u) return;
    var item={id:uid(),url:u,title:u,note:document.getElementById('snote').value.trim(),
              ts:Date.now(),updatedAt:Date.now()};
    S.saved.push(item);
    document.getElementById('surl').value='';
    document.getElementById('snote').value='';
    save(); renderSaved();
    fillBookmarkMeta(item).then(function(){ renderSaved(); }).catch(function(){});
    setTimeout(function(){ askAboutItem('saved',item.title||u); },600);
  };

  document.getElementById('addFact').onclick=function(){
    var f=document.getElementById('newFact').value.trim();
    if(!f) return;
    S.facts.push({id:uid(),body:f,ts:Date.now(),updatedAt:Date.now()});
    document.getElementById('newFact').value='';
    save(); renderSettings();
  };

  document.getElementById('bite').oninput=function(e){
    S.persona.bite=+e.target.value;
    document.getElementById('vBite').textContent=e.target.value;
    S.plog.push('毒舌度調到 '+e.target.value+'（你調的）');
    save();
  };
  document.getElementById('nag').oninput=function(e){
    S.persona.nag=+e.target.value;
    document.getElementById('vNag').textContent=e.target.value;
    S.plog.push('提點頻率調到 '+e.target.value+'（你調的）');
    save();
  };

  document.getElementById('saveKey').onclick=function(){
    S.settings.apiKey=document.getElementById('apiKey').value.trim();
    S.settings.model=document.getElementById('model').value.trim()||'deepseek-chat';
    S.settings.proxy=document.getElementById('proxy').value.trim();
    S.settings.demo=false;
    save(); renderSettings();
  };
  document.getElementById('toggleDemo').onclick=function(){
    S.settings.demo=!S.settings.demo;
    save(); renderSettings();
  };

  document.getElementById('exportBtn').onclick=function(){
    document.getElementById('io').value=JSON.stringify(S,null,2);
  };
  document.getElementById('importBtn').onclick=function(){
    try{
      var raw=JSON.parse(document.getElementById('io').value);
      if(!raw||typeof raw!=='object') throw new Error('bad');
      var o=(raw.app==='xiaojii'&&raw.data)?raw.data:raw;

      // 完整備份（有 settings 又有 tasks）就整份換
      if(o.settings && Array.isArray(o.tasks)){
        S=Object.assign(JSON.parse(JSON.stringify(DEFAULTS)),o);
        migrateIds(S); migrateTimers(S); save(); go(view);
        toast('已還原');
        return;
      }

      // 只匯入部分欄位（例如只有 {facts:[...]}）
      var allow=['facts','tasks','ideas','saved','recs','diary','summaries','flows','timers','segs','chat','plog'];
      var patched=0;
      allow.forEach(function(k){
        if(Array.isArray(o[k])){ S[k]=o[k]; patched++; }
      });
      if(!patched) throw new Error('沒有可匯入的欄位（要有 facts / tasks 之類的陣列）');
      migrateIds(S); migrateTimers(S); save();
      renderPending(); renderTasks(); go(view);
      toast('已匯入 '+patched+' 組');
    }catch(e){ toast(friendlyError(e)); }
  };
  var hr=document.getElementById('hardReload');
  if(hr) hr.onclick=function(){
    hr.textContent='更新中…';
    var done=function(){ location.reload(true); };
    var p1=Promise.resolve();
    try{
      if(navigator.serviceWorker && navigator.serviceWorker.getRegistrations){
        p1=navigator.serviceWorker.getRegistrations().then(function(rs){
          return Promise.all(rs.map(function(r){ return r.unregister().catch(function(){}); }));
        }).catch(function(){});
      }
    }catch(e){}
    p1.then(function(){
      try{
        if(window.caches && caches.keys){
          return caches.keys().then(function(ks){
            return Promise.all(ks.map(function(k){ return caches.delete(k).catch(function(){}); }));
          }).catch(function(){});
        }
      }catch(e){}
    }).then(done).catch(done);
  };
  var av=document.getElementById('appVer');
  if(av) av.textContent='版本 2026-12-14a';

  document.getElementById('resetBtn').onclick=function(){
    if(confirm('清空所有本地資料？')){
      localStorage.removeItem(KEY);
      S=JSON.parse(JSON.stringify(DEFAULTS));
      save(); go('chat');
    }
  };
  bindExtra();
}

/* ---------- 待批准 ---------- */
function pendingList(){ return S.pending.filter(function(p){ return p.status==='pending'; }); }

function propose(kind,payload,evidence){
  S.pending.push({id:uid(),kind:kind,payload:payload||{},evidence:evidence||'',status:'pending',ts:Date.now()});
  save();
  renderPending();
}

function applyPending(p){
  var d=p.payload||{};
  if(p.kind==='add_task'){
    var prio=(d.prio&&['急','重','緩','輕'].indexOf(d.prio)>=0)?d.prio:'重';
    S.tasks.push({id:uid(),title:d.title||'未命名',due:d.due||'',prio:prio,done:false,
      flowId:d.flowId||null,nodeId:d.nodeId||null});
  }else if(p.kind==='add_idea'){
    S.ideas.push({id:uid(),title:d.title||'未命名',body:d.body||'',ts:Date.now()});
  }else if(p.kind==='add_fact'){
    if(d.body) S.facts.push({id:uid(),body:d.body,ts:Date.now(),updatedAt:Date.now()});
  }else if(p.kind==='add_rec'){
    if(d.url) S.recs.push({id:uid(),kind:d.kind||'link',title:d.title||d.url,url:d.url,reason:d.reason||'',ts:Date.now()});
  }
  p.status='approved';
  save();
}

function pendRow(p){
  var d=p.payload||{};
  var row=document.createElement('div');
  row.className='pRow';
  var tt=document.createElement('div');
  tt.className='tt';
  var labels={add_task:'新增日程',add_idea:'新增想法',add_fact:'記住一件事',add_rec:'加入推薦'};
  var main=document.createElement('div');
  main.textContent=(labels[p.kind]||p.kind)+'：'+(d.title||d.body||d.url||'');
  var ev=document.createElement('div');
  ev.className='pev';
  ev.textContent=[d.due?('到期 '+d.due):'',d.prio?('優先 '+d.prio):'',p.evidence||''].filter(Boolean).join(' · ');
  tt.appendChild(main); tt.appendChild(ev);
  var ok=document.createElement('button');
  ok.className='btn small'; ok.textContent='批准';
  ok.onclick=function(){
    applyPending(p);
    renderPending(); renderTasks(); renderRecs(); renderSettings();
  };
  var no=document.createElement('button');
  no.className='btn ghost small'; no.textContent='拒絕';
  no.onclick=function(){ p.status='rejected'; save(); renderPending(); };
  row.appendChild(tt); row.appendChild(ok); row.appendChild(no);
  return row;
}

function renderPending(){
  var ps=pendingList();
  var cards=document.querySelectorAll('.pendCard');
  Array.prototype.forEach.call(cards,function(card){
    card.style.display=ps.length?'block':'none';
    var list=card.querySelector('.pendList');
    if(!list) return;
    list.innerHTML='';
    ps.forEach(function(p){ list.appendChild(pendRow(p)); });
  });
  updateNavBadges();
}

function updateNavBadges(){
  var n=pendingList().length;
  Array.prototype.forEach.call(document.querySelectorAll('nav button'),function(b){
    var v=b.dataset?b.dataset.view:null;
    if(v!=='tasks'&&v!=='recs') return;
    b.textContent=(v==='tasks'?'日程':'推薦');
    if(n){
      var s=document.createElement('span');
      s.className='nb'; s.textContent=n;
      b.appendChild(s);
    }
  });
  moveNavIndicator();
}

/* ---------- 動作標記 ---------- */
function extractActions(text){
  var actions=[], clean=text||'';
  var re=/\[\[(ADD_TASK|ADD_IDEA|ADD_FACT|ADD_REC|SEARCH|READ|ADD_REMINDER|ADD_TASK_AUTO):([\s\S]*?)\]\]/g, m;
  while((m=re.exec(clean))!==null){
    try{ actions.push({kind:m[1].toLowerCase(),payload:JSON.parse(m[2])}); }catch(e){}
  }
  clean=clean.replace(re,'').replace(/\n{3,}/g,'\n\n').trim();
  return {text:clean,actions:actions};
}

function splitReply(text){
  return String(text||'')
    .replace(/[。．]/g,'|||')
    .split(/\|\|\||\n{2,}/)
    .map(function(x){ return x.replace(/\s+$/,'').replace(/^\s+/,'').trim(); })
    .filter(function(x){ return x.length>0; })
    .slice(0,5);
}
function sendSequence(parts,i){
  if(i>=parts.length) return;
  addAi(parts[i]);
  if(i+1<parts.length){
    setTimeout(function(){ sendSequence(parts,i+1); }, 420);
  }
}
function addReminder(title,at,opts){
  opts=opts||{};
  var t=Date.parse(String(at||''));
  if(isNaN(t)) return null;
  if(t < Date.now()-60*1000) return null;
  try{
    if(window.Notification && Notification.permission==='default') Notification.requestPermission().catch(function(){});
  }catch(e){}
  S.reminders=S.reminders||[];
  var item={id:uid(),title:String(title||'提醒').slice(0,60),at:t,done:false,notified:false,ts:Date.now(),updatedAt:Date.now()};
  S.reminders.push(item);
  save();
  renderReminders();
  return item;
}
function beep(){
  try{
    if(S.settings.alarmSound===false) return;
    var AC=window.AudioContext||window.webkitAudioContext;
    if(!AC) return;
    var ctx=new AC();
    var o=ctx.createOscillator(), g=ctx.createGain();
    o.connect(g); g.connect(ctx.destination);
    o.type='sine'; o.frequency.value=880;
    g.gain.setValueAtTime(0.0001,ctx.currentTime);
    g.gain.exponentialRampToValueAtTime(0.25,ctx.currentTime+0.05);
    g.gain.exponentialRampToValueAtTime(0.0001,ctx.currentTime+1.2);
    o.start(); o.stop(ctx.currentTime+1.25);
    setTimeout(function(){ try{ctx.close();}catch(e){} }, 1600);
  }catch(e){}
}
function fireReminder(r){
  r.notified=true; r.done=true; r.updatedAt=Date.now(); save();
  beep();
  addAi('⏰ '+r.title);
  try{
    if(window.Notification && Notification.permission==='granted'){
      new Notification('小嘰', {body:r.title});
    }
  }catch(e){}
  renderReminders();
}
function icsForReminder(r){
  var d=new Date(r.at);
  var z=function(x){ return (x<10?'0':'')+x; };
  var dt=d.getUTCFullYear()+z(d.getUTCMonth()+1)+z(d.getUTCDate())+'T'+z(d.getUTCHours())+z(d.getUTCMinutes())+'00Z';
  var esc=function(t){ return String(t||'').replace(/\\/g,'\\\\').replace(/;/g,'\\;').replace(/,/g,'\\,').replace(/\n/g,'\\n'); };
  return ['BEGIN:VCALENDAR','VERSION:2.0','PRODID:-//xiaojii//ZH-HK//','CALSCALE:GREGORIAN',
    'BEGIN:VEVENT','UID:'+r.id+'@xiaojii','DTSTAMP:'+dt,'DTSTART:'+dt,'DTEND:'+dt,
    'SUMMARY:'+esc(r.title),
    'BEGIN:VALARM','TRIGGER:PT0M','ACTION:DISPLAY','DESCRIPTION:'+esc(r.title),'END:VALARM',
    'END:VEVENT','END:VCALENDAR'].join('\r\n');
}
function exportReminderICS(r){
  try{
    var blob=new Blob([icsForReminder(r)],{type:'text/calendar;charset=utf-8'});
    var a=document.createElement('a');
    a.href=URL.createObjectURL(blob);
    a.download=(r.title||'reminder')+'.ics';
    document.body.appendChild(a);
    a.click();
    setTimeout(function(){ try{ URL.revokeObjectURL(a.href); a.remove(); }catch(e){} },1500);
    toast('已下載 .ics，開啟就會加入系統日曆並設鬧鐘');
    return true;
  }catch(e){ toast('下載失敗'); return false; }
}
function tickReminders(){
  var now=Date.now();
  (S.reminders||[]).forEach(function(r){
    if(!r || r.notified || r.done) return;
    if(r.at<=now) fireReminder(r);
  });
}
function renderReminders(){
  var box=document.getElementById('remList');
  if(!box) return;
  box.innerHTML='';
  var list=(S.reminders||[]).filter(function(r){ return !r.done; }).sort(function(a,b){ return a.at-b.at; });
  if(!list.length){ box.innerHTML='<div class="empty">沒有提醒</div>'; return; }
  list.slice(0,20).forEach(function(r){
    var row=document.createElement('div');
    row.className='kv';
    var a=document.createElement('span');
    var d=new Date(r.at);
    var pad2=function(x){ return (x<10?'0':'')+x; };
    a.textContent=pad2(d.getMonth()+1)+'/'+pad2(d.getDate())+' '+pad2(d.getHours())+':'+pad2(d.getMinutes())+'  '+r.title;
    var b=document.createElement('span');
    b.textContent='×'; b.style.cursor='pointer'; b.style.color='var(--ink2)';
    b.onclick=function(){ r.done=true; r.updatedAt=Date.now(); save(); renderReminders(); };
    var c2=document.createElement('button');
    c2.className='btn ghost small';
    c2.style.marginLeft='8px';
    c2.textContent='日曆';
    c2.onclick=function(){ exportReminderICS(r); };
    row.appendChild(a); row.appendChild(c2); row.appendChild(b);
    box.appendChild(row);
  });
}
function parseJsonLoose(text){
  var src=String(text||"").replace(/```json/gi,"").replace(/```/g,"");
  var m=src.match(/\{[\s\S]*\}/);
  if(!m) return null;
  var raw=m[0];
  try{ return JSON.parse(raw); }catch(e){}
  var fixed=raw
    .replace(/[\u201c\u201d]/g,'\"')
    .replace(/[\u2018\u2019]/g,"'")
    .replace(/,\s*([}\]])/g,'$1');
  try{ return JSON.parse(fixed); }catch(e){}
  // 自動補齊缺少的結尾括號
  var openC=0, openS=0;
  for(var i=0;i<fixed.length;i++){
    var ch=fixed[i];
    if(ch==='{') openC++;
    else if(ch==='}') openC--;
    else if(ch==='[') openS++;
    else if(ch===']') openS--;
  }
  if(openC>0 || openS>0){
    var patched=fixed + '}'.repeat(Math.max(0,openC)) + ']'.repeat(Math.max(0,openS));
    try{ return JSON.parse(patched); }catch(e){}
  }
  // 最後嘗試：截到最後一個可閉合的括號
  for(var cut=fixed.length-1; cut>10; cut--){
    if(fixed[cut]==='}'){
      try{ return JSON.parse(fixed.slice(0,cut+1)); }catch(e){}
    }
  }
  return null;
}
function factExists(b){
  b=String(b||'').trim();
  if(!b) return true;
  return (S.facts||[]).some(function(f){
    var t=(typeof f==='string')?f:(f.body||'');
    if(f && f.deleted) return false;
    return t===b || t.indexOf(b)>=0 || b.indexOf(t)>=0;
  });
}
function extractMemory(userText, replyText, opts){
  if(!hasAI()) return Promise.resolve([]);
  var u=String(userText||'').trim();
  if(u.length<4) return Promise.resolve([]);
  var messages=[
    {role:'system',content:(pendingWhy?('（刚刚在聊「'+pendingWhy.title+'」，他的回答可能和这个有关）\n'):'')+'你是性格觀察者。不要抄使用者说过的字面内容，要写出字面背后的特质倾向。\n例如：他常说「随便」→「决策上有疲劳感，倾向把选择权交出去」；他说「不想麻烦人」→「不想成为别人的负担，会自己扛」。\n只寫有多次證據、長期穩定的傾向。不要寫一次性的事件、時間安排、或你自己的操作。不要用貶義詞。用繁體中文。'},
    {role:'user',content:'使用者說：「'+u.slice(0,200)+'」\n小嘰回：「'+String(replyText||'').slice(0,200)+'」\n\n'+
      '輸出 JSON：{"facts":[{"body":"一句，20字內"}]}。沒有值得記的就回 {"facts":[]}。最多 2 條。\n只寫特質傾向，不寫事實清單。證據不足就回空陣列。'}
  ];
  return callLLM(messages,opts).then(function(t){
    var j=parseJsonLoose(t);
    if(!j) return [];
    return (j.facts||[]).map(function(f){
      return {
        body:String((f&&f.body)||'').trim().slice(0,60),
        expire:String((f&&f.expire)||'')
      };
    }).filter(function(x){ return x.body && !factExists(x.body); });
  }).catch(function(){ return []; });
}
var SYS_FACT=/已加入|已推薦|已批准|已記錄|已刪除|已同步|推薦了|加入了|批准了|小嘰|對話已|日程已|備份已完成/;
function isSystemishFact(b){
  var t=String(b||'').trim();
  if(!t) return true;
  if(SYS_FACT.test(t)) return true;
  if(/^（?(系統|小嘰)/.test(t)) return true;
  return false;
}
var FACT_CAP=12;
function aliveFacts(){ return (S.facts||[]).filter(function(f){ return f && !f.deleted; }); }
function factsOverCap(){ return aliveFacts().length >= FACT_CAP; }
function applyConsolidated(list){
  list=(list||[]).map(function(x){ return String(x||'').trim().slice(0,60); })
    .filter(Boolean).slice(0,FACT_CAP);
  if(!list.length) return false;
  var existing={};
  (S.facts||[]).forEach(function(f){ if(f && !f.deleted) existing[f.body||'']=f; });
  var kept={}, out=[];
  list.forEach(function(b){
    kept[b]=true;
    var e=existing[b];
    if(e){ out.push(e); }
    else { out.push({id:uid(),body:b,source:'ai',ts:Date.now(),updatedAt:Date.now()}); }
  });
  (S.facts||[]).forEach(function(f){
    if(!f || f.deleted) return;
    if(!kept[f.body||'']){ f.deleted=true; f.updatedAt=Date.now(); }
  });
  var dead=(S.facts||[]).filter(function(f){ return f && f.deleted; });
  S.facts=out.concat(dead);
  save();
  return true;
}
var NL='\n';
function consolidateFacts(opts){
  if(!hasAI()) return Promise.resolve(false);
  var cur=aliveFacts().map(function(f){ return f.body||''; }).filter(Boolean);
  if(cur.length<3) return Promise.resolve(false);
  var messages=[
    {role:'system',content:'你是記憶編輯。你要把一份關於某人的記憶清單整理成更短、更準的清單。只保留性格特質、興趣、喜好、習慣、身份、價值觀、長期限制。合併重複或近似的條目，刪除一時狀態、有時限的事、以及任何關於助手自己的操作。用繁體中文。'},
    {role:'user',content:'現有記憶：' + NL +
      cur.map(function(t,i){ return (i+1)+'. '+t; }).join(NL) + NL + NL +
      '輸出 JSON：{"facts":["一句，20字內"]}。上限 8 條。\n把相近的合併成一句（例如「喜歡手繪」「喜歡電繪」→「喜歡畫畫，手繪為主」），寧願少也不要雜。'}
  ];
  return callLLM(messages,{json:true,fetchImpl:(opts&&opts.fetchImpl)}).then(function(text){
    var j=parseJsonLoose(text);
    if(!j) return false;
    var list=(j.facts||[]).filter(function(x){ return !isSystemishFact(x); });
    return applyConsolidated(list);
  }).catch(function(){ return false; });
}
function findSimilarFact(body){
  var t=String(body||'');
  var best=null, bestScore=0;
  aliveFacts().forEach(function(f){
    var sc=bigramScore(f.body||'',t);
    if(sc>bestScore){ bestScore=sc; best=f; }
  });
  return (best && bestScore>=3) ? {fact:best,score:bestScore} : null;
}
function mergeFactPair(newBody,oldFact,opts){
  if(!hasAI() || !oldFact) return Promise.resolve(null);
  var messages=[
    {role:'system',content:'把兩句關於同一個人的描述合併成一句。20 字內，不要重複、不要評價、不要加新內容。只輸出合併後那一句，不要引號。'},
    {role:'user',content:'A：'+String(oldFact.body||'')+'\nB：'+String(newBody||'')}
  ];
  return callLLM(messages,opts).then(function(t){
    var out=String(t||'').replace(/^[「『"]|[」』"]$/g,'').trim().slice(0,40);
    if(!out || out.length<2) return null;
    return out;
  }).catch(function(){ return null; });
}
var lastItemAsk=0;
var pendingWhy=null;
function askAboutItem(kind,title){
  var t=String(title||'').trim();
  if(!t) return;
  var now=Date.now();
  if(now-lastItemAsk < 45*60*1000) return;   // 45 分鐘內唔重複問
  lastItemAsk=now;
  pendingWhy={kind:kind,title:t,ts:now};
  var q;
  if(kind==='book') q='《'+t+'》你看完觉得怎么样？';
  else if(kind==='saved') q='这条「'+t.slice(0,16)+'」你为什么要留下来？';
  else q='「'+t.slice(0,16)+'」这个想法是怎么来的？';
  addAi(q);
}
function chunkText(t,size){
  var out=[], i=0, str=String(t||'');
  while(i<str.length){
    var end=Math.min(str.length, i+size);
    if(end<str.length){
      var cut=str.lastIndexOf('\n', end);
      if(cut>i+200) end=cut;
    }
    out.push(str.slice(i,end));
    i=end;
  }
  return out;
}
function traitsFromChunk(chunk,opts){
  var messages=[
    {role:'system',content:'你是記憶整理器。從這份對話記錄，抽出「這個人自己講過、值得你記住」的內容：他是誰、做過什麼事、遇到什麼人、在意什麼、發生了什麼。\n寫成一句一句的筆記，30 字內，最多 6 條。要具體（保留名字、項目、細節），不要抽象成性格形容詞，不要評價。用繁體中文。'},
    {role:'user',content:'對話記錄：\n'+chunk+'\n\n只輸出 JSON：{"facts":["一句","一句"]}'}
  ];
  return callLLM(messages,{json:true,maxTokens:500,fetchImpl:(opts&&opts.fetchImpl)}).then(function(text){
    var j=parseJsonLoose(text);
    if(!j || !Array.isArray(j.facts)) return [];
    return j.facts.map(function(x){ return String(x||'').trim().slice(0,40); }).filter(Boolean);
  }).catch(function(){ return []; });
}
function importTranscript(text,opts,onProgress){
  var chunks=chunkText(text,4000).slice(0,25);
  if(!chunks.length) return Promise.resolve([]);
  var all=[], i=0;
  return new Promise(function(resolve){
    function step(){
      if(i>=chunks.length) return resolve(all);
      if(onProgress) onProgress(i+1, chunks.length);
      traitsFromChunk(chunks[i],opts).then(function(list){
        all=all.concat(list);
        i++; step();
      }).catch(function(){ i++; step(); });
    }
    step();
  }).then(function(list){
    var uniq=[];
    list.forEach(function(b){
      b=String(b||'').trim();
      if(!b) return;
      if(uniq.some(function(x){ return x===b || x.indexOf(b)>=0 || b.indexOf(x)>=0; })) return;
      uniq.push(b);
    });
    return uniq;
  });
}
function addFactAuto(body,expireAt){
  var b=String(body||'').trim().slice(0,120);
  if(!b) return false;
  if(isSystemishFact(b)) return false;
  if(factExists(b)) return false;
  if(aliveFacts().length>=FACT_CAP) return false;
  var exp='';
  if(expireAt && /^\d{4}-\d{2}-\d{2}$/.test(String(expireAt))) exp=String(expireAt);
  var item={id:uid(),body:b,source:'ai',expiresAt:exp,ts:Date.now(),updatedAt:Date.now()};
  S.facts.push(item);
  save();

  // 有相似的就即刻合併成一句，唔會越積越多
  var sim=findSimilarFact(b);
  if(sim && sim.fact && sim.fact.id!==item.id && sim.fact.body!==b){
    mergeFactPair(b,sim.fact).then(function(merged){
      if(!merged) return;
      sim.fact.body=merged;
      sim.fact.updatedAt=Date.now();
      item.deleted=true;
      item.updatedAt=Date.now();
      save();
      renderMem();
    }).catch(function(){});
  }
  return true;
}
function purgeExpiredFacts(state){
  var st=state||S;
  if(!st || !st.facts) return false;
  var t=today(), changed=false;
  st.facts.forEach(function(f){
    if(f && f.expiresAt && !f.deleted && f.expiresAt < t){
      f.deleted=true; f.updatedAt=Date.now(); changed=true;
    }
  });
  if(changed && st===S) save();
  return changed;
}
function finishReply(raw,skipActions){
  var r=extractActions(raw);
  if(!skipActions) r.actions.forEach(function(a){
    if(a.kind==='add_rec'){ addRecommendation(a.payload,'ai').catch(function(){}); }
    else if(a.kind==='add_fact'){ addFactAuto(a.payload && a.payload.body); }
    else if(a.kind==='add_reminder'){
      var rr=addReminder(a.payload && a.payload.title, a.payload && a.payload.at);
      if(rr) toast('鬧鐘已設：'+new Date(rr.at).toLocaleString('zh-HK'));
      else toast('時間看不懂，再說一次');
    }
    else if(a.kind==='add_task_auto'){
      var p3=a.payload||{};
      S.tasks.push({id:uid(),title:String(p3.title||'新事項').slice(0,60),due:String(p3.due||''),
        time:String(p3.time||'').slice(0,5),
        prio:p3.prio||'重',done:false,ts:Date.now(),updatedAt:Date.now()});
      save(); renderTasks(); renderCal();
      toast('已加入日程');
    }
    else if(a.kind==='add_task'||a.kind==='add_idea'){
      if(a.kind==='add_task' && a.payload && a.payload.time){ a.payload.time=String(a.payload.time).slice(0,5); }
      propose(a.kind,a.payload,'小嘰提出');
    }
  });
  try{
    var lastUser='';
    for(var i=(S.chat||[]).length-1;i>=0;i--){
      if(S.chat[i].role==='user' && !S.chat[i].deleted){ lastUser=S.chat[i].text||''; break; }
    }
    extractMemory(lastUser, r.text).then(function(list){
      var added=0;
      (list||[]).forEach(function(f){ if(addFactAuto(f.body, f.expire)) added++; });
      if(added && aliveFacts().length >= FACT_CAP-4){ consolidateFacts().catch(function(){}); }
      if(added){ renderMem(); }
    }).catch(function(){});
  }catch(e){}

  var parts=splitReply(r.text);
  if(!parts.length) parts=['（已加入待批准，去日程頁看）'];
  sendSequence(parts,0);
  maybeAutoSummary();
  speak(parts.join(' '));
}

/* ---------- 推薦（網上，AI 主導） ---------- */
function verifyLink(url,opts){
  return enrichBookmark(url,opts).then(function(m){
    return {ok:true,title:m.title||'',description:m.description||''};
  }).catch(function(e){
    return {ok:false,error:(e&&e.message)||'連不上'};
  });
}
function addRecommendation(payload,source,opts){
  var p=payload||{};
  var url=String(p.url||'').trim();
  if(!/^https?:\/\//i.test(url)) return Promise.reject(new Error('推薦必須有真實連結'));
  var item={
    id:uid(), kind:'link',
    title:String(p.title||url).slice(0,120),
    url:url,
    reason:String(p.reason||'').slice(0,200),
    source:source||'ai',
    verified:false,
    ts:Date.now(), updatedAt:Date.now()
  };
  S.recs.push(item);
  save(); renderRecs();
  return verifyLink(url,opts).then(function(m){
    if(m.ok){
      item.verified=true;
      if(!p.title && m.title) item.title=m.title;
      if(!item.reason && m.description) item.reason=m.description;
      item.updatedAt=Date.now();
      save(); renderRecs();
    }
    return item;
  });
}
function parseItems(text){
  var out=[];
  try{
    var j=parseJsonLoose(text);
    if(!j) return out;
    (j.items||[]).forEach(function(it){
      if(it && /^https?:\/\//i.test(String(it.url||''))) out.push(it);
    });
  }catch(e){}
  return out;
}
function aiRecommend(opts){
  opts=opts||{};
  if(!hasAI()) return Promise.reject(new Error('未設定 AI'));
  var ctx=[];
  var facts=(S.facts||[]).filter(function(f){ return !f.deleted; }).slice(-8)
    .map(function(f){ return '- '+(f.body||''); });
  if(facts.length) ctx.push('我記得你：\n'+facts.join('\n'));
  var dg=diarySorted().slice(-3).map(function(e){ return '- '+(e.date||'')+' '+(e.title||''); });
  if(dg.length) ctx.push('你最近的日記：\n'+dg.join('\n'));
  var ch=(S.chat||[]).filter(function(m){ return m.role==='user' && !m.deleted; }).slice(-6)
    .map(function(m){ return '- '+String(m.text||'').slice(0,40); });
  if(ch.length) ctx.push('你最近講過：\n'+ch.join('\n'));
  var messages=[
    {role:'system',content:'你是「小嘰」。你要根據你對這個人的了解去推薦，不是隨便列熱門。只可以提供真實存在、你確實知道網址的書、影片或網站。不准編造連結。如果不肯定，就不要推薦。用普通話、短句。'},
    {role:'user',content:(ctx.length?ctx.join('\n\n')+'\n\n':'')+
      '推薦 3 樣這個人可能會有興趣的東西（書／影片／網站），要同上面的背景有關。每項要有完整 https 網址。只輸出 JSON：{"items":[{"title":"","url":"https://...","reason":"一句話"}]}'}
  ];
  return callLLM(messages,opts).then(function(text){
    var items=parseItems(text);
    if(!items.length) throw new Error('AI 沒有回可用的推薦');
    return Promise.all(items.slice(0,3).map(function(it){ return addRecommendation(it,'ai',opts); }));
  });
}

/* ---------- 日期解析 ---------- */
function parseDue(t){
  var d=new Date();
  if(/後天|后天/.test(t)){ d.setDate(d.getDate()+2); return ymd(d); }
  if(/明天|明天|听日/.test(t)){ d.setDate(d.getDate()+1); return ymd(d); }
  if(/今日|今天/.test(t)){ return ymd(d); }
  var m=t.match(/(\d{1,2})\s*[月\/]\s*(\d{1,2})/);
  if(m){
    var mm=+m[1], dd=+m[2];
    if(mm>=1&&mm<=12&&dd>=1&&dd<=31){ d.setMonth(mm-1,dd); return ymd(d); }
  }
  var wd={'日':0,'天':0,'一':1,'二':2,'三':3,'四':4,'五':5,'六':6};
  var m2=t.match(/(?:星期|禮拜|礼拜|週|周)([一二三四五六日天])/);
  if(m2){
    var target=wd[m2[1]];
    var diff=(target-d.getDay()+7)%7;
    if(diff===0) diff=7;
    d.setDate(d.getDate()+diff);
    return ymd(d);
  }
  return '';
}

/* ---------- 流程圖 ---------- */
var SVGNS='http://www.w3.org/2000/svg';
var flowSel=null, flowLink=false, flowDrag=null, flowLinkFrom=null;

function svgEl(tag,attrs){
  var e=document.createElementNS(SVGNS,tag);
  if(attrs) for(var k in attrs) e.setAttribute(k,attrs[k]);
  return e;
}
function activeFlow(){
  if(!S.flows||!S.flows.length){
    S.flows=[{id:uid(),title:'新流程圖',nodes:[],edges:[],summary:'',updatedAt:Date.now()}];
    S.flowId=S.flows[0].id;
    save();
  }
  var f=null;
  for(var i=0;i<S.flows.length;i++){ if(S.flows[i].id===S.flowId) f=S.flows[i]; }
  if(!f){ f=S.flows[0]; S.flowId=f.id; }
  if(!f.nodes) f.nodes=[];
  if(!f.edges) f.edges=[];
  return f;
}
function nodeById(f,id){
  for(var i=0;i<f.nodes.length;i++){ if(f.nodes[i].id===id) return f.nodes[i]; }
  return null;
}
function renderFlow(){
  var f=activeFlow();
  var titleEl=document.getElementById('flowTitle');
  if(titleEl && document.activeElement!==titleEl) titleEl.value=f.title||'';
  var svg=document.getElementById('flowSvg');
  if(!svg) return;
  while(svg.firstChild) svg.removeChild(svg.firstChild);
  var defs=svgEl('defs');
  var mk=svgEl('marker',{id:'arr',viewBox:'0 0 10 10',refX:'9',refY:'5',markerWidth:'7',markerHeight:'7',orient:'auto-start-reverse'});
  mk.appendChild(svgEl('path',{d:'M 0 0 L 10 5 L 0 10 z',fill:'#b9b9c2'}));
  defs.appendChild(mk);
  svg.appendChild(defs);

  f.edges.forEach(function(e){
    var a=nodeById(f,e.from), b=nodeById(f,e.to);
    if(!a||!b) return;
    svg.appendChild(svgEl('line',{x1:a.x,y1:a.y,x2:b.x,y2:b.y,class:'fedge','marker-end':'url(#arr)'}));
  });
  var tasked=taskedNodes(f.id);
  f.nodes.forEach(function(n){
    var g=svgEl('g',{class:'fnode'+(flowSel===n.id?' sel':'')+(tasked[n.id]?' tasked':''),'data-id':n.id});
    g.appendChild(svgEl('rect',{x:n.x-70,y:n.y-24,width:140,height:48,rx:9}));
    var tx=svgEl('text',{x:n.x,y:n.y});
    tx.textContent=(n.text||'').slice(0,10);
    g.appendChild(tx);
    svg.appendChild(g);
  });
  var sum=document.getElementById('flowSummary');
  if(sum) sum.textContent=f.summary||'尚未歸納';
  var lb=document.getElementById('flowLink');
  if(lb) lb.classList.toggle('on',flowLink);
}
function svgPoint(ev){
  var svg=document.getElementById('flowSvg');
  var r=svg.getBoundingClientRect();
  var vb=svg.viewBox.baseVal;
  return {
    x:(ev.clientX-r.left)/r.width*vb.width,
    y:(ev.clientY-r.top)/r.height*vb.height
  };
}
function summarizeFlow(){
  var f=activeFlow();
  if(!f.nodes.length) return '這張圖還是空的。';
  var nodes=f.nodes.map(function(n){ return '· '+n.text; }).join('\n');
  var edges=f.edges.map(function(e){
    var a=nodeById(f,e.from), b=nodeById(f,e.to);
    return (a&&b)?(a.text+' → '+b.text):'';
  }).filter(Boolean).join('\n');
  return '（本機歸納，未經 AI 潤飾）\n\n節點：\n'+nodes+'\n\n關係：\n'+(edges||'（還沒有連線）');
}

/* ---------- 推薦 ---------- */
function toggleRec(id){
  var r=null;
  for(var i=0;i<S.recs.length;i++){ if(S.recs[i].id===id) r=S.recs[i]; }
  if(!r) return;
  r.done=!r.done;
  r.updatedAt=Date.now();
  save(); renderRecs();
}
function recRow(r){
  var d=document.createElement('div');
  d.className='task'+(r.done?' done':'');
  var chk=document.createElement('div');
  chk.className='chk'+(r.done?' on':'');
  chk.textContent='✓';
  chk.onclick=function(){ toggleRec(r.id); };
  var tt=document.createElement('div');
  tt.className='tt';
  var a=document.createElement(r.url?'a':'span');
  if(r.url){ a.href=r.url; a.target='_blank'; a.rel='noopener'; }
  a.textContent=r.title||r.url||'（無題）';
  var m=document.createElement('div');
  m.className='meta';
  var bits=[];
  if(r.reason) bits.push(r.reason);
  if(r.url) bits.push(r.verified?'已核對':'未核對');
  m.textContent=bits.join(' · ');
  tt.appendChild(a); tt.appendChild(m);
  var del=document.createElement('button');
  del.className='btn ghost small';
  del.textContent='刪';
  del.onclick=function(){ armDelete(del,function(){ r.deleted=true; r.updatedAt=Date.now(); save(); renderRecs(); }); };
  d.appendChild(chk); d.appendChild(tt); d.appendChild(del);
  return d;
}
function renderRecs(){
  var box=document.getElementById('recList');
  if(!box) return;
  box.innerHTML='';
  var list=alive(S.recs).slice().sort(function(a,b){ return (b.ts||0)-(a.ts||0); });
  if(!list.length){
    box.innerHTML='<div class="empty">未有推薦。多跟我聊幾句，我會記得你喜歡什麼。</div>';
    return;
  }
  function section(title,arr){
    var h=document.createElement('div');
    h.className='sech';
    h.textContent=title+(arr.length?('  '+arr.length):'');
    box.appendChild(h);
    if(!arr.length){
      var e=document.createElement('div');
      e.className='empty';
      e.style.padding='10px 0';
      e.textContent='　';
      box.appendChild(e);
      return;
    }
    arr.forEach(function(r){ box.appendChild(recRow(r)); });
  }
  section('未看', list.filter(function(r){ return !r.done; }));
  section('看過', list.filter(function(r){ return r.done; }));
}
function suggestFromSaved(){
  var out=document.getElementById('recSuggestOut');
  if(!S.saved.length){
    if(out) out.textContent='收藏站是空的。先存幾條，我才知道你的口味。';
    return;
  }
  var made=0;
  S.saved.slice(-4).forEach(function(s){
    var dup=S.recs.some(function(r){ return r.url===s.url; }) ||
      S.pending.some(function(p){ return p.status==='pending' && p.kind==='add_rec' && p.payload && p.payload.url===s.url; });
    if(dup) return;
    propose('add_rec',
      {title:s.title||s.url,url:s.url,reason:'你收藏過這條，值得再深入一層'},
      '來自收藏：'+s.url);
    made++;
  });
  if(out) out.textContent=made?('我列了 '+made+' 條，全部來自你的收藏。上去批准就會加入清單。'):'你的收藏都已經在清單或待批准裡了。';
}

/* ---------- 記憶 ---------- */
function makeSummary(){
  var d=buildDailySummary(today());
  saveSummary('day',d.key,d.body);
  return d.body;
}
function renderMem(){
  var st=document.getElementById('memStat');
  if(!st) return;
  st.textContent='已記住 '+alive(S.facts).length+' 件事 · 對話 '+S.chat.length+' 條 · 摘要 '+S.summaries.length+' 份';
  var box=document.getElementById('sumList');
  if(!box) return;
  box.innerHTML='';
  S.summaries.slice(-3).reverse().forEach(function(s){
    var d=document.createElement('div');
    d.style.marginBottom='10px';
    d.style.whiteSpace='pre-wrap';
    d.textContent=String(s.body||'').slice(0,400);
    box.appendChild(d);
  });
}

/* ---------- 合併（為三機同步準備） ---------- */
function alive(list){
  return (list||[]).filter(function(x){ return !x.deleted; });
}
function mergeList(xs,ys){
  var m={};
  (xs||[]).concat(ys||[]).forEach(function(x){
    if(!x||!x.id) return;
    var t=x.updatedAt||x.ts||0;
    var cur=m[x.id];
    var ct=cur?(cur.updatedAt||cur.ts||0):-1;
    if(!cur||t>ct) m[x.id]=x;
  });
  return Object.keys(m).map(function(k){ return m[k]; })
    .sort(function(a,b){ return (a.ts||0)-(b.ts||0); });
}
function mergeState(a,b){
  var base=a||{}, inc=b||{};
  var out=JSON.parse(JSON.stringify(base));
  ['facts','chat','tasks','ideas','saved','recs','pending','summaries','timers','segs','diary'].forEach(function(k){
    out[k]=mergeList(base[k],inc[k]);
  });
  return out;
}

/* ---------- 額外綁定 ---------- */
function bindExtra(){
  var svg=document.getElementById('flowSvg');
  if(svg){
    svg.addEventListener('pointerdown',function(ev){
      var f=activeFlow();
      var g=ev.target&&ev.target.closest?ev.target.closest('.fnode'):null;
      if(!g){ flowSel=null; flowLinkFrom=null; renderFlow(); return; }
      var id=g.getAttribute('data-id');
      if(flowLink){
        if(!flowLinkFrom){ flowLinkFrom=id; flowSel=id; renderFlow(); }
        else if(flowLinkFrom!==id){
          f.edges.push({id:uid(),from:flowLinkFrom,to:id});
          flowLinkFrom=null; flowLink=false;
          save(); renderFlow();
        }
        return;
      }
      var n=nodeById(f,id);
      if(!n) return;
      var pt=svgPoint(ev);
      flowDrag={id:id,dx:pt.x-n.x,dy:pt.y-n.y};
      flowSel=id;
      if(svg.setPointerCapture){ try{ svg.setPointerCapture(ev.pointerId); }catch(e){} }
      renderFlow();
    });
    svg.addEventListener('pointermove',function(ev){
      if(!flowDrag) return;
      var f=activeFlow(), n=nodeById(f,flowDrag.id);
      if(!n) return;
      var pt=svgPoint(ev);
      n.x=Math.max(75,Math.min(925,pt.x-flowDrag.dx));
      n.y=Math.max(30,Math.min(570,pt.y-flowDrag.dy));
      renderFlow();
    });
    svg.addEventListener('pointerup',function(){
      if(flowDrag){ flowDrag=null; save(); }
    });
    svg.addEventListener('dblclick',function(ev){
      var g=ev.target&&ev.target.closest?ev.target.closest('.fnode'):null;
      if(!g) return;
      var f=activeFlow(), n=nodeById(f,g.getAttribute('data-id'));
      if(!n) return;
      var t=prompt('節點文字',n.text||'');
      if(t!==null){ n.text=t; save(); renderFlow(); }
    });
  }

  document.getElementById('flowAdd').onclick=function(){
    var t=prompt('節點文字','');
    if(t===null) return;
    var f=activeFlow();
    var i=f.nodes.length;
    f.nodes.push({id:uid(),x:170+(i%4)*190,y:100+Math.floor(i/4)*110,text:t||'新節點'});
    save(); renderFlow();
  };
  document.getElementById('flowLink').onclick=function(){
    flowLink=!flowLink;
    flowLinkFrom=null;
    renderFlow();
  };
  document.getElementById('flowDel').onclick=function(){
    var f=activeFlow();
    if(!flowSel) return;
    f.nodes=f.nodes.filter(function(n){ return n.id!==flowSel; });
    f.edges=f.edges.filter(function(e){ return e.from!==flowSel && e.to!==flowSel; });
    flowSel=null;
    save(); renderFlow();
  };
  var ftt=document.getElementById('flowToTask');
  if(ftt) ftt.onclick=function(){ nodeToTask(); };

  document.getElementById('flowAI').onclick=function(){
    var f=activeFlow();
    var btn=document.getElementById('flowAI');
    if(hasAI()){
      btn.textContent='歸納中…';
      summarizeFlowAI().then(function(){ btn.textContent='歸納'; })
        .catch(function(){ f.summary=summarizeFlow(); save(); renderFlow(); btn.textContent='歸納'; toast('AI 連不上，用本機整理'); });
    }else{
      f.summary=summarizeFlow();
      save(); renderFlow();
    }
  };
  document.getElementById('flowTitle').oninput=function(ev){
    var f=activeFlow();
    f.title=ev.target.value;
    f.updatedAt=Date.now();
    save();
  };

  var addM=document.getElementById('recAddManual');
  if(addM) addM.onclick=function(){
    var el=document.getElementById('recManual');
    var v=(el&&el.value||'').trim();
    if(!v) return;
    var isUrl=/^https?:\/\//i.test(v);
    S.recs.push({
      id:uid(), kind:'link',
      title:isUrl?'':v,
      url:isUrl?v:'',
      reason:'',
      source:'manual',
      verified:false,
      done:true,
      ts:Date.now(), updatedAt:Date.now()
    });
    if(el) el.value='';
    save(); renderRecs();
    toast('已加入');
    setTimeout(function(){ askAboutItem('book',isUrl?'':v); },600);
  };


  document.getElementById('makeSum').onclick=function(){
    makeSummary();
    renderMem();
  };
  document.getElementById('makeWeek').onclick=function(){
    var w=buildWeeklySummary();
    if(!w){ var el=document.getElementById('sumList'); if(el) el.textContent='這星期還沒有每日摘要，先按「生成摘要」。'; return; }
    renderMem();
  };

  var sbLoginBtn=document.getElementById('sbLogin');
  if(sbLoginBtn){
    sbLoginBtn.onclick=function(){
      S.settings.baseUrl=document.getElementById('sbUrl').value.trim();
      S.settings.anonKey=document.getElementById('sbKey').value.trim();
      save();
      setSyncState('登入中…');
      sbLogin(document.getElementById('sbEmail').value.trim(),document.getElementById('sbPass').value)
        .then(function(){ setSyncState('已登入'); return syncNow(); })
        .catch(function(e){ setSyncState('登入失敗：'+(e&&e.message?e.message:e)); });
    };
    document.getElementById('sbSync').onclick=function(){
      S.settings.baseUrl=document.getElementById('sbUrl').value.trim();
      S.settings.anonKey=document.getElementById('sbKey').value.trim();
      save();
      syncNow().catch(function(){});
    };
  }

  bindICS();
  bindMail();
  bindVoice();
  bindFinish();
  bindConflicts();
  bindGmail();
  var ml=document.getElementById('modeList');
  var md=document.getElementById('modeDetail');
  function setMode(m){
    taskMode=m;
    if(ml) ml.style.background=(m==='list')?'#111114':'';
    if(ml) ml.style.color=(m==='list')?'#fff':'';
    if(md) md.style.background=(m==='detail')?'#111114':'';
    if(md) md.style.color=(m==='detail')?'#fff':'';
    renderTasks();
  }
  if(ml) ml.onclick=function(){ setMode('list'); };
  if(md) md.onclick=function(){ setMode('detail'); };
  var pm=document.getElementById('dPrevMonth');
  if(pm) pm.onclick=function(){ detailMonth=new Date(detailMonth.getFullYear(),detailMonth.getMonth()-1,1); renderDetail(); };
  var nm=document.getElementById('dNextMonth');
  if(nm) nm.onclick=function(){ detailMonth=new Date(detailMonth.getFullYear(),detailMonth.getMonth()+1,1); renderDetail(); };
  var mv=document.getElementById('memView');
  if(mv) mv.onclick=function(){
    var box=document.getElementById('memBody');
    if(!box) return;
    var open=box.style.display!=='none';
    if(open){ box.style.display='none'; mv.textContent='看內容'; return; }
    var mems=S.summaries.filter(function(x){ return x.period==='memory'; });
    box.textContent = mems.length ? mems.map(function(x){ return String(x.body||''); }).join('\n\n') : '（還沒有）';
    box.style.display='block'; mv.textContent='收起';
  };
  var itb=document.getElementById('importTalkBtn');
  var itw=document.getElementById('importTalkWrap');
  var its=document.getElementById('importTalkState');
  if(itb && itw){
    itb.onclick=function(){
      itw.style.display = itw.style.display==='none' ? 'block' : 'none';
      if(its) its.textContent='';
    };
  }
  var itc=document.getElementById('importTalkCancel');
  if(itc) itc.onclick=function(){ if(itw) itw.style.display='none'; if(its) its.textContent=''; };
  var itr=document.getElementById('importTalkRun');
  if(itr) itr.onclick=function(){
    if(!hasAI()){ toast('先設定 DeepSeek API Key'); return; }
    var ta=document.getElementById('importTalkText');
    var text=ta?ta.value.trim():'';
    if(text.length<50){ toast('太短了，貼多一點'); return; }
    itr.textContent='讀取中…';
    importTranscript(text,null,function(a,b){ if(its) its.textContent='讀 '+a+'/'+b+' 段'; })
      .then(function(list){
        if(!list.length){ itr.textContent='開始讀'; if(its) its.textContent='沒有抽到內容'; return; }
        var body=list.map(function(x){ return '· '+x; }).join('\n');
        saveSummary('memory','imp-'+Date.now(),body.slice(0,6000));
        itr.textContent='開始讀';
        if(its) its.textContent='記住了 '+list.length+' 件事';
        renderSettings(); renderMem();
      })
      .catch(function(e){
        itr.textContent='開始讀';
        if(its) its.textContent=friendlyError(e);
      });
  };
  var tt2=document.getElementById('traitToggle');
  if(tt2) tt2.onclick=function(){
    var box=document.getElementById('traitDeep');
    if(!box) return;
    var open=box.style.display!=='none';
    box.style.display=open?'none':'block';
    tt2.textContent=open?'查看詳細':'收起';
  };
  var dt=document.getElementById('dimToggle');
  if(dt) dt.onclick=function(){
    var box=document.getElementById('dimDetail');
    if(!box) return;
    var open=box.style.display!=='none';
    box.style.display=open?'none':'block';
    dt.textContent=open?'查看詳細':'收起';
  };
  var pa=document.getElementById('profileAnalyze');
  if(pa) pa.onclick=function(){
    if(!hasAI()){ toast('先設定 DeepSeek API Key'); return; }
    pa.textContent='分析中…';
    aiAnalyzeProfile().then(function(){ pa.textContent='重新分析'; renderProfile(); toast('已更新'); })
      .catch(function(e){ pa.textContent='重新分析'; toast(friendlyError(e)); });
  };
  var fsb=document.getElementById('fsBtn');
  if(fsb) fsb.onclick=function(){
    try{
      if(document.fullscreenElement){ document.exitFullscreen(); }
      else if(document.documentElement.requestFullscreen){ document.documentElement.requestFullscreen(); }
      else { toast('此瀏覽器不支援全螢幕'); }
    }catch(e){ toast('此瀏覽器不支援全螢幕'); }
  };
  var rcl=document.getElementById('resetChatLink');
  if(rcl) rcl.onclick=function(){
    if(confirm('清空所有對話？刪除後三部機都會同步消失。')){ clearChat(); toast('對話已重置'); }
  };
  bindSearch();
  bindDiary();
  bindWebSearch();
  bindAttach();
  bindVision();
  bindAzure();
  hideNetlifyBadge();
  setTimeout(maybeAutoMail,5000);
  var badgeTick=0;
  var badgeTimer=setInterval(function(){ hideNetlifyBadge(); if(++badgeTick>8) clearInterval(badgeTimer); },1500);
}

/* ---------- 同步（Supabase） ---------- */
var SYNC_TABLES=[
  {key:'tasks',table:'tasks',
   to:function(r){return {id:r.id,title:r.title,prio:r.prio||'重',due_date:r.due||null,
     due_time:r.time||null,
     steps:Array.isArray(r.steps)?r.steps:[],
     status:r.done?'done':'open',updated_at:iso(recTs(r)),deleted_at:r.deleted?iso(recTs(r)):null};},
   from:function(r){return {id:r.id,title:r.title,prio:r.prio,due:r.due_date||'',
     steps:Array.isArray(r.steps)?r.steps:[],
     time:r.due_time||'',
     done:r.status==='done',updatedAt:Date.parse(r.updated_at)||0,deleted:!!r.deleted_at};}},
  {key:'ideas',table:'ideas',
   to:function(r){return {id:r.id,title:r.title,body:r.body||'',
     updated_at:iso(recTs(r)),deleted_at:r.deleted?iso(recTs(r)):null};},
   from:function(r){return {id:r.id,title:r.title,body:r.body||'',
     ts:Date.parse(r.created_at)||0,updatedAt:Date.parse(r.updated_at)||0,deleted:!!r.deleted_at};}},
  {key:'saved',table:'bookmarks',
   to:function(r){return {id:r.id,url:r.url,title:r.title||r.url,summary:r.note||'',
     updated_at:iso(recTs(r)),deleted_at:r.deleted?iso(recTs(r)):null};},
   from:function(r){return {id:r.id,url:r.url,title:r.title,note:r.summary||'',
     ts:Date.parse(r.created_at)||0,updatedAt:Date.parse(r.updated_at)||0,deleted:!!r.deleted_at};}},
  {key:'recs',table:'recommendations',
   to:function(r){return {id:r.id,title:r.title||r.url||'',url:r.url||'',reason:r.reason||'',
     source:r.source||'ai',verified:!!r.verified,done:!!r.done,
     updated_at:iso(recTs(r)),deleted_at:r.deleted?iso(recTs(r)):null};},
   from:function(r){return {id:r.id,title:r.title,url:r.url||'',reason:r.reason||'',
     source:r.source||'ai',verified:!!r.verified,done:!!r.done,
     ts:Date.parse(r.created_at)||0,updatedAt:Date.parse(r.updated_at)||0,deleted:!!r.deleted_at};}},
  {key:'facts',table:'facts',
   to:function(r){return {id:r.id,body:(typeof r==='string')?r:(r.body||''),
     deleted_at:r.deleted?iso(recTs(r)):null};},
   from:function(r){return {id:r.id,body:r.body,
     ts:Date.parse(r.created_at)||0,updatedAt:Date.parse(r.deleted_at||r.created_at)||0,deleted:!!r.deleted_at};}},
  {key:'chat',table:'messages',
   to:function(r){return {id:r.id,role:r.role,content:r.text||'',images:r.images||[],
     created_at:iso(r.ts||Date.now()),deleted_at:r.deleted?iso(recTs(r)):null};},
   from:function(r){return {id:r.id,role:r.role,text:r.content||'',
     images:Array.isArray(r.images)?r.images:[],
     ts:Date.parse(r.created_at)||0,
     updatedAt:Date.parse(r.deleted_at||r.created_at)||0,
     deleted:!!r.deleted_at};}},
  {key:'diary',table:'diary',
   to:function(r){return {id:r.id,entry_date:r.date||null,title:r.title||'',body:r.body||'',
     images:r.images||[],tags:r.tags||[],
     updated_at:iso(recTs(r)),deleted_at:r.deleted?iso(recTs(r)):null};},
   from:function(r){return {id:r.id,date:r.entry_date||'',title:r.title||'',body:r.body||'',
     images:Array.isArray(r.images)?r.images:[],tags:r.tags||[],
     ts:Date.parse(r.created_at)||0,updatedAt:Date.parse(r.updated_at)||0,deleted:!!r.deleted_at};}},
  {key:'timers',table:'timers',
   to:function(r){return {id:r.id,title:r.title,status:r.status||'stopped',updated_at:iso(recTs(r))};},
   from:function(r){return {id:r.id,title:r.title,status:r.status||'stopped',
     ts:Date.parse(r.created_at)||0,updatedAt:Date.parse(r.updated_at)||0};}},
  {key:'segs',table:'timer_segments',
   to:function(r){return {id:r.id,timer_id:r.timerId,started_at:iso(r.s),ended_at:r.e?iso(r.e):null};},
   skipPush:function(r){ return r.e===null; },
   from:function(r){return {id:r.id,timerId:r.timer_id,s:Date.parse(r.started_at)||0,
     e:r.ended_at?Date.parse(r.ended_at):null,ts:Date.parse(r.started_at)||0,
     updatedAt:Date.parse(r.ended_at||r.started_at)||0};}},
  {key:'pending',table:'pending_actions',
   to:function(r){return {id:r.id,kind:r.kind,payload:r.payload||{},status:r.status,
     evidence:r.evidence||null,updated_at:iso(recTs(r))};},
   from:function(r){return {id:r.id,kind:r.kind,payload:r.payload||{},status:r.status,
     evidence:r.evidence||'',ts:Date.parse(r.created_at)||0,updatedAt:Date.parse(r.updated_at)||0};}}
];

function recTs(r){ return r.updatedAt||r.ts||0; }
function iso(ms){ return new Date(ms||Date.now()).toISOString(); }
function cloudCfg(){
  var s=S.settings||{};
  return {
    base:String(s.baseUrl||'').trim().replace(/\/+$/,'').replace(/\/rest\/v1$/,'').replace(/\/auth\/v1$/,''),
    key:s.anonKey||'',
    token:s.token||'',
    uid:s.uid||null
  };
}
function sbHeaders(cfg,extra){
  var h={apikey:cfg.key,'Content-Type':'application/json'};
  if(cfg.token) h.Authorization='Bearer '+cfg.token;
  else if(String(cfg.key||'').indexOf('eyJ')===0) h.Authorization='Bearer '+cfg.key;
  if(extra) for(var k in extra) h[k]=extra[k];
  return h;
}
function setSyncState(t){
  var el=document.getElementById('syncState');
  if(el) el.textContent=t;
}

function sbLogin(email,password,fetchImpl){
  var f=fetchImpl||fetch, cfg=cloudCfg();
  if(!cfg.base||!cfg.key) return Promise.reject(new Error('先填專案網址與 anon key'));
  return f(cfg.base+'/auth/v1/token?grant_type=password',{
    method:'POST',
    headers:{apikey:cfg.key,'Content-Type':'application/json'},
    body:JSON.stringify({email:email,password:password})
  }).then(function(r){
    return r.text().then(function(txt){
      var body=null;
      try{ body=JSON.parse(txt); }catch(e){}
      if(!body){
        var head=String(txt||'').replace(/\s+/g,' ').slice(0,80);
        if(/<html|<!doctype/i.test(txt||'')){
          throw new Error('伺服器回了網頁而不是資料（HTTP '+r.status+'）。多數是專案網址填錯，或者專案被暫停。網址應該像 https://xxxx.supabase.co');
        }
        throw new Error('回應看不懂（HTTP '+r.status+'）：'+head);
      }
      if(!body.access_token) throw new Error(body.error_description||body.msg||body.message||'登入失敗');
      return body;
    });
  }).then(function(j){
    S.settings.token=j.access_token;
    S.settings.refreshToken=j.refresh_token||'';
    S.settings.uid=(j.user&&j.user.id)||null;
    S.settings.email=email;
    save();
    return j;
  });
}

function jwtExp(token){
  try{
    var part=String(token||'').split('.')[1];
    if(!part) return 0;
    var b64=part.replace(/-/g,'+').replace(/_/g,'/');
    var pad=b64+'='.repeat((4-(b64.length%4))%4);
    var obj=JSON.parse(atob(pad));
    return (obj.exp||0)*1000;
  }catch(e){ return 0; }
}
function ensureSession(f,cfg){
  f=f||fetch; cfg=cfg||cloudCfg();
  var exp=jwtExp(S.settings.token);
  var now=Date.now();
  if(S.settings.token && exp && exp-now > 60*1000) return Promise.resolve(true);
  if(!S.settings.refreshToken) return Promise.resolve(false);
  return f(cfg.base+'/auth/v1/token?grant_type=refresh_token',{
    method:'POST',
    headers:{apikey:cfg.key,'Content-Type':'application/json'},
    body:JSON.stringify({refresh_token:S.settings.refreshToken})
  }).then(function(r){ return r.json(); }).then(function(j){
    if(!j || !j.access_token) return false;
    S.settings.token=j.access_token;
    if(j.refresh_token) S.settings.refreshToken=j.refresh_token;
    save();
    return true;
  }).catch(function(){ return false; });
}
function pullAll(f,cfg){
  var out={};
  var chain=Promise.resolve();
  SYNC_TABLES.forEach(function(def){
    chain=chain.then(function(){
      return f(cfg.base+'/rest/v1/'+def.table+'?select=*',{headers:sbHeaders(cfg)})
        .then(function(r){
          if(!r.ok) return r.text().then(function(t){
            throw new Error(def.table+' '+r.status+' '+String(t).slice(0,140));
          });
          return r.json();
        })
        .then(function(rows){ out[def.key]=(rows||[]).map(def.from); });
    });
  });
  return chain.then(function(){ return out; });
}

function pushAll(f,cfg){
  var total=0;
  var chain=Promise.resolve();
  SYNC_TABLES.forEach(function(def){
    var rows=(S[def.key]||[]).filter(function(r){ return !(def.skipPush && def.skipPush(r)); }).map(function(r){
      var row=def.to(r);
      if(cfg.uid) row.user_id=cfg.uid;
      return row;
    });
    if(!rows.length) return;
    chain=chain.then(function(){
      return f(cfg.base+'/rest/v1/'+def.table,{
        method:'POST',
        headers:sbHeaders(cfg,{'Prefer':'resolution=merge-duplicates,return=minimal'}),
        body:JSON.stringify(rows)
      }).then(function(r){
        if(!r.ok) return r.text().then(function(t){
          throw new Error(def.table+' '+r.status+' '+String(t).slice(0,140));
        });
        total+=rows.length;
      });
    });
  });
  return chain.then(function(){ return total; });
}

function mergeRemote(remote){
  var n=0, found=[];
  SYNC_TABLES.forEach(function(def){
    var before=(S[def.key]||[]).length;
    S[def.key]=mergeListConf(S[def.key],remote[def.key],found,def.key);
    if(S[def.key].length!==before) n++;
  });
  if(found.length) addConflicts(found);
  return n;
}

function syncNow(opts){
  var f=(opts&&opts.fetchImpl)||fetch;
  var cfg=cloudCfg();
  if(!cfg.base||!cfg.key) return Promise.reject(new Error('未設定 Supabase'));
  if(!cfg.token && !S.settings.refreshToken) return Promise.reject(new Error('未登入'));
  return runSync(f,cfg,opts);
}
function runSync(f,cfg,opts){
  setSyncState('同步中…');
  return pullAll(f,cfg).then(function(remote){
    var changed=mergeRemote(remote);
    save();
    return pushAll(f,cfg).then(function(pushed){
      S.settings.lastSync=Date.now();
      save();
      setSyncState('已同步 · 更新 '+changed+' 組 · 推送 '+pushed+' 列');
      return {changed:changed,pushed:pushed};
    });
  }).then(function(res){
    return syncClock(f).catch(function(){ return null; }).then(function(){
      S.settings.lastSyncRev=S.settings.localRev;
      persist();
      updateSyncBadge();
      return res;
    });
  }).catch(function(e){
    setSyncState('同步失敗：'+(e&&e.message?e.message:e));
    throw e;
  });
}

function isUuid(s){ return /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(String(s||'')); }
function migrateTimers(out){
  out.segs=out.segs||[];
  (out.timers||[]).forEach(function(t){
    if(t.segs && t.segs.length){
      t.segs.forEach(function(s){
        out.segs.push({
          id:s.id||uid(), timerId:t.id, s:s.s,
          e:(s.e===undefined?null:s.e),
          ts:s.s, updatedAt:s.e||s.s||Date.now()
        });
      });
      delete t.segs;
    }
    if(t.running){ t.status='running'; delete t.running; }
    if(!t.status) t.status='stopped';
    if(!isUuid(t.id)){
      var oldId=t.id; t.id=uid();
      out.segs.forEach(function(s){ if(s.timerId===oldId) s.timerId=t.id; });
    }
  });
}
function migrateIds(out){
  // 舊版 facts 是純字串，補上 id
  out.facts=(out.facts||[]).map(function(f){
    return (typeof f==='string')?{id:uid(),body:f,ts:Date.now(),updatedAt:Date.now()}:f;
  });
  // 舊版對話沒有 id
  (out.chat||[]).forEach(function(m){ if(m && !m.id) m.id=uid(); });
  ['tasks','ideas','saved','recs','pending','facts','chat'].forEach(function(k){
    (out[k]||[]).forEach(function(r){ if(r && r.id && !isUuid(r.id)) r.id=uid(); });
  });
}
/* ---------- Moodle / iCal 匯入 ---------- */
function hash32(str,seed){
  var h=seed>>>0;
  for(var i=0;i<str.length;i++){ h^=str.charCodeAt(i); h=Math.imul(h,16777619)>>>0; }
  return h>>>0;
}
function hex8(n){ var s=n.toString(16); return ('00000000'+s).slice(-8); }
function uuidFrom(str){
  var s=hex8(hash32(str,2166136261))+hex8(hash32(str,5381))+hex8(hash32(str,1013904223))+hex8(hash32('x'+str,668265263));
  return s.slice(0,8)+'-'+s.slice(8,12)+'-4'+s.slice(13,16)+'-a'+s.slice(17,20)+'-'+s.slice(20,32);
}
function icsUnescape(v){
  return String(v||'')
    .replace(/\\n/gi,'\n')
    .replace(/\\,/g,',')
    .replace(/\\;/g,';')
    .replace(/\\\\/g,'\\');
}
function icsDate(v,isDate){
  if(!v) return '';
  var m=String(v).match(/^(\d{4})(\d{2})(\d{2})(?:T(\d{2})(\d{2})(\d{2})(Z)?)?$/);
  if(!m) return '';
  var y=+m[1], mo=+m[2], d=+m[3];
  var hh=+(m[4]||0), mi=+(m[5]||0), ss=+(m[6]||0);
  if(isDate || m[4]===undefined) return y+'-'+pad(mo)+'-'+pad(d);
  if(m[7]==='Z'){
    var dt=new Date(Date.UTC(y,mo-1,d,hh,mi,ss));
    return ymd(dt);
  }
  return y+'-'+pad(mo)+'-'+pad(d);
}
function parseICS(text){
  var raw=String(text||'').replace(/\r\n/g,'\n').replace(/\r/g,'\n').split('\n');
  var flat=[];
  for(var i=0;i<raw.length;i++){
    var ln=raw[i];
    if((ln.charAt(0)===' '||ln.charAt(0)==='\t') && flat.length) flat[flat.length-1]+=ln.slice(1);
    else flat.push(ln);
  }
  var events=[], cur=null;
  flat.forEach(function(ln){
    if(ln==='BEGIN:VEVENT'){ cur={}; return; }
    if(ln==='END:VEVENT'){ if(cur) events.push(cur); cur=null; return; }
    if(!cur) return;
    var idx=ln.indexOf(':');
    if(idx<0) return;
    var left=ln.slice(0,idx), val=ln.slice(idx+1);
    var bits=left.split(';');
    var name=bits[0].toUpperCase();
    var params={};
    for(var j=1;j<bits.length;j++){
      var kv=bits[j].split('=');
      if(kv.length===2) params[kv[0].toUpperCase()]=kv[1];
    }
    cur[name]={value:val,params:params};
  });
  return events.map(function(e){
    var dt=e.DTSTART||{};
    var isDate=dt.params && dt.params.VALUE==='DATE';
    return {
      uid:(e.UID&&e.UID.value)||'',
      title:icsUnescape(e.SUMMARY&&e.SUMMARY.value)||'（無標題）',
      due:icsDate(dt.value,isDate),
      desc:icsUnescape(e.DESCRIPTION&&e.DESCRIPTION.value),
      url:(e.URL&&e.URL.value)||''
    };
  });
}
function importICS(text){
  var events=parseICS(text);
  var added=0, updated=0;
  events.forEach(function(ev){
    if(!ev.due) return;
    var id=uuidFrom('moodle|'+(ev.uid||ev.title+'|'+ev.due));
    var existing=null;
    for(var i=0;i<S.tasks.length;i++){ if(S.tasks[i].id===id){ existing=S.tasks[i]; break; } }
    if(existing){
      if(existing.title!==ev.title || existing.due!==ev.due){
        existing.title=ev.title; existing.due=ev.due;
        existing.updatedAt=Date.now();
        updated++;
      }
      return;
    }
    S.tasks.push({
      id:id, title:ev.title, due:ev.due, prio:'重', done:false,
      source:'moodle', ext:ev.uid, url:ev.url||'',
      ts:Date.now(), updatedAt:Date.now()
    });
    added++;
  });
  save();
  return {added:added, updated:updated, total:events.length};
}
function fetchICS(url,opts){
  var f=(opts&&opts.fetchImpl)||fetch;
  var cfg=cloudCfg();
  var target=url;
  if(cfg.base && /^https?:\/\//i.test(url)){
    target=cfg.base+'/functions/v1/moodle?url='+encodeURIComponent(url);
  }
  return f(target,{headers:{}}).then(function(r){
    if(!r.ok) throw new Error('HTTP '+r.status);
    return r.text();
  });
}
function bindICS(){
  var btn=document.getElementById('icsFetch');
  if(!btn) return;
  function state(t){ var el=document.getElementById('icsState'); if(el) el.textContent=t; }
  document.getElementById('icsPasteToggle').onclick=function(){
    var ta=document.getElementById('icsText');
    if(!ta) return;
    ta.style.display=(ta.style.display==='none')?'block':'none';
  };
  document.getElementById('icsImport').onclick=function(){
    var ta=document.getElementById('icsText');
    var txt=ta?ta.value:'';
    if(!txt.trim()){ state('沒有內容'); return; }
    var r=importICS(txt);
    state('新增 '+r.added+' 個、更新 '+r.updated+' 個（共 '+r.total+' 個事件）');
    renderCal(); renderTasks();
  };
  btn.onclick=function(){
    var el=document.getElementById('icsUrl');
    var u=el?el.value.trim():'';
    if(!u){ state('先貼 URL'); return; }
    state('抓取中…');
    fetchICS(u).then(function(txt){
      var r=importICS(txt);
      state('新增 '+r.added+' 個、更新 '+r.updated+' 個（共 '+r.total+' 個事件）');
      renderCal(); renderTasks();
    }).catch(function(e){
      state('抓取失敗：'+(e&&e.message?e.message:e)+'。多數是 CORS——改用「貼上 .ics 文字」，或部署 moodle 代理。');
    });
  };
}

/* ---------- 郵件抽取 ---------- */
var EN_MONTHS={jan:1,feb:2,mar:3,apr:4,may:5,jun:6,jul:7,aug:8,sep:9,oct:10,nov:11,dec:12};

function mkDate(y,m,d,base){
  y=+y; m=+m; d=+d;
  if(!(m>=1&&m<=12&&d>=1&&d<=31)) return '';
  if(base){
    var cand=new Date(y,m-1,d);
    // 沒有寫年份時，若果已經過去超過 30 日，當下一年
    if(cand.getTime() < base.getTime()-30*86400000) cand=new Date(y+1,m-1,d);
    y=cand.getFullYear(); m=cand.getMonth()+1; d=cand.getDate();
  }
  return y+'-'+pad(m)+'-'+pad(d);
}

function mailDue(text,baseTs){
  var t=String(text||'');
  var base=baseTs?new Date(baseTs):new Date();
  var m;

  m=t.match(/(20\d{2})\s*[年\-\/\.]\s*(\d{1,2})\s*[月\-\/\.]\s*(\d{1,2})/);
  if(m) return mkDate(m[1],m[2],m[3],null);

  m=t.match(/(\d{1,2})\s*月\s*(\d{1,2})\s*[日號号]?/);
  if(m) return mkDate(base.getFullYear(),m[1],m[2],base);

  m=t.match(/\b(Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)[a-z]*\.?\s+(\d{1,2})\b/i);
  if(m) return mkDate(base.getFullYear(),EN_MONTHS[m[1].slice(0,3).toLowerCase()],m[2],base);

  m=t.match(/\b(\d{1,2})\s*\/\s*(\d{1,2})\b/);
  if(m && +m[1]<=12) return mkDate(base.getFullYear(),m[1],m[2],base);

  return parseDue(t)||'';
}

function cleanSubject(s){
  return String(s||'')
    .replace(/^\s*(re|fw|fwd|回复|回覆|轉發|转发)\s*[:：]\s*/i,'')
    .replace(/^\s*\[[^\]]{0,30}\]\s*/,'')
    .trim();
}

function extractMailEvents(mail){
  mail=mail||{};
  var text=String(mail.subject||'')+'\n'+String(mail.body||'');
  var due=mailDue(text,mail.ts);
  if(!due) return [];
  var strong=/截止|期限|死線|繳交|提交|遞交|due|deadline|submit|報名|前完成|前提交|前繳交/i.test(text);
  var title=cleanSubject(mail.subject)||String(mail.body||'').split('\n')[0].replace(/\s+/g,' ').slice(0,40)||'郵件事項';
  return [{
    title:title,
    due:due,
    prio:strong?'急':'重',
    confidence:strong?0.85:0.6,
    evidence:(mail.from?mail.from+' · ':'')+(mail.subject||'')
  }];
}

function ingestEmails(mails){
  var found=0, proposed=0, skipped=0;
  (mails||[]).forEach(function(mail){
    var evs=extractMailEvents(mail);
    found+=evs.length;
    evs.forEach(function(ev){
      var dup=(S.tasks||[]).some(function(t){
        return !t.deleted && t.title===ev.title && t.due===ev.due;
      }) || (S.pending||[]).some(function(p){
        return p.status==='pending' && p.kind==='add_task' && p.payload &&
               p.payload.title===ev.title && p.payload.due===ev.due;
      });
      if(dup){ skipped++; return; }
      propose('add_task',{title:ev.title,due:ev.due,prio:ev.prio},ev.evidence);
      proposed++;
    });
  });
  return {found:found,proposed:proposed,skipped:skipped};
}

function bindMail(){
  var btn=document.getElementById('mailExtract');
  if(!btn) return;
  btn.onclick=function(){
    var ta=document.getElementById('mailText');
    var st=document.getElementById('mailState');
    var txt=(ta&&ta.value||'').trim();
    if(!txt){ if(st) st.textContent='先貼郵件內容'; return; }
    var lines=txt.split('\n');
    var subject=lines[0].slice(0,80);
    var body=lines.slice(1).join('\n');
    var r=ingestEmails([{subject:subject,body:body,from:'貼上的郵件'}]);
    if(st) st.textContent='抽到 '+r.found+' 項，新增 '+r.proposed+' 項待批准，跳過 '+r.skipped+' 項重複。';
    renderPending(); renderTasks();
  };
}

/* ---------- 記憶分層 ---------- */
function buildDailySummary(key){
  var msgs=(S.chat||[]).filter(function(m){ return ymd(new Date(m.ts||0))===key; });
  var mine=msgs.filter(function(m){ return m.role==='user'; });
  var wants=[];
  mine.forEach(function(m){
    var t=String(m.text||'');
    if(t.length>3 && /(要|想|需要|應該|必須|打算|計劃|计划)/.test(t) && wants.length<5){
      wants.push('· '+t.replace(/\s+/g,' ').slice(0,50));
    }
  });
  var done=(S.tasks||[]).filter(function(t){
    return t.done && !t.deleted && ymd(new Date(t.updatedAt||t.ts||0))===key;
  });
  var open=(S.tasks||[]).filter(function(t){ return !t.done && !t.deleted; }).slice(0,5);
  var parts=['【'+key+'】','對話 '+msgs.length+' 則（你 '+mine.length+' 則）'];
  if(wants.length) parts.push('你提過：\n'+wants.join('\n'));
  if(done.length) parts.push('完成：\n'+done.map(function(t){ return '· '+t.title; }).join('\n'));
  if(open.length) parts.push('仍然未完成：\n'+open.map(function(t){
    return '· '+t.title+(t.due?('（'+t.due+'）'):'');
  }).join('\n'));
  return {key:key, body:'（本機整理，非 AI 改寫）\n'+parts.join('\n\n'), count:msgs.length};
}

function saveSummary(period,key,body){
  var idx=-1;
  for(var i=0;i<S.summaries.length;i++){
    if(S.summaries[i].period===period && S.summaries[i].key===key){ idx=i; break; }
  }
  if(idx>=0){
    S.summaries[idx].body=body;
    S.summaries[idx].ts=Date.now();
    S.summaries[idx].updatedAt=Date.now();
  }else{
    S.summaries.push({id:uid(),period:period,key:key,body:body,ts:Date.now(),updatedAt:Date.now()});
  }
  save();
}

function maybeAutoSummary(){
  var key=today();
  for(var i=0;i<S.summaries.length;i++){
    if(S.summaries[i].period==='day' && S.summaries[i].key===key) return;
  }
  var n=(S.chat||[]).filter(function(m){ return ymd(new Date(m.ts||0))===key; }).length;
  if(n>=20){
    var d=buildDailySummary(key);
    saveSummary('day',key,d.body);
  }
}

function buildWeeklySummary(){
  var days=[], base=new Date();
  for(var i=6;i>=0;i--){ days.push(ymd(new Date(base.getTime()-i*86400000))); }
  var bodies=[];
  days.forEach(function(k){
    for(var j=0;j<S.summaries.length;j++){
      if(S.summaries[j].period==='day' && S.summaries[j].key===k) bodies.push(S.summaries[j].body);
    }
  });
  if(!bodies.length) return '';
  var body='（本週回顧）\n'+bodies.join('\n\n');
  saveSummary('week',days[0]+'~'+days[6],body);
  return body;
}

/* ---------- 語音 ---------- */
var voice={rec:null,listening:false,buffer:'',timer:null,langIdx:0,manualStop:false};
var LANG_CHAIN=['zh-CN','zh-HK','en-US'];
function voiceChain(){
  var v=S.settings.voiceLang||'auto';
  return (v==='auto') ? LANG_CHAIN.slice() : [v];
}
function currentVoiceLang(){
  var c=voiceChain();
  return c[Math.min(voice.langIdx,c.length-1)];
}

function ttsSupported(){ return !!(typeof window!=='undefined' && window.speechSynthesis); }
function sttSupported(){
  return !!(typeof window!=='undefined' && (window.SpeechRecognition || window.webkitSpeechRecognition));
}
var MALE_HINTS=['yunxi','yunyang','yunjian','yunye','yunhao','kangkang','liang','wanlung','sinji',
  'guy','david','mark','ryan','christopher','eric','andrew','alex','daniel','male','男'];
function isNaturalVoice(v){
  return /natural|online|neural/i.test(String((v&&v.name)||''));
}
function isMaleVoice(v){
  var nm=String((v&&v.name)||'').toLowerCase();
  for(var i=0;i<MALE_HINTS.length;i++){
    if(nm.indexOf(MALE_HINTS[i])>=0) return true;
  }
  return false;
}
function pickVoice(lang){
  try{
    var list=window.speechSynthesis.getVoices()||[];
    var chosen=S.settings.voiceName||'';
    if(chosen){
      for(var i=0;i<list.length;i++){ if(list[i].name===chosen) return list[i]; }
    }
    var target=String(lang||S.settings.voiceLang||'zh-CN');
    var same=list.filter(function(v){ return v.lang===target; });
    if(!same.length){
      var pre=target.split('-')[0];
      same=list.filter(function(v){ return String(v.lang||'').indexOf(pre)===0; });
    }
    var pool=same.length?same:list;
    // 先選「自然／線上」聲（好聽好多），再選男聲
    var natural=pool.filter(isNaturalVoice);
    var naturalMale=natural.filter(isMaleVoice);
    if(naturalMale.length) return naturalMale[0];
    if(natural.length) return natural[0];
    var male=pool.filter(isMaleVoice);
    if(male.length) return male[0];
    return pool[0]||null;
  }catch(e){ return null; }
}
function refreshVoiceList(){
  var sel=document.getElementById('voicePick');
  if(!sel) return;
  var list=[];
  try{ list=window.speechSynthesis.getVoices()||[]; }catch(e){}
  var cur=S.settings.voiceName||'';
  sel.innerHTML='';
  var opt0=document.createElement('option');
  opt0.value='';
  opt0.textContent='自動（男聲優先）';
  sel.appendChild(opt0);
  list.forEach(function(v){
    var o=document.createElement('option');
    o.value=v.name;
    o.textContent=v.name+' · '+v.lang+(isNaturalVoice(v)?' · 自然':'')+(isMaleVoice(v)?' · 男':'');
    if(v.name===cur) o.selected=true;
    sel.appendChild(o);
  });
}
var audioEl=null;
function cloudTts(body,opts){
  var f=(opts&&opts.fetchImpl)||fetch;
  var cfg=cloudCfg();
  if(!cfg.base) return Promise.reject(new Error('未設定 Supabase'));
  return f(cfg.base+'/functions/v1/tts',{
    method:'POST',
    headers:{
      apikey:cfg.key,
      Authorization:'Bearer '+(cfg.token||cfg.key),
      'Content-Type':'application/json'
    },
    body:JSON.stringify(body)
  });
}
function listVoices(opts){
  return cloudTts({action:'list'},opts).then(function(r){
    if(!r.ok) return r.text().then(function(t){ throw new Error('HTTP '+r.status+' '+String(t).slice(0,140)); });
    return r.json();
  }).then(function(j){ return (j && j.voices) || []; });
}
function cloudSpeak(text,opts){
  if(!S.settings.azureVoice) return Promise.resolve(false);
  var pct=Math.round(((S.settings.rate||1)-1)*100);
  return cloudTts({
    action:'say',
    text:String(text||'').slice(0,400),
    voice:S.settings.azureVoice,
    rate:(pct>=0?'+':'')+pct+'%'
  },opts).then(function(r){
    if(!r.ok) throw new Error('HTTP '+r.status);
    return r.blob();
  }).then(function(blob){
    try{
      if(typeof Audio==='undefined' || typeof URL==='undefined') return false;
      if(audioEl){ try{ audioEl.pause(); }catch(e){} }
      audioEl=new Audio(URL.createObjectURL(blob));
      audioEl.play();
      return true;
    }catch(e){ return false; }
  }).catch(function(){ return false; });
}
function speak(text){
  if(!S.settings.tts) return false;
  if(S.settings.azureVoice){
    cloudSpeak(text);
    return true;
  }
  if(!ttsSupported()) return false;
  try{
    window.speechSynthesis.cancel();
    var u=new SpeechSynthesisUtterance(String(text||'').slice(0,300));
    var vl=S.settings.voiceLang||'zh-CN';
    u.lang=(vl==='auto')?'zh-CN':vl;
    var v=pickVoice(u.lang);
    if(v) u.voice=v;
    u.rate=Math.max(0.5, Math.min(2, S.settings.rate||1));
    window.speechSynthesis.speak(u);
    return true;
  }catch(e){ return false; }
}
function updateMic(){
  var b=document.getElementById('mic');
  if(!b) return;
  if(b.classList && b.classList.toggle) b.classList.toggle('on',!!voice.listening);
  b.style.color='';
}
function clearVoiceTimer(){
  if(voice.timer){ clearTimeout(voice.timer); voice.timer=null; }
}
function armAutoSend(){
  clearVoiceTimer();
  voice.timer=setTimeout(function(){
    voice.timer=null;
    var inp=document.getElementById('input');
    var v=voice.buffer || (inp?String(inp.value||''):'');
    v=String(v||'').trim();
    if(!v) return;
    if(inp) inp.value=v;
    send();
    voice.buffer='';
    if(inp) inp.value='';
  }, 2400);
}
function stopListening(){
  voice.manualStop=true;
  clearVoiceTimer();
  if(voice.rec){ try{ voice.rec.stop(); }catch(e){} }
  voice.listening=false;
  updateMic();
}
function startListening(){
  if(!voice.rec) return false;
  try{
    voice.manualStop=false;
    voice.buffer='';
    voice.rec.lang=currentVoiceLang();
    voice.rec.continuous=true;
    voice.rec.start();
    voice.listening=true;
    updateMic();
    return true;
  }catch(e){ voice.listening=false; updateMic(); return false; }
}
function initVoice(){
  var btn=document.getElementById('mic');
  var st=document.getElementById('voiceState');
  if(!sttSupported()){
    if(btn) btn.style.display='none';
    if(st) st.textContent='這個瀏覽器不支援語音輸入（華為瀏覽器可能不支援）。打字仍然可用。';
    return;
  }
  var SR=window.SpeechRecognition||window.webkitSpeechRecognition;
  voice.rec=new SR();
  voice.rec.interimResults=true;
  voice.rec.continuous=false;
  voice.rec.lang=S.settings.voiceLang||'zh-CN';
  voice.rec.continuous=true;
  voice.rec.onresult=function(ev){
    var interim='', finals='';
    for(var i=ev.resultIndex;i<ev.results.length;i++){
      var r=ev.results[i];
      if(r.isFinal) finals+=r[0].transcript; else interim+=r[0].transcript;
    }
    if(finals){
      voice.buffer=(voice.buffer+finals).replace(/^\s+/,'');
    }
    var inp=document.getElementById('input');
    if(inp) inp.value=(voice.buffer+interim);
    armAutoSend();
  };
  voice.rec.onend=function(){
    if(S.settings.voiceAlways!==false && !voice.manualStop && voice.listening){
      setTimeout(function(){
        if(voice.manualStop || !voice.listening) return;
        try{ voice.rec.lang=currentVoiceLang(); voice.rec.start(); }catch(e){}
      },400);
      return;
    }
    voice.listening=false;
    updateMic();
  };
  voice.rec.onerror=function(ev){
    // 連續兩次冇聲 → 換下一種語言（普通話 → 粵語 → 英文）
    if(ev && (ev.error==='no-speech' || ev.error==='language-not-supported')){
      var c=voiceChain();
      if(c.length>1) voice.langIdx=(voice.langIdx+1)%c.length;
    }
    if(S.settings.voiceAlways===false){ voice.listening=false; updateMic(); }
  };
  if(btn){
    btn.onclick=function(){ if(voice.listening) stopListening(); else startListening(); };
  }
}
function bindVoice(){
  initVoice();
  var st=document.getElementById('voiceState');
  if(!ttsSupported() && st) st.textContent='這個瀏覽器不支援語音朗讀。';
  var sel=document.getElementById('voiceLang');
  if(sel){
    sel.value=S.settings.voiceLang||'auto';
    sel.onchange=function(){
      S.settings.voiceLang=sel.value;
      voice.langIdx=0;
      save();
      if(voice.rec) voice.rec.lang=currentVoiceLang();
    };
  }
  var ofs=document.getElementById('offSearch');
  if(ofs){
    ofs.checked=S.settings.officialSearch!==false;
    ofs.onchange=function(){ S.settings.officialSearch=!!ofs.checked; save(); };
  }
  var dk=document.getElementById('deepTalk');
  if(dk){
    dk.checked=S.settings.deepTalk!==false;
    dk.onchange=function(){ S.settings.deepTalk=!!dk.checked; save(); };
  }
  var va=document.getElementById('voiceAlways');
  if(va){
    va.checked=S.settings.voiceAlways!==false;
    va.onchange=function(){
      S.settings.voiceAlways=!!va.checked;
      save();
      if(!va.checked) stopListening();
    };
  }
  var md=document.getElementById('mailDaily');
  if(md){
    md.checked=S.settings.mailDaily!==false;
    md.onchange=function(){ S.settings.mailDaily=!!md.checked; save(); };
  }
  var chk=document.getElementById('ttsOn');
  if(chk){
    chk.checked=!!S.settings.tts;
    chk.onchange=function(){ S.settings.tts=!!chk.checked; save(); };
  }
  var pick=document.getElementById('voicePick');
  if(pick){
    refreshVoiceList();
    pick.onchange=function(){
      S.settings.voiceName=pick.value||'';
      save();
      speak('是我。以后用这个声音。');
    };
  }
  try{
    if(window.speechSynthesis && window.speechSynthesis.addEventListener){
      window.speechSynthesis.addEventListener('voiceschanged',refreshVoiceList);
    }
  }catch(e){}
  var rate=document.getElementById('voiceRate');
  if(rate){
    rate.value=S.settings.rate||1.2;
    var rv=document.getElementById('vRate');
    if(rv) rv.textContent=Number(rate.value).toFixed(2)+'x';
    rate.oninput=function(){
      S.settings.rate=Number(rate.value);
      if(rv) rv.textContent=Number(rate.value).toFixed(2)+'x';
      save();
    };
    rate.onchange=function(){ speak('是我，以后用这个声音。'); };
  }
  var test=document.getElementById('ttsTest');
  if(test){
    test.onclick=function(){ speak('在。今天想從哪一件開始？'); };
  }
}

/* ---------- 時間校正 ---------- */
function clockOffset(){ return (S.settings && S.settings.clockOffset)||0; }
function nowMs(){ return Date.now()+clockOffset(); }
function syncClock(fetchImpl){
  var f=fetchImpl||fetch, cfg=cloudCfg();
  if(!cfg.base) return Promise.reject(new Error('未設定 Supabase'));
  var t0=Date.now();
  return f(cfg.base+'/rest/v1/',{method:'HEAD',headers:sbHeaders(cfg)}).then(function(r){
    var t1=Date.now();
    var h=(r.headers && r.headers.get)?r.headers.get('date'):null;
    if(!h) throw new Error('伺服器沒有回時間');
    var server=Date.parse(h);
    if(isNaN(server)) throw new Error('時間格式看不懂');
    var off=server-Math.round((t0+t1)/2);
    S.settings.clockOffset=off;
    S.settings.clockSyncedAt=Date.now();
    save();
    return off;
  });
}

/* ---------- 提示 ---------- */
var toastTimer=null;
function hideNetlifyBadge(){
  try{
    var sel=['#netlify-badge','.netlify-badge','[data-netlify-badge]',
             'iframe[src*="netlify"]','a[href*="netlify.com"][target="_blank"]'];
    sel.forEach(function(q){
      if(!document.querySelectorAll) return;
      var el=document.querySelectorAll(q)||[];
      Array.prototype.forEach.call(el,function(x){
        if(x && x.style && x.tagName!=='BODY'){ x.style.display='none'; }
      });
    });
  }catch(e){}
}
function armDelete(btn, doDelete){
  try{
    if(btn.dataset && btn.dataset.armed==='1'){
      btn.dataset.armed='';
      doDelete();
      return;
    }
    if(btn.dataset) btn.dataset.armed='1';
    var old=btn.textContent;
    var oldColor=btn.style.color||'';
    btn.textContent='確認？';
    btn.style.color='var(--danger)';
    setTimeout(function(){
      if(btn.dataset && btn.dataset.armed==='1'){
        btn.dataset.armed='';
        btn.textContent=old;
        btn.style.color=oldColor;
      }
    }, 3000);
  }catch(e){ doDelete(); }
}
function toast(msg){
  var el=document.getElementById('toast');
  if(!el) return;
  el.textContent=String(msg||'');
  el.classList.add('on');
  if(toastTimer) clearTimeout(toastTimer);
  toastTimer=setTimeout(function(){ el.classList.remove('on'); },2600);
}
function friendlyError(e){
  var raw=String((e&&e.message)||e||'');
  if(/JSON|position \d+|Unexpected token|Expected /.test(raw)) return 'AI 回覆格式壞了，再試一次就好';

  var m=String((e&&e.message)||e||'');
  if(/Failed to fetch|NetworkError|Load failed|network|連不上/i.test(m)) return '連不上網絡。檢查 Wi-Fi，或者 Supabase 網址有沒有打錯。';
  if(/CORS/i.test(m)) return '被瀏覽器攔截（CORS）。要用代理，或者改用貼上文字。';
  if(/\b401\b|JWT|jwt|token/i.test(m)) return '登入過期，請重新登入。';
  if(/\b409\b|duplicate/i.test(m)) return '資料有衝突，再同步一次通常會好。';
  if(/HTTP 5\d\d/.test(m)) return '伺服器出錯，等一陣再試。';
  return m||'未知錯誤';
}

/* ---------- 備份 ---------- */
function buildBackup(){
  return JSON.stringify({app:'xiaojii',v:1,exportedAt:new Date().toISOString(),data:S},null,2);
}
function downloadBackup(){
  var text=buildBackup();
  try{
    var blob=new Blob([text],{type:'application/json'});
    var a=document.createElement('a');
    a.href=URL.createObjectURL(blob);
    a.download='xiaojii-'+today()+'.json';
    document.body.appendChild(a);
    a.click();
    setTimeout(function(){ URL.revokeObjectURL(a.href); if(a.remove) a.remove(); },1500);
    return true;
  }catch(e){ return false; }
}
function importBackup(text){
  var o=JSON.parse(text);
  var data=(o && o.app==='xiaojii' && o.data)?o.data:o;
  if(!data || typeof data!=='object' || !data.settings) throw new Error('不似是小嘰的備份檔');
  S=data;
  migrateIds(S);
  migrateTimers(S);
  save();
  return true;
}
function bindFinish(){
  var bk=document.getElementById('backupBtn');
  if(bk) bk.onclick=function(){
    var okk=downloadBackup();
    var st=document.getElementById('backupState');
    if(st) st.textContent=okk?'已下載。':'下載失敗（瀏覽器不支援），改用下面「複製 JSON」。';
    toast(okk?'備份已下載':'下載失敗，改用複製 JSON');
  };

  var rf=document.getElementById('restoreFile');
  var rb=document.getElementById('restoreBtn');
  if(rb && rf) rb.onclick=function(){ rf.click(); };
  if(rf) rf.onchange=function(){
    var f=rf.files && rf.files[0];
    if(!f) return;
    var reader=new FileReader();
    reader.onload=function(){
      try{
        importBackup(String(reader.result||''));
        toast('已還原');
        go('chat');
      }catch(e){ toast(friendlyError(e)); }
    };
    reader.readAsText(f);
  };
}

/* ---------- 同步衝突 ---------- */
var PROJ={
  tasks:function(r){ return [r.title,r.due,r.prio,r.done]; },
  ideas:function(r){ return [r.title,r.body]; },
  saved:function(r){ return [r.url,r.title,r.note]; },
  recs:function(r){ return [r.title,r.url,r.reason]; },
  facts:function(r){ return [r.body]; },
  pending:function(r){ return [r.status]; },
  chat:function(r){ return [r.text]; },
  timers:function(r){ return [r.title]; },
  segs:function(r){ return [r.s,r.e]; }
};
function sameProj(key,a,b){
  var f=PROJ[key];
  if(!f) return JSON.stringify(a)===JSON.stringify(b);
  return JSON.stringify(f(a))===JSON.stringify(f(b));
}
function mergeListConf(xs,ys,collect,key){
  var m={}, out=[];
  (xs||[]).forEach(function(x){ if(x&&x.id) m[x.id]=x; });
  (ys||[]).forEach(function(y){
    if(!y||!y.id) return;
    var x=m[y.id];
    if(!x){ m[y.id]=y; return; }
    var tx=x.updatedAt||x.ts||0, ty=y.updatedAt||y.ts||0;
    var win=(ty>tx)?y:x;
    if(!sameProj(key,x,y) && Math.abs(tx-ty) < 5*60*1000 && collect){
      collect.push({key:key,rowId:y.id,local:x,remote:y,winner:(ty>tx?'remote':'local'),ts:Date.now()});
    }
    m[y.id]=win;
  });
  Object.keys(m).forEach(function(k){ out.push(m[k]); });
  return out.sort(function(a,b){ return (a.ts||0)-(b.ts||0); });
}
function addConflicts(list){
  S.conflicts=S.conflicts||[];
  (list||[]).forEach(function(c){
    var dup=S.conflicts.some(function(x){ return x.rowId===c.rowId && x.key===c.key; });
    if(!dup) S.conflicts.push({id:uid(),key:c.key,rowId:c.rowId,local:c.local,remote:c.remote,winner:c.winner,ts:Date.now()});
  });
  save();
  renderConflicts();
}
function conflictLabel(c){
  var r=(c.winner==='local')?c.local:c.remote;
  return (r&&(r.title||r.body||r.text||r.url))||c.rowId;
}
function resolveConflict(id,side){
  var c=null;
  (S.conflicts||[]).forEach(function(x){ if(x.id===id) c=x; });
  if(!c) return false;
  var row=(side==='local')?c.local:c.remote;
  var arr=S[c.key]||[];
  var hit=-1;
  for(var i=0;i<arr.length;i++){ if(arr[i].id===c.rowId){ hit=i; break; } }
  var copy=JSON.parse(JSON.stringify(row));
  copy.updatedAt=Date.now();
  if(hit>=0) arr[hit]=copy; else arr.push(copy);
  S[c.key]=arr;
  S.conflicts=S.conflicts.filter(function(x){ return x.id!==id; });
  save();
  renderConflicts();
  return true;
}
function renderConflicts(){
  var card=document.getElementById('conflictCard');
  var list=document.getElementById('conflictList');
  if(!card||!list) return;
  var cs=S.conflicts||[];
  card.style.display=cs.length?'block':'none';
  list.innerHTML='';
  cs.forEach(function(c){
    var row=document.createElement('div');
    row.className='pRow';
    var tt=document.createElement('div');
    tt.className='tt';
    var a=document.createElement('div');
    a.textContent='「'+conflictLabel(c)+'」兩部機都改過';
    var b=document.createElement('div');
    b.className='pev';
    b.textContent=(c.key)+' · '+(c.winner==='local'?'目前顯示這部機的版本':'目前顯示另一部機的版本');
    tt.appendChild(a); tt.appendChild(b);
    var l=document.createElement('button');
    l.className='btn ghost small'; l.textContent='用這部';
    l.onclick=function(){ resolveConflict(c.id,'local'); };
    var r=document.createElement('button');
    r.className='btn ghost small'; r.textContent='用另一部';
    r.onclick=function(){ resolveConflict(c.id,'remote'); };
    row.appendChild(tt); row.appendChild(l); row.appendChild(r);
    list.appendChild(row);
  });
}
function bindConflicts(){ renderConflicts(); }

/* ---------- 收藏歸納 ---------- */
function decodeEntities(s){
  return String(s||'')
    .replace(/&amp;/g,'&').replace(/&lt;/g,'<').replace(/&gt;/g,'>')
    .replace(/&quot;/g,'"').replace(/&#39;/g,"'").replace(/&nbsp;/g,' ');
}
function metaContent(h,keyVal){
  var metas=String(h).match(/<meta\b[^>]*>/gi)||[];
  for(var i=0;i<metas.length;i++){
    var t=metas[i];
    var n=t.match(/(?:name|property)\s*=\s*["']([^"']+)["']/i);
    if(n && n[1].toLowerCase()===keyVal){
      var c=t.match(/content\s*=\s*["']([^"']*)["']/i);
      if(c) return c[1];
    }
  }
  return '';
}
function parseHtmlMeta(html){
  var h=String(html||'');
  var ogTitle=metaContent(h,'og:title');
  var docTitle=((h.match(/<title[^>]*>([\s\S]*?)<\/title>/i)||[])[1])||'';
  var desc=metaContent(h,'description')||metaContent(h,'og:description')||'';
  var title=ogTitle||docTitle;
  return {
    title:decodeEntities(title).replace(/\s+/g,' ').trim().slice(0,120),
    description:decodeEntities(desc).replace(/\s+/g,' ').trim().slice(0,300)
  };
}
function enrichBookmark(url,opts){
  var f=(opts&&opts.fetchImpl)||fetch;
  var cfg=cloudCfg();
  var viaProxy = !!(cfg.base && /^https?:\/\//i.test(url));
  var target = viaProxy ? (cfg.base+'/functions/v1/page?url='+encodeURIComponent(url)) : url;
  return f(target).then(function(r){
    if(!r.ok) throw new Error('HTTP '+r.status);
    return r.text();
  }).then(function(body){
    if(viaProxy){
      try{
        var j=JSON.parse(body);
        if(j && (j.title || j.description)) return {title:j.title||'', description:j.description||''};
        if(j && j.error) throw new Error('代理：'+j.error);
      }catch(e){
        if(String(e.message||'').indexOf('代理')===0) throw e;
        return parseHtmlMeta(body);
      }
    }
    return parseHtmlMeta(body);
  });
}
function fillBookmarkMeta(item,opts){
  return enrichBookmark(item.url,opts).then(function(m){
    if(m.title) item.title=m.title;
    if(m.description) item.note=m.description;
    item.updatedAt=Date.now();
    save();
    return m;
  });
}
function bindBookmarks(){}

/* ---------- AI 呼叫（共用） ---------- */
function callOfficialSearch(text,opts){
  opts=opts||{};
  var f=opts.fetchImpl||fetch;
  var ep=String(S.settings.endpoint||'https://api.deepseek.com/chat/completions');
  var base=ep.replace(/\/chat\/completions\/?$/,'').replace(/\/+$/,'');
  var url=base+'/anthropic/v1/messages';
  var hist=S.chat.filter(function(m){ return m.text && !m.deleted; }).slice(-12).map(function(m){
    return {role:(m.role==='user'?'user':'assistant'), content:String(m.text)};
  });
  var sysText=sysPrompt(text);
  if(opts.extra){
    sysText += '\n\n參考資料（只供理解，不要背出來）：\n'+String(opts.extra).slice(0,1800);
  }
  var body={
    model:S.settings.searchModel||'deepseek-flash',
    max_tokens:1200,
    thinking:{type:'disabled'},
    system:sysText,
    messages:hist,
    tools:[{type:'deepseek_web_search',name:'deepseek_web_search'}]
  };
  return f(url,{
    method:'POST',
    headers:{
      'Content-Type':'application/json',
      'x-api-key':S.settings.apiKey,
      'anthropic-version':'2023-06-01'
    },
    body:JSON.stringify(body)
  }).then(function(r){
    return r.text().then(function(t){
      var j=null;
      try{ j=JSON.parse(t); }catch(e){}
      if(!j) throw new Error('HTTP '+r.status+' '+String(t).slice(0,140));
      if(!r.ok) throw new Error((j.error&&j.error.message)||('HTTP '+r.status));
      var out='';
      (j.content||[]).forEach(function(b){
        if(b && b.type==='text' && b.text) out+=b.text;
      });
      if(!out.trim()) throw new Error('官方搜尋沒有回文字');
      return out.trim();
    });
  });
}
function hasAI(){
  return !!(S.settings.proxy || S.settings.apiKey);
}
function callLLM(messages,opts){
  opts=opts||{};
  var f=opts.fetchImpl||fetch;
  var url=S.settings.proxy || S.settings.endpoint;
  var headers={'Content-Type':'application/json'};
  if(!S.settings.proxy) headers.Authorization='Bearer '+S.settings.apiKey;
  return f(url,{
    method:'POST',
    headers:headers,
    body:JSON.stringify((function(){
      var b={
        model:S.settings.model||'deepseek-chat',
        messages:messages,
        temperature:(opts.temperature!==undefined?opts.temperature:0.7),
        max_tokens:opts.maxTokens||500
      };
      if(opts.json) b.response_format={type:'json_object'};
      return b;
    })())
  }).then(function(r){
    if(!r.ok) return r.text().then(function(t){ throw new Error('HTTP '+r.status+' '+String(t).slice(0,120)); });
    return r.json();
  }).then(function(j){
    var m=j && j.choices && j.choices[0] && j.choices[0].message;
    if(m && m.content) return String(m.content);
    if(j && j.reply) return String(j.reply);
    throw new Error('回應格式看不懂');
  });
}

/* ---------- 推薦（有根據） ---------- */
function parseReasons(text){
  var out={};
  try{
    var j=parseJsonLoose(text);
    if(!j) return out;
    (j.items||[]).forEach(function(it){
      var i=(+it.index)-1;
      if(i>=0 && it.reason) out[i]=String(it.reason).slice(0,160);
    });
  }catch(e){}
  return out;
}
function recommendFromBookmarks(opts){
  opts=opts||{};
  var pool=alive(S.saved).filter(function(s){
    var dup=S.recs.some(function(r){ return r.url===s.url; }) ||
      (S.pending||[]).some(function(p){
        return p.status==='pending' && p.kind==='add_rec' && p.payload && p.payload.url===s.url;
      });
    return !dup;
  }).slice(-3);

  if(!pool.length) return Promise.resolve({proposed:0,reason:'沒有新的收藏可以延伸'});

  return Promise.all(pool.map(function(s){
    return enrichBookmark(s.url,{fetchImpl:opts.fetchImpl})
      .then(function(m){ return {item:s,meta:m}; })
      .catch(function(){ return {item:s,meta:{title:s.title,description:s.note||''}}; });
  })).then(function(list){
    function addAll(reasons,note){
      var n=0;
      list.forEach(function(x,i){
        var reason=(reasons&&reasons[i]) || x.meta.description || '你收藏過這條，值得再深入一層';
        propose('add_rec',{
          title:x.meta.title||x.item.title||x.item.url,
          url:x.item.url,
          reason:String(reason).slice(0,160)
        },'來自收藏：'+x.item.url);
        n++;
      });
      return {proposed:n,reason:note};
    }
    if(!hasAI()) return addAll(null,'沒有連 AI，用網頁描述暫代');

    var lines=list.map(function(x,i){
      return (i+1)+'. '+(x.meta.title||x.item.title||x.item.url)+' — '+(x.meta.description||'（沒有描述）');
    }).join('\n');
    var messages=[
      {role:'system',content:'你是「小嘰」。只可以根據我提供的收藏內容講東西，不准編造任何未出現過的書名、影片、網站或連結。用普通話、短句。'},
      {role:'user',content:'我收藏了這幾樣：\n'+lines+
        '\n\n對每一項，用一句話講「他可以怎麼發展／為什麼值得再深入」，並具體講一個下一步動作。\n只輸出 JSON：{"items":[{"index":1,"reason":"..."}]}'}
    ];
    return callLLM(messages,{json:true,fetchImpl:(opts&&opts.fetchImpl)}).then(function(text){
      return addAll(parseReasons(text),'已按收藏內容生成，等你批准');
    }).catch(function(){
      return addAll(null,'AI 連不上，改用網頁描述');
    });
  });
}

/* ---------- 流程圖 AI 歸納 ---------- */
function summarizeFlowAI(opts){
  opts=opts||{};
  var f=activeFlow();
  if(!f.nodes.length) return Promise.resolve('這張圖還是空的。');
  var nodes=f.nodes.map(function(n,i){ return (i+1)+'. '+n.text; }).join('\n');
  var edges=f.edges.map(function(e){
    var a=nodeById(f,e.from), b=nodeById(f,e.to);
    return (a&&b)?(a.text+' → '+b.text):'';
  }).filter(Boolean).join('\n');
  var messages=[
    {role:'system',content:'你是「小嘰」。只可以根據我提供的節點同名講話，不准加入圖入面沒有的內容。用普通話、短句。'},
    {role:'user',content:'節點：\n'+nodes+'\n\n連線：\n'+(edges||'（沒有連線）')+
      '\n\n用 3-5 句整理這張圖想講什麼，最後指出一個缺口或者下一步。'}
  ];
  return callLLM(messages,opts).then(function(text){
    f.summary=String(text||'').trim();
    f.updatedAt=Date.now();
    save(); renderFlow();
    return f.summary;
  });
}

/* ---------- 流程圖 ↔ 日程 ---------- */
function nodeToTask(){
  var f=activeFlow();
  if(!flowSel){ toast('先選一個節點'); return false; }
  var n=nodeById(f,flowSel);
  if(!n){ toast('找不到節點'); return false; }
  propose('add_task',{
    title:n.text, due:'', prio:'重',
    flowId:f.id, nodeId:n.id
  },'來自流程圖「'+(f.title||'未命名')+'」的節點');
  toast('已加入待批准');
  return true;
}
function openFlow(id){
  if(!id) return;
  S.flowId=id;
  save();
  go('flow');
}
function taskedNodes(flowId){
  var out={};
  alive(S.tasks).forEach(function(t){
    if(t.flowId===flowId && t.nodeId) out[t.nodeId]=true;
  });
  return out;
}

/* ---------- 主動提點 ---------- */
function nudgeCandidates(now){
  var open=alive(S.tasks).filter(function(x){ return !x.done; });
  var today=ymd(new Date(now));

  var overdue=open.filter(function(x){ var d=daysTo(x.due); return d!==null && d<0; });
  if(overdue.length){
    return {
      key:'overdue',
      text:'有 '+overdue.length+' 件过期了。\n「'+overdue[0].title+'」已经过了 '+Math.abs(daysTo(overdue[0].due))+' 天。\n要我帮你重新排期吗？'
    };
  }

  var todayDue=open.filter(function(x){ return x.due===today; });
  if(todayDue.length){
    return {key:'today',text:'今天到期：\n「'+todayDue[0].title+'」。\n开始了吗？'};
  }

  var soon=open.filter(function(x){ var d=daysTo(x.due); return d!==null && d>=0 && d<=2; });
  if(soon.length){
    var d0=daysTo(soon[0].due);
    return {
      key:'soon',
      text:'「'+soon[0].title+'」'+(d0===0?'今天':('还有 '+d0+' 天'))+'到期。\n不急，但别等到最后一晚。'
    };
  }

  var last=S.chat.length ? (S.chat[S.chat.length-1].ts||0) : 0;
  if(open.length && last && (now-last) > 3*86400000){
    return {key:'idle',text:'你好几天没来了。\n我没催你，不过「'+open[0].title+'」还在。'};
  }
  return null;
}
function computeNudge(now){
  now=now||nowMs();
  if(S.settings.deepTalk!==false) return null;
  if(openSeg()) return null;
  if(S.settings.nudge===false) return null;
  if(S.settings.nightMode!==false){
    var h=new Date(now).getHours();
    if(h>=23 || h<7) return null;
  }
  var c=nudgeCandidates(now);
  if(!c) return null;
  var last=S.settings.lastNudge;
  if(last && last.key===c.key && (now-last.ts) < 24*3600*1000) return null;
  S.settings.lastNudge={key:c.key,ts:now};
  save();
  return c;
}
function maybeNudge(){
  var c=computeNudge();
  if(c){ addAi(c.text); return c.text; }
  return null;
}

/* ---------- Gmail ---------- */
function gmailHeaders(cfg){
  var h={'Content-Type':'application/json',apikey:cfg.key};
  if(cfg.token) h.Authorization='Bearer '+cfg.token;
  else if(String(cfg.key||'').indexOf('eyJ')===0) h.Authorization='Bearer '+cfg.key;
  return h;
}
function saveGmailToken(refreshToken,opts){
  var f=(opts&&opts.fetchImpl)||fetch, cfg=cloudCfg();
  if(!cfg.base) return Promise.reject(new Error('未設定 Supabase'));
  if(!cfg.token) return Promise.reject(new Error('未登入'));
  var t=String(refreshToken||'').trim();
  if(t.length<20) return Promise.reject(new Error('refresh token 太短'));
  return f(cfg.base+'/functions/v1/gmail-token',{
    method:'POST', headers:gmailHeaders(cfg),
    body:JSON.stringify({refresh_token:t})
  }).then(function(r){
    if(!r.ok) return r.text().then(function(x){ throw new Error('HTTP '+r.status+' '+String(x).slice(0,120)); });
    return r.json();
  });
}
function syncGmail(opts){
  opts=opts||{};
  var f=opts.fetchImpl||fetch, cfg=cloudCfg();
  if(!cfg.base) return Promise.reject(new Error('未設定 Supabase'));
  if(!cfg.token) return Promise.reject(new Error('未登入'));
  return f(cfg.base+'/functions/v1/gmail-sync',{
    method:'POST', headers:gmailHeaders(cfg),
    body:JSON.stringify({limit:opts.limit||15})
  }).then(function(r){
    if(!r.ok) return r.text().then(function(x){ throw new Error('HTTP '+r.status+' '+String(x).slice(0,120)); });
    return r.json();
  }).then(function(j){
    return Array.isArray(j)?j:(j.messages||[]);
  });
}
function ingestGmail(list){
  var mails=(list||[]).map(function(m){
    return {
      subject:m.subject||'',
      body:String(m.body||m.snippet||''),
      from:m.from||'',
      ts:m.ts||m.internalDate||Date.now()
    };
  });
  return ingestEmails(mails);
}
function classifyEmails(mails,opts){
  if(!hasAI() || !mails || !mails.length) return Promise.resolve([]);
  var lines=mails.slice(0,20).map(function(m,i){
    return (i+1)+'. '+(m.subject||'（無主題）')+' — '+String(m.body||m.snippet||'').replace(/\s+/g,' ').slice(0,120);
  }).join('\n');
  var messages=[
    {role:'system',content:'你是郵件分類器。把每封郵件分成四類：\nnotice＝通知／行政／要交要做的事；\ninvite＝邀請／活動／可以選擇報名；\npromo＝宣傳／廣告／電子報；\nother＝其他。\n再判斷這封是否值得當事人花時間（worth）。用繁體中文。'},
    {role:'user',content:'郵件：\n'+lines+'\n\n只輸出 JSON：{"items":[{"i":1,"cat":"notice","worth":true,"due":"YYYY-MM-DD 或空","title":"10 字內標題","why":"一句理由"}]}'}
  ];
  return callLLM(messages,{json:true,fetchImpl:(opts&&opts.fetchImpl)}).then(function(text){
    var j=parseJsonLoose(text);
    if(!j) return [];
    return (j.items||[]).filter(function(x){ return x && x.i; });
  }).catch(function(){ return []; });
}
function applyMailPlan(items,mails){
  var counts={notice:0,invite:0,promo:0,other:0}, proposed=0, good=[];
  (items||[]).forEach(function(it){
    var m=mails[(+it.i)-1];
    if(!m) return;
    var cat=it.cat||'other';
    if(counts[cat]===undefined) cat='other';
    counts[cat]++;
    if(cat==='promo') return;
    var worth=(it.worth!==false);
    if(!worth) return;
    var isInvite=(cat==='invite');
    var title=(isInvite?'報名：':'')+String(it.title||m.subject||'郵件事項').slice(0,40);
    var due=/^\d{4}-\d{2}-\d{2}$/.test(String(it.due||''))?it.due:'';
    propose('add_task',{title:title,due:due,prio:isInvite?'緩':'重'},
      (m.from?m.from+' · ':'')+(m.subject||''));
    proposed++;
    if(isInvite) good.push(title.replace(/^報名：/,''));
  });
  renderPending();
  return {counts:counts,proposed:proposed,good:good};
}
function digestMail(list,plan){
  var c=plan.counts||{};
  var parts=['今天看了 '+list.length+' 封郵件'];
  var bits=[];
  if(c.notice) bits.push(c.notice+' 通知');
  if(c.invite) bits.push(c.invite+' 邀請');
  if(c.promo) bits.push(c.promo+' 宣傳');
  if(bits.length) parts.push(bits.join('、'));
  if(plan.good && plan.good.length) parts.push('值得報的：'+plan.good.slice(0,3).join('、'));
  if(plan.proposed) parts.push(plan.proposed+' 項已放入待批准');
  return parts.join('\n');
}
function readMailNow(opts){
  opts=opts||{};
  return syncGmail({limit:opts.limit||20}).then(function(list){
    if(!list.length) return {list:list,plan:{counts:{},proposed:0,good:[]}};
    return classifyEmails(list).then(function(items){
      var plan=applyMailPlan(items,list);
      return {list:list,plan:plan,items:items};
    });
  });
}
function maybeAutoMail(){
  if(S.settings.mailDaily===false) return;
  if(!S.settings.token) return;
  var last=S.settings.lastMailSync||0;
  if(Date.now()-last < 20*3600*1000) return;
  S.settings.lastMailSync=Date.now();
  save();
  readMailNow({limit:20}).then(function(r){
    if(!r.list.length) return;
    addAi(digestMail(r.list,r.plan));
  }).catch(function(){});
}
function bindGmail(){
  var save=document.getElementById('gmailSave');
  if(!save) return;
  var st=document.getElementById('gmailState');
  save.onclick=function(){
    var el=document.getElementById('gmailToken');
    if(st) st.textContent='儲存中…';
    saveGmailToken(el?el.value:'').then(function(){
      if(st) st.textContent='已儲存在伺服器，之後不需要再貼。';
      if(el) el.value='';
      toast('已儲存 Gmail 授權');
    }).catch(function(e){ if(st) st.textContent=friendlyError(e); });
  };
  var sync=document.getElementById('gmailSync');
  if(sync) sync.onclick=function(){
    if(st) st.textContent='抓取中…';
    readMailNow({limit:20}).then(function(r){
      S.settings.lastMailSync=Date.now(); save();
      var c=r.plan.counts||{};
      if(st) st.textContent='讀了 '+r.list.length+' 封｜通知 '+(c.notice||0)+'、邀請 '+(c.invite||0)+'、宣傳 '+(c.promo||0)+'｜新增 '+r.plan.proposed+' 項待批准';
      if(r.list.length) addAi(digestMail(r.list,r.plan));
      renderPending(); renderTasks();
    }).catch(function(e){ if(st) st.textContent=friendlyError(e); });
  };
}

/* ---------- 全域搜尋 ---------- */
function searchAll(q){
  q=String(q||'').trim().toLowerCase();
  if(!q) return [];
  function hit(s){ return String(s||'').toLowerCase().indexOf(q)>=0; }
  var out=[];
  alive(S.tasks).forEach(function(t){
    if(hit(t.title)) out.push({type:'日程',title:t.title,sub:(t.due||'無日期')+(t.done?' · 已完成':''),view:'tasks'});
  });
  alive(S.ideas).forEach(function(i){
    if(hit(i.title)||hit(i.body)) out.push({type:'想法',title:i.title||'（無題）',sub:String(i.body||'').slice(0,40),view:'ideas'});
  });
  alive(S.saved).forEach(function(s){
    if(hit(s.title)||hit(s.url)||hit(s.note)) out.push({type:'收藏',title:s.title||s.url,sub:s.note||'',view:'saved'});
  });
  alive(S.recs).forEach(function(r){
    if(hit(r.title)||hit(r.reason)) out.push({type:'推薦',title:r.title,sub:r.reason||'',view:'recs'});
  });
  (S.chat||[]).forEach(function(m){
    if(hit(m.text)) out.push({type:'對話',title:String(m.text||'').slice(0,50),sub:(m.role==='user'?'你':'小嘰'),view:'chat'});
  });
  return out.slice(0,40);
}
function renderSearch(q){
  var box=document.getElementById('searchResults');
  if(!box) return [];
  var list=searchAll(q);
  box.innerHTML='';
  if(!q.trim()) return list;
  if(!list.length){
    box.innerHTML='<div class="empty">找不到</div>';
    return list;
  }
  list.forEach(function(r){
    var row=document.createElement('div');
    row.className='pRow';
    row.style.cursor='pointer';
    var tt=document.createElement('div');
    tt.className='tt';
    var a=document.createElement('div');
    a.textContent='['+r.type+'] '+r.title;
    var b=document.createElement('div');
    b.className='pev';
    b.textContent=r.sub||'';
    tt.appendChild(a); tt.appendChild(b);
    row.appendChild(tt);
    row.onclick=function(){
      var mask=document.getElementById('search');
      if(mask) mask.style.display='none';
      go(r.view);
    };
    box.appendChild(row);
  });
  return list;
}
function bindWebSearch(){
  var btn=document.getElementById('webSearch');
  if(!btn) return;
  var out=document.getElementById('webResults');
  btn.onclick=function(){
    var q=document.getElementById('webQ').value.trim();
    if(!q) return;
    btn.textContent='搜尋中…';
    if(out) out.textContent='';
    searchWeb(q).then(function(list){
      btn.textContent='搜尋';
      if(!out) return;
      out.innerHTML='';
      if(!list.length){ out.textContent='找不到。試下換個講法。'; return; }
      list.slice(0,8).forEach(function(r){
        var row=document.createElement('div');
        row.className='pRow';
        var tt=document.createElement('div');
        tt.className='tt';
        var a=document.createElement('a');
        a.href=r.url; a.target='_blank'; a.rel='noopener';
        a.textContent=r.title||r.url;
        tt.appendChild(a);
        var add=document.createElement('button');
        add.className='btn ghost small';
        add.textContent='加入推薦';
        add.onclick=function(){
          addRecommendation({title:r.title,url:r.url,reason:'搜尋「'+q+'」找到'},'search').catch(function(){});
          toast('已加入推薦');
        };
        row.appendChild(tt); row.appendChild(add);
        out.appendChild(row);
      });
    }).catch(function(e){
      btn.textContent='搜尋';
      if(out) out.textContent=friendlyError(e);
    });
  };
}
function bindSearch(){
  var btn=document.getElementById('searchBtn');
  var mask=document.getElementById('search');
  var input=document.getElementById('searchInput');
  function open(){
    if(!mask) return;
    mask.style.display='flex';
    if(input){ input.value=''; input.focus(); }
    renderSearch('');
  }
  function close(){ if(mask) mask.style.display='none'; }
  if(btn) btn.onclick=open;
  var c=document.getElementById('searchClose');
  if(c) c.onclick=close;
  if(input) input.oninput=function(){ renderSearch(input.value); };
  if(document.addEventListener) document.addEventListener('keydown',function(e){
    if((e.ctrlKey||e.metaKey) && (e.key==='k'||e.key==='K')){ e.preventDefault(); open(); }
    if(e.key==='Escape') close();
  });
}

/* ---------- 同步狀態 ---------- */
function isDirty(){ return (S.settings.localRev||0) > (S.settings.lastSyncRev||0); }
function updateSyncBadge(){
  var el=document.getElementById('syncBadge');
  if(!el) return;
  el.style.display=(isDirty() && !!S.settings.token)?'block':'none';
}
function autoSync(){
  if(!S.settings.token) return Promise.resolve(null);
  if(!cloudCfg().base) return Promise.resolve(null);
  if(!isDirty()) return Promise.resolve(null);
  return syncNow().catch(function(){ return null; });
}

/* ---------- 個人檔案 ---------- */
function profileStats(){
  var ts=alive(S.tasks);
  var done=ts.filter(function(t){ return t.done; });
  var open=ts.filter(function(t){ return !t.done; });
  var withDue=ts.filter(function(t){ return !!t.due; });
  var doneWithDue=done.filter(function(t){ return !!t.due; });
  var overdue=open.filter(function(t){ var d=daysTo(t.due); return d!==null && d<0; });
  var segs=(S.segs||[]).filter(function(s){ return s.e!==null; });
  var totalMs=0;
  segs.forEach(function(s){ totalMs += (s.e-s.s); });
  var avgMs=segs.length ? totalMs/segs.length : 0;
  var leads=ts.filter(function(t){ return t.due && t.ts; }).map(function(t){
    return new Date(t.due+'T23:59:59').getTime()-t.ts;
  }).filter(function(x){ return x>0; }).sort(function(a,b){ return a-b; });
  var medianLead=leads.length ? leads[Math.floor(leads.length/2)] : null;
  var night=segs.filter(function(s){ var h=new Date(s.s).getHours(); return h<5; }).length;
  var stamps=[];
  ts.forEach(function(t){ if(t.ts) stamps.push(t.ts); });
  (S.chat||[]).forEach(function(m){ if(m.ts) stamps.push(m.ts); });
  alive(S.diary).forEach(function(e){ if(e.ts) stamps.push(e.ts); });
  var spanDays=0;
  if(stamps.length>1){
    var mn=Math.min.apply(null,stamps), mx=Math.max.apply(null,stamps);
    spanDays=Math.round((mx-mn)/86400000);
  }
  var moodle=ts.filter(function(t){ return t.source==='moodle' && !!t.due; });
  var moodleDone=moodle.filter(function(t){ return t.done; }).length;
  return {
    total:ts.length, done:done.length, open:open.length,
    withDue:withDue.length, doneWithDue:doneWithDue.length, overdue:overdue.length,
    segs:segs.length, totalMs:totalMs, avgMs:avgMs, medianLead:medianLead, night:night,
    ideas:alive(S.ideas).length, saved:alive(S.saved).length, chat:(S.chat||[]).length,
    moodleDue:moodle.length, moodleDone:moodleDone, spanDays:spanDays
  };
}
function profileDims(st){
  st=st||profileStats();
  var out={};
  if(st.withDue>=3){
    out['行動力']={
      value:Math.round(st.doneWithDue/st.withDue*100),
      basis:'有截止日 '+st.withDue+' 件，完成 '+st.doneWithDue+' 件',
      samples:st.withDue
    };
  }
  if(st.segs>=3){
    var avgMin=st.avgMs/60000;
    out['專注力']={
      value:Math.max(0,Math.min(100,Math.round(avgMin/45*100))),
      basis:'平均每次計時 '+Math.round(avgMin)+' 分鐘（'+st.segs+' 次）',
      samples:st.segs
    };
  }
  if(st.ideas+st.saved>=3){
    out['創意']={
      value:Math.min(100,st.ideas*8+st.saved*4),
      basis:'記低 '+st.ideas+' 個想法、'+st.saved+' 個收藏',
      samples:st.ideas+st.saved
    };
  }
  if(st.moodleDue>=3){
    out['學業執行']={
      value:Math.round(st.moodleDone/st.moodleDue*100),
      basis:'Moodle 匯入 '+st.moodleDue+' 件，完成 '+st.moodleDone+' 件',
      samples:st.moodleDue
    };
  }
  if(st.segs>=3){
    var nightRatio=st.night/st.segs;
    out['健康作息']={
      value:Math.max(0,Math.round(100-nightRatio*120)),
      basis:st.night+' / '+st.segs+' 次計時在凌晨零至五點',
      samples:st.segs
    };
  }
  return out;
}
function profileTraits(st){
  st=st||profileStats();
  var out=[];

  var dismissed=S.settings.dismissedTraits||[];
  function add(kind,key,text,evidence){
    if(dismissed.indexOf(key)>=0) return;
    out.push({kind:kind,key:key,text:text,evidence:evidence});
  }
  if(st.withDue>=10 && st.doneWithDue/st.withDue>=0.75){
    add('good','finisher','會收尾','有截止日的任務 '+st.withDue+' 件，完成 '+st.doneWithDue+' 件');
  }
  if(st.withDue>=10 && st.overdue/st.withDue>0.25){
    add('bad','late','有時會壓線','現時有 '+st.overdue+' 件已過期（共 '+st.withDue+' 件有日期）');
  }
  if(st.segs>=10 && st.avgMs>=25*60000){
    add('good','deep','坐得低','平均每次計時 '+Math.round(st.avgMs/60000)+' 分鐘');
  }
  if(st.segs>=10 && st.avgMs<10*60000){
    add('good','short','喜歡短時段','平均每次計時 '+Math.max(1,Math.round(st.avgMs/60000))+' 分鐘，屬碎片式節奏');
  }
  if(st.medianLead!==null && st.withDue>=10 && st.medianLead<2*86400000){
    add('good','lastminute','最後階段衝刺','由建立到截止的中位數 '+(Math.round(st.medianLead/864000)/10)+' 日，短時間內完成');
  }
  return out;
}
function dismissTrait(key){
  S.settings.dismissedTraits=S.settings.dismissedTraits||[];
  if(S.settings.dismissedTraits.indexOf(key)<0) S.settings.dismissedTraits.push(key);
  save();
  renderProfile();
}
function profileSnapshot(){
  var st=profileStats();
  var dg=diarySorted().slice(-5).map(function(e){ return (e.date||'')+' '+(e.title||''); }).join('；');
  var fa=alive(S.facts).slice(-8).map(function(f){ return (typeof f==='string')?f:(f.body||''); }).join('；');
  var talk=(S.chat||[]).filter(function(m){ return m.role==='user' && !m.deleted; }).slice(-18)
    .map(function(m){ return '- '+String(m.text||'').replace(/\s+/g,' ').slice(0,50); }).join('\n');
  return [
    '資料橫跨 '+st.spanDays+' 日',
    '任務：共 '+st.total+' 件，完成 '+st.done+'，過期 '+st.overdue+'，有截止日 '+st.withDue,
    '計時：'+st.segs+' 段，平均 '+Math.round(st.avgMs/60000)+' 分鐘，凌晨時段 '+st.night+' 段',
    '想法 '+st.ideas+'，收藏 '+st.saved+'，日記 '+alive(S.diary).length+' 篇',
    '最近日記：'+(dg||'（無）'),
    '記得的事：'+(fa||'（無）'),
    '最近對話（他自己說的）：\n'+(talk||'（無）')
  ].join('\n');
}
function aiAnalyzeProfile(opts){
  if(!hasAI()) return Promise.reject(new Error('未設定 AI'));
  var messages=[
    {role:'system',content:'你是分析助手。只可以根據我提供的數據下判斷，不可以編造，也不可以講客套話。可以从对话内容推断说话方式、习惯、拖延模式、情绪状态，但不可以过度解读或贴标签。用繁體中文。'},
    {role:'user',content:'數據：\n'+profileSnapshot()+
      '\n\n輸出 JSON：\n'+
      '{"dims":{"行動力":{"value":0,"basis":"一句依據"},"專注力":{"value":0,"basis":""},"創意":{"value":0,"basis":""},"學業執行":{"value":0,"basis":""},"健康作息":{"value":0,"basis":""}},'+
      '"traits":[{"kind":"good","key":"finisher","text":"四個字內","evidence":"引用上面的數據"}]}\n\n'+
      '規則：'+
      '① 分數必須結合對話內容與行為數據。如果兩者矛盾，以對話為準（例如講很多但完成很少，行動力就低）。'+
      '①b 只輸出一個 JSON 物件，不要任何解釋文字。'+'② 用几条轴由你决定：3 至 6 条都可以。可以沿用行动力、专注力、创意、学业执行、健康作息，也可以换成更贴合这个人的轴（例如 表达、人际、自我认识、情绪管理）。不够证据的轴就不要加。'+
      '③ 維度名 2-5 個字。'+
      '④ 沒有任何對話也沒有數據支持的維度，不要輸出，留空比亂給分好。'+'⑤ traits 最多 4 條，每條必須引用具體數據或對話。'+
      '⑥ 不需要等累积很多，只要现有对话或数据已经清楚显示一个模式，就可以写。证据可以来自任务数据，也可以来自对话内容，两者同等重要。'+'⑥b 但一定要有具体依据：说得出是哪几句、哪几件事。只有一次、而且看不出重复的，不要写。'+'⑦ 要深度、要批判：唔止描述現象，要講出「呢個模式點嚟、帶嚟咩代價、代價幾大」。不要討好、不要湊數。'+'⑦b evidence 寫 40-100 字：場景 + 重複證據 + 代價或好處 + 一句可行調整。'+
      '⑦ 用「行為模式 + 影響」寫，可以中性：例如「習慣留到最後一晚才動手，效率高但風險大」。'+
      '⑧ 只是風格或偏好、沒有實際影響的，不要當成缺點。'+'⑨ 不要写「有时会…」这种一次性观察。要写成模式。'}
  ];
  function attempt(retry){
    var msgs=retry ? messages.concat([
      {role:'user',content:'上一次的回覆格式不能用。請只輸出一個 JSON 物件，不要任何解釋、不要 markdown、不要程式碼區塊。'}
    ]) : messages;
    return callLLM(msgs,{
      temperature:(retry?0.2:((opts&&opts.temperature!==undefined)?opts.temperature:0.7)),
      maxTokens:(opts&&opts.maxTokens)||600,
      fetchImpl:(opts&&opts.fetchImpl),
      json:true
    }).then(function(text){
      var j=parseJsonLoose(text);
      if(!j){ if(!retry) return attempt(true); throw new Error('AI 回覆格式壞了，稍後再試'); }
      return j;
    });
  }
  return attempt(false).then(function(j){
    var dims={};
    var src=j.dims||{};
    Object.keys(src).slice(0,6).forEach(function(k){
      var raw=src[k];
      if(!raw || typeof raw.value!=='number') return;
      var name=String(k||'').trim().slice(0,6);
      if(!name) return;
      dims[name]={
        value:Math.max(0,Math.min(100,Math.round(raw.value))),
        basis:String(raw.basis||'').slice(0,60)
      };
    });
    if(!Object.keys(dims).length && !(j.traits||[]).length){ S.profile={v:PROFILE_VERSION,dims:{},traits:[],updatedAt:Date.now()}; save(); return S.profile; }
    var traits=(j.traits||[]).slice(0,4).map(function(t,i){
      return {
        kind:(t.kind==='bad'?'bad':'good'),
        key:String(t.key||('ai'+i)).slice(0,20),
        text:String(t.text||'').slice(0,20),
        evidence:String(t.evidence||'').slice(0,140)
      };
    }).filter(function(t){ return t.text; });
    S.profile={v:PROFILE_VERSION,dims:dims,traits:traits,updatedAt:Date.now()};
    save();
    return S.profile;
  });
}
var PROFILE_VERSION=2;
var profileBusy=false;
function autoConsolidate(){
  if(!hasAI()) return;
  var cnt=aliveFacts().length;
  if(cnt < FACT_CAP-1) return;
  var last=S.settings.lastConsolidate||0;
  if(Date.now()-last < 7*86400000) return;
  S.settings.lastConsolidate=Date.now();
  save();
  consolidateFacts().catch(function(){});
}
function profileReady(){
  var userMsgs=(S.chat||[]).filter(function(m){ return m.role==='user' && !m.deleted; }).length;
  var tasks=alive(S.tasks).length;
  var diary=alive(S.diary).length;
  var segs=(S.segs||[]).filter(function(x){ return x.e!==null; }).length;
  return (userMsgs>=3 || tasks>=1 || diary>=1 || segs>=1);
}
function autoProfile(){
  if(profileBusy || !hasAI()) return;
  if(!profileReady()) return;
  var age=S.profile ? (Date.now()-(S.profile.updatedAt||0)) : 1e12;
  if(age < 12*3600*1000) return;
  profileBusy=true;
  aiAnalyzeProfile().then(function(){ profileBusy=false; renderProfile(); })
    .catch(function(e){
      profileBusy=false;
      S.profile={dims:{},traits:[],updatedAt:Date.now(),error:String((e&&e.message)||'')};
      save();
    });
}
function renderProfile(){
  var st=profileStats();
  var fresh=S.profile && S.profile.v===PROFILE_VERSION && S.profile.dims && S.profile.traits && (Date.now()-(S.profile.updatedAt||0) < 24*3600*1000);
  var dims=fresh ? S.profile.dims : profileDims(st);
  var traits=fresh ? S.profile.traits : profileTraits(st);
  drawRadar(ensureAxes(dims));
  var note=document.getElementById('radarNote');
  if(note){
    if(fresh){
      var cnt=(S.chat||[]).filter(function(m){ return m.role==='user' && !m.deleted; }).length;
      var when=new Date(S.profile.updatedAt);
      note.textContent='AI 分析 · ' + cnt + ' 則對話 · ' + (when.getMonth()+1) + '/' + when.getDate() + ' ' +
        ('0'+when.getHours()).slice(-2) + ':' + ('0'+when.getMinutes()).slice(-2);
    }else{
      note.textContent='目前是規則估算（接上 DeepSeek 後改為對話分析）';
    }
  }

  var dl=document.getElementById('dimList');
  if(dl){
    dl.innerHTML='';
    (Object.keys(dims).length ? Object.keys(dims) : DIMS).forEach(function(k){
      var row=document.createElement('div');
      row.className='kv';
      var a=document.createElement('span'); a.textContent=k;
      var b=document.createElement('span');
      b.textContent=dims[k] ? (dims[k].value+' · '+dims[k].basis) : '未夠數據';
      if(!dims[k]) b.style.color='#4a5468';
      row.appendChild(a); row.appendChild(b);
      dl.appendChild(row);
    });
  }

  var tl=document.getElementById('traitList');
  if(tl){
    tl.innerHTML='';
    if(!traits.length) tl.innerHTML='<div class="empty">做完幾件事再嚟看</div>';
    traits.forEach(function(t){
      var row=document.createElement('div');
      row.className='kv';
      var a=document.createElement('span');
      a.textContent=(t.kind==='good'?'優點 · ':'缺點 · ')+t.text;
      a.style.color=(t.kind==='good')?'var(--ok)':'var(--danger)';
      row.appendChild(a);
      tl.appendChild(row);
    });
    var deep=document.getElementById('traitDeep');
    if(deep){
      deep.innerHTML='';
      traits.forEach(function(t){
        var block=document.createElement('div');
        block.style.marginBottom='14px';
        var h=document.createElement('div');
        h.style.fontWeight='600';
        h.style.fontSize='13.5px';
        h.style.marginBottom='4px';
        h.style.color=(t.kind==='good')?'var(--ok)':'var(--danger)';
        h.textContent=(t.kind==='good'?'優點 · ':'缺點 · ')+t.text;
        var b=document.createElement('div');
        b.style.fontSize='13px';
        b.style.color='var(--ink2)';
        b.style.lineHeight='1.6';
        b.textContent=t.evidence||'（沒有詳細說明）';
        block.appendChild(h); block.appendChild(b);
        deep.appendChild(block);
      });
    }
  }
  autoConsolidate();
  autoProfile();
}

/* ---------- 日記 ---------- */
function diarySorted(){
  return alive(S.diary).slice().sort(function(a,b){
    var x=(a.date||'')+'', y=(b.date||'')+'';
    if(x===y) return (a.ts||0)-(b.ts||0);
    return x<y?-1:1;
  });
}
function readImage(file){
  return new Promise(function(resolve){
    try{
      var fr=new FileReader();
      fr.onload=function(){
        var img=new Image();
        img.onload=function(){
          try{
            var max=760, w=img.width||1, h=img.height||1;
            var scale=Math.min(1,max/Math.max(w,h));
            var c=document.createElement('canvas');
            c.width=Math.max(1,Math.round(w*scale));
            c.height=Math.max(1,Math.round(h*scale));
            c.getContext('2d').drawImage(img,0,0,c.width,c.height);
            resolve(c.toDataURL('image/jpeg',0.55));
          }catch(e){ resolve(String(fr.result||'')); }
        };
        img.onerror=function(){ resolve(''); };
        img.src=String(fr.result||'');
      };
      fr.onerror=function(){ resolve(''); };
      fr.readAsDataURL(file);
    }catch(e){ resolve(''); }
  });
}
function dataUrlToBytes(dataUrl){
  var m=String(dataUrl||'').match(/^data:([^;]+);base64,([\s\S]*)$/);
  if(!m) return null;
  try{
    var bin=atob(m[2]);
    var arr=new Uint8Array(bin.length);
    for(var i=0;i<bin.length;i++) arr[i]=bin.charCodeAt(i);
    return {type:m[1],bytes:arr};
  }catch(e){ return null; }
}

function uploadMedia(dataUrl,folder,entryId,idx,opts){
  opts=opts||{};
  var f=opts.fetchImpl||fetch;
  var cfg=cloudCfg();
  if(!cfg.base || !cfg.token) return Promise.resolve(dataUrl);
  var parsed=dataUrlToBytes(dataUrl);
  if(!parsed) return Promise.resolve(dataUrl);
  var path=cfg.uid+'/'+folder+'/'+entryId+'/'+idx+'.jpg';
  return f(cfg.base+'/storage/v1/object/media/'+path,{
    method:'POST',
    headers:{
      apikey:cfg.key,
      Authorization:'Bearer '+cfg.token,
      'Content-Type':'image/jpeg',
      'x-upsert':'true'
    },
    body:parsed.bytes
  }).then(function(r){
    if(!r.ok) throw new Error('upload '+r.status);
    return 'sb:'+path;
  }).catch(function(){ return dataUrl; });
}
function uploadDiaryImage(dataUrl,entryId,idx,opts){
  return uploadMedia(dataUrl,'diary',entryId,idx,opts);
}

var signedCache={};
function resolveRef(ref,opts){
  var r=String(ref||'');
  if(r.indexOf('sb:')!==0) return Promise.resolve(r);
  var path=r.slice(3);
  var c=signedCache[path];
  if(c && c.exp>Date.now()) return Promise.resolve(c.url);
  var f=(opts&&opts.fetchImpl)||fetch;
  var cfg=cloudCfg();
  if(!cfg.base) return Promise.resolve('');
  return f(cfg.base+'/storage/v1/object/sign/media/'+path,{
    method:'POST',
    headers:{apikey:cfg.key,Authorization:'Bearer '+cfg.token,'Content-Type':'application/json'},
    body:JSON.stringify({expiresIn:3600})
  }).then(function(res){
    if(!res.ok) throw new Error('sign '+res.status);
    return res.json();
  }).then(function(j){
    var sg=j.signedURL||j.signedUrl||'';
    if(!sg) throw new Error('no signed url');
    var url=sg.indexOf('http')===0 ? sg : (cfg.base+'/storage/v1'+(sg.charAt(0)==='/'?'':'/')+sg);
    signedCache[path]={url:url,exp:Date.now()+50*60*1000};
    return url;
  }).catch(function(){ return ''; });
}
function setImg(el,ref){
  var r=String(ref||'');
  if(r.indexOf('sb:')!==0){ el.src=r; return; }
  resolveRef(r).then(function(url){
    if(url){ el.src=url; el.dataset.full=url; }
  });
}
function addDiary(entry){
  var e=entry||{};
  var item={
    id:e.id||uid(),
    date:e.date||today(),
    title:String(e.title||'').slice(0,120),
    body:String(e.body||''),
    images:(e.images||[]).slice(0,3),
    tags:e.tags||[],
    ts:Date.now(), updatedAt:Date.now()
  };
  S.diary.push(item);
  save();
  return item;
}
function renderDiary(){
  var box=document.getElementById('diaryList');
  if(!box) return;
  box.innerHTML='';
  var list=diarySorted().slice().reverse();
  if(!list.length){ box.innerHTML='<div class="card"><div class="empty">還沒有日記。隨手寫幾句都可以。</div></div>'; return; }
  list.forEach(function(e){
    var d=document.createElement('div');
    d.className='card';
    var head=document.createElement('div');
    head.style.display='flex';
    head.style.justifyContent='space-between';
    head.style.alignItems='baseline';
    var t=document.createElement('b');
    t.textContent=e.title||'（無題）';
    var dt=document.createElement('span');
    dt.className='meta';
    dt.textContent=e.date||'';
    head.appendChild(t); head.appendChild(dt);
    d.appendChild(head);
    if(e.body){
      var b=document.createElement('div');
      b.style.marginTop='6px';
      b.style.whiteSpace='pre-wrap';
      b.textContent=e.body;
      d.appendChild(b);
    }
    if(e.images && e.images.length){
      var row=document.createElement('div');
      row.className='row';
      row.style.marginTop='8px';
      e.images.forEach(function(src){
        var im=document.createElement('img');
        setImg(im,src);
        im.style.width='86px';
        im.style.height='86px';
        im.style.objectFit='cover';
        im.style.borderRadius='8px';
        row.appendChild(im);
      });
      d.appendChild(row);
    }
    var tools=document.createElement('div');
    tools.className='row';
    tools.style.marginTop='8px';
    var del=document.createElement('button');
    del.className='btn ghost small';
    del.textContent='刪除';
    del.onclick=function(){
      armDelete(del,function(){ e.deleted=true; e.updatedAt=Date.now(); save(); renderDiary(); });
    };
    tools.appendChild(del);
    d.appendChild(tools);
    box.appendChild(d);
  });
}
function localPortfolio(){
  var list=diarySorted();
  if(!list.length) return '還沒有日記。';
  var byMonth={};
  list.forEach(function(e){
    var k=(e.date||'').slice(0,7)||'未分類';
    if(!byMonth[k]) byMonth[k]=[];
    byMonth[k].push(e);
  });
  var out=['# ePortfolio（本機整理，未經 AI 潤飾）',''];
  out.push('共 '+list.length+' 篇日記，其中 '+list.filter(function(e){ return (e.images||[]).length; }).length+' 篇有圖片。');
  out.push('');
  Object.keys(byMonth).sort().forEach(function(k){
    out.push('## '+k);
    byMonth[k].forEach(function(e){
      out.push('- '+(e.title||'（無題）')+(e.body?('：'+String(e.body).replace(/\s+/g,' ').slice(0,70)):''));
    });
    out.push('');
  });
  return out.join('\n');
}
function makePortfolio(opts){
  opts=opts||{};
  var list=diarySorted();
  if(!list.length) return Promise.resolve('還沒有日記。');
  if(!hasAI()) return Promise.resolve(localPortfolio());
  var lines=list.slice(-30).map(function(e){
    return '（'+(e.date||'')+'）'+(e.title||'')+'：'+String(e.body||'').replace(/\s+/g,' ').slice(0,140);
  }).join('\n');
  var messages=[
    {role:'system',content:'你是「小嘰」。只可以根據我提供的日記寫 ePortfolio，不准編造未出現過的活動、獎項、日期或成果。用普通話、短句。'},
    {role:'user',content:'日記：\n'+lines+'\n\n寫一份 ePortfolio，分四段：\n一、我的學習取向（兩句）\n二、三至五項學習成果（每項要講明引用哪篇日記）\n三、反思\n四、下一步\n用 Markdown。'}
  ];
  return callLLM(messages,opts).catch(function(){ return localPortfolio(); });
}
function bindDiary(){
  var saveBtn=document.getElementById('diarySave');
  if(!saveBtn) return;
  saveBtn.onclick=function(){
    var st=document.getElementById('diaryState');
    var titleEl=document.getElementById('diaryTitle');
    var bodyEl=document.getElementById('diaryBody');
    var dateEl=document.getElementById('diaryDate');
    var fileEl=document.getElementById('diaryImgs');
    var files=fileEl&&fileEl.files?Array.prototype.slice.call(fileEl.files):[];
    if(st) st.textContent='處理中…';
    var entryId=uid();
    Promise.all(files.map(readImage)).then(function(imgs){
      var clean=imgs.filter(function(x){ return x; });
      return Promise.all(clean.map(function(d,i){
        return uploadDiaryImage(d,entryId,i);
      })).then(function(refs){
        addDiary({
          id:entryId,
          date:dateEl&&dateEl.value?dateEl.value:today(),
          title:titleEl?titleEl.value:'',
          body:bodyEl?bodyEl.value:'',
          images:refs
        });
        if(titleEl) titleEl.value='';
        if(bodyEl) bodyEl.value='';
        if(fileEl) fileEl.value='';
        var hosted=refs.filter(function(x){ return String(x).indexOf('sb:')===0; }).length;
        if(st) st.textContent='已儲存（'+clean.length+' 張圖，'+hosted+' 張上傳到雲端）';
        renderDiary();
      });
    });
  };

  var gen=document.getElementById('portfolioGen');
  if(gen) gen.onclick=function(){
    var out=document.getElementById('portfolioOut');
    gen.textContent='生成中…';
    makePortfolio().then(function(text){
      gen.textContent='生成 ePortfolio';
      if(out) out.textContent=text;
    }).catch(function(e){
      gen.textContent='生成 ePortfolio';
      if(out) out.textContent=friendlyError(e);
    });
  };

  var copy=document.getElementById('portfolioCopy');
  if(copy) copy.onclick=function(){
    var out=document.getElementById('portfolioOut');
    var text=out?out.textContent:'';
    if(!text) return;
    try{
      if(navigator && navigator.clipboard){ navigator.clipboard.writeText(text); }
      toast('已複製');
    }catch(e){ toast('複製不到，自己選取文字'); }
  };
}

/* ---------- 網上搜尋 ---------- */
function readPage(url,opts){
  var f=(opts&&opts.fetchImpl)||fetch;
  var u=String(url||'').trim();
  if(!/^https?:\/\//i.test(u)) return Promise.resolve('');
  return f('https://r.jina.ai/'+u,{headers:{'Accept':'text/plain'}})
    .then(function(r){ return r.ok? r.text() : ''; })
    .then(function(t){ return String(t||'').replace(/\n{3,}/g,'\n\n').slice(0,3000); })
    .catch(function(){ return ''; });
}
var groundCache={};
function groundQuery(text){
  var t=String(text||'').trim();
  // 有「」或引號就優先抽裡面那段（多數是專有名詞）
  var m=t.match(/[「『"“]([^」』"”]{2,24})[」』"”]/);
  if(m) return m[1];
  return t.slice(0,50);
}
function groundContext(text,opts){
  var q=groundQuery(text);
  if(!q || q.length<2) return Promise.resolve('');
  var hit=groundCache[q];
  if(hit && (Date.now()-hit.ts) < 10*60*1000) return Promise.resolve(hit.ctx);
  return searchWeb(q,opts).then(function(list){
    if(!list || !list.length){ groundCache[q]={ctx:'',ts:Date.now()}; return ''; }
    var ctx=list.slice(0,3).map(function(r,i){
      return (i+1)+'. '+(r.title||'')+'：'+String(r.snippet||r.description||'').replace(/\s+/g,' ').slice(0,220)+' '+(r.url||'');
    }).join('\n');
    groundCache[q]={ctx:ctx,ts:Date.now()};
    return ctx;
  }).catch(function(){ return ''; });
}
function searchDuck(q,opts){
  var f=(opts&&opts.fetchImpl)||fetch;
  var url='https://api.duckduckgo.com/?q='+encodeURIComponent(q)+'&format=json&no_html=1&skip_disambig=1';
  return f(url).then(function(r){ return r.ok?r.json():null; }).then(function(j){
    var out=[];
    if(j && j.AbstractText){
      out.push({title:j.Heading||q, snippet:j.AbstractText, url:j.AbstractURL||('https://duckduckgo.com/?q='+encodeURIComponent(q))});
    }
    ((j&&j.RelatedTopics)||[]).slice(0,4).forEach(function(t){
      if(t && t.Text) out.push({title:String(t.Text).slice(0,60), snippet:t.Text, url:t.FirstURL||''});
    });
    return out;
  }).catch(function(){ return []; });
}
function searchWiki(q,opts){
  var f=(opts&&opts.fetchImpl)||fetch;
  var base='https://zh.wikipedia.org/w/api.php?action=opensearch&format=json&origin=*&limit=4&search=';
  return f(base+encodeURIComponent(q)).then(function(r){ return r.ok?r.json():null; }).then(function(j){
    if(!j || !j[1]) return [];
    var out=[];
    for(var i=0;i<j[1].length;i++){
      out.push({
        title:j[1][i]||q,
        snippet:(j[2]&&j[2][i])||'',
        url:(j[3]&&j[3][i])||('https://zh.wikipedia.org/wiki/'+encodeURIComponent(j[1][i]))
      });
    }
    return out;
  }).catch(function(){ return []; });
}
function searchWeb(query,opts){
  opts=opts||{};
  var f=opts.fetchImpl||fetch;
  var cfg=cloudCfg();
  var q=String(query||'').trim();
  if(!q) return Promise.resolve([]);

  // 有 Supabase 代理就先用（最準）；失敗或未設定就自己 fetch
  var viaProxy=Promise.resolve([]);
  if(cfg.base){
    viaProxy=f(cfg.base+'/functions/v1/search?q='+encodeURIComponent(q))
      .then(function(r){
        if(!r.ok) return [];
        return r.json();
      })
      .then(function(j){ return (j && j.results) || []; })
      .catch(function(){ return []; });
  }
  return viaProxy.then(function(res){
    if(res && res.length) return res;
    return searchDuck(q,opts).then(function(list){
      if(list && list.length) return list;
      return searchWiki(q,opts);
    });
  });
}

function bootRestore(){
  try{
    if(!isEmptyState(S)) return false;
    var bak=readBak();
    if(!bak || !bak.data) return false;
    if(isEmptyState(bak.data)) return false;
    if(!(bak.data.chat && bak.data.chat.length)) return false;
    S=bak.data;
    S.settings=S.settings||{};
    return true;
  }catch(e){ return false; }
}
/* ---------- boot ---------- */
if(bootRestore()) { try{ toast('已從本機備份還原對話'); }catch(e){} }
try{ pruneOldImages(); }catch(e){}
buildNav();
bind();
setTimeout(function(){
  var sp=document.getElementById('splash');
  if(!sp) return;
  sp.classList.add('gone');
  setTimeout(function(){ try{ sp.remove(); }catch(e){} }, 340);
}, 900);
renderPending();
go('chat');
try{
  if(isEmptyState(S)){
    setTimeout(function(){
      if(!S.settings.token){
        addAi('我這邊是空的。如果之前用過，去設定填 Supabase 四格並登入，雲端有就會拉回來。');
      }
    }, 2200);
  }
}catch(e){}
if(!S.settings.lastSyncRev){ S.settings.lastSyncRev=S.settings.localRev||0; persist(); }
updateSyncBadge();
setTimeout(function(){
  try{
    ensureSession().then(function(ok){
      if(ok && isEmptyState(S)) return syncNow().catch(function(){});
      if(ok) return autoSync();
    }).catch(function(){});
  }catch(e){}
}, 900);
setTimeout(function(){
  try{
    if(S.settings.token && isEmptyState(S)){
      setSyncState('本機是空的，正在從雲端拉回…');
      syncNow().catch(function(){});
    }
  }catch(e){}
}, 800);
setTimeout(function(){ maybeNudge(); }, 1200);
setInterval(function(){ autoSync(); }, 10*60*1000);
timerTick=setInterval(tick,1000);
setInterval(tickReminders,5000);
window.addEventListener('resize',function(){ moveNavIndicator(); if(view==='settings') renderProfile(); });

if(typeof window!=='undefined'){
  window.__xj={
    mergeState:mergeState, mergeList:mergeList, parseDue:parseDue,
    applyPending:applyPending, pendingList:pendingList, syncNow:syncNow, sbLogin:sbLogin, parseICS:parseICS, importICS:importICS, fetchICS:fetchICS, uuidFrom:uuidFrom,
    extractMailEvents:extractMailEvents, ingestEmails:ingestEmails, mailDue:mailDue,
    buildDailySummary:buildDailySummary, buildWeeklySummary:buildWeeklySummary, saveSummary:saveSummary,
    timerApi:{ start:startTimer, stop:stopTimer, toggle:toggleTimer, total:total,
               openSeg:openSeg, timerById:timerById, segsOf:segsOf },
    voiceApi:{ speak:speak, start:startListening, stop:stopListening, supported:sttSupported, tts:ttsSupported },
    syncClock:syncClock, nowMs:nowMs, clockOffset:clockOffset,
    buildBackup:buildBackup, importBackup:importBackup, friendlyError:friendlyError,
    mergeListConf:mergeListConf, addConflicts:addConflicts, resolveConflict:resolveConflict,
    callLLM:callLLM, hasAI:hasAI, parseReasons:parseReasons,
    callApi:callApi, testVision:testVision, llmBody:llmBody, splitReply:splitReply, sysPrompt:sysPrompt, pickRelevant:pickRelevant,
    pickVoice:pickVoice, isMaleVoice:isMaleVoice, isNaturalVoice:isNaturalVoice,
    cloudSpeak:cloudSpeak, listVoices:listVoices, cloudTts:cloudTts,
    refreshVoiceList:refreshVoiceList, moveNavIndicator:moveNavIndicator,
    clearChat:clearChat, deleteMessage:deleteMessage,
    recommendFromBookmarks:recommendFromBookmarks, summarizeFlowAI:summarizeFlowAI,
    nodeToTask:nodeToTask, openFlow:openFlow, taskedNodes:taskedNodes,
    addRecommendation:addRecommendation, aiRecommend:aiRecommend, verifyLink:verifyLink, toggleRec:toggleRec,
    parseItems:parseItems, finishReply:finishReply,
    addDiary:addDiary, diarySorted:diarySorted, localPortfolio:localPortfolio,
    uploadDiaryImage:uploadDiaryImage, uploadMedia:uploadMedia,
    dataUrlToBytes:dataUrlToBytes, resolveRef:resolveRef, setImg:setImg, newMsg:newMsg,
    makePortfolio:makePortfolio, renderDiary:renderDiary, searchWeb:searchWeb,
    searchDuck:searchDuck, searchWiki:searchWiki, readPage:readPage,
    groundContext:groundContext,
    wantsLookup:wantsLookup,
    looksLikeTranscript:looksLikeTranscript,
    callOfficialSearch:callOfficialSearch,
    groundQuery:groundQuery,
    selectNode:function(id){ flowSel=id; renderFlow(); },
    computeNudge:computeNudge, maybeNudge:maybeNudge,
    profileStats:profileStats, profileDims:profileDims, profileTraits:profileTraits,
    aiAnalyzeProfile:aiAnalyzeProfile, profileSnapshot:profileSnapshot,
    extractMemory:extractMemory, factExists:factExists, importTranscript:importTranscript, traitsFromChunk:traitsFromChunk, chunkText:chunkText, askAboutItem:askAboutItem, findSimilarFact:findSimilarFact, mergeFactPair:mergeFactPair, parseJsonLoose:parseJsonLoose, profileReady:profileReady, PROFILE_VERSION:PROFILE_VERSION, isSystemishFact:isSystemishFact,
    consolidateFacts:consolidateFacts, applyConsolidated:applyConsolidated, aliveFacts:aliveFacts, FACT_CAP:FACT_CAP, purgeExpiredFacts:purgeExpiredFacts, armDelete:armDelete,
    renderDoneTasks:renderDoneTasks, renderDetail:renderDetail, aiSteps:aiSteps, renderNdPicker:renderNdPicker, ensureAxes:ensureAxes,
    readDocFile:readDocFile,
    autoCompleteFromText:autoCompleteFromText,
    icsForReminder:icsForReminder, exportReminderICS:exportReminderICS,
    ensureSession:ensureSession, jwtExp:jwtExp,
    persist:persist, pruneOldImages:pruneOldImages, docxToText:docxToText, addReminder:addReminder, tickReminders:tickReminders, renderReminders:renderReminders,
    setNewTaskDate:function(d){ ndDate=String(d||''); },
    classifyEmails:classifyEmails, applyMailPlan:applyMailPlan, digestMail:digestMail, readMailNow:readMailNow,
    setTaskMode:function(m){ taskMode=m; },
    dismissTrait:dismissTrait, renderProfile:renderProfile,
    saveGmailToken:saveGmailToken, syncGmail:syncGmail, ingestGmail:ingestGmail,
    searchAll:searchAll, renderSearch:renderSearch, isDirty:isDirty, autoSync:autoSync,
    syncTables:SYNC_TABLES,
    parseHtmlMeta:parseHtmlMeta, enrichBookmark:enrichBookmark,
    toast:toast,
    getState:function(){return S;}
  };
}

})();