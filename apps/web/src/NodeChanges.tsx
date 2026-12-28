import { useMemo, useState } from "react";
import { Alert, Button, Empty, Input, Modal, Radio, Select, Space, Tabs, Tag, Typography, message } from "antd";
import { ExclamationCircleFilled, SearchOutlined } from "@ant-design/icons";
import "./node-changes.css";

export type NodeImpact = {
  planId: string;
  planName: string;
  client: string;
  groups: { name: string; missing: string[]; atRisk?:boolean }[];
  rules: { domain: string; match: string; policy: string }[];
  removed: string[];
  added: string[];
  airportName: string;
  airportId: string;
  choices: string[];
  revision: string;
  unavailable?: boolean;
};

type Props = {
  impacts: NodeImpact[];
  isAdmin: boolean;
  request: <T>(path: string, options?: RequestInit) => Promise<T>;
  onChanged: () => Promise<void>;
};

type Decision = { action: "keep" | "delete" | "replace"; target?: string };
type StatusFilter = "removed" | "added";
const unique = (values: string[]) => [...new Set(values)];
const clientNames:Record<string,string> = {OPENCLASH:"OpenClash", CLASH_VERGE:"Clash Verge", SURGE_MAC:"Surge 新版", SURGE_IOS:"Surge 旧版", SHADOWROCKET:"Shadowrocket", STASH:"Stash"};
const clientName = (value:string) => clientNames[value] || "节点资源池";

