// Local development only: a tiny gateway that mimics Supabase's URL layout so
// the app can run against a self-hosted Auth (GoTrue) + PostgREST without
// Docker. /auth/v1 -> AUTH_PORT, /rest/v1 -> REST_PORT. Storage is not served.
import http from "node:http";

const PORT = Number(process.env.GATEWAY_PORT ?? 54400);
const routes = [
  ["/auth/v1", Number(process.env.AUTH_PORT ?? 9999)],
  ["/rest/v1", Number(process.env.REST_PORT ?? 54401)],
];

http.createServer((req, res) => {
  const hit = routes.find(([p]) => req.url.startsWith(p));
  if (!hit) {
    res.writeHead(501, { "content-type": "application/json" });
    return res.end(JSON.stringify({ error: "not served by local gateway", path: req.url }));
  }
  const [prefix, port] = hit;
  const upstream = http.request(
    { host: "127.0.0.1", port, path: req.url.slice(prefix.length) || "/", method: req.method, headers: req.headers },
    (up) => { res.writeHead(up.statusCode ?? 502, up.headers); up.pipe(res); },
  );
  upstream.on("error", (e) => { res.writeHead(502); res.end(String(e)); });
  req.pipe(upstream);
}).listen(PORT, "127.0.0.1", () => console.log(`local supabase gateway on :${PORT}`));
