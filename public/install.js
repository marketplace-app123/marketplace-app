if ('serviceWorker' in navigator) {
  navigator.serviceWorker.register('/sw.js').catch(() => {
    // Network-only browsing remains available if registration is unavailable.
  });
}
