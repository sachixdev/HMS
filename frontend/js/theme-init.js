// Applies light/dark theme before first paint (CSP-safe, no localStorage).
(function () {
  var saved = window.sessionStorage ? window.sessionStorage.getItem('mq-theme') : null;
  var theme = saved === 'dark' || saved === 'light' ? saved : 'light';
  document.documentElement.setAttribute('data-bs-theme', theme);
})();
