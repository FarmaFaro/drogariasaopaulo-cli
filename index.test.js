import test from 'node:test';
import assert from 'node:assert/strict';
import { retailer, verifyProduct } from './index.js';
import {compareOffers} from 'paguemenos-cli/compare';

test('the administration list shared by São Paulo tablets cannot verify a sublingual pack', () => {
  const intent={name:'rivotril',kind:'brand',suffix:'sublingual'};
  const row={name:'Rivotril 2 mg 30 comprimidos',facts:{'Via de Administração':['Sublingual','Via Oral']}};
  assert.equal(verifyProduct(row,intent),undefined);
  const target={...row,name:'Rivotril 0,25 mg 30 comprimidos sublinguais'};
  assert.equal(verifyProduct(target,intent).name,target.name);
  assert.equal(verifyProduct(target,{...intent,suffix:'sublingual 2 mg'}),undefined);
});

test('a Drogaria São Paulo quote for a different storefront or farther branch cannot fill the closest branch',async()=>{
  const origin={latitude:-21,longitude:-43};
  const row={sku:'50',sellerId:'1',name:'Teste'};
  const source={stores:place=>retailer.stores(place,async()=>Response.json({retorno:[
    {nome:'DSP Centro',codigo:3,latitude:-21,longitude:-43},
    {nome:'DROGARIA SÃO PAULO Leste',codigo:7,latitude:-21.1,longitude:-43},
  ]})),local:async()=>({...row,requestedQuantity:1,localStatus:'available',methods:[
    {channel:'pickup-in-point',pickupPointId:'drogariaspzona_7'},
    {channel:'pickup-in-point',pickupPointId:'outraredecentro_3'},
  ]})};
  const result=await compareOffers({retailer:'drogariasaopaulo',coordinates:origin,store:'nearest'},
    source,async()=>({products:[row]}));
  assert.equal(result.fixedStore.branch.storeName,'DSP Centro');
  assert.equal(result.products[0].pickupAtStore,'unconfirmed');
  assert.deepEqual(result.products[0].methods,[]);
  assert.equal(result.products[0].branchQuantity,null);
});
test('the sibling uses its own storefront and rejects invalid product identifiers', async () => {
  assert.equal(retailer.site, 'https://www.drogariasaopaulo.com.br');
  await assert.rejects(retailer.byGtin('123'), /GTIN/);
  await assert.rejects(retailer.product('text'), /SKU/);
});

test('requires whole ingredient tokens and rejects conflicting product evidence', async () => {
  const {verifyProduct}=await import('./index.js');
  const intent={name:'morfina',kind:'ingredient',suffix:''};
  const row={name:'Dimorf',facts:{'Princípio Ativo':['Com Sulfato de Morfina Pentaidratado']}};
  assert.equal(verifyProduct(row,intent).ingredientEvidence.field,'Princípio Ativo');
  assert.equal(verifyProduct({...row,name:'Morfina',facts:{'Princípio Ativo':['Tramadol']}},intent),undefined);
});

test('São Paulo directory verifies the banner, normalizes coordinates and sorts by the origin',async()=>{
  const common={latitude:'-22,0',longitude:'-43,0'};
  const request=async()=>Response.json({retorno:[
    {...common,nome:'DROGARIAS PACHECO CENTRO',codigo:1},
    {...common,nome:'DROGARIA SÃO PAULO CENTRO',codigo:2},
    {...common,nome:'DSP PERTO',codigo:3,latitude:'-21,0'},
    {...common,nome:'INDEFINIDA',codigo:4},
  ]});
  assert.deepEqual((await retailer.stores({latitude:-21,longitude:-43},request)).map(s=>s.id),['3','2']);
});

