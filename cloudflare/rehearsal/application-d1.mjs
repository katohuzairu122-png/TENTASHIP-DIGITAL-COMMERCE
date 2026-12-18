// Node-only compatibility harness; the application routes live in a shared
// Worker-safe core. No filesystem import enters the Worker bundle.
import {readFile} from 'node:fs/promises';
import {createD1Core} from './application-core-d1.mjs';
export function createD1Application(options){
 return createD1Core({...options,loadAsset:file=>readFile(new URL('../../tcdc/static/'+file,import.meta.url))});
}
