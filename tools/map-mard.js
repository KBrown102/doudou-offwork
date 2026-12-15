const fs=require('fs');
const root=process.argv[2], gen=process.argv[3];
const win={}; new Function('window', fs.readFileSync(gen+'/palettes.js','utf8'))(win);
const MARD=win.PALETTE_DEFS['mard291'].colors;
const pal=JSON.parse(fs.readFileSync(root+'/web/data/palette.json','utf8'));
const toRgb=h=>[1,3,5].map(i=>parseInt(h.substr(i,2),16));
const d=(a,b)=>Math.sqrt((a[0]-b[0])**2+(a[1]-b[1])**2+(a[2]-b[2])**2);
const rows=[]; let sum=0, worst=0;
for(const [code,hex] of Object.entries(pal)){
  if(!hex||code==='7000') continue;
  const c=toRgb(hex);
  let best=null,bd=1e9;
  for(const m of MARD){ const md=d(c,toRgb(m.hex)); if(md<bd){bd=md;best=m;} }
  rows.push({code,hex,near:best.code,nearHex:best.hex,name:best.name,dist:Math.round(bd)});
  sum+=bd; worst=Math.max(worst,bd);
}
rows.sort((a,b)=>b.dist-a.dist);
console.log('码数',rows.length,'平均RGB距离',Math.round(sum/rows.length),'最大',Math.round(worst));
console.log('最接近的 5 个:', rows.slice(-5).map(r=>`${r.code}=${r.hex}→${r.near}(${r.dist})`).join('  '));
console.log('偏差最大的 5 个:', rows.slice(0,5).map(r=>`${r.code}=${r.hex}→${r.near}${r.nearHex}(${r.dist})`).join('  '));
const close=rows.filter(r=>r.dist<=24).length;
console.log('距离<=24 的码数', close, '/', rows.length);
fs.writeFileSync(root+'/web/data/bead-mard-map.json', JSON.stringify(rows,null,1));