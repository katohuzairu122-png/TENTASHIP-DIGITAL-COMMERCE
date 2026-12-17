"""One-way synthetic institutional authority boundary.

No provider, production authority or migration. Existing system_metadata is the
durable workspace switch. Authorization runs inside the domain transaction.
"""
from .identity import Fault, now, write
from .institutional_identity import guard

MODE_KEY='institutional_authority_mode'
MODE='named_mfa_v1'
PREFIX='institutional:'
READ=frozenset(('overview.read','controls.read','businesses.read','incidents.read','audit.read','privacy.read','policies.read'))
WRITE=frozenset(('controls.write','businesses.write','incidents.write','privacy.write','policies.write','policy_review.write'))
SCOPES={
 'operator':READ|WRITE|frozenset(('pcom.write',)),
 'auditor':READ,
 'incident_responder':frozenset(('incidents.read','incidents.write')),
 'privacy_reviewer':frozenset(('privacy.read','privacy.write','policies.read','policy_review.write')),
 'audit_reviewer':frozenset(('audit.read',)),
}


def named_mode(c):
    r=c.execute('SELECT value FROM system_metadata WHERE key=?',(MODE_KEY,)).fetchone()
    if not r:return False
    if r[0]!=MODE:raise Fault(403,'institutional_unavailable')
    return True


def legacy_allowed(c):
    guard(c)
    if named_mode(c):raise Fault(403,'legacy_authority_disabled')


def legacy_operator(c,actor):
    legacy_allowed(c)
    if actor.startswith(PREFIX):raise Fault(403,'reserved_actor_namespace')


def named_actor(c,service,token,scope,mutate=False):
    if service is None:raise Fault(401,'platform_authentication_required')
    try:r=service._session(c,token)
    except Fault as ex:
        if ex.status==401:raise Fault(401,'platform_authentication_required') from None
        raise
    allowed=SCOPES.get(r['role'],frozenset())
    if scope not in allowed or (mutate and scope not in WRITE|frozenset(('pcom.write',))):
        raise Fault(403,'platform_forbidden')
    return {'id':PREFIX+r['id'],'account_id':r['id'],'label':r['label'],'role':r['role'],
            'authentication':'named_mfa','permissions':sorted(allowed)}


def activate(service,token):
    """Trusted synthetic operator method only; never exposed as an HTTP route.

    Requires a live MFA operator session, disables all legacy credentials in the
    same transaction, and cannot be reversed by the application.
    """
    from .platform import audit
    service.assert_config(service.cfg)
    with write(service.path) as c:
        guard(c)
        actor=named_actor(c,service,token,'controls.write',True)
        if named_mode(c):raise Fault(409,'transition_not_allowed')
        t=now()
        c.execute('INSERT INTO system_metadata(key,value) VALUES (?,?)',(MODE_KEY,MODE))
        count=c.execute('UPDATE platform_credentials SET revoked_at=? WHERE revoked_at IS NULL',(t,)).rowcount
        audit(c,actor['id'],'authority.named_mfa.enable','institutional_authority_mode','Synthetic named MFA authority enabled')
        return {'mode':MODE,'legacy_revoked':count,'production_authorized':False}
