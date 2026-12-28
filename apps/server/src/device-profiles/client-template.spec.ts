import { selectTemplate, reusableTemplate } from './client-template';
import {DeviceClient} from '@prisma/client';
const seed={userId:'harry',client:DeviceClient.SURGE_MAC};
it('selects by owner and exact client independently of links and plan',()=>{
  expect(selectTemplate([seed],'harry','SURGE_MAC')).toBe(seed);
  expect(selectTemplate([seed],'other','SURGE_MAC')).toBeUndefined();
  expect(selectTemplate([seed],'harry','SURGE_IOS')).toBeUndefined();
});
it('never promotes a private chain or a managed URL to a shared seed',()=>{
  for(const content of ['socks5','dialer-proxy: upstream','underlying-proxy = via','#!MANAGED-CONFIG https://example.org/sub/example'])
    expect(reusableTemplate(content)).toBe(false);
  expect(reusableTemplate('[Rule]\nFINAL,DIRECT')).toBe(true);
});
