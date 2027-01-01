const $=(q,r=document)=>r.querySelector(q),$$=(q,r=document)=>[...r.querySelectorAll(q)],pop=$('#pop'),VER='v%VERSION%';
const L=[1,10,25,50,100,250,500,1000,2500,5000,7500,10000,25000,50000,75000,100000,250000,500000,750000,1000000];
const SETS={'Set 1: study time':['First Day','Casual Reader','Note Taker','Page Turner','Curious Mind','Dedicated Student','Library Regular','Bookworm','Committed Learner','Night Owl','Serious Scholar','Study Machine','Devoted Scholar','Honor Roll','Seasoned Researcher','Ironclad Memory','Top of the Class','Unshakeable Mind','Living Library','Eternal Scholar'],
'Set 2: one word':['Newcomer','Sampler','Listener','Dabbler','Reader','Enthusiast','Bookworm','Explorer','Tutor','Scholar','Researcher','Specialist','Mentor','Graduate','Valedictorian','Professor','Mastermind','Polymath','Luminary','Legend'],
'Only numbers':Array(20).fill('')};
let set=Object.keys(SETS)[0],names=[...SETS[set]];
const font='Cabin Sketch';let rough=true;
const S={n:137,on:true,away:false,empty:false,icon:'auto'};
const calm=()=>matchMedia('(prefers-reduced-motion:reduce)').matches;
const short=n=>n>=1e6?+(n/1e6).toFixed(1)+'M':n>=1e4?+(n/1e3).toFixed(1)+'K':n.toLocaleString('en-US'),levelOf=n=>L.filter(x=>x<=n).length;
/* ================= the board: everything is real chalk on a canvas ================= */
const cv=$('#cv'),ctx=cv.getContext('2d'),W=320,H=156,D=Math.max(2,devicePixelRatio||1);cv.width=W*D;cv.height=H*D;
const layer=()=>{const c=document.createElement('canvas');c.width=W*D;c.height=H*D;const x=c.getContext('2d');x.scale(D,D);return[c,x]};
const rnd=(a=1,b=0)=>b+Math.random()*(a-b),WHITE='#f7f9f3',YEL='#ffdf76';
/** Holes in the chalk, where the board shows through. */
const grain=(()=>{const c=document.createElement('canvas');c.width=W*D;c.height=H*D;const x=c.getContext('2d'),im=x.createImageData(c.width,c.height);for(let i=0;i<im.data.length;i+=4){const r=Math.random();im.data[i+3]=r<.2?255:r<.5?95:r<.75?25:0}x.putImageData(im,0,0);return c})();
function chalky(c,x){if(!rough)return;x.save();x.setTransform(1,0,0,1,0,0);x.globalCompositeOperation='destination-out';x.drawImage(grain,0,0);x.restore()}
function wob(x,pts,w,col){x.strokeStyle=col;x.lineCap='round';x.lineJoin='round';for(let k=0;k<(rough?2:1);k++){x.lineWidth=k?w*.55:w;x.globalAlpha=k?.6:1;x.beginPath();pts.forEach(([a,b],i)=>{const j=rough?rnd(.7,-.7):0;i?x.lineTo(a+j,b+j):x.moveTo(a+j,b+j)});x.stroke()}x.globalAlpha=1}
const line=(x0,y0,x1,y1,n=26)=>Array.from({length:n+1},(_,i)=>[x0+(x1-x0)*i/n,y0+(y1-y0)*i/n+Math.sin(i*.9)*(rough?.5:0)]);
const BAR={x:16,y:101,w:288,h:15};
function info(n){const lv=levelOf(n),lo=lv?L[lv-1]:0,hi=L[lv];return{lv,lo,hi,p:hi?(n-lo)/(hi-lo):1,name:lv?names[lv-1]:'',line:!lv?'Download your first file':hi?`${short(hi-n)} ${hi-n===1?'file':'files'} to Level ${lv+1}`:'Every level reached'}}
/** The parts of the drawing, each with the way a hand draws it. */
function parts(n,full){const q=info(n),F=`"${font}","Chalkboard SE","Segoe Print",system-ui,sans-serif`,out=[],add=(o,draw)=>{const[c,x]=layer();x.textBaseline='alphabetic';draw(x);chalky(c,x);out.push({...o,c})};
 const fit=(x,t,px,max,w=700)=>{do{x.font=`${w} ${px}px ${F}`;px-=1}while(x.measureText(t).width>max&&px>9);return x.measureText(t).width};
 add({k:'ring',ms:420,cx:58,cy:50,r:41},x=>{const p=[];for(let a=-1.7;a<4.85;a+=.12)p.push([58+(42+Math.sin(a*3)*.8+(a+1.7)*.35)*Math.cos(a),50+(39.5+Math.cos(a*2)*.7+(a+1.7)*.3)*Math.sin(a)]);wob(x,p,2.6,WHITE)});
 add({k:'text',ms:430,x:24,y:16,w:70,h:68},x=>{const t=String(q.lv),px=t.length>1?52:64;fit(x,t,px,66);x.fillStyle=WHITE;x.textAlign='center';const m=x.measureText(t);x.fillText(t,58,50+(m.actualBoundingBoxAscent-m.actualBoundingBoxDescent)/2)});
 const nm=q.name;add({k:'text',ms:240,x:112,y:14,w:110,h:28},x=>{x.fillStyle=WHITE;fit(x,'Level',nm?19:34,190);x.fillText('Level',114,nm?35:61)});
 if(nm)add({k:'text',ms:150+nm.length*42,x:112,y:36,w:196,h:42},x=>{x.fillStyle=YEL;fit(x,nm,30,192);x.fillText(nm,114,68)});
 const{x:bx,y:by,w:bw,h:bh}=BAR;add({k:'text',ms:360,x:bx-4,y:by-5,w:bw+8,h:bh+10,flat:1},x=>{wob(x,[...line(bx,by,bx+bw,by-1),...line(bx+bw,by-1,bx+bw-1,by+bh,4),...line(bx+bw-1,by+bh,bx+1,by+bh+.6),...line(bx+1,by+bh+.6,bx,by,4)],2.2,WHITE)});
 const p=full?1:q.p;if(p>0)add({k:'hatch',ms:180+520*p,x:bx+2,y:by,w:Math.max((bw-4)*p,6),h:bh},x=>{x.save();x.beginPath();x.rect(bx+2,by+2,Math.max((bw-4)*p,6),bh-3);x.clip();x.strokeStyle=YEL;x.lineWidth=2.3;for(let i=-10;i<bw;i+=5.2){x.beginPath();x.moveTo(bx+i+rnd(1),by+bh);x.lineTo(bx+i+9+rnd(1),by);x.stroke()}x.restore()});
 add({k:'text',ms:420,x:12,y:120,w:296,h:24},x=>{x.fillStyle=WHITE;x.textAlign='center';const mid=fit(x,q.line,16,q.hi?186:280,400);x.fillText(q.line,160,137);x.font=`400 14px ${F}`;if(q.hi){x.textAlign='left';x.fillText(short(q.lo),16,137);x.textAlign='right';x.fillText(short(q.hi),304,137)}});
 return out}