test('factual lookup rejects another ingredient and a contradictory generic title before paging', async () => {
  const {verifiedFactPage} = await import('./facts.js');
  const {verifyProduct} = await import('./index.js');
  const gtin = '7899547543766';
  const row = (sku, name, active) => ({sku,gtin,brand:'Exemplo',name,
    facts:{'Princípio Ativo':['Com '+active]}});
  const wrong = row('1','Tansulosina Genérico Outro 0,4mg 30 cápsulas','Tansulosina');
  const unrelated = row('2','Bicalutamida Exemplo 30 comprimidos','Bicalutamida');
  const branded = row('3','Marca A Cloridrato de Tansulosina 0,4mg 30 cápsulas','Tansulosina');
  const direct = row('4','Tansulosina Genérico Exemplo 0,4mg 30 cápsulas','Tansulosina');
  const rows = [wrong, unrelated, branded, direct];
  const intentFor = async () => ({kind:'ingredient',name:'tansulosina',suffix:'exemplo',suggestions:[]});
  const ref = {name:branded.name,brand:'Marca A',details:{fabricante:'Exemplo'},eanCode:gtin,url:'marca-a.html'};
  const source = {facts:async () => rows};
  const lookup = refs => async (...args) => (await verifiedFactPage(source,verifyProduct,intentFor,async () => refs)(...args)).rows;
  const partial = await verifiedFactPage(source,verifyProduct,intentFor,async () => { throw Error('offline'); })('tansulosina Exemplo');
  assert.deepEqual(partial.rows.map(p=>p.sku), ['4']);
  assert.deepEqual(partial.issues,['manufacturer_lookup_failed']);
  const first = await lookup([ref])('tansulosina Exemplo',1,1);
  assert.deepEqual(first.map(p=>p.sku),['3']);
  assert.match(first[0].manufacturerSource,/marca-a\.html$/);
  assert.deepEqual((await lookup([ref])('tansulosina Exemplo',2,1)).map(p=>p.sku),['4']);
  for (const incompatible of [{...ref,eanCode:'000'}, {...ref,name:ref.name.replace('30','60')},
    {...ref,details:{fabricante:'Outro'}}, {...ref,brand:'Outro'}, {...ref,isActive:false}]) {
    assert.deepEqual((await lookup([incompatible])('tansulosina Exemplo')).map(p=>p.sku),['4']);
  }
});

test('directory separates each published opening period, holiday information and missing hours',async()=>{
  const common={nome:'DSP Centro',horarioAberturaSegsex:'08:00',horarioFechamentoSegsex:'22:00',
    horarioAberturaSabado:'09:00',horarioFechamentoSabado:'16:00',horarioAberturaDomingo:'',horarioFechamentoDomingo:'',indicadorLojaAberta:true};
  const rows=await retailer.stores(undefined,async()=>Response.json({retorno:[
    {...common,codigo:1,indicadorAbreFeriado:true}, {...common,codigo:2,indicadorAbreFeriado:false,telefoneDois:'3232-1234'},
    {...common,codigo:3,horarioAberturaSegsex:'24:90'},
  ]}));
  assert.deepEqual(rows[0].openingHours,{weekdays:'08:00 às 22:00',saturday:'09:00 às 16:00',sunday:null,holidays:null});
  assert.equal(rows[0].opensOnHolidays,true); assert.equal(rows[1].openingHours.holidays,'Fechada');
  assert.equal(rows[1].phone,'3232-1234'); assert.equal(rows[2].opensOnHolidays,null);
  assert.equal(rows[2].openingHours.weekdays,null); assert.ok(!('isOpen' in rows[0]));
});

test('factual lookup preserves conflicts between the pack summary and a corroborating catalog',async()=>{
  const {storefrontAttribution,verifiedFactPage} = await import('./facts.js');
  const name = 'Marca Exemplo Cloridrato de Tansulosina 0,4mg 30 Cápsulas';
  const item = {nameComplete:name,complementName:'<p>Encontre Marca Exemplo 0,4mg da Biolab na Drogaria São Paulo. Caixa com 30 cápsulas.</p>'};
  const summary = storefrontAttribution({},item);
  assert.equal(summary.storefrontAttribution,'Biolab');
  for (const changed of ['Outro 0,4mg','Marca Incompatível 0,4mg','Marca Exemplo 4 mg']) {
    assert.equal(storefrontAttribution({}, {...item,complementName:item.complementName.replace('Marca Exemplo 0,4mg',changed)}),undefined);
  }
  const row = {name,sku:'1',gtin:'7898146826867',brand:'Eurofarma',productUrl:'https://example.test/item',
    facts:{'Princípio Ativo':['Cloridrato de tansulosina']},...summary};
  const ref = {name,brand:'Marca Exemplo',details:{fabricante:'Eurofarma'},eanCode:row.gtin,url:'exemplo.html'};
  const page = verifiedFactPage({facts:async()=>[row]},verifyProduct,
    async()=>({kind:'ingredient',name:'tansulosina',suffix:'eurofarma',suggestions:[]}),async()=>[ref]);
  const result = await page('tansulosina Eurofarma');
  assert.deepEqual(result.rows,[]);
  assert.deepEqual(result.unconfirmed[0].manufacturerClaims.map(c=>c.name),['Biolab','Eurofarma']);
  assert.equal(result.unconfirmed[0].manufacturerClaims[0].url,row.productUrl);
});

