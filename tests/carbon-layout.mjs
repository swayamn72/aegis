// Shared layout assertions for real screens opened in a disposable browser journey.
import assert from 'node:assert/strict';
import {mkdirSync} from 'node:fs';
import {join} from 'node:path';

export async function carbonLayout(page,root,name,{align='start',focus=root,fullPage=false}={}) {
  const shots=process.env.AEGIS_UI_SHOTS;
  if (shots) mkdirSync(shots,{recursive:true});
  const original=page.viewportSize();
  await root.waitFor();
  for (const [width,height,size] of [[320,720],[740,360],[1024,768],[1440,900,'desktop'],[390,844,'mobile']]) {
    await page.setViewportSize({width,height});
    await page.mouse.move(0,0);
    await focus.evaluate(async (el,block)=>{
      await document.fonts.ready;
      await Promise.all([...document.images].filter(img=>img.getClientRects().length).map(img=>img.decode()));
      el.scrollIntoView({block,behavior:'instant'});
      await new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)));
    },align);
    const failures=await root.evaluate(el=>{
      const issues=[];
      if (document.documentElement.scrollWidth>innerWidth+1) issues.push('page overflow');
      for (const node of [el,...el.querySelectorAll('button,a,summary,textarea,input,select,h1,h2,h3,p,fieldset')]) {
        if (node.closest('.staff-tabs,[hidden]')) continue;
        const box=node.getBoundingClientRect();
        if (box.width<2 || box.height<2) continue;
        if (box.left< -1 || box.right>innerWidth+1) issues.push(node.tagName+' '+node.className);
        if (node.matches('p,h1,h2,h3,button') && node.scrollWidth>node.clientWidth+2)
          issues.push('clipped '+node.outerHTML.slice(0,75));
      }
      const panel=el.closest('.mb-panel') || el.querySelector('.mb-panel');
      const delivery=panel?.querySelector('.delivery');
      if (delivery && innerWidth>=1024) {
        const price=panel.querySelector('.mb-cost').getBoundingClientRect();
        const controls=delivery.getBoundingClientRect();
        if (price.right>controls.left || controls.width<320) issues.push('delivery columns');
      }
      return issues;
    });
    assert.deepEqual(failures,[],name+' at '+width+'px · '+failures.join(', '));
    if (shots && size) await page.screenshot({fullPage,path:join(shots,name+'-'+size+'.png'),animations:'disabled',caret:'hide'});
  }
  await page.setViewportSize(original);
}
