// Pure service interval checks used before any D1 allocation. A timezone
// transition near a booking is rejected conservatively.
export function serviceInterval(rule,start,end,{walkIn=false}={}){
 const integer=n=>Number.isSafeInteger(n);
 if(!integer(start)||!integer(end)||start<=0||end<=start||end>4102444800)throw Error('invalid_service_interval');
 if(!['appointment','hybrid','mobile'].includes(rule.mode)&&!walkIn||walkIn&&!['walk_in','hybrid'].includes(rule.mode))throw Error('service_mode_restricted');
 if(start%60!==0||end-start!==rule.duration*60)throw Error('service_duration_restricted');
 const lo=start-rule.buffer_before*60,hi=end+rule.buffer_after*60;
 if(lo<=0||hi>4102444800)throw Error('invalid_service_interval');
 const fmt=new Intl.DateTimeFormat('en-US',{timeZone:rule.timezone,year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',hourCycle:'h23',weekday:'short'});
 const weekdays={Mon:0,Tue:1,Wed:2,Thu:3,Fri:4,Sat:5,Sun:6};
 const get=t=>{
  const p=Object.fromEntries(fmt.formatToParts(new Date(t*1000)).map(v=>[v.type,v.value]));
  const epoch=Date.UTC(Number(p.year),Number(p.month)-1,Number(p.day),Number(p.hour),Number(p.minute))/1000;
  return {day:weekdays[p.weekday],minute:Number(p.hour)*60+Number(p.minute),date:p.year+'-'+p.month+'-'+p.day,offset:epoch-t};
 };
 const windows=typeof rule.windows==='string'?JSON.parse(rule.windows):rule.windows;
 const closed=typeof rule.closed_dates==='string'?JSON.parse(rule.closed_dates):rule.closed_dates;
 if(!Array.isArray(windows)||!Array.isArray(closed))throw Error('invalid_service_rule');
 const first=get(lo).offset;
 // A crossing or nearby daylight-saving transition has uncertain local
 // semantics for merchant availability; reject it rather than guess.
 for(let t=lo-10800;t<=hi+10800;t+=60)if(t>0&&t<4102444800&&get(t).offset!==first)throw Error('ambiguous_service_time');
 for(let t=lo;t<hi;t+=60){
  const local=get(t);
  if(closed.includes(local.date)||!windows.some(w=>w.day===local.day&&w.start_minute<=local.minute&&local.minute<w.end_minute))throw Error('outside_service_window');
 }
 return {occupied_from:lo,occupied_until:hi};
}
