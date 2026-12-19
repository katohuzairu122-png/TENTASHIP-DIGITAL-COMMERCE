// Build only. No deployment, Cloudflare credential lookup or resource creation.
import {build} from 'esbuild';
import {fileURLToPath} from 'node:url';
export async function buildWorker(){
 const result=await build({entryPoints:[fileURLToPath(new URL('./worker.mjs',import.meta.url))],bundle:true,write:false,format:'esm',platform:'neutral',mainFields:['module','main'],target:'es2022',external:['node:*'],metafile:true,logLevel:'silent'});
 const output=result.outputFiles[0].text;
 if(/node:(?:fs|child_process|http|net|tls|path)(?:[/'"]|$)/.test(output))throw Error('host_runtime_dependency');
 return output;
}
