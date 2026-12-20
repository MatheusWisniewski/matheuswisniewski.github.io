/* Apply saved or system theme synchronously before first paint (zero FOUT, strict CSP). */
(function () {
  try {
    var raw = localStorage.getItem('elec0137.study.v1');
    var pref = 'system';
    if (raw) {
      var parsed = JSON.parse(raw);
      if (parsed && (parsed.theme === 'light' || parsed.theme === 'dark' || parsed.theme === 'system')) {
        pref = parsed.theme;
      }
    }
    var resolved = pref === 'system'
      ? (window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light')
      : pref;
    document.documentElement.setAttribute('data-theme', resolved);
    document.documentElement.setAttribute('data-theme-pref', pref);
    var meta = document.querySelector('meta[name="theme-color"]');
    if (meta) meta.setAttribute('content', resolved === 'dark' ? '#121110' : '#FAF8F4');
  } catch (_) {
    document.documentElement.setAttribute('data-theme', 'light');
  }
})();