/** The dust that every wiped board keeps. */
const haze=document.createElement('canvas');haze.width=W*D;haze.height=H*D;const hz=haze.getContext('2d');hz.scale(D,D);for(let i=0;i<7;i++){hz.save();hz.translate(rnd(W),rnd(H));hz.rotate(rnd(.5,-.5));const g=hz.createLinearGradient(-90,0,90,0);g.addColorStop(0,'rgba(255,255,255,0)');g.addColorStop(.5,'rgba(255,255,255,.06)');g.addColorStop(1,'rgba(255,255,255,0)');hz.fillStyle=g;hz.fillRect(-90,-20,180,40);hz.restore()}
const[ink,ix]=layer(),[smear,sx]=layer();let dust=[],raf=0,job=0;
function paint(){ctx.setTransform(1,0,0,1,0,0);ctx.clearRect(0,0,cv.width,cv.height);ctx.drawImage(haze,0,0);ctx.drawImage(smear,0,0);ctx.drawImage(ink,0,0);ctx.scale(D,D);for(const d of dust){ctx.globalAlpha=Math.max(d.a,0);ctx.fillStyle=d.c;ctx.beginPath();ctx.arc(d.x,d.y,d.r,0,7);ctx.fill()}ctx.globalAlpha=1}
const blit=(to,c,a=1)=>{to.save();to.setTransform(1,0,0,1,0,0);to.globalAlpha=a;to.drawImage(c,0,0);to.restore()},clear=x=>{x.save();x.setTransform(1,0,0,1,0,0);x.clearRect(0,0,cv.width,cv.height);x.restore()};
function puff(x,y,n,c=WHITE,v=1){for(let i=0;i<n;i++)dust.push({x:x+rnd(5,-5),y:y+rnd(4,-4),vx:rnd(.5,-.5)*v,vy:rnd(.5,-.35)*v,r:rnd(1.15,.3),a:rnd(.75,.25),c})}
function fall(dt){for(const d of dust){d.vy+=.0022*dt;d.x+=d.vx*dt*.06;d.y+=d.vy*dt*.06;d.a-=.00075*dt}dust=dust.filter(d=>d.a>0&&d.y<H+4)}
const run=(ms,f,id)=>new Promise(ok=>{let t0,last;const tick=t=>{if(id!==job)return ok(false);t0??=t;const dt=Math.min(t-(last??t),40);last=t;const p=Math.min((t-t0)/ms,1);f(p,dt);fall(dt);paint();p<1?requestAnimationFrame(tick):ok(true)};requestAnimationFrame(tick)});
function still(){job++;$('#eraser').style.visibility=$('#stick').style.visibility='hidden';dust=[];clear(ink.getContext?ix:ix);clear(sx);for(const p of parts(S.n))blit(ix,p.c);paint();label()}
const label=()=>{const q=info(S.n);$('.board').setAttribute('aria-label',`Level ${q.lv}${q.name?', '+q.name:''}. ${q.line}`)};
/** A hand with an eraser: long strokes first, then a second pass over what is left. */
const PATH=[[-50,26],[352,20],[372,62],[-30,66],[-46,104],[352,98],[366,138],[-20,142],[60,120],[290,34],[318,70],[120,124],[-70,60]];
function along(p){const seg=PATH.slice(1).map((b,i)=>Math.hypot(b[0]-PATH[i][0],b[1]-PATH[i][1])),tot=seg.reduce((a,b)=>a+b);let d=p*tot,i=0;while(i<seg.length-1&&d>seg[i])d-=seg[i++];const u=Math.min(d/seg[i],1),e=u<.5?2*u*u:1-2*(1-u)**2,a=PATH[i],b=PATH[i+1];return[a[0]+(b[0]-a[0])*e,a[1]+(b[1]-a[1])*e+Math.sin(p*70)*1.6]}
function rub(x,y,dx,dy,rot,second){const w=84,h=40;
 // Chalk that the felt pulls along: a faint copy of what is under it, moved.
 const X=Math.max(0,x-w/2),Y=Math.max(0,y-h/2),cw=Math.min(W,x+w/2)-X,ch=Math.min(H,y+h/2)-Y;if(cw>1&&ch>1&&Math.hypot(dx,dy)>.4){sx.save();sx.globalAlpha=second?.02:.075;sx.drawImage(ink,X*D,Y*D,cw*D,ch*D,X+dx*1.6,Y+dy*1.6,cw,ch);sx.restore()}
 for(const[c,a]of[[ix,second?.6:.34],[sx,second?.16:.02]]){c.save();c.translate(x,y);c.rotate(rot);c.globalCompositeOperation='destination-out';
  // Each rib of the felt touches the board with another pressure.
  for(let i=0;i<14;i++){c.globalAlpha=a*(.45+.55*Math.abs(Math.sin(i*2.4+1)));c.fillRect(-w/2+i*6,-h/2+Math.abs(Math.sin(i*5))*2,6.2,h-Math.abs(Math.cos(i*3))*3)}c.restore()}}
