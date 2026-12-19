import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
test('ruta productiva de carta usa HTML independiente antes del fallback comercial',()=>{
  const config=JSON.parse(readFileSync(new URL('../vercel.json',import.meta.url))),index=config.rewrites.findIndex(r=>r.source==='/carta/:project');
  assert(index>=0);assert.equal(config.rewrites[index].destination,'/menu.html');assert(index<config.rewrites.findIndex(r=>r.source==='/(.*)'));
  assert.equal(config.rewrites.find(r=>r.source==='/(.*)').destination,'/index.html');
  const html=readFileSync(new URL('../menu.html',import.meta.url),'utf8');assert.match(html,/src\/menu\/main.jsx/);assert.doesNotMatch(html,/src\/main.jsx/);
  const entry=readFileSync(new URL('../src/menu/main.jsx',import.meta.url),'utf8');assert.doesNotMatch(entry,/pos_token|localStorage|RequireAuth|\/api\//);
});
