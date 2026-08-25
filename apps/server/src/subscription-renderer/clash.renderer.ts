import { stringify } from "yaml";
import { clashProxy, ClientAdapter, RenderConfig, RenderNode } from "./client-adapter";

export class ClashRenderer implements ClientAdapter {
  format: "CLASH_META" = "CLASH_META";
  render(nodes: RenderNode[], config?: RenderConfig) {
    const proxies = nodes.map(clashProxy);
    const names = proxies.map((node) => node.name);
    return stringify({
      proxies,
      "proxy-groups": config?.proxyGroups || [
        { name: "节点选择", type: "select", proxies: names },
      ],
      rules: config?.rules || ["MATCH,节点选择"],
    });
  }
}
