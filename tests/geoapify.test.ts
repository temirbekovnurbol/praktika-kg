import {test} from 'node:test';
import assert from 'node:assert/strict';
import {geoapifyTileUrl, MAP_ATTRIBUTION, parseAddresses, searchAddresses, validPoint} from '../src/lib/geoapify';

test('map coordinates reject non-finite and out-of-range values',()=>{
  for(const p of [{lat:NaN,lng:0},{lat:0,lng:Infinity},{lat:91,lng:0},{lat:0,lng:-181},{lat:'42',lng:74},null])assert.equal(validPoint(p),false);
  assert.equal(validPoint({lat:42.8746,lng:74.5698}),true);
});
test('Geoapify tiles keep template placeholders and encode the public key',()=>{
  const url=geoapifyTileUrl(' a+b &c ');
  assert(url.startsWith('https://maps.geoapify.com/'));assert(url.includes('osm-carto/' + ['{z}', '{x}', '{y}.png'].join('/')));assert(url.endsWith('?apiKey=a%2Bb%20%26c'));
  assert.throws(()=>geoapifyTileUrl(' '));
  assert.match(MAP_ATTRIBUTION,/Geoapify/);assert.match(MAP_ATTRIBUTION,/OpenStreetMap contributors/);
});
test('address parsing converts longitude, deduplicates and limits choices',()=>{
  const row={lat:42.8,lon:74.6,formatted:' Бишкек '};
  assert.deepEqual(parseAddresses({results:[row,row,{lat:999,lon:0,formatted:'bad'}]}),[{lat:42.8,lng:74.6,label:'Бишкек'}]);
  assert.equal(parseAddresses({results:Array.from({length:9},(_,i)=>({...row,formatted:'Адрес '+i}))}).length,5);
  assert.deepEqual(parseAddresses({results:[]}),[]);
});
test('malformed provider responses are not treated as valid coordinates',()=>{
  for(const raw of [null,{}, {features:[]},{results:[{lat:0,lon:999,formatted:'bad'}]}])assert.throws(()=>parseAddresses(raw));
});
test('address search uses explicit query, Kyrgyzstan bias and privacy-safe options',async t=>{
  let calls=0;
  t.mock.method(globalThis,'fetch',async(input:RequestInfo|URL,init?:RequestInit)=>{
    calls++;const u=new URL(String(input));assert.equal(u.origin,'https://api.geoapify.com');
    assert.equal(u.searchParams.get('text'),'Бишкек, Чуй');assert.equal(u.searchParams.get('apiKey'),'test-key');
    assert.equal(u.searchParams.get('bias'),'countrycode:kg');assert.equal(u.searchParams.get('limit'),'5');
    assert.equal(init?.credentials,'omit');assert.equal(init?.referrerPolicy,'strict-origin-when-cross-origin');
    assert(init?.signal);return Response.json({results:[{lat:42.8,lon:74.6,formatted:'Бишкек'}]});
  });
  assert.deepEqual(await searchAddresses(' Бишкек, Чуй ','test-key'),[{lat:42.8,lng:74.6,label:'Бишкек'}]);assert.equal(calls,1);
});
test('invalid address and missing key spend no provider requests',async t=>{
  let calls=0;t.mock.method(globalThis,'fetch',async()=>{calls++;return Response.json({results:[]});});
  await assert.rejects(()=>searchAddresses('ab','key'));await assert.rejects(()=>searchAddresses('a'.repeat(201),'key'));
  await assert.rejects(()=>searchAddresses('Бишкек',' '));assert.equal(calls,0);
});
test('provider authorization, quota and server errors have safe localized messages',async t=>{
  let code=403;t.mock.method(globalThis,'fetch',async()=>new Response('sensitive provider details',{status:code}));
  for(const status of [401,403,429,500]){code=status;await assert.rejects(()=>searchAddresses('Бишкек','do-not-leak-key'),e=>{assert(e instanceof Error);assert(!e.message.includes('do-not-leak-key'));assert(!e.message.includes('sensitive'));assert.match(e.message,status===429?/лимит/:status===500?/временно/:/ключ/);return true;});}
});
test('invalid JSON and network failure are reported without provider details',async t=>{
  let brokenJson=true;t.mock.method(globalThis,'fetch',async()=>{if(brokenJson)return new Response('<html>bad response</html>');throw new Error('https://provider/?apiKey=private');});
  await assert.rejects(()=>searchAddresses('Бишкек','key'),/некорректный ответ/);brokenJson=false;
  await assert.rejects(()=>searchAddresses('Бишкек','key'),e=>e instanceof Error&&!e.message.includes('private')&&e.message.includes('соединение'));
});
test('cancelled searches do not fetch or turn into successful results',async t=>{
  let calls=0;t.mock.method(globalThis,'fetch',async()=>{calls++;return Response.json({results:[]});});
  const c=new AbortController();c.abort();await assert.rejects(()=>searchAddresses('Бишкек','key',c.signal));assert.equal(calls,0);
});
