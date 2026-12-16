import { createServerClient } from "@supabase/ssr";
import { NextResponse, type NextRequest } from "next/server";

/** Refreshes the Supabase session cookie and sends signed-out users to /login. */
export async function proxy(request: NextRequest) {
  // The page path, for the root layout (the chat panel follows the project being viewed).
  request.headers.set("x-vx-path", request.nextUrl.pathname);
  let response = NextResponse.next({ request });
  const supabase = createServerClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
    {
      cookies: {
        getAll: () => request.cookies.getAll(),
        setAll: (toSet) => {
          for (const { name, value } of toSet) request.cookies.set(name, value);
          response = NextResponse.next({ request });
          for (const { name, value, options } of toSet) response.cookies.set(name, value, options);
        },
      },
    },
  );
  const { data } = await supabase.auth.getClaims();
  const signedIn = Boolean(data?.claims?.sub);
  const path = request.nextUrl.pathname;
  // /api/sourcing/ is called by workers with their own token (checked in the route), not by signed-in people.
  // /download and /api/app/ are public: the desktop app's download page, update check and service address.
  const open = path.startsWith("/login") || path.startsWith("/auth/") || path.startsWith("/api/sourcing/")
    || path === "/download" || path.startsWith("/api/app/");
  if (!signedIn && !open) {
    const url = request.nextUrl.clone();
    url.pathname = "/login";
    // Come back here after signing in (e.g. the app's Connect link).
    url.search = path === "/connect" ? `?next=${encodeURIComponent(path + request.nextUrl.search)}` : "";
    return NextResponse.redirect(url);
  }
  // The chat panel on pages outside a project (Projects, Knowledge, Account...) shows the last project opened.
  const project = /^\/projects\/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})(\/|$)/.exec(path)?.[1];
  if (signedIn && project && request.cookies.get("vx-last-project")?.value !== project)
    response.cookies.set("vx-last-project", project, { path: "/", maxAge: 365 * 86400, sameSite: "lax", httpOnly: true, secure: request.nextUrl.protocol === "https:" });
  return response;
}

export const config = {
  // /api/gateway/ is the desktop app's service: devices and the release build use their own tokens (checked there).
  // Static files (the logo, icons) are served to signed-out visitors too: the login page shows the logo.
  matcher: ["/((?!api/gateway/|_next/static|_next/image|favicon.ico|.*\\.(?:png|jpg|jpeg|svg|webp|ico)$).*)"],
};
