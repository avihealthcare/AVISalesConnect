import type { Json } from '../../../packages/domain/database.types';
import { readLeadWorkbook } from './spreadsheets';

export interface ProductFlags {
  admin: boolean;
  can_view_min_selling_price: boolean;
  can_view_distributor_prices: boolean;
  can_share_product_docs: boolean;
}
export interface Specification { name: string; value: string }
export interface ProductAttachment { url: string | null; file_id?: string; file_name?: string; mime?: string }
export interface Photograph extends ProductAttachment { alt: string; primary: boolean }
export interface ProductDocument extends ProductAttachment { id: string; name: string; kind: string; is_approved_for_sharing: boolean }
export type Currency = 'INR' | 'USD';
export interface Product {
  id: string; version: number; product_code: string; product_name: string; product_category: string; model_number: string;
  description: string; technical_specifications: Specification[]; specifications_summary: string;
  hsn_code: string | null; gst_rate: number | null; standard_selling_price: number | null;
  min_authorised_selling_price?: number | null; currency: Currency; warranty_months: number | null; warranty_terms: string;
  photographs: Photograph[]; documents: ProductDocument[]; brochure_url: string | null;
  demo_video_url: string | null; status: 'Active' | 'Discontinued';
  created_at: string; updated_at: string; starting_price?:number; starting_currency?:Currency;
}
export interface PriceList { id: string; version: number; name: string; kind: string; currency: Currency; active: boolean }
export interface PriceTier {
  id: string; version: number; price_list_id: string; min_quantity: number; max_quantity: number | null;
  unit_price: number; discount_percentage: number; effective_from: string; effective_to: string | null;
}
export interface ProductLibrary { flags: ProductFlags; rows: Product[]; total: number; categories: string[]; price_lists: PriceList[] }
export interface ProductDetails {
  flags: ProductFlags; product: Product; price_lists: PriceList[]; tiers: PriceTier[];
  activity?: { channel: string; occurred_at: string }[];
}
export type ProductPayload = Record<string, Json>;
export type ProductAction = 'save_product' | 'save_list' | 'save_tier' | 'share' | 'import' | 'export';
export const productColumns = ['product_code','product_name','product_category','model_number','description','specifications_summary',
  'hsn_code','gst_rate','standard_selling_price','min_authorised_selling_price','currency','warranty_months','warranty_terms','demo_video_url',
  'status','technical_specifications','photographs','documents'] as const;
const arrayColumns = new Set<string>(['technical_specifications','photographs','documents']);

export async function readProducts(file: File): Promise<ProductPayload[]> {
  if (!/\.(csv|xlsx|xls)$/i.test(file.name) || !file.size || file.size > 5*1024*1024) {
    throw new Error('Choose a CSV, XLS or XLSX file up to 5 MB.');
  }
  const sheet = await readLeadWorkbook(await file.arrayBuffer(), /\.csv$/i.test(file.name));
  const [header,...data] = sheet.data;
  const columns = header.map(name => name.replace(/^\uFEFF/,'').trim().toLowerCase());
  if (new Set(columns).size !== columns.length || !productColumns.slice(0,4).every(name=>columns.includes(name))) {
    throw new Error('Include unique product_code, product_name, product_category and model_number columns.');
  }
  const rows: ProductPayload[] = [];
  for (const [index,row] of data.entries()) {
    if (!row.some(cell=>cell.trim())) continue;
    const line=sheet.firstRow+index+1;
    if (sheet.formulas.has(index+1)) throw new Error('Row '+line+' contains an Excel formula.');
    const value: ProductPayload = {};
    for (const name of productColumns) {
      const cell=row[columns.indexOf(name)]?.trim();
      if (cell === undefined) continue;
      if (!arrayColumns.has(name)) value[name]=cell;
      else if (cell) {
        try {
          const parsed: Json = JSON.parse(cell);
          if (!Array.isArray(parsed)) throw new Error('Expected an array');
          value[name]=parsed;
        } catch { throw new Error('Row '+line+' contains invalid JSON in '+name+'.'); }
      }
    }
    if (!productColumns.slice(0,4).every(name=>value[name])) throw new Error('Row '+line+' is missing a required field.');
    rows.push(value);
  }
  if (!rows.length) throw new Error('The file has no products.');
  if (new Set(rows.map(row=>String(row.product_code).toLowerCase())).size!==rows.length) throw new Error('The file contains a duplicate product code.');
  return rows;
}

export function exportProductRows(products: Product[]) {
  return [[...productColumns], ...products.map(product=>productColumns.map(name=>
    arrayColumns.has(name)?JSON.stringify(product[name]):String(product[name]??'')))];
}

export const price = (value: number | null | undefined, currency: Currency) => value == null ? '—'
  : new Intl.NumberFormat('en-IN',{style:'currency',currency}).format(value);

export function videoSource(value: string): { kind: 'embed' | 'video' | 'external'; url: string } {
  const url=new URL(value);
  const host=url.hostname.toLowerCase();
  const youtube=host==='youtu.be'?url.pathname.split('/')[1]:
    ['youtube.com','www.youtube.com','m.youtube.com','www.youtube-nocookie.com'].includes(host)
      ? url.searchParams.get('v') ?? url.pathname.match(/^\/(?:embed|shorts)\/([^/]+)$/)?.[1] : null;
  if (youtube && /^[\w-]{11}$/.test(youtube)) return {kind:'embed',url:'https://www.youtube-nocookie.com/embed/'+youtube};
  const vimeo=['vimeo.com','www.vimeo.com','player.vimeo.com'].includes(host)
    && url.pathname.match(/^\/(?:video\/)?(\d+)\/?$/)?.[1];
  if (vimeo) return {kind:'embed',url:'https://player.vimeo.com/video/'+vimeo};
  return {kind:/\.(mp4|webm|ogv)$/i.test(url.pathname)?'video':'external',url:url.href};
}