let busy=false;
async function levelUp(next){if(busy){job++;busy=false;S.n=next;return still(),after()}
 busy=true;const id=++job;if(calm()){S.n=next;still();after();busy=false;return}
 const old=parts(S.n,true),bar=old.find(p=>p.k==='hatch'),from=info(S.n).p,er=$('#eraser'),st=$('#stick');
 // 1. The bar fills to the end.
 if(bar)if(!await run(620,p=>{const e=1-(1-p)**3,u=from+(1-from)*e;ix.save();ix.beginPath();ix.rect(0,BAR.y-2,BAR.x+BAR.w*u,BAR.h+4);ix.clip();ix.clearRect(BAR.x+3,BAR.y+3,BAR.w-6,BAR.h-5);blit(ix,bar.c);ix.restore();puff(BAR.x+BAR.w*u,BAR.y+8,p<.9?1:0,YEL,.7)},id))return;
 $('.board').classList.add('flash');setTimeout(()=>$('.board').classList.remove('flash'),500);puff(BAR.x+BAR.w,BAR.y+8,26,YEL,2.4);if(!await run(260,()=>{},id))return;
 // 2. The eraser rubs the real chalk away.
 er.style.visibility='visible';let lx=PATH[0][0],ly=PATH[0][1],tilt=0;
 const ok=await run(2300,(p,dt)=>{const steps=8,p0=Math.max(p-dt/2300,0);for(let i=1;i<=steps;i++){const q=p0+(p-p0)*i/steps,[x,y]=along(q),dx=x-lx,dy=y-ly;tilt+=(Math.max(-.2,Math.min(.2,dy*.05+dx*.012))-tilt)*.16;rub(x,y,dx,dy,tilt,q>.62);lx=x;ly=y}
  const v=dt;if(p<.7&&Math.random()<.8)puff(lx+rnd(34,-34),ly+20,2,WHITE,.7);er.style.transform=`translate(${lx}px,${ly}px) rotate(${tilt}rad)`},id);er.style.visibility='hidden';if(!ok)return;
 clear(ix);S.n=next;label();
 // 3. A piece of chalk writes the new level.
 st.style.visibility='visible';let first=true;
 for(const part of parts(next)){const{k,c,x,y,w,h}=part;const got=await run(part.ms,p=>{let tx,ty;ix.save();ix.beginPath();if(k==='ring'){const a=-1.7+6.5*p;ix.moveTo(part.cx,part.cy);ix.arc(part.cx,part.cy,60,-1.75,Math.min(a,4.55));if(p>=1)ix.rect(0,0,110,98);ix.closePath();tx=part.cx+43*Math.cos(a);ty=part.cy+41*Math.sin(a)}else{const e=x+w*p;ix.moveTo(x-2,y-4);for(let i=0;i<=8;i++)ix.lineTo(e+(p<1?Math.sin(i*2+p*40)*3:4),y-4+(h+8)*i/8);ix.lineTo(x-2,y+h+4);ix.closePath();tx=e;ty=part.flat?y+5:y+h*(.5+.36*Math.sin(p*part.ms/26))}
   ix.clip();ix.clearRect(x??0,y??0,w??0,k==='ring'?0:0);blit(ix,c,1);ix.restore();sx.save();sx.globalCompositeOperation='destination-out';sx.globalAlpha=.03;sx.fillRect(0,0,W,H);sx.restore();st.style.transform=`translate(${tx}px,${ty}px) rotate(${-24+Math.sin(p*20)*4}deg)`;if(Math.random()<.5)puff(tx,ty+2,1,k==='hatch'?YEL:WHITE,.5)},id);if(!got)return;first=false}
 st.style.visibility='hidden';
 // 4. Rays around the number, drawn and gone.
 const[rc,rx]=layer();for(let i=0;i<12;i++){const a=i/12*6.283;if(Math.cos(a)>.75)continue;wob(rx,line(58+48*Math.cos(a),50+46*Math.sin(a),58+58*Math.cos(a),50+56*Math.sin(a),4),2.4,YEL)}chalky(rc,rx);const keep=document.createElement('canvas');keep.width=ink.width;keep.height=ink.height;keep.getContext('2d').drawImage(ink,0,0);puff(58,50,40,YEL,4);
 if(!await run(1100,p=>{clear(ix);blit(ix,keep);blit(ix,rc,p<.15?p/.15:1-(p-.15)/.85)},id))return;busy=false;after();still()}
