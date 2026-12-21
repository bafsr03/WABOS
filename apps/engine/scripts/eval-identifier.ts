import { readdirSync, readFileSync } from 'node:fs';
import { extname, join } from 'node:path';
import { many } from '../src/db/index.js';
import { pool } from '../src/db/pool.js';
import { identifyProduct, type CatalogEntry } from '../src/ai/product-identifier.js';

// Score the register camera on real photos, so a change to the model or the
// prompts is measured instead of guessed. Each run calls the Anthropic API once
// or twice per photo and is billed.
//
// Usage: tsx scripts/eval-identifier.ts <businessId> <photosDir> [--one-pass] [--model <id>]
//   Name each photo <productId>_<anything>.jpg (jpg/jpeg/png/webp). Use 0 as the
//   id for a product that is NOT in the catalog: the right answer is then
//   "nothing sure".
//
// What matters most is "wrong but sure": the camera showing "Encontrado" on the
// wrong product. That is the bug a cashier can't see coming.

const args = process.argv.slice(2);
const flag = (name: string) => { const i = args.indexOf(name); return i >= 0 ? args.splice(i, 2)[1] : undefined; };
const onePass = args.includes('--one-pass');
if (onePass) args.splice(args.indexOf('--one-pass'), 1);
const model = flag('--model');
const [businessArg, dir] = args;

if (!businessArg || !dir) {
  console.error('usage: tsx scripts/eval-identifier.ts <businessId> <photosDir> [--one-pass] [--model <id>]');
  process.exit(1);
}

const MIME: Record<string, string> = { '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.png': 'image/png', '.webp': 'image/webp' };
const SURE = 0.8; // same bar as the dashboard's "Encontrado"

async function main() {
  const catalog = await many<CatalogEntry>(
    `SELECT id, name, sku, category, description, image_path FROM products
      WHERE business_id = $1 AND active = 1 ORDER BY name LIMIT 2000`,
    [Number(businessArg)],
  );
  const names = new Map(catalog.map((p) => [p.id, p.name]));
  const files = readdirSync(dir).filter((f) => MIME[extname(f).toLowerCase()] && /^\d+_/.test(f)).sort();
  if (files.length === 0) { console.error(`no <productId>_*.jpg photos in ${dir}`); process.exit(1); }
  console.log(`${files.length} photos · catalog ${catalog.length} (${catalog.filter((p) => p.image_path).length} with photo) · ${model ?? 'default model'} · ${onePass ? 'one pass' : 'two passes'}\n`);

  let top1 = 0, inList = 0, sureRight = 0, sureWrong = 0, inCatalog = 0, ms = 0, inTok = 0, outTok = 0;
  for (const f of files) {
    const truth = Number(f.split('_')[0]);
    const img = readFileSync(join(dir, f)).toString('base64');
    const t = Date.now();
    const res = await identifyProduct(img, MIME[extname(f).toLowerCase()], catalog, { model, verify: !onePass });
    const took = Date.now() - t;
    ms += took; inTok += res.usage.inputTokens; outTok += res.usage.outputTokens;

    const first = res.candidates[0];
    const sure = !!first && first.verified && first.confidence >= SURE;
    if (truth !== 0) inCatalog++;
    if (truth !== 0 && first?.productId === truth) top1++;
    if (truth !== 0 && res.candidates.some((c) => c.productId === truth)) inList++;
    if (sure && first.productId === truth) sureRight++;
    if (sure && first.productId !== truth) sureWrong++;

    const mark = sure ? (first.productId === truth ? 'SURE ✓' : 'SURE ✗') : first?.productId === truth ? 'top ✓' : res.candidates.some((c) => c.productId === truth) ? 'list ✓' : truth === 0 ? (first ? 'opts' : 'none ✓') : '✗';
    console.log(`${mark.padEnd(7)} ${f.padEnd(28)} want ${truth ? `#${truth} ${names.get(truth) ?? '(not in catalog!)'}` : 'nothing'} · got ${res.candidates.map((c) => `#${c.productId}@${c.confidence}${c.verified ? '✔' : ''}`).join(' ') || '—'} · "${res.description}" · ${took}ms/${res.passes}p`);
  }

  const n = files.length;
  const pct = (a: number, b: number) => (b ? `${Math.round((a / b) * 100)}%` : '—');
  console.log(`
top-1 right      ${pct(top1, inCatalog)}  (${top1}/${inCatalog})
right one listed ${pct(inList, inCatalog)}  (${inList}/${inCatalog})
sure and right   ${pct(sureRight, n)}  (${sureRight}/${n})
SURE AND WRONG   ${pct(sureWrong, n)}  (${sureWrong}/${n})   <- must stay ~0
avg latency      ${Math.round(ms / n)} ms
tokens / scan    ${Math.round(inTok / n)} in · ${Math.round(outTok / n)} out`);
}

main().catch((err) => { console.error(err); process.exitCode = 1; }).finally(() => pool.end());
