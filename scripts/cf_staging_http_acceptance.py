"""External HTTPS denial probe. No cookies, credentials, OTPs or mutations.

Run from a network with public DNS and HTTPS access. A DNS/TLS/network failure
is a failed test, not proof that Access denied an HTTP request.
"""
import json
import ssl
import sys
from urllib.error import HTTPError, URLError
from urllib.parse import urlsplit
from urllib.request import (HTTPRedirectHandler, HTTPSHandler, Request,
                            build_opener)

HOST = "commerce-staging.tentaship.com"
ISSUER = "infinicus-security-preview-pages.cloudflareaccess.com"
PATHS = ("/merchant/personal", "/merchant/orders", "/platform",
         "/platform/governance", "/assets/orders.js", "/orders.html",
         "/assets/pcom-identity.js", "/api/v1/institutional/session",
         "/api/v1/pcom/account", "/media/"+"0"*32)

class NoRedirect(HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        return None

def probe(opener, path):
    request = Request("https://"+HOST+path,
                      headers={"User-Agent":"TCDC-staging-denial-probe/1",
                               "Cache-Control":"no-cache"}, method="GET")
    try:
        response = opener.open(request, timeout=15)
    except HTTPError as exc:
        response = exc
    except (URLError, TimeoutError, OSError) as exc:
        return {"path":path,"passed":False,"error":type(exc).__name__}
    with response:
        code = response.code
        location = urlsplit(response.headers.get("Location",""))
        # Do not print Location queries (may contain Access request metadata).
        redirect = code in (301,302,303,307,308) and (
            location.scheme == "https" and location.netloc == ISSUER and
            location.path.startswith("/cdn-cgi/access/"))
        denial = code in (401,403)
        return {"path":path,"http_status":code,"access_redirect":redirect,
                "explicit_denial":denial,"passed":redirect or denial}

def main():
    opener=build_opener(NoRedirect(),HTTPSHandler(context=ssl.create_default_context()))
    results=[probe(opener,p) for p in PATHS]
    # Explicit denials alone prove HTTP rejection, not the edge login flow.
    edge_observed=any(r.get("access_redirect") for r in results)
    report={"hostname":HOST,"checks":results,"edge_login_redirect_observed":edge_observed,
            "passed":all(r["passed"] for r in results) and edge_observed,
            "authenticated_application_acceptance":False}
    print(json.dumps(report,indent=2))
    return 0 if report["passed"] else 1

if __name__=="__main__":
    sys.exit(main())