function after(){hist();table();marks()}
/* ================= history ================= */
const TYPES=[['PDF','#c0392b',.47],['PowerPoint','#c2570c',.26],['Word','#2563b8',.15],['Excel','#1f7a3a',.08],['Other','#6b7280',.04]];
const FILES=[['PPT','#c2570c','Chapter 6 - Cells.pptx','4.2 MB','Now'],['PDF','#c0392b','Practice exam.pdf','lock','12 min'],['PPT','#c2570c','Tutorial 6.pptx','1.1 MB','3 h'],['PDF','#c0392b','Lecture 9 - Genetics.pdf','bad','5 h'],['DOC','#2563b8','Lab 4 - Report.docx','88 KB','Yesterday'],['PDF','#c0392b','plants_and_photosynthesis_notes (1).pdf','2.7 MB','Yesterday'],['XLS','#1f7a3a','Lab data.xlsx','14 KB','3 days']];
let q='',openAll=true,openFiles=true,finding=false;const chev='<svg class="i" viewBox="0 0 24 24"><path d="M6 9l6 6 6-6"/></svg>';
function hist(){const n=S.empty?0:S.n,C=2*Math.PI*42;let off=0;const cnt=TYPES.map(([,,s])=>Math.round(n*s));if(n)cnt[0]+=n-cnt.reduce((a,b)=>a+b,0);
 const arcs=TYPES.map(([,c],i)=>{const len=n?cnt[i]/n*C:0,a=`<circle data-i="${i}" cx="52" cy="52" r="42" stroke="${c}" stroke-dasharray="${Math.max(len-(len>4?2:0),0)} ${C}" stroke-dashoffset="${-off}"/>`;off+=len;return a}).join(''),shown=Math.min(n,FILES.length);
 $('#hist').innerHTML=`<div class="hh"><button class="fold" id="f1" aria-expanded="${openAll}" aria-controls="c1"><h2>History</h2>${openAll?'':`<small>${short(n)} ${n===1?'file':'files'}</small>`}<span style="margin-inline-start:auto">${chev}</span></button></div>
 <div class="clp ${openAll?'':'shut'}" id="c1"><div>${n?`<div class="ringrow"><div class="ring"><svg viewBox="0 0 104 104"><circle cx="52" cy="52" r="42" stroke="var(--line)"/>${arcs}</svg><div class="tot"><b>${short(n)}</b><span>${n===1?'file':'files'}</span></div></div><ul class="leg">${TYPES.map(([t,c],i)=>cnt[i]>0?`<li data-i="${i}"><i style="background:${c}"></i>${t}<b>${short(cnt[i])}</b></li>`:'').join('')}</ul></div>
 <div class="fh"><button class="fold" id="f2" aria-expanded="${openFiles}" aria-controls="c2"><h3>Files</h3><small>${shown}</small></button><button class="ic" id="find" aria-label="Search history" ${openFiles?'':'hidden'}><svg class="i" viewBox="0 0 24 24"><circle cx="11" cy="11" r="6"/><path d="m20 20-4.5-4.5"/></svg></button><button class="ic" id="f2b" tabindex="-1" aria-hidden="true"><span class="fold" aria-expanded="${openFiles}" style="flex:none;min-height:0">${chev}</span></button></div>
 <div class="clp ${openFiles?'':'shut'}" id="c2"><div><input class="find" id="q" type="search" placeholder="Search history…" aria-label="Search history" ${finding?'':'hidden'}><ul class="files" id="files"></ul></div></div>`
 :`<div class="hollow"><svg class="paper" viewBox="0 0 92 62" fill="none" stroke="var(--soft)" stroke-width="1.8" stroke-linejoin="round" stroke-linecap="round"><path d="M27 8h22l10 10v36H27z" fill="var(--bg)"/><path d="M49 8v10h10M34 28h18M34 35h18M34 42h11"/><path d="M71 22v17M64 33l7 7 7-7" stroke="var(--g)" stroke-width="2.4"/><path d="M10 54h72" opacity=".5"/></svg><b>No downloads yet</b><p>Open a class and press a download button. Your files show here.</p></div>`}</div></div>`;
 // What a person types is set as a value. It never becomes part of the HTML.
 if(n){$('#q').value=q;rows()}const tog=(b,c,f)=>{const on=f();$$(b).forEach(x=>{x.setAttribute('aria-expanded',on);$('.fold',x)?.setAttribute('aria-expanded',on)});$(c).classList.toggle('shut',!on)};
 $('#f1').onclick=()=>{tog('#f1','#c1',()=>openAll=!openAll);const s=$('#f1 small');if(openAll)s?.remove();else if(!s)$('#f1 h2').insertAdjacentHTML('afterend',`<small>${short(n)} ${n===1?'file':'files'}</small>`)};
 if(n){$('#f2').onclick=$('#f2b').onclick=()=>{tog('#f2,#f2b','#c2',()=>openFiles=!openFiles);$('#find').hidden=!openFiles};$('#find').onclick=()=>{finding=!finding;$('#q').hidden=!finding;if(finding)$('#q').focus();else{q='';$('#q').value='';rows()}};$('#q').oninput=e=>{q=e.target.value;rows()}}
 $('#hist').onpointerover=e=>{const i=e.target.closest('[data-i]')?.dataset.i;$$('#hist [data-i]').forEach(x=>x.classList.toggle('h',x.dataset.i===i))}}
