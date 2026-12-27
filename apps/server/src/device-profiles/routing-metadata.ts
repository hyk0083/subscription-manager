import { DeviceClient } from '@prisma/client';
import { parse } from 'yaml';
import { regionForNodeName } from '../proxy-nodes/region-detector';

type Group = {type:string;members:string[];interval?:number;tolerance?:number};
const unquote=(s:string)=>s.trim().replace(/^"(.*)"$/, '$1');
const csv=(s:string)=>s.split(/,(?=(?:[^"]*"[^"]*")*[^"]*$)/).map(unquote);
export function describeGroups(client:DeviceClient, template:string,nodes:string[],bindings:unknown) {
  const names=new Set(nodes);
  const protocol=new Map<string,string>();
  const groups=new Map<string,Group>();
  if(client.startsWith("SURGE")){
    let section="";
    for(const line of template.split(/\r?\n/)){
      const old=line.trim();
      if(old.startsWith('[')){section=old.toLowerCase();continue}
      const split=line.indexOf('=');
      if(split<1||!['[proxy]','[proxy group]'].includes(section))continue;
      const name=unquote(line.slice(0,split));
      const args=csv(line.slice(split+1));
      const type=args.shift()||"";
      if(section==='[proxy]'){protocol.set(name,type);continue}
      groups.set(name,{type,members:args.filter(a=>!a.includes('=')),
        interval:Number(args.find(a=>a.startsWith('interval='))?.slice(9))||undefined,
        tolerance:Number(args.find(a=>a.startsWith('tolerance='))?.slice(10))||undefined});
    }
  }else{
    const doc=parse(template);
    for(const n of doc.proxies||[])protocol.set(n.name,n.type);
    for(const g of doc["proxy-groups"]||[])groups.set(g.name,{type:g.type,members:Array.isArray(g.proxies)?g.proxies:[],
      interval:g.interval,tolerance:g.tolerance});
  }
  const sources=new Map<string,string>();
  for(const b of Array.isArray(bindings)?bindings:[]){
    for(const n of groups.get(b.group)?.members||[])if(names.has(n))sources.set(n,b.group);
  }
  return {groupInfo:Object.fromEntries(groups),nodeInfo:nodes.map(name=>({
    name,protocol:protocol.get(name)||'',region:regionForNodeName(name),airport:sources.get(name)||'其他节点',
  }))};
}
