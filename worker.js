// Cloudflare Worker for GeneLens. Serves the static site and proxies ClinVar requests to NCBI,
// adding the NCBI_API_KEY secret on the server so the key never reaches the browser.
const ALLOWED = new Set(["esearch.fcgi", "esummary.fcgi"]);

async function ncbi(request, env, ctx, url) {
  if (request.method !== "GET") return new Response("Method not allowed", { status: 405 });
  const path = url.pathname.slice("/ncbi/".length);
  if (!ALLOWED.has(path)) return new Response("Not found", { status: 404 });
  if (url.searchParams.get("db") !== "clinvar") return new Response("Only the clinvar database is allowed", { status: 400 });

  const target = new URL("https://eutils.ncbi.nlm.nih.gov/entrez/eutils/" + path);
  const keep = [...url.searchParams.entries()].filter(([k]) => k !== "api_key" && k !== "tool").sort((a, b) => a[0].localeCompare(b[0]));
  keep.forEach(([k, v]) => target.searchParams.set(k, v));
  target.searchParams.set("tool", "genelens");

  // Cache identical requests for an hour (the cache key never contains the API key).
  const cacheKey = new Request(url.origin + "/ncbi/" + path + "?" + new URLSearchParams(keep).toString());
  const cache = typeof caches !== "undefined" ? caches.default : null;
  if (cache) { const hit = await cache.match(cacheKey); if (hit) return hit; }

  const keyed = Boolean(env && env.NCBI_API_KEY);
  if (keyed) target.searchParams.set("api_key", env.NCBI_API_KEY);
  let up;
  try { up = await fetch(target.toString(), { headers: { "User-Agent": "GeneLens" } }); } catch (e) { return new Response("Upstream unavailable", { status: 502 }); }
  // Read the body as text so the key can be scrubbed if NCBI ever echoes it back (for example in an error message).
  let text = await up.text();
  if (keyed) text = text.split(env.NCBI_API_KEY).join("[redacted]");
  const res = new Response(text, {
    status: up.status,
    headers: { "Content-Type": up.headers.get("Content-Type") || "application/json", "Cache-Control": up.ok ? "public, max-age=3600" : "no-store", "x-ncbi-keyed": keyed ? "1" : "0" },
  });
  if (cache && up.ok && ctx && ctx.waitUntil) ctx.waitUntil(cache.put(cacheKey, res.clone()));
  return res;
}

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);
    if (url.pathname.startsWith("/ncbi/")) return ncbi(request, env, ctx, url);
    return env.ASSETS.fetch(request);
  },
};
