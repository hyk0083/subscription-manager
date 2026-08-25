const flowTypes = new Set([
  "DOMAIN",
  "DOMAIN-SUFFIX",
  "DOMAIN-KEYWORD",
  "IP-CIDR",
  "IP-CIDR6",
  "GEOIP",
  "GEOSITE",
  "PROCESS-NAME",
]);

type FlowInput = { type: string; value: string };

export const validatePolicyGroupFlows = (flows: FlowInput[]) => {
  const normalized = flows.map((flow) => ({ ...flow, value: flow.value.trim() }));
  if (normalized.some((flow) => !flowTypes.has(flow.type) || !flow.value))
    throw new Error("请完整填写每条分流规则的类型和匹配值");
  return normalized;
};

export const preparePolicyGroupFlows = (flows: FlowInput[]) =>
  validatePolicyGroupFlows(flows);
