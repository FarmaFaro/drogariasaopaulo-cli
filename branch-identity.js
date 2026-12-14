import { pickupPlaceConflicts } from 'paguemenos-cli/vtex';

function cnes(unit, banner = 'drogariasaopaulo') {
  return {banner, source:'https://cnes2.datasus.gov.br/Mod_Conjunto.asp?VCo_Unidade=' + unit};
}

// Address keys follow the live locator, including suites. Each reference
// identifies the physical trade name at that address.
const addresses = new Map([
  ['SP|CAMPINAS|AVENIDA DA SAUDADE 888', {banner:'drogariasaopaulo', source:'https://portal-adm.campinas.sp.gov.br/sites/default/files/publicacoes-dom/dom/1920641425340514253419206428.pdf#page=28'}],
  ['SP|CATANDUVA|RUA DEPUTADO ORLANDO ZANCANER 36', cnes('3511105467454')],
  ['SP|INDAIATUBA|AVENIDA CONCEICAO 2535', {banner:'drogariasaopaulo', source:'https://www.indaiatuba.sp.gov.br/download/72664/#page=44'}],
  ['SP|PIRACICABA|RUA DO ROSARIO 2218', cnes('3538708474613')],
  ['SP|JUNDIAI|RUA BENVINDA DEL NERO 1615 LOJA 01 02 03 E 04 LOTE 12 QUADRA B', cnes('3525908445400')],
  ['SP|SANTOS|RUA ALEXANDRE HERCULANO 160 LOJA 162 E 164', cnes('3548508443955')],
  ['SP|CAMPINAS|AVENIDA BRASIL 1851', cnes('3509508504148')],
  // CNES lists building 1985 with shop numbers 1963 and 1975.
  ['SP|CAMPINAS|AVENIDA JOSE DE SOUSA CAMPOS 1975', cnes('3509508536287')],
  ['MG|BELO HORIZONTE|RUA JORNALISTA DJALMA ANDRADE 977', cnes('3106208524521','pacheco')],
]);

function normalize(value) {
  return String(value ?? '').normalize('NFD').replace(/\p{M}/gu, '').toUpperCase()
    .replace(/[^A-Z0-9]+/g, ' ').trim();
}
function namedBanner(name) {
  const value = normalize(name);
  if (/^(?:DROGARIAA? SAO PAULO|DSP|DROGARIASP)\b/.test(value)) return 'drogariasaopaulo';
  if (/^(?:DROGARIAS? )?PACHECO\b/.test(value)) return 'pacheco';
  return null;
}
function branchIdentity(store) {
  const named = namedBanner(store.nome);
  let street = normalize(store.endereco).replace(/^AV /, 'AVENIDA ').replace(/^R /, 'RUA ');
  const number = normalize(store.numero);
  if (number && !street.endsWith(' ' + number)) street += ' ' + number;
  const reference = addresses.get([normalize(store.uf),normalize(store.cidade),street].join('|'));
  if (reference) return named && named !== reference.banner ? {banner:null, source:reference.source} : reference;
  return {banner:named, source:'retailer_directory'};
}

export function classifyDirectory(rows) {
  const branches = new Map();
  const byPoint = new Map();
  for (const raw of rows) {
    const id = String(raw?.codigo ?? '').trim();
    if (!/^\d+$/.test(id)) continue;
    const account = String(raw.contaVtex ?? '').trim().toLowerCase();
    const point = account ? account + '_' + id : null;
    const entry = {raw, id, point, ...branchIdentity(raw)};
    // A repeated branch code cannot uniquely identify a physical store.
    branches.set(id, branches.has(id) ? null : entry);
    if (point) byPoint.set(point, entry);
  }
  return {
    stores:[...branches.values()].filter(row => row?.banner === 'drogariasaopaulo'),
    identify(method) {
      const row = byPoint.get(String(method.pickupPointId ?? '').trim().toLowerCase());
      if (!row?.banner || branches.get(row.id) !== row || pickupPlaceConflicts(method.address, row.raw.cidade, row.raw.uf)) return null;
      const name = namedBanner(String(method.branch ?? '').replace(/^\s*filial\s*[-:]?\s*/i,''));
      return name && name !== row.banner ? null : row;
    },
  };
}
