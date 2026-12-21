// Shows alerts while Aegis is closed. It doesn't cache or intercept any requests.
self.addEventListener('install',()=>self.skipWaiting());
self.addEventListener('activate',event=>event.waitUntil(self.clients.claim()));

self.addEventListener('push',event=>event.waitUntil((async ()=>{
  let alert={};
  try {alert=event.data.json();} catch { /* Show a plain alert below. */ }
  const pages=await self.clients.matchAll({type:'window',includeUncontrolled:true});
  // The open page already shows the change.
  if (pages.some(page=>page.focused)) return;
  await self.registration.showNotification(alert.title||'Aegis',{
    body:alert.body||'Open Aegis to see what’s new.', icon:'/logo.webp', badge:'/logo.webp',
    tag:alert.tag||'aegis', renotify:true, data:{open:alert.open},
  });
})()));

self.addEventListener('notificationclick',event=>{
  event.notification.close();
  const open=event.notification.data?.open==='teammates'?'teammates':'sessions';
  event.waitUntil((async ()=>{
    const [page]=await self.clients.matchAll({type:'window',includeUncontrolled:true});
    if (!page) return self.clients.openWindow('/?open='+open);
    page.postMessage({open});
    return page.focus();
  })());
});
