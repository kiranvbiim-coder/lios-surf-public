// The page a browser shows after a sign-in is the engine's own, with the engine's name on it, and no setting changes it. This add-on puts ours in its place.
// It changes nothing else: the engine has already read the address and decided when our page takes over, and its status stays. Every sign-in that comes back
// to this computer goes through the one listener of the engine that is known by `reusePort: false` (`registry/oauth/callback-server.ts`), whatever its port:
// AI accounts, tool servers, search. Nothing of the address is written into the page. Pinned by `signin_real.rs`.
const page = (ok) => `<!doctype html>
<html lang="en">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="color-scheme" content="dark">
<title>LiOS-Surf</title>
<style>
body { margin: 0; min-height: 100vh; display: grid; place-content: center; padding: 24px; box-sizing: border-box; background: #070A0A; color: #ECF2EF; font: 16px/1.5 system-ui, sans-serif; text-align: center; }
h1 { margin: 0 0 12px; font-size: 20px; font-weight: 600; ${ok ? "color: #5DDBA4; " : ""}}
p { margin: 0; max-width: 32em; }
</style>
</head>
<body>
<main>
<h1>LiOS-Surf</h1>
<p>${ok ? "You are signed in. You can close this page and go back to LiOS-Surf." : "Sign-in did not work. Go back to LiOS-Surf and try again."}</p>
</main>
${ok ? "<script>window.close()</script>\n" : ""}</body>
</html>
`;

const OURS = Symbol.for("lios.signin-page");
// Add-ons are loaded again with every chat; the listener is wrapped once.
if (!Bun.serve[OURS]) {
  const serve = Bun.serve;
  Bun.serve = Object.assign(function (options, ...rest) {
    if (options?.reusePort !== false || typeof options.fetch !== "function") return serve.call(this, options, ...rest);
    const answer = options.fetch;
    return serve.call(this, {
      ...options,
      fetch(request, server) {
        // What is no page, or not known, goes on as it came: a nicer page may never be the reason that a sign-in fails.
        const dress = (said) => {
          if (!said?.headers?.get("content-type")?.startsWith("text/html")) return said;
          // A "no" from the person is a 200 as well.
          const ok = said.status === 200 && !new URL(request.url).searchParams.get("error");
          return new Response(page(ok), { status: said.status, headers: said.headers });
        };
        const said = answer.call(this, request, server);
        return said instanceof Promise ? said.then(dress) : dress(said);
      },
    }, ...rest);
  }, { [OURS]: true });
}

export default function lios() {}
