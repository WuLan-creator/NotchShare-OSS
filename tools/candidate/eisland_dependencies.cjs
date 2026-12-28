'use strict';
// Collect only dependencies actually referenced by the built Electron main/workers.
const fs=require('node:fs'),path=require('node:path'),{createRequire,builtinModules}=require('node:module');
function collect(root){
 root=path.resolve(root);const app=path.join(root,'ui/eisland'),modules=fs.realpathSync(path.join(app,'node_modules')),seen=new Map(),queue=[],builtins=new Set([...builtinModules,'electron']);
 const requireFrom=createRequire(path.join(app,'package.json'));
 function add(name,from=requireFrom,parentDestination=''){
  if(name.startsWith('.')||name.startsWith('node:')||builtins.has(name))return;
  const packageName=name.startsWith('@')?name.split('/').slice(0,2).join('/'):name.split('/')[0];
  let entry;try{entry=from.resolve(packageName+'/package.json');}catch{entry=from.resolve(name);}
  let directory=path.dirname(entry),info;
  for(;;){const manifest=path.join(directory,'package.json');if(fs.existsSync(manifest)){const candidate=JSON.parse(fs.readFileSync(manifest,'utf8'));if(typeof candidate.name==='string'){info=candidate;break;}}const parent=path.dirname(directory);if(parent===directory)throw Error('dependency_manifest_missing_'+packageName);directory=parent;}
  const relative=path.relative(modules,directory);
  const destination=!relative.startsWith('..')?relative:parentDestination?path.join(parentDestination,'node_modules',info.name):info.name;
  const key=directory+'|'+destination;if(seen.has(key))return;
  seen.set(key,{directory,destination,name:info.name,version:info.version,license:info.license||null});queue.push({directory,destination,info});
 }
 function scan(directory){for(const item of fs.readdirSync(directory,{withFileTypes:true})){const file=path.join(directory,item.name);if(item.isDirectory())scan(file);else if(item.name.endsWith('.js')){for(const m of fs.readFileSync(file,'utf8').matchAll(/(?:require|import)\(["']([^"']+)["']\)/g))add(m[1]);}}}
 scan(path.join(app,'out/main'));scan(path.join(app,'out/preload'));
 // Loaded on demand by ui/app, outside the compiled eIsland bundles.
 for(const name of ['imapflow','mailparser','nodemailer','html-to-text','libmime'])add(name);
 const own=JSON.parse(fs.readFileSync(path.join(app,'package.json'),'utf8'));
 for(const name of Object.keys(own.dependencies||{}))if(name.startsWith('@eisland/'))add(name);
 for(let i=0;i<queue.length;i++){
  const {directory,destination,info}=queue[i],req=createRequire(path.join(directory,'package.json'));
  for(const name of Object.keys(info.dependencies||{}))add(name,req,destination);
  for(const name of Object.keys(info.optionalDependencies||{})){try{add(name,req,destination);}catch{/* Uninstalled platform-optional dependency. */}}
 }
 return [...seen.values()];
}
if(require.main===module)process.stdout.write(JSON.stringify(collect(process.argv[2]||process.cwd()))+'\n');
module.exports={collect};
