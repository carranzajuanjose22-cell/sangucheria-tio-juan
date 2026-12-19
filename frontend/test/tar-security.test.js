import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,mkdirSync,writeFileSync,readFileSync,readdirSync,unlinkSync,rmdirSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import * as tar from 'tar';
async function fixture(run){const dir=mkdtempSync(join(tmpdir(),'tar-compatible-'));mkdirSync(join(dir,'package'));mkdirSync(join(dir,'out'));try{await run(dir);}finally{for(const name of ['package','out']){for(const file of readdirSync(join(dir,name)))unlinkSync(join(dir,name,file));rmdirSync(join(dir,name));}for(const file of readdirSync(dir))unlinkSync(join(dir,file));rmdirSync(dir);}}
test('tar corregido conserva extracción gzip/strip del instalador oxide',()=>fixture(async dir=>{
  writeFileSync(join(dir,'package','fixture.txt'),'JPCFIX fixture');await tar.c({cwd:dir,file:join(dir,'fixture.tgz'),gzip:true},['package/fixture.txt']);await tar.x({cwd:join(dir,'out'),file:join(dir,'fixture.tgz'),strip:1});assert.equal(readFileSync(join(dir,'out','fixture.txt'),'utf8'),'JPCFIX fixture');
}));
test('tar corregido aborta expansión desproporcionada con muestra acotada',()=>fixture(async dir=>{
  writeFileSync(join(dir,'package','fixture.txt'),Buffer.alloc(256*1024));await tar.c({cwd:dir,file:join(dir,'fixture.tgz'),gzip:true},['package/fixture.txt']);await assert.rejects(tar.t({file:join(dir,'fixture.tgz'),maxDecompressionRatio:4}),/max decompression ratio exceeded/);
}));
