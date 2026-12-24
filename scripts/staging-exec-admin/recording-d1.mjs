// Recording D1 stand-in for the OWNER-RUN administrator provisioning tool. It never talks to Cloudflare.
// The trusted library functions (institutional-enrollment-d1 / institutional-mfa-d1) build their guarded statements against this object; every
// statement is captured with its bound values rendered as SQL literals, so the owner can apply the exact same atomic batch with
// `wrangler d1 execute --file` (one import = all-or-nothing) and then verify the resulting state read-only. Tokens appear only as SHA-256 hashes in the SQL.
export function literal(v){
  if(v===null||v===undefined)return 'NULL';
  if(typeof v==='boolean')return v?'1':'0';
  if(typeof v==='number'){if(!Number.isSafeInteger(v))throw Error('unsupported_number');return String(v);}
  if(typeof v==='string'){if(/\x00/.test(v))throw Error('unsupported_string');return "'"+v.replaceAll("'","''")+"'";}
  if(v instanceof Uint8Array||Array.isArray(v))return "X'"+Buffer.from(v).toString('hex')+"'";
  throw Error('unsupported_value');
}
export function render(sql,args){
  const parts=sql.split('?');if(parts.length-1!==args.length)throw Error('placeholder_mismatch');
  let out=parts[0];for(let i=0;i<args.length;i++)out+=literal(args[i])+parts[i+1];return out;
}
export class RecordingD1{
  constructor(expiry={enrollment:900,setup:600}){this.statements=[];this.expiry=expiry;}
  prepare(sql){const self=this;return {bind(...args){return {sql,args,self};},sql,args:[],self};}
  async batch(stmts){
    const now=Math.floor(Date.now()/1000);
    for(const s of stmts)this.statements.push(render(s.sql,s.args));
    // Stand-in rows so the library can report display-only expiry; success of the real batch is verified remotely afterwards.
    return stmts.map(()=>({success:true,results:[{enrollment_expires_at:now+this.expiry.enrollment,setup_expires_at:now+this.expiry.setup,revision:0}],meta:{changes:1}}));
  }
  sqlText(){return this.statements.map(s=>s.replace(/;\s*$/,'')+';').join('\n')+'\n';}
}
