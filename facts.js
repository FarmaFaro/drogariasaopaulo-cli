import {samePack, searchProducts} from 'drogasil-cli';
import {canVerifyRetailBrandLine, medicationIntent} from 'drogasil-cli/medication-catalog';
import {requestsDrops} from 'drogasil-cli/retailer-workflows';

const words = text => String(text ?? '').normalize('NFD').replace(/\p{M}/gu,'').toLowerCase().trim().replace(/\s+/g, ' ');
const startsWithName = (title, name) => (words(title)+' ').startsWith(name+' ');

// Some storefront records publish two titles for one item. Compare the company
// labels only when the remaining words describe the same counted presentation.
function genericTitle(title) {
  const label = /\bgen[eé]rico\s+([\p{L}][\p{L} .&-]{0,59}?)\s+(?=\d+\s*(?:c[áa]psulas?|comprimidos?)\b)/iu.exec(title);
  if (!label) return;
  const pack = words(title.slice(0, label.index) + 'generico ' + title.slice(label.index + label[0].length));
  const release = /\bliberacao (?:prolongada|imediata|modificada|retardada|controlada)\b/g;
  return {company:label[1].trim(), pack:pack.replace(release,'').replace(/\s+/g,' ').trim(),
    release:(pack.match(release) ?? []).join(' ')};
}

function genericLabelConflict(product, item) {
  const title = genericTitle(item.nameComplete || item.name || '');
  const page = genericTitle(product.productTitle || '');
  if (!title || !page || title.pack !== page.pack || title.release !== page.release ||
      words(title.company) === words(page.company) ||
      ![words(title.company), words(page.company)].includes(words(product.brand))) return;
  return {manufacturerClaims:[
    {name:title.company, source:'retailer_item_title', url:product.link},
    {name:page.company, source:'retailer_page_title', url:product.link},
  ]};
}

export function disputedMaker(row, intent) {
  const suffix = ' '+words(intent.suffix)+' ';
  return row.manufacturerClaims?.find(claim => suffix.includes(' '+words(claim.name)+' '))?.name;
}

// Only the pack-specific storefront introduction identifies a supplier here.
// Other prose can mention brands, products and companies unrelated to this pack.
export function storefrontAttribution(product, item) {
  const conflict = genericLabelConflict(product, item);
  if (conflict) return conflict;
  const summary = String(item.complementName ?? '').replace(/<[^>]+>/g, ' ').replace(/\s+/g,' ').trim();
  const match = /^Encontre (.+?) (?:da|do) ([\p{L}\d -]{2,60}) na Drogaria S[aã]o Paulo\b/iu.exec(summary);
  if (!match) return;
  const title = words(item.nameComplete || item.name);
  const heading = words(match[1]);
  const strengths = text => text.match(/\b\d+(?:[.,]\d+)?\s*(?:mg|mcg|g|ui)(?:\s*\/\s*(?:ml|g|h))?\b/g)?.map(value => value.replace(/\s/g,'').replace(',','.')) ?? [];
  const [strength, ...other] = strengths(heading);
  const tradeName = heading.match(/^(.+?)\s+(?=\d)/)?.[1];
  if (!tradeName || !strength || other.length || strengths(title).join() !== strength ||
      !startsWithName(title, tradeName)) return;
  return {storefrontAttribution:match[2].trim()};
}

async function referencesFor(gtin) {
  const {hits} = await searchProducts(gtin, {hitsPerPage:100,
    attributes:['eanCode','isActive','name','brand','details.fabricante','url']});
  return hits;
}

// A store's brand field can disagree with its product title. For a named
// medicine, corroborate the manufacturer against the identical branded pack.
async function manufacturerMatch(row, intent, verify, references) {
  const maker = words(row.brand);
  const suffix = ' '+words(intent.suffix)+' ';
  if (!row.gtin || !maker || !suffix.includes(' '+maker+' ') || /\bgen[eé]ric[oa]\b/iu.test(row.name)) return;
  const withoutMaker = {...intent, suffix:suffix.replace(' '+maker+' ', ' ').trim()};
  const verified = verify(row, withoutMaker);
  if (!verified) return;
  for (const ref of await references(row.gtin)) {
    const tradeName = words(ref.brand);
    if (ref.isActive === false || words(ref.details?.fabricante) !== maker ||
        !tradeName || tradeName === maker || tradeName === words(intent.name) ||
        !startsWithName(row.name, tradeName) || !startsWithName(ref.name, tradeName)) continue;
    if (typeof ref.url === 'string' && /^[\w%-][\w%./-]*\.html$/i.test(ref.url) &&
        samePack({gtin:String(ref.eanCode),name:ref.name},row)) {
      const url = new URL(ref.url, 'https://www.drogasil.com.br').href;
      if (row.storefrontAttribution && words(row.storefrontAttribution) !== maker) {
        return {...verified, manufacturerClaims:[
          {name:row.storefrontAttribution, source:'retailer_pack_summary', url:row.productUrl},
          {name:ref.details.fabricante, source:'reference_pack_manufacturer', url},
        ]};
      }
      return {...verified, manufacturer:ref.details.fabricante, manufacturerSource:url};
    }
  }
}

export function verifiedFactPage(source, verify, intentFor = medicationIntent, references = referencesFor) {
  return async function factsPage(query, page=1, limit=20) {
    if (!Number.isSafeInteger(page) || page < 1 || !Number.isSafeInteger(limit) || limit < 1 || limit > 50)
      throw new TypeError('Página inválida');
    // The caller verifies drop labels and matched barcodes before paging them.
    if (/^\d+$/.test(query) || requestsDrops(query)) return {rows:await source.facts(query,page,limit),issues:[]};
    let intent = await intentFor(query);
    if (intent.kind === 'text' && intent.suggestions.length) {
      if (!canVerifyRetailBrandLine(intent)) return {rows:[],issues:[]};
      intent = {...intent,requireRetailBrandLine:true};
    }
    const term = intent.kind === 'text' ? query : intent.name;
    const found = [];
    const unconfirmed = [];
    const seen = new Set();
    const start = (page-1)*limit;
    const issues = new Set();
    const result = () => ({rows:found.slice(start), issues:[...issues], ...(unconfirmed.length && {unconfirmed})});
    for (let n=1; ; n++) {
      let rows;
      try { rows = await source.facts(term,n,50); }
      catch { issues.add('retailer_catalog_failed'); return result(); }
      const before = seen.size;
      for (const row of rows) {
        if (seen.has(row.sku)) continue;
        seen.add(row.sku);
        const disputed = disputedMaker(row, intent);
        if (disputed) {
          const suffix = (' '+words(intent.suffix)+' ').replace(' '+words(disputed)+' ',' ').trim();
          const candidate = verify(row,{...intent,suffix});
          if (candidate && page === 1 && unconfirmed.length < limit) unconfirmed.push(candidate);
          continue;
        }
        let match = verify(row,intent);
        if (!match && !intent.requireRetailBrandLine) {
          try { match = await manufacturerMatch(row,intent,verify,references); }
          catch { issues.add('manufacturer_lookup_failed'); }
        }
        if (match?.manufacturerClaims && !row.manufacturerClaims) {
          if (page === 1 && unconfirmed.length < limit) unconfirmed.push(match);
        } else if (match) found.push(match);
        if (found.length === start+limit) return result();
      }
      if (rows.length < 50 || seen.size === before) return result();
    }
  };
}
