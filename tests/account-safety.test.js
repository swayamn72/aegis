import {test} from 'node:test';
import assert from 'node:assert/strict';

globalThis.location={origin:'https://example.test'};
globalThis.document={createElement:()=>({}),head:{append(){}}};
const {formatCode,normalizeCode,recoveryText}=await import('../web/market.js');
delete globalThis.document;
delete globalThis.location;

test('codes accept pasted spaces, dashes and lowercase without dropping other characters',()=>{
  assert.equal(normalizeCode(' 012ab - cd efg\n'),'012ABCDEFG');
  assert.equal(normalizeCode('abc!d-efghi'),'ABC!DEFGHI');
  assert.equal(formatCode('012ab cdefg'),'012AB-CDEFG');
  assert.equal(formatCode('012AB-CDEFG'),'012AB-CDEFG');
  assert.equal(formatCode('abcde'),'ABCDE');
});

test('the text file identifies the account and lists all eight codes once, one per line',()=>{
  const codes=Array.from({length:8},(_,i)=>i+'abcd-efghj');
  const file=recoveryText('SafeX',codes);
  assert.deepEqual(file.split('\n'),[
    'Aegis recovery codes for @SafeX','',...codes.map((_,i)=>i+'ABCD-EFGHJ'),'',
    'If you forget your password, one code lets you back in. Each code works once.',
    'Keep these codes private. Creating new codes cancels this set.','',
  ]);
});
