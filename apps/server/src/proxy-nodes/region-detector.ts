/**
 * Canonical region labels used by both imported nodes and subscription policy
 * groups. Keep this intentionally name-based: many providers only expose the
 * location in a proxy's display name.
 */
const regionPatterns: Array<[string, RegExp]> = [
  ["香港", /香港|Hong\s*Kong|\bHK\b|🇭🇰/i],
  ["日本", /日本|Japan|\bJP\b|🇯🇵/i],
  ["美国", /美国|美國|United\s*States|\bUS\b|\bUSA\b|🇺🇸/i],
  ["新加坡", /新加坡|Singapore|\bSG\b|🇸🇬/i],
  ["台湾", /台湾|台灣|Taiwan|\bTW\b|🇹🇼/i],
  ["韩国", /韩国|韓國|South\s*Korea|Korea|\bKR\b|\bKOR\b|🇰🇷/i],
  ["英国", /英国|英國|United\s*Kingdom|\bUK\b|\bGB\b|🇬🇧/i],
  ["德国", /德国|德國|Germany|\bDE\b|🇩🇪/i],
  ["法国", /法国|法國|France|\bFR\b|🇫🇷/i],
  ["荷兰", /荷兰|荷蘭|Netherlands|\bNL\b|🇳🇱/i],
  ["瑞士", /瑞士|Switzerland|\bCH\b|🇨🇭/i],
  ["意大利", /意大利|義大利|Italy|\bIT\b|🇮🇹/i],
  ["西班牙", /西班牙|Spain|\bES\b|🇪🇸/i],
  ["加拿大", /加拿大|Canada|\bCA\b|🇨🇦/i],
  ["澳大利亚", /澳大利亚|澳洲|Australia|\bAU\b|🇦🇺/i],
  ["新西兰", /新西兰|紐西蘭|New\s*Zealand|\bNZ\b|🇳🇿/i],
  ["印度", /印度|India|\bIN\b|🇮🇳/i],
  ["泰国", /泰国|泰國|Thailand|\bTH\b|🇹🇭/i],
  ["越南", /越南|Vietnam|\bVN\b|🇻🇳/i],
  ["马来西亚", /马来西亚|馬來西亞|Malaysia|\bMY\b|🇲🇾/i],
  ["菲律宾", /菲律宾|菲律賓|Philippines|\bPH\b|🇵🇭/i],
  ["印度尼西亚", /印度尼西亚|印尼|Indonesia|\bID\b|🇮🇩/i],
  ["俄罗斯", /俄罗斯|俄羅斯|Russia|\bRU\b|🇷🇺/i],
  ["土耳其", /土耳其|Turkey|\bTR\b|🇹🇷/i],
  ["巴西", /巴西|Brazil|\bBR\b|🇧🇷/i],
  ["阿根廷", /阿根廷|Argentina|\bAR\b|🇦🇷/i],
  ["墨西哥", /墨西哥|Mexico|\bMX\b|🇲🇽/i],
  ["澳门", /澳门|澳門|Macao|Macau|\bMO\b|🇲🇴/i],
  ["阿联酋", /阿联酋|阿聯酋|United\s*Arab\s*Emirates|\bAE\b|🇦🇪/i],
  ["以色列", /以色列|Israel|\bIL\b|🇮🇱/i],
  ["南非", /南非|South\s*Africa|\bZA\b|🇿🇦/i],
  ["智利", /智利|Chile|\bCL\b|🇨🇱/i],
];

export const regionForNodeName = (name: string) =>
  regionPatterns.find(([, pattern]) => pattern.test(name))?.[0] || "其他";

export const matchesNodeRegion = (node: { name: string; region?: string | null }, regions: Set<string>) =>
  regions.has(node.region || "") || regions.has(regionForNodeName(node.name));
