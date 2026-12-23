import { NextRequest, NextResponse } from "next/server";
import { checkCsrf, resolveAllowedOrigins } from "@/lib/csrf";
import { generateNonce, buildCsp, NONCE_HEADER } from "@/lib/csp";
import { runWithCorrelation, getCorrelationId } from "@/lib/correlation";

const REQUEST_ID_HEADER = "X-Request-ID";

/**
 * Ensure every response carries the correlation ID used for server-side logs
 * so clients can quote it when reporting issues (#611).
 */
function attachRequestId(response: NextResponse): NextResponse {
  const correlationId = getCorrelationId();
  if (correlationId) {
    response.headers.set(REQUEST_ID_HEADER, correlationId);
  }
  return response;
}

/**
 * Attach the Content-Security-Policy header and the forwarding nonce header
 * to any response.  The nonce is sent to the Next.js layout via `x-nonce` so
 * that server components can embed it in `<script nonce="…">` tags.
 */
function attachCsp(response: NextResponse, nonce: string): NextResponse {
  const csp = buildCsp({ nonce, reportUri: "/api/csp-report" });
  response.headers.set("Content-Security-Policy", csp);
  // The layout reads this header to inject the nonce into the HTML.
  response.headers.set(NONCE_HEADER, nonce);
  return response;
}

export function middleware(request: NextRequest) {
  // Reuse an incoming correlation ID if present, otherwise generate a new one,
  // and run the rest of the middleware inside that correlation context so the
  // ID returned to the client matches the one used in server-side logs (#611).
  const incomingRequestId = request.headers.get(REQUEST_ID_HEADER);
  return runWithCorrelation(incomingRequestId, () => {
    const origin = request.headers.get("origin");
    // A fresh nonce is generated for every request so an attacker cannot replay it.
    const nonce = generateNonce();

    const allowedOrigins = resolveAllowedOrigins();

    // CSRF: cookie-authenticated mutations must come from an allowed origin (#104).
    if (request.nextUrl.pathname.startsWith("/api/")) {
      const csrf = checkCsrf({
        method: request.method,
        pathname: request.nextUrl.pathname,
        headers: request.headers,
        requestOrigin: request.nextUrl.origin,
        allowedOrigins,
      });
      if (!csrf.ok) {
        console.warn(
          `[csrf] blocked ${request.method} ${request.nextUrl.pathname}: ${csrf.reason}`
        );
        return attachRequestId(
          NextResponse.json(
            { success: false, error: "CSRF validation failed" },
            { status: 403 }
          )
        );
      }
    }

    // Handle API versioning redirects
    if (
      request.nextUrl.pathname.startsWith("/api/") &&
      !request.nextUrl.pathname.startsWith("/api/v1/")
    ) {
      // Skip auth routes as they need special handling
      if (!request.nextUrl.pathname.startsWith("/api/auth/")) {
        const newUrl = request.nextUrl.clone();
        newUrl.pathname = newUrl.pathname.replace("/api/", "/api/v1/");

        const response = NextResponse.redirect(newUrl, {
          status: request.method === "GET" ? 301 : 308,
        });

        response.headers.set("X-API-Deprecated", "true");
        response.headers.set(
          "X-API-Deprecation-Info",
          `This endpoint is deprecated. Use ${newUrl.pathname} instead.`
        );

        return attachRequestId(response);
      }
    }

    // Handle CORS for API routes
    if (request.nextUrl.pathname.startsWith("/api/")) {
      // If it's a CORS request (origin header is present)
      if (origin) {
        const isAllowed = allowedOrigins.includes(origin);
        if (!isAllowed) {
          return attachRequestId(
            NextResponse.json(
              { error: "Origin not allowed by CORS policy" },
              { status: 403 }
            )
          );
        }

        // Handle preflight requests
        if (request.method === "OPTIONS") {
          const response = new NextResponse(null, { status: 204 });
          response.headers.set("Access-Control-Allow-Origin", origin);
          response.headers.set(
            "Access-Control-Allow-Methods",
            "GET, POST, PUT, DELETE, PATCH, OPTIONS"
          );
          response.headers.set(
            "Access-Control-Allow-Headers",
            "Content-Type, Authorization, X-Requested-With, X-CSRF-Token"
          );
          response.headers.set("Access-Control-Allow-Credentials", "true");
          response.headers.set("Access-Control-Max-Age", "86400");
          return attachRequestId(response);
        }

        // Handle regular requests (GET, POST, etc.)
        const response = NextResponse.next();
        response.headers.set("Access-Control-Allow-Origin", origin);
        response.headers.set(
          "Access-Control-Allow-Methods",
          "GET, POST, PUT, DELETE, PATCH, OPTIONS"
        );
        response.headers.set(
          "Access-Control-Allow-Headers",
          "Content-Type, Authorization, X-Requested-With, X-CSRF-Token"
        );
        response.headers.set("Access-Control-Allow-Credentials", "true");
        return attachRequestId(attachCsp(response, nonce));
      }
    }

    // All other requests (page routes, non-CORS API requests): attach CSP.
    return attachRequestId(attachCsp(NextResponse.next(), nonce));
  });
}

export const config = {
  // Run on all routes except Next.js internals and static assets.
  // The CSP must be present on every HTML page response.
  matcher: [
    "/((?!_next/static|_next/image|favicon.ico).*)",
  ],
};