function rows(){const r=FILES.slice(0,S.n).filter(f=>f[2].toLowerCase().includes(q.toLowerCase()));$('#files').innerHTML=r.map(([t,c,a,b,w])=>`<li><span class="ty" style="background:${c}">${t}</span><span class="nm" title="${a}">${a}</span><span class="mt ${b==='lock'?'lock':b==='bad'?'bad':''}">${b==='lock'?'Locked by the teacher · <button>Open</button>':b==='bad'?'Not downloaded · <button>Try again</button>':b}</span><span class="wh">${w}</span></li>`).join('')||'<li class="none" style="display:block">No files found</li>'}
/* ================= settings, with everything that is in All settings today ================= */
const sw=(t,d,on=true,id='')=>`<button class="set" role="switch" aria-checked="${on}" ${id?`id="${id}"`:''}><div>${t}${d?`<small>${d}</small>`:''}</div><span class="sw"></span></button>`,go=(t,to)=>`<button class="set" data-open="${to}"><div>${t}</div><svg class="i" viewBox="0 0 24 24" style="color:var(--soft)"><path d="M9 5l7 7-7 7"/></svg></button>`;
$('#setbody').innerHTML=`<div class="card">${sw('Enable Extension','Turn the extension on or off globally.',true,'power')}<div class="set"><div>Theme</div><div class="seg" style="flex:none"><button data-t="0">Light</button><button data-t="1">Dark</button><button data-t="2">Device</button></div></div>${sw('Reduce motion','Minimize animations across the extension.',false)}</div>
<div class="card">${go('Changelog','changelog')}<button class="set" id="allset"><div>All settings<small id="allnote" role="status"></small></div><svg class="i" viewBox="0 0 24 24" style="color:var(--soft)"><path d="M14 4h6v6M20 4l-9 9M18 14v5a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1h5"/></svg></button></div>
<div class="card">${sw('Download All button','Show the button on each post, and the one under Upcoming for the whole page.')}${sw('Comment flags','Highlight posts that have student comments.')}${sw('Edited flags','Highlight posts that were edited after publishing.')}${sw('Combined flags','Merge comment and edited markers into one flag.')}</div>
<div class="card">${sw('Due date highlights','Show how soon work is due, such as Tomorrow or Next week, with a countdown for the last two days.')}${sw('Status tags','Show Turned in, Missing or Graded beside the title.')}${sw('Large photos','Rest the mouse on a profile photo, or hold your finger on it, to see it large.')}</div>`;
$('#allset').onclick=()=>{$('#allnote').textContent='Here the extension opens its options page in a new tab.'};
const LOG=%LOG%;$('#clbody').innerHTML=LOG.map((v,i)=>`<article class="card ver"><div style="display:flex;gap:8px;align-items:center"><b style="font-size:15px">v${v.v}</b>${i?'':'<span class="now">Current</span>'}<span style="margin-inline-start:auto;color:var(--soft);font-size:12px">${v.d}</span></div>${v.s?`<p>${v.s}</p>`:''}${[['Added',v.a],['Changed',v.c],['Fixed',v.f]].map(([h,l])=>l.length?`<h4>${h}</h4><ul>${l.map(x=>`<li>${x}</li>`).join('')}</ul>`:'').join('')}</article>`).join('');
/* ================= theme, sheets, states ================= */
const theme=m=>{pop.classList.toggle('dark',m===1||(m===2&&matchMedia('(prefers-color-scheme:dark)').matches));$$('[data-t]').forEach(b=>b.classList.toggle('on',+b.dataset.t===m))};theme(0);
$('#flip').onclick=()=>theme(pop.classList.contains('dark')?0:1);$$('[data-t]').forEach(b=>b.onclick=()=>theme(+b.dataset.t));
const stack=[];const open=(id,b)=>{const s=$('#'+id);if(stack.at(-1)?.s===s)return back();if(b&&!b.closest('.sheet'))while(stack.length)back();s.classList.add('open');s.inert=false;s.style.zIndex=stack.length+1;(stack.at(-1)?.s??$('.body')).inert=true;stack.push({s,b});$('.ic',s).focus({preventScroll:true})};
function back(){const t=stack.pop();if(!t)return;t.s.classList.remove('open');t.s.inert=true;(stack.at(-1)?.s??$('.body')).inert=false;t.b?.focus?.({preventScroll:true})}
addEventListener('click',e=>{const o=e.target.closest('[data-open]');if(o)open(o.dataset.open,o);else if(e.target.closest('[data-back],[data-close]'))back();});addEventListener('keydown',e=>e.key==='Escape'&&back());
$$('[role=switch]').forEach(b=>b.onclick=()=>{const v=b.getAttribute('aria-checked')!=='true';b.setAttribute('aria-checked',v);if(b.id==='power'){S.on=v;state()}});
const IMG=%IMG%;let spin=0,frame=0;
function icon(){clearInterval(spin);const t=$('#ticon'),gray=!S.on||S.away,set=k=>t.src=IMG[k];$('#logo img').src=IMG[gray?'gray96':'logo96'];if(S.icon==='spin'){spin=setInterval(()=>set('spin'+(frame=(frame+1)%8)),100);return}set(S.icon==='auto'?(gray?'gray':'logo'):S.icon)}
function state(){const mode=!S.on?'off':S.away?'away':'';pop.classList.toggle('off',!S.on||S.away&&false);$('#ver').textContent=VER+(mode==='off'?' · Off':mode==='away'?' · Not on Classroom':'');$('.dot').style.background=mode?'#8a938d':'';pop.querySelector('.who').classList.toggle('off',!!mode);$('#power').setAttribute('aria-checked',S.on);
 const n=$('#note');n.hidden=!mode;n.innerHTML=mode==='off'?'<p><b>The extension is off</b><span>Classroom shows no download buttons.</span></p><button id="nb">Turn on</button>':'<p><b>Use it on Google Classroom</b><span>The download buttons show there.</span></p><a id="nb" href="https://classroom.google.com" target="_blank" rel="noopener">Open</a>';if(mode==='off')$('#nb').onclick=()=>{S.on=true;state()};
 $('#tab').textContent=S.away?'Wikipedia, the free encyclopedia':'Biology 101 - Google Classroom';$('#url').textContent=S.away?'en.wikipedia.org/wiki/Main_Page':'classroom.google.com/c/NzYxMjM0';$('#page').className='page'+(S.away?' other':'');$('#page').innerHTML='<u></u>'.repeat(S.away?16:6);icon();marks()}
