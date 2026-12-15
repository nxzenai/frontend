// NxZenAI Industrial Suite — browser API client (the single place the browser learns the API origin).
//
// window.NXZ_CONFIG is injected by the frontend server from src/lib/api/config.mjs:
//   { apiBase: "http://localhost:8001" | "" (same origin), basePath: "/industrial-suite" }
//
// Every request to /api/industrial/* is sent to the configured backend with the session cookie
// (credentials: "include"), whether the page passes a relative path or the absolute API URL.
// Product and platform scripts therefore keep calling fetch() exactly as before.
(() => {
  const cfg = window.NXZ_CONFIG || {};
  const apiBase = String(cfg.apiBase || '').replace(/\/+$/, '');
  const basePath = String(cfg.basePath || '').replace(/\/+$/, '');
  const PREFIX = '/api/industrial/';
  const nativeFetch = window.fetch.bind(window);
  const api = path => apiBase + path;
  window.fetch = (input, init) => {
    const raw = typeof input === 'string' ? input : input instanceof URL ? input.href : input && input.url;
    if (typeof raw === 'string') {
      let url = raw;
      if (url.startsWith(PREFIX)) url = api(url);
      else if (url.startsWith(location.origin + PREFIX) && apiBase) url = api(url.slice(location.origin.length));
      if (url.startsWith(api(PREFIX)) || (!apiBase && url.startsWith(PREFIX))) {
        init = { ...(init || {}), credentials: 'include' };
        // Test run selected by a Super Admin in Data Management: product writes are attributed to it.
        const run = (document.cookie.match(/(?:^|; )nxz_test_run=([^;]+)/) || [])[1];
        if (run && !url.includes(PREFIX + 'admin/')) {
          const headers = new Headers(init.headers || (input instanceof Request ? input.headers : undefined));
          headers.set('X-NxZenAI-Test-Run', decodeURIComponent(run));
          init.headers = headers;
        }
        if (url !== raw) input = typeof input === 'string' || input instanceof URL ? url : new Request(url, input);
      }
    }
    return nativeFetch(input, init);
  };
  window.NXZ = Object.freeze({ apiBase, basePath, api });
})();
