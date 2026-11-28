import { withBrandPacks } from 'drogasil-cli/retailer-workflows';
import { withStorefrontPickup } from './checkout.js';
import { stores } from './stores.js';
import { disputedMaker, storefrontAttribution, verifiedFactPage } from './facts.js';
import { createRetailer } from 'paguemenos-cli/vtex';
import { medicationCatalog, verifiedRow } from 'drogasil-cli/medication-catalog';

const storefront = { name: 'Drogaria São Paulo', site: 'https://www.drogariasaopaulo.com.br' };
export function verifyProduct(row, intent) {
  if (disputedMaker(row,intent)) return;
  const ingredients = [row.facts?.['Princípio Ativo']].flat().filter(value=>typeof value === 'string' && value.trim());
  return verifiedRow(row,intent,{ingredients,evidence:{source:'retailer_field',field:'Princípio Ativo'}});
}
const catalog = withStorefrontPickup(createRetailer({...storefront, compositionEvidence:storefrontAttribution}));
export const retailer = withBrandPacks(medicationCatalog({ ...catalog, factsPage:verifiedFactPage(catalog,verifyProduct), stores, directoryScope: 'national' }, {
  async searchVerified(intent,page,limit) {
    const text = intent.kind === 'text' ? [intent.name,intent.suffix].filter(Boolean).join(' ') : intent.name;
    const catalog = createRetailer({...storefront,compositionEvidence:storefrontAttribution,prepareSearch:() => ({
      text, matches:row=>Boolean(verifyProduct(row,intent)),
    })});
    return (await catalog.search(text,page,limit)).map(row=>verifyProduct(row,intent));
  },
}));