/* ================= controls ================= */
const chips=(id,l)=>$(id).innerHTML=l.map(([k,t])=>`<button type="button" data-k="${k}">${t}</button>`).join(''),on=(id,f)=>$(id).onclick=e=>{const b=e.target.closest('[data-k]');if(b){e.preventDefault();f(b.dataset.k);marks()}};
chips('#sets',Object.keys(SETS).map(k=>[k,k]));chips('#counts',[0,1,49,137,249,24800,1200000].map(n=>[n,n.toLocaleString('en-US')]));chips('#states',[['away','Not on Classroom'],['on','Extension off'],['empty','Empty history']]);chips('#rough2',[['1','Chalk'],['0','Clean']]);chips('#icons',[['auto','Normal'],['spin','Downloading'],['success','Saved'],['error','Failed'],['dot','Update ready']]);
const sel=(id,f)=>$$(id+' button').forEach(b=>b.classList.toggle('on',f(b.dataset.k)));
function marks(){sel('#sets',k=>k===set);sel('#counts',k=>+k===S.n);sel('#states',k=>k==='on'?!S.on:S[k]);sel('#rough2',k=>(k==='1')===rough);sel('#icons',k=>k===S.icon)}
function table(){const lv=levelOf(S.n);$('#tb').innerHTML=L.map((n,i)=>`<tr class="${lv===i+1?'on':''}" data-n="${n}"><td>${i+1}</td><td>${n.toLocaleString('en-US')}</td><td><input data-l="${i}" maxlength="22" aria-label="Name of level ${i+1}"></td></tr>`).join('');$$('#tb input').forEach((el,i)=>el.value=names[i])}
$('#tb').onclick=e=>{const t=e.target.closest('tr');if(t&&!busy){S.n=+t.dataset.n;still();hist();marks();$$('#tb tr').forEach(x=>x.classList.toggle('on',x===t))}};$('#tb').oninput=e=>{names[+e.target.dataset.l]=e.target.value;if(!busy)still()};
on('#sets',k=>{set=k;names=[...SETS[k]];table();still()});on('#counts',k=>{S.n=+k;busy=false;still();after()});on('#states',k=>{S[k]=!S[k];if(k==='empty'&&S.empty)openAll=true;state();hist()});on('#rough2',k=>{rough=k==='1';still()});on('#icons',k=>{S.icon=k;icon()});

$('#up').onclick=()=>{const lv=levelOf(S.n);levelUp(lv>=20?1:L[lv])};
$$('.sheet').forEach(s=>s.inert=true);table();hist();state();document.fonts.load(`30px "${font}"`,'Level 3').finally(still);still();
