import { SaveRuleSetDto, TrafficRuleDto } from "./dto/rule-set.dto";

type Flow = Pick<TrafficRuleDto, "type" | "value" | "noResolve">;
const flow = (type: TrafficRuleDto["type"], value: string, noResolve = false): Flow => ({ type, value, noResolve });
const suffixes = (values: string[]) => values.map((value) => flow("DOMAIN-SUFFIX", value));

// Core service groups distilled from Tower's bundled ACL4SSR snapshots.
// They are local, editable defaults and deliberately do not fetch rules at run time.
export const towerBuiltinRuleSets: SaveRuleSetDto[] = [
  {
    name: "AI 服务",
    description: "来自 Tower 内置 AI / OpenAI 规则的常用服务分流。",
    groups: [{ name: "AI 服务", type: "url-test", flows: [
      flow("DOMAIN-KEYWORD", "openai"), flow("DOMAIN-KEYWORD", "anthropic"), flow("DOMAIN-KEYWORD", "claude"),
      ...suffixes(["openai.com", "chatgpt.com", "oaistatic.com", "oaiusercontent.com", "anthropic.com", "claude.ai", "perplexity.ai", "cohere.com"]),
      flow("DOMAIN", "gemini.google.com"), flow("DOMAIN", "generativelanguage.googleapis.com"), flow("DOMAIN", "api.githubcopilot.com"),
    ] }],
  },
  {
    name: "YouTube",
    description: "来自 Tower 内置 YouTube 规则。",
    groups: [{ name: "YouTube", type: "url-test", flows: [
      flow("DOMAIN-KEYWORD", "youtube"),
      ...suffixes(["youtube.com", "youtu.be", "youtube-nocookie.com", "youtubeeducation.com", "youtubekids.com", "googlevideo.com", "ytimg.com", "gvt2.com"]),
      flow("DOMAIN", "youtubei.googleapis.com"), flow("DOMAIN", "yt3.ggpht.com"),
    ] }],
  },
  {
    name: "Telegram",
    description: "来自 Tower 内置 Telegram 域名与 IP 段规则。",
    groups: [{ name: "Telegram", type: "url-test", flows: [
      ...suffixes(["t.me", "tdesktop.com", "telegra.ph", "telegram.me", "telegram.org", "telesco.pe"]),
      flow("IP-CIDR", "91.108.0.0/16", true), flow("IP-CIDR", "95.161.64.0/20", true),
      flow("IP-CIDR", "149.154.160.0/20", true), flow("IP-CIDR6", "2001:67c:4e8::/48", true),
    ] }],
  },
  {
    name: "国外媒体",
    description: "基于 Tower 的 Netflix、流媒体规则建立的常用媒体分流。",
    groups: [{ name: "国外媒体", type: "url-test", flows: [
      flow("DOMAIN-KEYWORD", "netflix"),
      ...suffixes(["netflix.com", "netflix.net", "nflximg.net", "nflxvideo.net", "fast.com", "disneyplus.com", "dssott.com", "spotify.com", "scdn.co", "hulu.com", "hbomax.com", "max.com"]),
    ] }],
  },
  {
    name: "广告拦截",
    description: "来自 Tower 内置 BanAD 规则的常见广告域名关键字。",
    groups: [{ name: "广告拦截", type: "reject", flows: [
      ...["admarvel", "admaster", "adsage", "adsensor", "adsmogo", "adsrvmedia", "adsserving", "adsystem", "adwords", "applovin", "appsflyer", "openx", "partnerad"].map((value) => flow("DOMAIN-KEYWORD", value)),
      ...suffixes(["doubleclick.net", "googlesyndication.com", "googleadservices.com", "adnxs.com"]),
    ] }],
  },
  {
    name: "国内直连",
    description: "对应 Tower 的国内域名、国内 IP 与中国大陆 GeoIP 策略。",
    groups: [{ name: "国内直连", type: "direct", flows: [
      flow("GEOIP", "CN"),
      ...suffixes(["qq.com", "taobao.com", "tmall.com", "jd.com", "bilibili.com", "youku.com", "iqiyi.com", "163.com", "weixin.qq.com"]),
    ] }],
  },
  {
    name: "Google 服务",
    description: "来自 Tower 的 Google、Google FCM、Google Drive 和 Search 服务策略。",
    groups: [{ name: "Google 服务", type: "url-test", flows: [
      ...suffixes(["google.com", "googleapis.com", "gstatic.com", "googleusercontent.com", "googlevideo.com", "gvt1.com", "gvt2.com", "googleadservices.com"]),
      flow("DOMAIN", "mtalk.google.com"), flow("DOMAIN", "firebaseinstallations.googleapis.com"),
    ] }],
  },
  {
    name: "Microsoft 与 Apple",
    description: "对应 Tower 的 Microsoft 与 Apple 服务策略。",
    groups: [
      { name: "Microsoft", type: "url-test", flows: [...suffixes(["microsoft.com", "live.com", "office.com", "office365.com", "windows.com", "windowsupdate.com", "bing.com", "msn.com"])] },
      { name: "苹果服务", type: "url-test", flows: [...suffixes(["apple.com", "icloud.com", "me.com", "mzstatic.com", "itunes.apple.com", "apple-dns.net"])] },
    ],
  },
];
