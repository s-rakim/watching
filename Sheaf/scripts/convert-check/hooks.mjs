// Lets the browser modules in src/ run under Node: "?url" imports become a file URL,
// and Capacitor imports point at the live-sim stand-ins.
export async function resolve(spec, ctx, next) {
  const m = { '@capacitor/app': 'app', '@capacitor/core': 'core', '@capacitor/filesystem': 'fs' }[spec];
  if (m) return { url: new URL(`../live-sim/mock-${m}.mjs`, import.meta.url).href, shortCircuit: true };
  if (spec.endsWith('?url')) {
    const r = await next(spec.slice(0, -4), ctx);
    return { url: `${r.url}?asurl`, shortCircuit: true };
  }
  return next(spec, ctx);
}
export async function load(url, ctx, next) {
  if (url.endsWith('?asurl')) return { format: 'module', source: `export default ${JSON.stringify(url.slice(0, -6))};`, shortCircuit: true };
  const r = await next(url, ctx);
  // import.meta.env only exists under Vite.
  if (url.includes('/src/') && r.source) {
    const src = String(r.source).replaceAll('import.meta.env', '({ BASE_URL: "/" })');
    return { ...r, source: src, shortCircuit: true };
  }
  return r;
}
