const preferredRegions = ["香港", "台湾", "日本", "新加坡", "美国"];

export type AirportRegionSummary = {
  primary: string[];
  other: string[];
};

export const summarizeAirportRegions = (
  regions?: readonly string[] | null,
): AirportRegionSummary => {
  const uniqueRegions = [...new Set((regions || []).filter(Boolean))];
  const regionSet = new Set(uniqueRegions);
  return {
    primary: preferredRegions.filter((region) => regionSet.has(region)),
    other: uniqueRegions.filter((region) => !preferredRegions.includes(region)),
  };
};
