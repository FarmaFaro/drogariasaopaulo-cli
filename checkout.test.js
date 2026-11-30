import test from 'node:test';
import assert from 'node:assert/strict';
import { createRetailer } from 'paguemenos-cli/vtex';
import { withStorefrontPickup } from './checkout.js';
import { classifyDirectory } from './branch-identity.js';
import { readDirectory } from './stores.js';

const raw = [
  {codigo:1,contaVtex:'drogariaspachecoabc',nome:' Drogaria São Paulo Sul'},
  {codigo:2,contaVtex:'drogariasaopaulosul',nome:'Drogarias Pacheco Sul'},
  {codigo:3,contaVtex:'centro',nome:'Centro'},
];
const offer={sku:'99',sellerId:'1',priceScope:'anonymous_online',currentPrice:8,listPrice:10};
const origin={latitude:1,longitude:1};
const sla = (id, name='Filial Centro') => ({id:'Balcão',deliveryChannel:'pickup-in-point',pickupPointId:id,
  pickupStoreInfo:{friendlyName:name}});
function fixture(slas, getDirectory) {
  const request=async (_url,{body}) => {
    const {items}=JSON.parse(body);
    return Response.json({items:items.map(item=>({...item,availability:'available',sellingPrice:540,listPrice:800})),
      logisticsInfo:items.map((item,itemIndex)=>({itemIndex,itemId:item.id,slas}))});
  };
  const base=createRetailer({name:'Drogaria São Paulo',site:'https://example.org'},request);
  return withStorefrontPickup(base,getDirectory);
}

test('local and combined quotes verify the complete pickup point even when the account suggests another banner',async()=>{
  const roster=classifyDirectory(raw);
  let reads=0;
  const api=fixture([sla('drogariaspachecoabc_1'),sla('drogariasaopaulosul_2'),sla('unrelated_1'),
    sla('centro_3'),sla('drogariaspachecoabc_1','Filial Drogarias Pacheco Sul')],async()=>{reads++;return roster;});
  const local=await api.local(offer,origin);
  const lines=[{offer,quantity:1},{offer,quantity:2},{offer:{...offer,sku:'100'},quantity:1}];
  const quotes=await api.basket(lines,origin);
  assert.deepEqual(quotes.map(q=>q.requestedQuantity),[3,1]);
  assert.equal(reads,2);
  for(const quote of [local,...quotes]){
    assert.deepEqual(quote.methods.map(m=>m.directoryBranchId),['1']);
    assert.equal(quote.currentPrice,5.4);
    assert.deepEqual(quote.pickupVerification,{status:'incomplete',unknownPoints:3,otherBannerPoints:1});
  }
});
test('other-banner quotes revert to the catalog price and unknown identities never prove stock or absence',async()=>{
  for(const [id,status,other] of [['drogariasaopaulosul_2','verified',1],['unknown_2','incomplete',0]]){
    const api=fixture([sla(id)],async()=>classifyDirectory(raw));
    const quote=await api.local(offer,origin);
    assert.deepEqual(quote.methods,[]);
    assert.equal(quote.localStatus,'unverified');
    assert.equal(quote.priceScope,offer.priceScope);assert.equal(quote.currentPrice,8);
    assert.equal(quote.pickupVerification.status,status);assert.equal(quote.pickupVerification.otherBannerPoints,other);
  }
});

test('a conflicting checkout city leaves that pickup unconfirmed and keeps other valid methods', async()=>{
  const roster=classifyDirectory([{...raw[0],cidade:'Santos',uf:'SP'},{...raw[1],
    nome:'Drogaria São Paulo Centro',cidade:'São Vicente',uf:'SP'}]);
  const wrong=sla('drogariaspachecoabc_1');
  wrong.pickupStoreInfo.address={city:'Campinas',state:'SP'};
  const right=sla('drogariasaopaulosul_2');
  right.pickupStoreInfo.address={city:'SAO VICENTE',state:'sp'};
  const api=fixture([wrong,right,{id:'Entrega',deliveryChannel:'delivery'}],async()=>roster);
  const lines=[{offer,quantity:1},{offer:{...offer,sku:'100'},quantity:1}];
  for(const quote of [await api.local(offer,origin),...await api.basket(lines,origin)]) {
    assert.deepEqual(quote.methods.map(m=>m.directoryBranchId??m.channel),['2','delivery']);
    assert.deepEqual(quote.pickupVerification,{status:'incomplete',otherBannerPoints:0,unknownPoints:1});
  }
});

