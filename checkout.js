import { withVerifiedPickup } from 'paguemenos-cli/vtex';
import { readDirectory } from './stores.js';

export function withStorefrontPickup(catalog, directory = readDirectory) {
  return withVerifiedPickup(catalog, 'drogariasaopaulo', () => directory());
}
