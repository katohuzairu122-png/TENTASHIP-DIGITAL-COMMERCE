// Read-only, tenant-scoped booking attendance analytics (owner/manager only).
// Reporting basis: scheduled end time, interpreted in each branch's timezone.
// No customer identifiers, reasons or actor data are selected or returned.
import {AUTH,atomic,hashToken,requireId} from './commercial-d1.mjs';
import {ELIGIBLE} from './booking-attendance-d1.mjs';

const KINDS=['appointment','table','room'];
const OUTCOMES=['attended','no_show','awaiting'];
const MAX_DAYS=92,MAX_BRANCHES=100;
const bad=()=>Error('invalid_analytics_filter');

function parseDate(v){
  if(typeof v!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(v))throw bad();
  const [y,m,d]=v.split('-').map(Number),t=Date.UTC(y,m-1,d);
  const c=new Date(t);
  if(y<2000||y>2100||c.getUTCFullYear()!==y||c.getUTCMonth()!==m-1||c.getUTCDate()!==d)throw bad();
  return {y,m,d,day:Math.floor(t/86400000)};
}
function offsetMs(ts,tz){
  const p=Object.fromEntries(new Intl.DateTimeFormat('en-US',{timeZone:tz,hourCycle:'h23',year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',second:'2-digit'}).formatToParts(new Date(ts)).map(x=>[x.type,x.value]));
  return Date.UTC(+p.year,+p.month-1,+p.day,+p.hour,+p.minute,+p.second)-Math.floor(ts/1000)*1000;
}
// Epoch seconds of local midnight at the start of the given calendar date.
export function localMidnight(y,m,d,tz){
  const wall=Date.UTC(y,m-1,d);let t=wall;
  for(let i=0;i<3;i++)t=wall-offsetMs(t,tz);
  return Math.floor(t/1000);
}
function safeZone(tz){try{new Intl.DateTimeFormat('en',{timeZone:tz});return tz;}catch{return 'UTC';}}
const pct=(n,d)=>d>0?{status:'available',value:Math.round(n*10000/d)/100}:{status:'unavailable',value:null};

export async function attendanceAnalytics(db,token,business,f){
  requireId(business);
  if(!f||typeof f!=='object')throw bad();
  const from=parseDate(f.from),to=parseDate(f.to);
  if(to.day<from.day||to.day-from.day+1>MAX_DAYS)throw bad();
  if(f.branch_id!==undefined&&f.branch_id!==null){try{requireId(f.branch_id);}catch{throw bad();}}
  if(f.kind!==undefined&&f.kind!==null&&!KINDS.includes(f.kind))throw bad();
  if(f.outcome!==undefined&&f.outcome!==null&&!OUTCOMES.includes(f.outcome))throw bad();
  const branchId=f.branch_id??null,kind=f.kind??null,outcome=f.outcome??null;
  const hash=await hashToken(token);
  // Step 1: authorize and load this tenant's branches. A foreign branch filter
  // matches no row and is indistinguishable from an unknown one.
  const first=await atomic(db,[
    db.prepare(AUTH).bind(business,hash),
    db.prepare("SELECT b.id,b.name,b.timezone FROM branches b WHERE b.business_id=? AND (? IS NULL OR b.id=?) AND EXISTS("+AUTH+") ORDER BY b.id LIMIT "+(MAX_BRANCHES+1)).bind(business,branchId,branchId,business,hash)
  ]);
  if(first[0].results.length!==1)throw Error('not_found');
  const branches=first[1].results;
  if(branchId!==null&&branches.length!==1)throw bad();
  if(branches.length>MAX_BRANCHES)throw bad();
  const windows=branches.map(b=>{const tz=safeZone(b.timezone);return {b:b.id,lo:localMidnight(from.y,from.m,from.d,tz),hi:localMidnight(...(()=>{const n=new Date(Date.UTC(to.y,to.m-1,to.d+1));return [n.getUTCFullYear(),n.getUTCMonth()+1,n.getUTCDate()];})(),tz)};});
  if(!windows.length)return finish(from,to,f,[],branches);
  const second=await atomic(db,[
    db.prepare(AUTH).bind(business,hash),
    db.prepare(`
      WITH w AS (
        SELECT json_extract(value,'$.b') AS branch_id,
               json_extract(value,'$.lo') AS lo,
               json_extract(value,'$.hi') AS hi
        FROM json_each(?)
      )
      SELECT r.branch_id, r.kind,
             COUNT(*) AS eligible,
             COALESCE(SUM(o.outcome='attended'),0) AS attended,
             COALESCE(SUM(o.outcome='no_show'),0) AS no_show
      FROM commercial_requests r
      JOIN w ON w.branch_id=r.branch_id AND r.ends_at>=w.lo AND r.ends_at<w.hi
      LEFT JOIN booking_attendance_outcomes o
        ON o.business_id=r.business_id AND o.request_id=r.id
      WHERE r.business_id=?
        AND ${ELIGIBLE}
        AND (? IS NULL OR r.kind=?)
        AND (? IS NULL
             OR (?='attended' AND o.outcome='attended')
             OR (?='no_show' AND o.outcome='no_show')
             OR (?='awaiting' AND o.request_id IS NULL))
        AND EXISTS(${AUTH})
      GROUP BY r.branch_id,r.kind
      ORDER BY r.branch_id,r.kind
      LIMIT 300
    `).bind(JSON.stringify(windows),business,kind,kind,outcome,outcome,outcome,outcome,business,hash)
  ]);
  if(second[0].results.length!==1)throw Error('not_found');
  return finish(from,to,f,second[1].results,branches);
}
function finish(from,to,f,rows,branches){
  const sum=a=>{const e=a.reduce((n,x)=>n+x.eligible,0),at=a.reduce((n,x)=>n+x.attended,0),ns=a.reduce((n,x)=>n+x.no_show,0),rec=at+ns;
    return {eligible:e,recorded:rec,attended:at,no_show:ns,awaiting:e-rec,attendance_rate:pct(at,rec),no_show_rate:pct(ns,rec),recording_coverage:pct(rec,e)};};
  const group=key=>{const m=new Map();for(const r of rows){if(!m.has(r[key]))m.set(r[key],[]);m.get(r[key]).push(r);}return m;};
  const byKind=[...group('kind')].sort(([x],[y])=>x<y?-1:1).map(([k,a])=>({kind:k,...sum(a)}));
  const byBranch=[...group('branch_id')].map(([id,a])=>({branch_id:id,name:branches.find(b=>b.id===id)?.name??'',timezone:branches.find(b=>b.id===id)?.timezone??'UTC',...sum(a)}));
  return {
    basis:'scheduled_end_time_branch_timezone',
    from:f.from,to:f.to,
    filters:{branch_id:f.branch_id??null,kind:f.kind??null,outcome:f.outcome??null},
    definitions:{recorded:'attended + no_show',attendance_rate:'attended / recorded × 100',no_show_rate:'no_show / recorded × 100',recording_coverage:'recorded / eligible × 100',eligible:'confirmed or completed appointment, table or room bookings whose scheduled end has passed'},
    indicators:sum(rows),by_kind:byKind,by_branch:byBranch,
    customer_data:false,penalties_applied:false
  };
}
