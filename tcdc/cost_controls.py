"""Explicit scenario-only costing. No billing API, prices, purchasing or authorization."""
import re

UNITS=frozenset(('compute_seconds','connection_seconds','storage_byte_hours',
                 'egress_bytes','requests','worker_seconds','object_operations'))


def estimate(*, currency, period, lines, budget_minor=None):
    """Integer quantities and rate fractions in currency minor units; ceil each line.

    Quantities must be supplied for the same explicit scenario period. Snapshot
    bytes, process elapsed time and provider billing quantities are not interchangeable.
    """
    if not isinstance(currency,str) or not re.fullmatch('[A-Z]{3}',currency):
        raise ValueError('Invalid scenario currency code')
    if period not in ('hour','day','month','custom'):
        raise ValueError('Explicit scenario period required')
    if not isinstance(lines,list) or not 1<=len(lines)<=len(UNITS):
        raise ValueError('Invalid cost scenario lines')
    if budget_minor is not None and (type(budget_minor) is not int or not 0<=budget_minor<=10**18):
        raise ValueError('Invalid scenario budget')
    seen=set();out=[]
    for line in lines:
        if not isinstance(line,dict) or set(line)!= {'unit','quantity','rate_minor','rate_units'}:
            raise ValueError('Explicit scenario quantity and rate required')
        unit=line['unit']
        if not isinstance(unit,str) or unit not in UNITS or unit in seen:
            raise ValueError('Invalid or duplicate usage unit')
        seen.add(unit)
        q,r,n=(line[k] for k in ('quantity','rate_minor','rate_units'))
        if any(type(v) is not int or not 0<=v<=10**18 for v in (q,r,n)) or n==0:
            raise ValueError('Invalid integer usage or rate')
        out.append(dict(line,estimated_minor=(q*r+n-1)//n))
    total=sum(x['estimated_minor'] for x in out)
    return {'scope':'user_supplied_scenario_only','currency':currency,'period':period,
            'lines':out,'estimated_minor':total,'actual_minor':None,
            'budget_minor':budget_minor,'over_budget':None if budget_minor is None else total>budget_minor,
            'spend_authorized':False,'provider_connected':False}
