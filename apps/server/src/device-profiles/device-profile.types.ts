import { DeviceClient } from "@prisma/client";

export const deviceClients = Object.values(DeviceClient);
export const ruleMatches = ["DOMAIN", "DOMAIN-SUFFIX"] as const;
export const rulePolicies = ["DIRECT", "REJECT"] as const;

export type DeviceRule = {
  domain: string;
  match: (typeof ruleMatches)[number];
  policy: (typeof rulePolicies)[number];
};
