import test from 'node:test';
import assert from 'node:assert/strict';
import {serviceInterval} from './service-interval-d1.mjs';
const base=()=>({mode:'appointment',duration:60,buffer_before:10,buffer_after:10,timezone:'UTC',windows:[{day:0,start_minute:0,end_minute:1440}],closed_dates:[]});
const monday=Date.parse('2026-12-21T12:00:00Z')/1000;
test('buffers and service window are enforced across occupied minutes',()=>{
 assert.deepEqual(serviceInterval(base(),monday,monday+3600),{occupied_from:monday-600,occupied_until:monday+4200});
 assert.throws(()=>serviceInterval({...base(),windows:[{day:0,start_minute:720,end_minute:780}]},monday,monday+3600),/outside_service_window/);
 assert.throws(()=>serviceInterval({...base(),closed_dates:['2026-12-21']},monday,monday+3600),/outside_service_window/);
});
test('mode and duration gates fail closed',()=>{
 assert.throws(()=>serviceInterval(base(),monday+30,monday+3630),/service_duration_restricted/);
 assert.throws(()=>serviceInterval({...base(),mode:'walk_in'},monday,monday+3600),/service_mode_restricted/);
 assert.deepEqual(serviceInterval({...base(),mode:'walk_in'},monday,monday+3600,{walkIn:true}).occupied_from,monday-600);
});
test('timezone transitions and closed local dates are rejected',()=>{
 const t=Date.parse('2027-11-07T06:00:00Z')/1000;
 const rule={...base(),timezone:'America/New_York',windows:Array.from({length:7},(_,day)=>({day,start_minute:0,end_minute:1440}))};
 assert.throws(()=>serviceInterval(rule,t,t+3600),/ambiguous_service_time/);
 const q=Date.parse('2026-12-21T22:00:00Z')/1000;
 assert.throws(()=>serviceInterval({...rule,closed_dates:['2026-12-21']},q,q+3600),/outside_service_window/);
});
