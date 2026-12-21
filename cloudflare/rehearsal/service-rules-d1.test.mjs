import test from 'node:test';
import assert from 'node:assert/strict';
import {validateServiceRule} from './service-rules-d1.mjs';
const id='a'.repeat(32);
const base=()=>({entry_id:id,timezone:'UTC',mode:'appointment',duration:60,buffer_before:10,buffer_after:10,windows:[{day:0,start_minute:540,end_minute:1020}],closed_dates:['2027-01-01'],expected_revision:0});
test('service rules accept valid local calendar and canonicalize closures',()=>{
 const v=validateServiceRule({...base(),closed_dates:['2027-01-01','2027-01-01','2026-12-25']});
 assert.deepEqual(JSON.parse(v.closed),['2026-12-25','2027-01-01']);
});
test('service rules reject invalid calendar, overlap and duration',()=>{
 for(const date of ['2026-02-29','2026-13-01','01-01-2027','2027-01-01x']){
  assert.throws(()=>validateServiceRule({...base(),closed_dates:[date]}));
 }
 assert.throws(()=>validateServiceRule({...base(),duration:0}));
 assert.throws(()=>validateServiceRule({...base(),windows:[{day:0,start_minute:540,end_minute:600},{day:0,start_minute:599,end_minute:650}]}));
 assert.throws(()=>validateServiceRule({...base(),expected_revision:-1}));
});
