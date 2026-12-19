import {readFileSync,readdirSync,statSync} from 'node:fs';
import {join} from 'node:path';
import {gzipSync} from 'node:zlib';
const root=process.argv[2]||'dist-menu',files=[];
function walk(dir){for(const name of readdirSync(dir)){const path=join(dir,name);if(statSync(path).isDirectory())walk(path);else files.push(path);}}walk(root);
let js=0,css=0;
for(const path of files){const content=readFileSync(path);if(path.endsWith('.js')){js+=gzipSync(content).length;if(/pos_token|localStorage|\/api\/|\/admin\b|TURSO_AUTH_TOKEN|JWT_SECRET|sb_secret_|PRIVATE_COST/.test(content.toString()))throw Error('Referencia privada en build público: '+path);}if(path.endsWith('.css'))css+=gzipSync(content).length;}
if(js>100*1024||css>20*1024)throw Error('El build público supera el presupuesto');
if(files.some(p=>p.endsWith('index.html')))throw Error('El build público contiene entrada administrativa');
console.log(JSON.stringify({javascriptGzipBytes:js,cssGzipBytes:css,files:files.length,publicOnly:true}));
