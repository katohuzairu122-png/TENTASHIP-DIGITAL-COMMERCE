import test from 'node:test';
import assert from 'node:assert/strict';
import {reconcileFinance} from './checkout-finance-http-d1.mjs';

const id='a'.repeat(32);

test('Reconciliation rejects invalid financial inputs before database access',async()=>{
 const db={
  prepare(){
   throw Error('unexpected_database_access');
  }
 };

 const valid={
  currency:'KWD',
  external_received_minor:1000,
  external_refunded_minor:100
 };

 const invalid=[
  {...valid,external_received_minor:-1},
  {...valid,external_received_minor:1.5},
  {...valid,external_received_minor:100000000000001},
  {...valid,external_refunded_minor:1001},
  {...valid,external_refunded_minor:-1},
  {...valid,external_refunded_minor:'100'},
  {...valid,unexpected:true},
  {currency:'KWD'},
  null,
  []
 ];

 for(const payload of invalid){
  await assert.rejects(
   ()=>reconcileFinance(db,'unused',id,id,payload),
   /invalid_reconciliation/
  );
 }
});
