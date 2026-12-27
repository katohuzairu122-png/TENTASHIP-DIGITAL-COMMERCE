// Exits 0 only when every release gate is 'passed' with evidence. Used by the production workflow in deploy mode; prints gate names and statuses only.
import {readFileSync} from 'node:fs';
const file=process.argv[2]||new URL('./GATES.json',import.meta.url).pathname;
const g=JSON.parse(readFileSync(file,'utf8')).gates,open=Object.entries(g).filter(([,v])=>v.status!=='passed'||typeof v.evidence!=='string'||v.evidence.trim().length<8);
if(!Object.keys(g).length||open.length){console.error('STOP: production deployment is disabled; '+open.length+' mandatory gate(s) not passed: '+open.map(([k])=>k).join(', '));process.exit(1);}
console.log('all '+Object.keys(g).length+' release gates passed');