test('product facts verify a literal retail line despite conflicting prefix suggestions',async()=>{
  const {verifiedFactPage}=await import('./facts.js');
  const source={facts:async()=>[
    {sku:'1',brand:'Ever Care',name:'Descongestionante Nasal Spray Ever Care 50ml'},
    {sku:'2',brand:'Ever Care',name:'Repelente Ever Care Spray 50ml'},
  ]};
  const lookup=verifiedFactPage(source,verifyProduct,async()=>({kind:'text',name:'ever',suffix:'care spray nasal',
    suggestions:['everolimo']}),assert.fail);
  const page=await lookup('Ever Care spray nasal');
  assert.deepEqual(page.rows.map(p=>p.sku),['1']);
  assert.deepEqual(page.issues,[]);
});

test('conflicting generic titles keep the requested pack separate from confirmed manufacturers', async () => {
  const {storefrontAttribution,verifiedFactPage} = await import('./facts.js');
  const item = {nameComplete:'Substância 0,4mg Genérico Laboratório A 30 Cápsulas Liberação Prolongada'};
  const product = {brand:'Laboratório B',link:'https://example.test/caixa',
    productTitle:'Substância Liberação Prolongada 0,4mg Genérico Laboratório B 30 Cápsulas'};
  const row = {name:item.nameComplete,sku:'123',brand:product.brand,productUrl:product.link,
    facts:{'Princípio Ativo':['Substância']},...storefrontAttribution(product,item)};
  assert.deepEqual(row.manufacturerClaims.map(c=>[c.name,c.source,c.url]), [
    ['Laboratório A','retailer_item_title',product.link],['Laboratório B','retailer_page_title',product.link]]);
  for (const title of [product.productTitle.replace('30','60'),product.productTitle.replace('0,4mg','4mg'),
      product.productTitle.replace('Prolongada','Imediata'),product.productTitle.replace('Substância','Outro'),
      product.productTitle.replace('Cápsulas','Comprimidos')]) {
    assert.equal(storefrontAttribution({...product,productTitle:title},item),undefined);
  }
  assert.equal(storefrontAttribution({...product,brand:'Outra marca'},item),undefined);
  const confirmed = {...row,sku:'456',name:'Substância 0,4mg Genérico Laboratório B 30 Cápsulas'};
  delete confirmed.manufacturerClaims;
  const facts = verifiedFactPage({facts:async()=>[row,confirmed]},verifyProduct,
    async q=>({kind:'ingredient',name:'substância',suffix:q,suggestions:[]}),assert.fail);
  for (const [q,confirmedIds] of [['laboratório a',[]],['laboratório b',['456']]]) {
    assert.equal(verifyProduct(row,{kind:'ingredient',name:'substância',suffix:q}),undefined);
    const result=await facts(q+' 30 cápsulas');
    assert.deepEqual(result.rows.map(p=>p.sku),confirmedIds);
    assert.deepEqual(result.unconfirmed.map(p=>p.sku),['123']);
    assert.deepEqual(result.issues,[]);
    assert.ok(!(await facts(q+' 60 cápsulas')).unconfirmed);
  }
  const broad=await facts('30 cápsulas');
  assert.deepEqual(broad.rows.map(p=>p.sku),['123','456']);
  assert.ok(!broad.unconfirmed);
});

test('a box count without a unit respects the São Paulo listing and the requested route', () => {
  const intent = {name:'exemplo',kind:'brand',suffix:'sublingual 0,25 mg, caixa com 30'};
  const row = {name:'Exemplo 0,25 mg 30 comprimidos sublinguais',facts:{Quantidade:'30'}};
  assert.equal(verifyProduct(row,intent)?.name,row.name);
  assert.equal(verifyProduct({...row,facts:{Quantidade:'60'}},intent),undefined);
  assert.equal(verifyProduct({...row,name:'Exemplo 0,25 mg 30 comprimidos'},intent),undefined);
});
