// Phone notifications. On Android these only work once the app is
// installed to the home screen and you've tapped "Allow".

export function supported() {
  return typeof Notification !== 'undefined';
}

export function permission() {
  return supported() ? Notification.permission : 'unsupported';
}

export async function requestPermission() {
  if (!supported()) return 'unsupported';
  try { return await Notification.requestPermission(); } catch { return Notification.permission; }
}

export async function notify(title, body, tag = 'meal-prep') {
  if (permission() !== 'granted') return false;
  const options = {
    body, tag, renotify: true,
    icon: 'icons/icon-192.png',
    badge: 'icons/badge-96.png',
  };
  try {
    const reg = await navigator.serviceWorker?.getRegistration();
    if (reg) { await reg.showNotification(title, options); return true; }
  } catch { /* fall through */ }
  try { new Notification(title, options); return true; } catch { return false; }
}
