Report Hub tests (build-time only; nothing here ships inside a report)

Node (v20+):   node test_m1.js | node test_m2.js [--perf] | node test_m3.js
Python refs:   python3 make_reference*.py   (needs numpy, pandas, scipy) regenerates reference_*.json
Browser:       open test_m1.html | test_m2.html | test_m3.html (select the files they list) | test_m4.html (no files needed)
DOM in Node:   npm i jsdom (dev only, NOT shipped), then
               node dom_m4.node.js <path-to-ReportHub>        runs test_m4.html (simulated drag-and-drop events) in jsdom
               node dom_m4_demo.node.js <path-to-ReportHub>   smoke-loads m4_demo.html
jsdom is not a browser: it checks logic, events and DOM state, not layout, painting or real Worker/drag behaviour.
