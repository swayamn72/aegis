import assert from 'node:assert/strict';
import { afterEach, test } from 'node:test';
import { mountDirectory } from '../web/coaches.js';

class Element extends EventTarget {
  children = [];
  classList = new Set();
  dataset = {};
  value = '';
  append(...nodes) { this.children.push(...nodes); }
  replaceChildren(...nodes) { this.children = nodes; }
  get childElementCount() { return this.children.length; }
  get firstElementChild() { return this.children[0]; }
  get lastElementChild() { return this.children.at(-1); }
  setAttribute(key, value) { this[key] = value; }
  removeAttribute(key) { delete this[key]; }
  focus() { document.activeElement = this; }
  click() { this.focus(); this.dispatchEvent(new Event('click')); }
  reset() { this.value = ''; this.children.forEach(child => child.reset()); }
  find(cls) {
    if (this.className === cls) return this;
    for (const child of this.children) {
      const match = child.find(cls);
      if (match) return match;
    }
  }
}

function directory() {
  globalThis.document = { createElement: () => new Element() };
  globalThis.Option = Element;
  const root = new Element();
  const calls = [];
  const api = (action, input) => new Promise((resolve, reject) => {
    calls.push({ action, input, resolve, reject });
  });
  mountDirectory(root, { api });
  const form = root.find('dir-filters');
  const submit = () => form.dispatchEvent(new Event('submit'));
  const fields = form.children.slice(0, 4).map(label => label.firstElementChild);
  return { root, calls, fields, submit, results: root.find('dir-grid'), pager: root.find('dir-pager') };
}

afterEach(() => {
  delete globalThis.document;
  delete globalThis.Option;
});

const coach = id => ({ id, tag: id, game: 'A', language: 'B', solo: 100, team: 0, slots: [] });

test('load more keeps cards on failure, retries the cursor and restores focus after details', async () => {
  const { root, calls, results, pager } = directory();
  assert.equal(calls[0].action, 'browse');
  assert.deepEqual(calls[0].input, {});
  calls[0].resolve({ coaches: [coach('one')], next: 'opaque' });
  await Promise.resolve();
  const first = results.firstElementChild;
  const more = pager.firstElementChild;
  assert.equal(more.textContent, 'Load more');
  more.click();
  more.click();
  assert.equal(calls.length, 2);
  assert.deepEqual(calls[1].input, { cursor: 'opaque' });
  calls[1].reject(new Error('Offline'));
  await Promise.resolve();
  assert.equal(results.childElementCount, 1);
  assert.equal(more.textContent, 'Try again');
  more.click();
  assert.deepEqual(calls[2].input, calls[1].input);
  calls[2].resolve({ coaches: [coach('two')], next: null });
  await Promise.resolve();
  assert.equal(results.firstElementChild, first);
  assert.equal(results.childElementCount, 2);
  assert.equal(pager.childElementCount, 0);
  const card = results.lastElementChild.firstElementChild;
  assert.equal(document.activeElement, card);
  card.click();
  root.find('dir-back').click();
  assert.equal(document.activeElement, card);
  assert.equal(root.find('dir-grid'), results);
});

test('filters reset the cursor, ignore stale results and carry through to the next page', async () => {
  const { root, calls, fields, submit, results, pager } = directory();
  calls[0].resolve({ coaches: [coach('one')], next: 'old' });
  await Promise.resolve();
  pager.firstElementChild.click();
  const [game, kind, language, budget] = fields;
  game.value = ' A ';
  kind.value = 'solo';
  language.value = 'B';
  budget.value = '100';
  submit();
  const filters = { game: 'A', kind: 'solo', language: 'B', budget: 100 };
  assert.deepEqual(calls[2].input, filters);
  calls[2].resolve({ coaches: [coach('match')], next: 'new' });
  calls[1].resolve({ coaches: [coach('stale')], next: null });
  await Promise.resolve();
  assert.equal(results.childElementCount, 1);
  assert.equal(results.firstElementChild.firstElementChild.dataset.coach, 'match');
  pager.firstElementChild.click();
  assert.deepEqual(calls[3].input, { ...filters, cursor: 'new' });
  root.find('dir-filters').find('dir-ghost').click();
  assert.deepEqual(calls[4].input, {});
  assert.equal(document.activeElement, game);
});
