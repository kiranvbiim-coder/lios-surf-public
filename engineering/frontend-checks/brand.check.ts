import { brand } from "../../src/brand";
for (const [i,o] of [["import('omp');","import('omp');"],["run omp join","run LiOS join"],["It is omp.","It is LiOS."],["my.omp.sh","the built-in address"],["`omp browser-relay install`","`LiOS browser-relay install`"]] as [string,string][]) { const r=brand(i); if(r!==o) console.log("FAIL",i,"=>",r); }
console.log("brand done");
