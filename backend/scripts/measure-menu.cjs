'use strict';
const {performance}=require('node:perf_hooks'),{gzipSync}=require('node:zlib'),{buildCatalog}=require('../src/menu/catalog');
const snapshot={config:{revision:1,published:1,updated_at:'2026-12-14T00:00:00.000Z',config:JSON.stringify({name:'Local ficticio',description:'',welcome:'',logo:null,cover:null,primaryColor:'#876021',backgroundColor:'#F5EFE3'})},catalogs:[{type:'OTROS',data:JSON.stringify({products:Array.from({length:100},(_,i)=>({id:'fixture-'+i,name:'Producto ficticio '+i,price:1000+i}))})}],metadata:[]};
const samples=[];let catalog;for(let i=0;i<100;i++){const start=performance.now();catalog=buildCatalog(snapshot);samples.push(performance.now()-start);}samples.sort((a,b)=>a-b);const raw=Buffer.from(JSON.stringify(catalog));
console.log(JSON.stringify({fixtureProducts:100,runs:100,jsonBytes:raw.length,gzipBytes:gzipSync(raw).length,buildP50Ms:Number(samples[49].toFixed(3)),buildP95Ms:Number(samples[94].toFixed(3)),databaseAccess:false}));
