import { DeviceClient } from '@prisma/client';

export const reusableTemplate=(text:string)=>
  !/(?:socks5|dialer-proxy|underlying-proxy|#!MANAGED-CONFIG|https?:\/\/[^\s]+\/sub\/)/i.test(text);

export function selectTemplate<T extends {userId:string;client:DeviceClient}>(
  templates:T[],userId:string,client:DeviceClient,
){
  return templates.find(row=>row.userId===userId && row.client===client);
}
