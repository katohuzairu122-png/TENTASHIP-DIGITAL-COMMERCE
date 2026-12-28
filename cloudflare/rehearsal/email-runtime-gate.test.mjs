import {test} from 'node:test';
import assert from 'node:assert/strict';
import {disabledMailer,syntheticMailer,enforceRuntimeEmailVerification as gate} from './email-d1.mjs';
import {resendMailer} from './resend-email-d1.mjs';
test('public registration cannot bypass verification when delivery is disabled or misconfigured',async()=>{
 for(const [m,options] of [[disabledMailer,{publicProduction:true}],[disabledMailer,{configuredResend:true}],[undefined,{publicProduction:true}],[syntheticMailer(),{publicProduction:true}],[{mode:'provider',provider:'other'},{publicProduction:true}]]){
  const guarded=gate(m,options);assert.equal(guarded.mode,'disabled');assert.equal(guarded.requireVerification,true);assert.equal((await guarded.send({})).delivered,false);
 }
});
test('real configured Resend and local synthetic behavior stay unchanged',()=>{
 const real=resendMailer({apiKey:'re_'+'x'.repeat(32),baseUrl:'https://tentaship.uk',fetchImpl:async()=>{throw Error('network not used')}}),synthetic=syntheticMailer();
 assert.equal(gate(real,{publicProduction:true}),real);assert.equal(gate(real,{configuredResend:true}),real);
 assert.equal(gate(synthetic),synthetic);assert.equal(gate(disabledMailer),disabledMailer);
 assert.equal(disabledMailer.requireVerification,undefined,'fallback must not mutate the global disabled mailer');
});