test('São Paulo reports the checkout refusal without consulting the store directory',async()=>{
  const catalog=createRetailer({name:'Drogaria São Paulo',site:'https://example.org'},async()=>Response.json({
    items:[{id:offer.sku,seller:offer.sellerId,quantity:1,availability:'cannotBeDelivered'}],
    logisticsInfo:[{itemIndex:0,itemId:offer.sku,slas:[]}],
  }));
  const api=withStorefrontPickup(catalog,assert.fail);
  const quote=await api.local(offer,origin);
  assert.equal(quote.fulfillmentReason,'no_method_for_origin');
  assert.equal(quote.localStatus,'unavailable');
  assert.deepEqual(quote.methods,[]);
  assert.equal(quote.currentPrice,offer.currentPrice);
  assert.equal(quote.branchQuantity,undefined);
});
test('delivery survives a directory failure, pure delivery skips the directory, and pickup only reports failure',async()=>{
  const delivery={deliveryChannel:'delivery',id:'Entrega',price:100};
  const failed=async()=>{throw Error('directory failed')};
  for(const [slas,read,status] of [[[sla('a_1'),delivery],failed,'available'],[[sla('a_1')],failed,'lookup_failed'],[[delivery],assert.fail,'available']]){
    const quote=await fixture(slas,read).local(offer,origin);
    assert.equal(quote.localStatus,status);
    assert.deepEqual(quote.methods.map(m=>m.channel),slas.includes(delivery)?['delivery']:[]);
    assert.equal(quote.currentPrice,slas.includes(delivery)?5.4:8);
    assert.equal(quote.pickupVerification?.status,slas.length===1 && slas[0]===delivery?undefined:'directory_failed');
  }
});
test('neighborhood names need a documented full address and repeated branch identities stay unresolved',()=>{
  const address={nome:'Ponte Preta',uf:'SP',cidade:'Campinas',endereco:'Av. da Saudade',numero:'888'};
  const data=[...raw,{...address,codigo:4,contaVtex:'a'}, {...address,codigo:5,numero:'889'},
    {...address,codigo:6,cidade:'Outra'}, {...address,codigo:7,nome:'Pacheco'},
    {...raw[0],codigo:8},{...raw[1],codigo:8}];
  const roster=classifyDirectory(data);
  assert.deepEqual(roster.stores.map(s=>s.id),['1','4']);
  assert.match(roster.identify({pickupPointId:'a_4'}).source,/campinas/);
  assert.equal(roster.identify({pickupPointId:'drogariaspachecoabc_8'}),null);
});
test('six registry addresses classify the same physical branches for the locator and checkout', async () => {
  const sites = [
    ['SP','Piracicaba','Rua do Rosário, 2218','8474613'],
    ['SP','Jundiaí','Rua Benvinda Del Nero, 1615 - Loja 01 02 03 e 04 Lote 12 Quadra B','8445400'],
    ['SP','Santos','R. Alexandre Herculano, 160, loja 162 e 164','8443955'],
    ['SP','Campinas','Av. Brasil, 1851','8504148'],
    ['SP','Campinas','Av. José de Sousa Campos, 1975','8536287'],
    ['MG','Belo Horizonte','R. Jornalista Djalma Andrade, 977','8524521'],
  ];
  const rows = sites.map(([uf,cidade,endereco],i) => ({
    uf,cidade,endereco,codigo:i+1,contaVtex:'shared',nome:'Centro',
  }));
  const roster = classifyDirectory(rows);
  assert.deepEqual(roster.stores.map(s => s.id), ['1','2','3','4','5']);
  const methods = rows.map(row => sla('shared_' + row.codigo));
  for (const [i,method] of methods.entries()) {
    const match = roster.identify(method);
    assert.ok(match.source.endsWith(sites[i][3]));
    assert.equal(match.banner, i===5 ? 'pacheco' : 'drogariasaopaulo');
  }
  const api = fixture(methods, async () => roster);
  for (const quote of [await api.local(offer,origin), ...(await api.basket([{offer,quantity:1}],origin))]) {
    assert.deepEqual(quote.methods.map(m => m.directoryBranchId), ['1','2','3','4','5']);
    assert.equal(quote.pickupVerification.otherBannerPoints, 1);
    assert.equal(quote.pickupVerification.unknownPoints, 0);
  }
});

test('a different shop, a different municipality or contradictory banners leave pickup unverified', () => {
  const rows = [
    ['Santos','R. Alexandre Herculano, 160, loja 166','Centro','SP'],
    ['Outra','Av. Brasil, 1851','Centro','SP'],
    ['Campinas','Av. Brasil, 18510','Centro','SP'],
    ['Campinas','Av. Brasil, 1851','Drogarias Pacheco','SP'],
    ['Belo Horizonte','R. Jornalista Djalma Andrade, 977','Drogaria São Paulo','MG'],
  ].map(([cidade,endereco,nome,uf],i) => ({uf,cidade,endereco,nome,codigo:i,contaVtex:'shared'}));
  const roster = classifyDirectory(rows);
  assert.equal(roster.stores.length, 0);
  for (const row of rows) assert.equal(roster.identify({pickupPointId:'shared_' + row.codigo}),null);
});

test('concurrent directory reads share one fetch and recover after a failure',async()=>{
  let calls=0;
  const request=async()=>++calls===1 ? Response.json({}, {status:503}) : Response.json({retorno:raw});
  const requests=await Promise.allSettled([readDirectory(request),readDirectory(request)]);
  assert.ok(requests.every(r=>r.status==='rejected'));assert.equal(calls,1);
  assert.equal((await readDirectory(request)).stores.length,1);
  assert.equal((await readDirectory(request)).stores.length,1);assert.equal(calls,2);
});

test('the exported retailer applies the physical banner filter at both shopping entry points',async t=>{
  t.mock.method(globalThis,'fetch', async (url, options) => {
    if (url.pathname.endsWith('nossas-lojas.js')) return Response.json({retorno:raw});
    assert.ok(url.pathname.endsWith('/simulation'));
    const {items}=JSON.parse(options.body);
    return Response.json({items:items.map(i=>({...i,availability:'available',sellingPrice:400})),
      logisticsInfo:items.map((i,itemIndex)=>({itemIndex,itemId:i.id,slas:[sla('drogariasaopaulosul_2'),sla('drogariaspachecoabc_1')]}))});
  });
  const {retailer} = await import('./index.js');
  const local=await retailer.local(offer,origin);
  const [joint]=await retailer.basket([{offer,quantity:2}],origin);
  for (const row of [local,joint]) {
    assert.deepEqual(row.methods.map(p=>p.pickupPointId),['drogariaspachecoabc_1']);
    assert.equal(row.pickupVerification.otherBannerPoints,1);
  }
});
