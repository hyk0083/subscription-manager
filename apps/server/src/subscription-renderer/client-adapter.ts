export type RenderNode = {
  id?: string;
  name: string;
  protocol: string;
  server: string;
  port: number;
  region?: string | null;
  config: Record<string, unknown>;
};
export type RenderConfig = { proxyGroups?: unknown[]; rules?: string[] };
export interface ClientAdapter {
  format: "UNIVERSAL" | "CLASH_META" | "STASH";
  render(nodes: RenderNode[], config?: RenderConfig): string;
}

const asBoolean = (value: unknown) => {
  if (typeof value === "boolean") return value;
  if (typeof value === "number") return value !== 0;
  if (typeof value !== "string") return Boolean(value);
  return !["", "0", "false", "none", "off", "no"].includes(value.trim().toLowerCase());
};

/**
 * Normalizes source node fields to the Clash/Mihomo configuration schema.
 * Third-party YAML often represents TLS as `tls: reality` or `tls: tls`, but
 * configuration clients require the field itself to be a boolean.
 */
export const clashProxy = (node: RenderNode): Record<string, unknown> => {
  const { name: _name, type: _type, server: _server, port: _port, security, sni, ...options } = node.config;
  const rawTls = options.tls ?? security;
  if (rawTls !== undefined) options.tls = asBoolean(rawTls);
  if (sni && node.protocol === "anytls") options.sni = sni;
  else if (sni && options.servername === undefined) options.servername = sni;
  return {
    name: node.name,
    type: node.protocol,
    server: node.server,
    port: node.port,
    ...options,
  };
};