export function NodeChanges({ impacts, isAdmin, request, onChanged }: Props) {
  const [open, setOpen] = useState(false);
  const [filter, setFilter] = useState<StatusFilter>("removed");
  const [search, setSearch] = useState("");
  const [activeAirport, setActiveAirport] = useState("");
  const [decisions, setDecisions] = useState<Record<string, Decision>>({});
  const [saving, setSaving] = useState(false);

  const airports = useMemo(() => {
    const map = new Map<string, NodeImpact[]>();
    for (const impact of impacts) map.set(impact.airportId, [...(map.get(impact.airportId) || []), impact]);
    return [...map.entries()].map(([id, entries]) => ({ id, name: entries[0].airportName, entries }));
  }, [impacts]);
  const removedTotal = airports.reduce((count, airport) => count + unique(airport.entries.flatMap((entry) => entry.removed)).length, 0);
  const addedTotal = airports.reduce((count, airport) => count + unique(airport.entries.flatMap((entry) => entry.added)).length, 0);
  const current = airports.find((airport) => airport.id === activeAirport) || airports[0];
  const removed = current ? unique(current.entries.flatMap((impact) => impact.removed)) : [];
  const added = current ? unique(current.entries.flatMap((impact) => impact.added)) : [];
  const unavailable = Boolean(current?.entries.some((impact) => impact.unavailable)) ||
    Boolean(current && new Set(current.entries.map((impact) => impact.revision)).size > 1);
  const revision = current?.entries[0]?.revision;
  const decisionKey = (name: string) => `${current?.id}:${name}`;
  const choicesFor = (name: string) => {
    if (!current) return [];
    const relevant = current.entries.filter((impact) => impact.removed.includes(name));
    if (!relevant.length) return [];
    return relevant.slice(1).reduce(
      (result, impact) => result.filter((choice) => impact.choices.includes(choice)),
      unique(relevant[0].choices).filter((choice) => choice !== name),
    );
  };
  const unresolved = removed.filter((name) => {
    const decision = decisions[decisionKey(name)];
    return !decision || (decision.action === "replace" && !decision.target);
  });
  const risks = (current?.entries || []).flatMap(i => i.groups.filter(g=>g.atRisk));
  const emptyGroups = unique(risks.filter(g=>g.missing.every(n=>decisions[decisionKey(n)]?.action==="delete")).map(g=>g.name));
  const shownRemoved = removed.filter((name) => {
    const term = search.trim().toLowerCase();
    const matches = !term || name.toLowerCase().includes(term);
    return matches && filter === "removed";
  });
  const shownAdded = added.filter((name) => filter === "added" && (!search.trim() || name.toLowerCase().includes(search.trim().toLowerCase())));
  const affectedEntries = (current?.entries || []).filter((impact) => {
    const term = search.trim().toLowerCase();
    return !term || [impact.planName, impact.client, ...impact.removed, ...impact.added, ...[...impact.groups].sort((a,b)=>Number(!!b.atRisk)-Number(!!a.atRisk)).map((group) => group.name), ...impact.rules.flatMap((rule) => [rule.domain, rule.policy])]
      .some((value) => value.toLowerCase().includes(term));
  });

  if (!impacts.length) return null;
  const openReview = () => {
    setActiveAirport(airports[0]?.id || "");
    setFilter(unique(airports[0]?.entries.flatMap((entry) => entry.removed) || []).length ? "removed" : "added");
    setSearch("");
    setOpen(true);
  };
  const apply = async () => {
    if (!current || !revision || unavailable || unresolved.length || emptyGroups.length) return;
    setSaving(true);
    try {
      await request(`/routing/node-changes/${current.id}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          revision,
          decisions: removed.map((name) => ({ name, ...decisions[decisionKey(name)] })),
        }),
      });
      message.success(`已处理「${current.name}」的节点变化`);
      setDecisions((before) => Object.fromEntries(Object.entries(before).filter(([key]) => !key.startsWith(`${current.id}:`))));
      await onChanged();
      if (airports.length === 1) setOpen(false);
    } catch (error) {
      message.error((error as Error).message || "处理节点变化失败");
    } finally {
      setSaving(false);
    }
  };

  return <>
    <Alert
      className="node-change-alert"
      type="warning"
      showIcon
      icon={<ExclamationCircleFilled />}
      message={<span>检测到节点变化 <Tag color="warning">{removedTotal ? `${removedTotal} 个已删除节点待确认` : `${addedTotal} 个新增节点待确认`}</Tag></span>}
      description="机场订阅已发生变化。原配置暂时保留。请先检查受影响的策略组与规则，再确认节点去留。"
      action={<Button type="link" onClick={openReview}>查看受影响节点</Button>}
    />
    <Modal
      className="node-change-modal"
      open={open}
      width={1080}
      title="确认节点变化"
      okText={unresolved.length ? `还有 ${unresolved.length} 个节点未处理` : "确认并更新配置"}
      cancelText="稍后处理"
      confirmLoading={saving}
      okButtonProps={{ disabled: !isAdmin || unavailable || Boolean(unresolved.length || emptyGroups.length) }}
      onOk={() => void apply()}
      onCancel={() => setOpen(false)}
      destroyOnHidden
    >
      {!isAdmin && <Alert showIcon type="info" message="这些变化需要管理员确认" description="你仍可查看受影响的节点、策略组和规则。" />}
      {unavailable && <Alert showIcon type="error" message="暂时无法处理这批变化" description="部分客户端配置不可用，请修复配置后重新尝试。" />}
      <Tabs
        className="node-change-airports"
        activeKey={current?.id}
        onChange={(id) => {
          const airport = airports.find((item) => item.id === id);
          setActiveAirport(id);
          setFilter(unique(airport?.entries.flatMap((entry) => entry.removed) || []).length ? "removed" : "added");
          setSearch("");
        }}
        items={airports.map((airport) => ({
          key: airport.id,
          label: <span>{airport.name} <Tag>{unique(airport.entries.flatMap((entry) => entry.removed)).length || unique(airport.entries.flatMap((entry) => entry.added)).length}</Tag></span>,
        }))}
      />
      <div className="node-change-toolbar">
        <Radio.Group value={filter} onChange={(event) => setFilter(event.target.value)} buttonStyle="solid">
          <Radio.Button value="removed">订阅已删除 {removed.length}</Radio.Button>
          <Radio.Button value="added">新增 {added.length}</Radio.Button>
        </Radio.Group>
        <Input allowClear prefix={<SearchOutlined />} value={search} onChange={(event) => setSearch(event.target.value)} placeholder="搜索节点、规则或策略组" />
      </div>
      {!!risks.length && <Alert type={emptyGroups.length ? "error" : "warning"} showIcon
        message={emptyGroups.length ? `删除会使策略组「${emptyGroups.join("、")}」变空，请保留或替换至少一个节点。`
          : `策略组「${unique(risks.map(g=>g.name)).join("、")}」的原节点已全部从订阅移除。`} />}
      <div className="node-change-grid">
        <section className="node-change-node-list">
          <Typography.Title level={5}>{filter === "added" ? "新增节点" : "订阅已删除的节点"}</Typography.Title>
          {!shownRemoved.length && !shownAdded.length ? <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="当前筛选没有结果" /> : null}
          {shownAdded.map((name) => <div className="node-change-row" key={name}><span>{name}</span><Tag color="success">新增</Tag></div>)}
          {shownRemoved.map((name) => {
            const key = decisionKey(name), decision = decisions[key], choices = choicesFor(name);
            return <div className="node-change-row node-change-decision" key={name}>
              <div><strong>{name}</strong><Tag color="error">订阅已删除</Tag></div>
              <Space wrap size="small">
                <Radio.Group
                  disabled={!isAdmin || unavailable}
                  value={decision?.action}
                  onChange={(event) => setDecisions((before) => ({ ...before, [key]: { action: event.target.value } }))}
                >
                  <Radio.Button value="keep">保留本地节点</Radio.Button>
                  <Radio.Button value="delete">删除</Radio.Button>
                  <Radio.Button value="replace" disabled={!choices.length}>替换</Radio.Button>
                </Radio.Group>
                {decision?.action === "replace" && <Select
                  className="node-change-target"
                  placeholder="选择替代节点"
                  value={decision.target}
                  showSearch
                  optionFilterProp="label"
                  options={choices.map((choice) => ({ value: choice, label: choice }))}
                  onChange={(target) => setDecisions((before) => ({ ...before, [key]: { action: "replace", target } }))}
                />}
              </Space>
            </div>;
          })}
        </section>
        <section className="node-change-effects">
          <Typography.Title level={5}>受影响的策略组与规则</Typography.Title>
          {!affectedEntries.length ? <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="没有匹配的影响记录" /> : affectedEntries.map((impact, index) => {
            const term = search.trim().toLowerCase();
            const contextMatches = !term || [impact.planName, impact.client, ...impact.removed, ...impact.added, ...[...impact.groups].sort((a,b)=>Number(!!b.atRisk)-Number(!!a.atRisk)).map((group) => group.name)]
              .some((value) => value.toLowerCase().includes(term));
            const matchingRules = impact.rules.filter((rule) => contextMatches || [rule.domain, rule.match, rule.policy].some((value) => value.toLowerCase().includes(term)));
            const visibleRules = matchingRules.slice(0, 50);
            return <div className="node-change-effect" key={`${impact.planId}:${impact.client}:${index}`}>
              <div className="node-change-context"><strong>{impact.planName}</strong><Tag>{clientName(impact.client)}</Tag></div>
              {[...impact.groups].sort((a,b)=>Number(!!b.atRisk)-Number(!!a.atRisk)).map((group) => <div className="node-change-effect-line" key={`group:${group.name}`}>
                <Tag color="warning">策略组</Tag><span>{group.name}</span><Typography.Text type="secondary">涉及 {group.missing.join("、")}</Typography.Text>
              </div>)}
              {visibleRules.map((rule, ruleIndex) => <div className="node-change-effect-line" key={`rule:${rule.match}:${rule.domain}:${rule.policy}:${ruleIndex}`}>
                <Tag color="orange">规则</Tag><span>{rule.domain}</span><Typography.Text type="secondary">{rule.match} → {rule.policy}</Typography.Text>
              </div>)}
              {matchingRules.length > visibleRules.length && <Typography.Text className="node-change-rule-count" type="secondary">共 {matchingRules.length} 条受影响规则，当前显示前 {visibleRules.length} 条。可继续搜索缩小范围。</Typography.Text>}
              {!impact.groups.length && !impact.rules.length && <Typography.Text type="secondary">仅影响节点资源池，未发现规则引用。</Typography.Text>}
            </div>;
          })}
        </section>
      </div>
      {isAdmin && !unavailable && !emptyGroups.length && <Alert
        className="node-change-review"
        type={unresolved.length ? "warning" : "info"}
        showIcon
        message={unresolved.length ? "需要逐个确认所有已删除节点" : "处理结果已完整"}
        description={unresolved.length ? "系统不会自动删除或替换节点。处理完成前，现有客户端配置保持不变。" : <>
          <div>将处理 {removed.length} 个已删除节点，并确认 {added.length} 个新增节点。</div>
          {removed.length > 0 && <div className="node-change-summary">{removed.map((name) => {
            const decision = decisions[decisionKey(name)];
            const label = decision?.action === "keep" ? "保留" : decision?.action === "delete" ? "删除" : `替换为 ${decision?.target}`;
            return <Tag key={name}>{name} → {label}</Tag>;
          })}</div>}
        </>}
      />}
      <Alert className="node-change-retain-note" type="warning" showIcon message="保留本地节点只会保留旧配置，不保证该节点仍能连接。" />
    </Modal>
  </>;
}
