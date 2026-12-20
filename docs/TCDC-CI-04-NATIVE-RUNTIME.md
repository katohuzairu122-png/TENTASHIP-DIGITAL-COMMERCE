# TCDC-CI-04 — native runtime work in progress

The service-rule module is a guarded implementation draft. It is deliberately not imported into the Worker route table. CircleCI pipeline #7 exposed the route and found a browser regression: the merchant UI lost its existing unavailable-schedule note before the native booking allocation path was implemented. This follow-up restores the prior route behavior.

Remaining work: native booking submission and publication discovery for service rules, atomic allocation and conflict protection, walk-in transitions, shared capacity, tenant and revision tests, three-browser acceptance, and hosted verification. The source module has passed syntax validation only; it is not certified or active. No staging or production change.
