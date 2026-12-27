import { BadRequestException, Injectable } from "@nestjs/common";
import { lookup } from "node:dns/promises";
import { request as httpRequest } from "node:http";
import { request as httpsRequest } from "node:https";
import { isIP } from "node:net";

type OutboundResponse = {
  body: Buffer;
  headers: Record<string, string | string[] | undefined>;
  contentType?: string;
};

type ResolvedAddress = { address: string; family: number };
type OutboundRequestOptions = { userAgent?: string; transientRetries?: number };
type RetriableError = Error & { transient?: boolean };

const transientStatus = new Set([408, 429, 500, 502, 503, 504]);
const retriable = (error: Error): RetriableError =>
  Object.assign(error, { transient: true });

const isBlockedIp = (address: string) => {
  if (
    address === "::1" ||
    address === "0.0.0.0" ||
    address.startsWith("fe80:") ||
    address.startsWith("fc") ||
    address.startsWith("fd") ||
    address.startsWith("::ffff:127.") ||
    address.startsWith("::ffff:10.") ||
    address.startsWith("::ffff:192.168.")
  )
    return true;
  if (isIP(address) !== 4) return false;
  const [a, b] = address.split(".").map(Number);
  return (
    a === 10 ||
    a === 127 ||
    a === 0 ||
    (a === 169 && b === 254) ||
    (a === 172 && b >= 16 && b <= 31) ||
    (a === 192 && b === 168) ||
    (a === 100 && b >= 64 && b <= 127) ||
    (a === 192 && b === 0) ||
    (a === 198 && (b === 18 || b === 19)) ||
    a >= 224
  );
};

@Injectable()
export class OutboundRequestService {
  private readonly timeoutMs = Number(
    process.env.AIRPORT_SYNC_TIMEOUT_MS || 15000,
  );
  private readonly maxBytes = Number(
    process.env.AIRPORT_SYNC_MAX_BYTES || 5 * 1024 * 1024,
  );
  private readonly maxRedirects = Number(
    process.env.AIRPORT_SYNC_MAX_REDIRECTS || 3,
  );
  private readonly dohEndpoint =
    process.env.AIRPORT_DOH_ENDPOINT || "https://cloudflare-dns.com/dns-query";

  async get(
    rawUrl: string,
    options: OutboundRequestOptions = {},
  ): Promise<OutboundResponse> {
    const retries = Math.max(0, Math.min(1, options.transientRetries || 0));
    for (let attempt = 0; ; attempt += 1) {
      try {
        return await this.getWithRedirects(rawUrl, 0, options);
      } catch (error) {
        if (
          attempt >= retries ||
          !(error instanceof Error) ||
          !(error as RetriableError).transient
        )
          throw error;
      }
    }
  }

