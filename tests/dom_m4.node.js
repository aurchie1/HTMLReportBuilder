const {JSDOM}=require("jsdom"),path=require("path");
(async()=>{const dom=await JSDOM.fromFile(path.join(process.argv[2],"tests","test_m4.html"),{runScripts:"dangerously",resources:"usable",pretendToBeVisual:true});
const w=dom.window;await new Promise(r=>w.addEventListener("load",r));await new Promise(r=>setTimeout(r,400));
const res=w.__M4__||[];let bad=0;for(const r of res){if(!r.ok)bad++;console.log((r.ok?"PASS ":"FAIL ")+r.name+(r.detail?"  ["+(typeof r.detail==="string"?r.detail:JSON.stringify(r.detail)).slice(0,260)+"]":""))}
console.log(bad?`\n${bad} FAILED`:`\nall ${res.length} passed`);process.exit(bad?1:0)})();
