// Shows alerts while Aegis is closed. It doesn't cache or intercept any requests.
self.addEventListener('install',()=>self.skipWaiting());
self.addEventListener('activate',event=>event.waitUntil(self.clients.claim()));

// Static policy pages share the worker's scope but have no app navigation listener.
async function appWindows() {
  const pages=await self.clients.matchAll({type:'window',includeUncontrolled:true});
  return pages.filter(page=>['/','/index.html'].includes(new URL(page.url).pathname));
}
const teamAlert=target=>target==='teammates' || target==='team_chats';

self.addEventListener('push',event=>event.waitUntil((async ()=>{
  let alert={};
  try {alert=event.data.json();} catch { /* Show a plain alert below. */ }
  const pages=await appWindows();
  const focused=pages.find(page=>page.focused);
  if (focused) {
    if (teamAlert(alert.open)) focused.postMessage({inboxChanged:true});
    return;
  }
  await self.registration.showNotification(alert.title||'Aegis',{
    body:alert.body||'Open Aegis to see what’s new.', icon:'/logo.webp', badge:'/logo.webp',
    tag:alert.tag||'aegis', renotify:true, data:{open:alert.open},
  });
})()));

self.addEventListener('notificationclick',event=>{
  event.notification.close();
  const target=event.notification.data?.open;
  const open=teamAlert(target)?target:'sessions';
  event.waitUntil((async ()=>{
    const [page]=await appWindows();
    if (!page) return self.clients.openWindow('/?open='+open);
    page.postMessage({open});
    return page.focus();
  })());
});
