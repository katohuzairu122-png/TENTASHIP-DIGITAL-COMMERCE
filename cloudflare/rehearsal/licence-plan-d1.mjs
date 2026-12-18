// Trusted local OS boundary only. Never mount this module on a merchant route.
import {GUARD,atomic,requireId} from './commercial-d1.mjs';
const plans=Object.freeze({starter:[2,1,10],growth:[10,5,100],white_label:[25,10,250],enterprise:[100,100,500]});
const legacy="NOT EXISTS(SELECT 1 FROM system_metadata WHERE key='institutional_authority_mode') AND "+GUARD;
function name(v){if(typeof v!=='string'||![...v.trim()].length||[...v.trim()].length>120||/[\x00-\x1f\ud800-\udfff]/u.test(v))throw Error('invalid_name');return v.trim();}
const quotas="(SELECT COUNT(*) FROM catalogues WHERE business_id=b.id)<=? AND (SELECT COUNT(*) FROM branches WHERE business_id=b.id)<=? AND (SELECT COUNT(*) FROM qr_destinations WHERE business_id=b.id)<=?";
const snapshot="json_object('business_id',l.business_id,'plan_id',l.plan_id,'plan_version',l.plan_version,'status',l.status,'starts_at',l.starts_at,'expires_at',l.expires_at,'revision',l.revision,'deployment_mode',l.deployment_mode)";
export async function assignLicencePlanLocal(db,business,action,expected,operator,reason,{plan_id,days=null,deployment_mode=null}={}){
  requireId(business);operator=name(operator);reason=name(reason);
  if(operator.startsWith('institutional:')||!Object.hasOwn(plans,plan_id)||!Number.isSafeInteger(expected)||!['issue','change_plan'].includes(action))throw Error('invalid_licence_terms');
  if(deployment_mode!==null&&!['shared','dedicated_requested'].includes(deployment_mode)||deployment_mode==='dedicated_requested'&&plan_id!=='enterprise')throw Error('invalid_deployment_mode');
  let write;
  if(action==='issue'){
    if(expected!==0||!Number.isInteger(days)||days<1||days>366)throw Error('invalid_licence_terms');
    write=db.prepare("INSERT INTO commercial_licences SELECT b.id,?,1,'active',unixepoch(),unixepoch()+?,1,? FROM businesses b WHERE b.id=? AND "+legacy+" AND "+quotas+" AND NOT EXISTS(SELECT 1 FROM commercial_licences l WHERE l.business_id=b.id) RETURNING *").bind(plan_id,days*86400,deployment_mode??'shared',business,...plans[plan_id]);
  }else{
    if(expected<1||days!==null)throw Error('invalid_licence_terms');
    write=db.prepare("UPDATE commercial_licences SET plan_id=?,deployment_mode=COALESCE(?,deployment_mode),revision=revision+1 WHERE business_id=? AND revision=? AND status='active' AND starts_at<=unixepoch() AND expires_at>unixepoch() AND (plan_id<>? OR deployment_mode<>COALESCE(?,deployment_mode)) AND (COALESCE(?,deployment_mode)='shared' OR ?='enterprise') AND "+legacy+" AND EXISTS(SELECT 1 FROM businesses b WHERE b.id=commercial_licences.business_id AND "+quotas+") RETURNING *").bind(plan_id,deployment_mode,business,expected,plan_id,deployment_mode,deployment_mode,plan_id,...plans[plan_id]);
  }
  const r=await atomic(db,[write,db.prepare("INSERT INTO licence_events(business_id,revision,action,operator,reason,snapshot,created_at) SELECT l.business_id,l.revision,?,?,?,"+snapshot+",unixepoch() FROM commercial_licences l WHERE l.business_id=? AND l.revision=? AND changes()=1").bind(action,operator,reason,business,expected+1)]);
  if(r[0].results.length!==1)throw Error('licence_unavailable_or_stale');
  return {...r[0].results[0],billing_live:false,dedicated_provisioned:false};
}
