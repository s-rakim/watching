import { register } from 'node:module';
// Bare minimum of the browser globals the converter modules touch at import time.
globalThis.navigator ??= { userAgent: 'node', platform: 'node', maxTouchPoints: 0 };
globalThis.matchMedia ??= () => ({ matches: false, addEventListener() {} });
const el = () => ({ style: {}, appendChild() {}, remove() {}, setAttribute() {}, getContext: () => null });
globalThis.document ??= { createElement: el, body: el(), documentElement: el(), addEventListener() {} };
globalThis.location ??= new URL('http://localhost/');
register('./hooks.mjs', import.meta.url);
