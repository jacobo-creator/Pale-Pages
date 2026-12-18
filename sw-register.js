// Pale Pages as a home-screen app: cache the game so it opens offline, and check for a newer version on every launch
if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js', { updateViaCache: 'none' }).then(r => r.update()).catch(() => {});
