import { chromium } from '@playwright/test';
const b = await chromium.launch({ channel:'chromium', args:['--enable-gpu','--ignore-gpu-blocklist','--use-angle=d3d11'] });
const p = await b.newPage({ viewport:{width:1440,height:900} });
p.on('console', m=>m.type()!=='log'&&console.log('CONSOLE',m.type(),m.text())); p.on('pageerror',e=>console.log('ERR',e.message));
await p.goto('http://localhost:4173/?grid=high');
const insp=()=>p.evaluate(()=>{const s=window.aeroTunnel.inspect();return {...s,polar:undefined,telemetry:{cd:s.telemetry?.cd,cl:s.telemetry?.cl,dn:s.telemetry?.downforceKg,parts:s.telemetry?.parts.map(x=>x.name+' '+x.drag.toFixed(2)+' '+x.lift.toFixed(2)).join('|')}}});
const S=(n)=>p.screenshot({path:`C:/Users/solim/AppData/Local/Temp/aero-${n}.png`});
await p.click('[data-profile=gt3]'); await p.click('#tracers'); await p.waitForTimeout(6000);
console.log(JSON.stringify(await p.evaluate(()=>window.aeroTunnel.inspectTracers())), JSON.stringify(await insp()));
await S('piv-smoke');
await p.click('[data-mode=pressure]'); await p.waitForTimeout(300); await S('piv-pressure');
await p.click('[data-profile=fancar]'); await p.waitForTimeout(8000); console.log('sealed',JSON.stringify(await insp())); await S('fan-sealed');
await p.click('#skirts'); await p.waitForTimeout(8000); console.log('raised',JSON.stringify(await insp())); await S('fan-raised');
await p.click('#tracers'); await p.click('[data-mode=smoke]');
await p.click('[data-profile=truck]'); await p.waitForTimeout(8000); console.log('truck',JSON.stringify(await insp())); await S('truck');
await p.click('#sculpt-seed'); await p.waitForTimeout(8000); console.log('truck+sp',JSON.stringify(await insp())); await S('truck-sp');
for (const id of ['gt3','airfoil','fancar']) { await p.click(`[data-profile=${id}]`); await p.click('#polar-run'); const t=Date.now(); if(id=='gt3'){await p.waitForTimeout(25000); await S('sweep-mid');}
 await p.waitForFunction(()=>!window.aeroTunnel.inspect().sweeping,null,{timeout:200000}); await p.waitForTimeout(300); const s=await p.evaluate(()=>window.aeroTunnel.inspect());
 console.log(id,(Date.now()-t)/1000,'s fps',s.fps.toFixed(1),s.polar.points.map(q=>`${q.angle}:${q.telemetry.cd.toFixed(3)}/${q.telemetry.cl.toFixed(3)}/${q.telemetry.efficiency.toFixed(2)}`).join(' '), p.url()); await S('sweep-'+id);}
await b.close();
