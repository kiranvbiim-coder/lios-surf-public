import { maskName } from "../../src/mask";
const enc=new TextEncoder(), dec=new TextDecoder();
const run=(s:string)=>dec.decode(maskName(enc.encode(s),true).out);
const cases:[string,string][]=[["Join from another terminal: omp join","Join from another terminal: lio join"],["Wrapping up your 2026 in omp…","Wrapping up your 2026 in lio…"],["OMP-native scans","LIO-native scans"],["my.omp.sh/#abc","my.omp.sh/#abc"],["~/.omp/agent","~/.omp/agent"],["compile ompx comp","compile ompx comp"],["Omp rocks, OMP too","Lio rocks, LIO too"]];
let bad=0; for(const [i,o] of cases){ const r=run(i); if(r!==o){bad++;console.log("FAIL",i,"=>",r,"want",o);} }
// split across chunks
let a=maskName(enc.encode("run om"),false); let b=maskName(new Uint8Array([...a.held,...enc.encode("p now")]),true);
console.log("chunked:",dec.decode(a.out)+dec.decode(b.out)); if(dec.decode(a.out)+dec.decode(b.out)!=="run lio now")bad++;
console.log(bad?"FAILED":"all ok");
for (const [i,o] of [["import('omp');","import('omp');"],["use \"omp\" now","use \"omp\" now"],["I like omp.","I like lio."],["see omp.sh","see omp.sh"]] as [string,string][]) { const r=dec.decode(maskName(enc.encode(i),true).out); if(r!==o){console.log("FAIL2",i,r); process.exitCode=1;} }
console.log("extra ok");
