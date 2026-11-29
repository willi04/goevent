"""
middleware/security_headers.py
Ajoute les en-têtes de sécurité HTTP à chaque réponse (CSP, HSTS, anti-clickjacking...).
"""
from starlette.middleware.base import BaseHTTPMiddleware
from fastapi import Request


class SecurityHeadersMiddleware(BaseHTTPMiddleware):
    async def dispatch(self, request: Request, call_next):
        response = await call_next(request)
        # L'API ne sert que du JSON, des images, PDF, CSV et .ics (le front est sur Vercel, avec sa
        # propre CSP dans web/vercel.json) : aucune ressource à autoriser. Exception : la
        # documentation interactive FastAPI (/docs, /redoc), qui charge Swagger UI depuis jsDelivr.
        if request.url.path in ("/docs", "/redoc", "/docs/oauth2-redirect"):
            csp = ("default-src 'self'; script-src 'self' 'unsafe-inline' https://cdn.jsdelivr.net; "
                   "style-src 'self' 'unsafe-inline' https://cdn.jsdelivr.net; img-src 'self' data: https:; "
                   "frame-ancestors 'none'; object-src 'none'")
        else:
            csp = "default-src 'none'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'"
        response.headers["Content-Security-Policy"] = csp
        response.headers["X-Content-Type-Options"] = "nosniff"
        response.headers["X-Frame-Options"] = "DENY"
        response.headers["X-XSS-Protection"] = "1; mode=block"
        response.headers["Referrer-Policy"] = "strict-origin-when-cross-origin"
        response.headers["Strict-Transport-Security"] = "max-age=31536000; includeSubDomains; preload"
        return response
