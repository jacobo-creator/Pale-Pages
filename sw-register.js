// Pale Pages as a home-screen app: cache the game so it opens offline
if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(() => {});