  private async getWithRedirects(
    rawUrl: string,
    redirects: number,
    options: OutboundRequestOptions,
  ): Promise<OutboundResponse> {
    let url: URL;
    try {
      url = new URL(rawUrl);
    } catch {
      throw new BadRequestException("机场订阅地址格式无效");
    }
    if (
      !["http:", "https:"].includes(url.protocol) ||
      url.username ||
      url.password ||
      url.hostname.toLowerCase() === "localhost" ||
      url.hostname.toLowerCase().endsWith(".localhost")
    )
      throw new BadRequestException("机场订阅地址不允许访问该目标");
    const resolved = await this.resolvePublicAddress(url.hostname);
    return new Promise<OutboundResponse>((resolve, reject) => {
      const request = (url.protocol === "https:" ? httpsRequest : httpRequest)(
        url,
        {
          method: "GET",
          timeout: this.timeoutMs,
          headers: {
            "User-Agent": options.userAgent || "Signal-Launcher/1.0",
            Accept: "application/yaml,text/plain,*/*",
          },
          lookup: (_host, options, callback) =>
            callback(
              null,
              options.all
                ? [{ address: resolved.address, family: resolved.family }]
                : resolved.address,
              resolved.family,
            ),
        },
        (response) => {
          const status = response.statusCode || 0;
          const location = response.headers.location;
          if ([301, 302, 303, 307, 308].includes(status) && location) {
            response.resume();
            if (redirects >= this.maxRedirects)
              return reject(
                new BadRequestException("机场订阅地址重定向次数过多"),
              );
            return void this.getWithRedirects(
              new URL(location, url).toString(),
              redirects + 1,
              options,
            ).then(resolve, reject);
          }
          if (status < 200 || status >= 300) {
            response.resume();
            const error = new BadRequestException(
              `机场订阅请求失败（HTTP ${status}）`,
            );
            return reject(transientStatus.has(status) ? retriable(error) : error);
          }
          const chunks: Buffer[] = [];
          let size = 0;
          response.on("data", (chunk: Buffer) => {
            size += chunk.length;
            if (size > this.maxBytes) {
              const error = new Error("机场订阅响应过大");
              Object.assign(error, { transient: false });
              request.destroy(error);
            }
            else chunks.push(chunk);
          });
          response.on("end", () =>
            resolve({
              body: Buffer.concat(chunks),
              headers: response.headers,
              contentType: response.headers["content-type"],
            }),
          );
        },
      );
      request.on("timeout", () =>
        request.destroy(retriable(new Error("机场订阅请求超时"))),
      );
      request.on("error", (error: RetriableError) => {
        const wrapped =
          error instanceof BadRequestException
            ? error
            : new BadRequestException(error.message || "机场订阅请求失败");
        if (error.transient !== false) retriable(wrapped);
        reject(wrapped);
      });
      request.end();
    });
  }

  /**
   * Some proxy clients enable Fake-IP DNS and return 198.18.0.0/15 for all
   * proxied domains. Never connect to that range. When it is detected, DoH
   * obtains the real public answer; the request below pins the connection to
   * the validated answer, preventing a second DNS lookup or DNS rebinding.
   */
  private async resolvePublicAddress(hostname: string): Promise<ResolvedAddress> {
    const literalFamily = isIP(hostname);
    if (literalFamily) {
      if (isBlockedIp(hostname))
        throw new BadRequestException("机场订阅地址指向受限网络");
      return { address: hostname, family: literalFamily };
    }
    const systemAddresses = await lookup(hostname, {
      all: true,
      verbatim: true,
    }).catch(() => [] as ResolvedAddress[]);
    if (
      systemAddresses.length > 0 &&
      systemAddresses.every(({ address }) => !isBlockedIp(address))
    )
      return systemAddresses[0];

    const dohAddresses = await this.resolveWithDoh(hostname);
    if (!dohAddresses.length)
      throw new BadRequestException("机场订阅地址指向受限网络");
    return dohAddresses[0];
  }

  private async resolveWithDoh(hostname: string): Promise<ResolvedAddress[]> {
    let endpoint: URL;
    try {
      endpoint = new URL(this.dohEndpoint);
    } catch {
      return [];
    }
    if (endpoint.protocol !== "https:") return [];

    const resolve = async (type: "A" | "AAAA") => {
      const query = new URL(endpoint);
      query.searchParams.set("name", hostname);
      query.searchParams.set("type", type);
      const response = await fetch(query, {
        headers: { Accept: "application/dns-json" },
        signal: AbortSignal.timeout(this.timeoutMs),
      });
      if (!response.ok) return [] as ResolvedAddress[];
      const payload = (await response.json()) as {
        Answer?: Array<{ type?: number; data?: string }>;
      };
      return (payload.Answer || [])
        .filter((answer) =>
          type === "A" ? answer.type === 1 : answer.type === 28,
        )
        .map((answer) => ({
          address: answer.data || "",
          family: type === "A" ? 4 : 6,
        }))
        .filter(
          (answer) => isIP(answer.address) > 0 && !isBlockedIp(answer.address),
        );
    };

    try {
      return (await Promise.all([resolve("A"), resolve("AAAA")])).flat();
    } catch {
      return [];
    }
  }
}
