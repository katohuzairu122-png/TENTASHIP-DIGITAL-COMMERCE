import test from 'node:test';
import assert from 'node:assert/strict';
import {counterQuote} from './commerce-lifecycle-d1.mjs';

test('Counteroffer rejects invalid inputs before database access',async()=>{
  const db={
    prepare(){throw Error('unexpected_database_access');}
  };

  const id='a'.repeat(32);
  const secret='b'.repeat(64);

  const valid={
    expected_revision:1,
    amount_minor:500,
    currency:'USD',
    terms:'Revised quotation'
  };

  for(const change of [
    {amount_minor:0},
    {amount_minor:-1},
    {amount_minor:1.5},
    {amount_minor:1000000000001},
    {amount_minor:'500'},
    {currency:'usd'},
    {currency:'US'},
    {terms:'x'.repeat(1001)},
    {terms:null}
  ]){
    await assert.rejects(
      counterQuote(db,id,secret,{...valid,...change}),
      {message:'invalid_counteroffer'}
    );
  }

  await assert.rejects(
    counterQuote(db,id,'invalid',valid),
    {message:'not_found'}
  );

  await assert.rejects(
    counterQuote(db,id,secret,{
      ...valid,expected_revision:0
    }),
    {message:'invalid_revision'}
  );
});
