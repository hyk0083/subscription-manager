import { useEffect, useMemo, useState } from "react";
import { Alert, Button, Input, Pagination, Select, Space, Tag, Typography } from "antd";
import { CloseOutlined, EditOutlined, PlusOutlined, SaveOutlined, SearchOutlined, WarningFilled } from "@ant-design/icons";
import type { BasePlan, Override, Plan } from "./routing-types";
import type { NodeImpact } from "./NodeChanges";
import { applyDomainEdits, domainIndex, domainModes, type DomainLine } from "./domain-rules";
import "./domain-view.css";

const { Text } = Typography;
const PAGE_SIZE = 25;
type Draft = { before?: DomainLine; domain: string; type: string; ruleId: string };
type Feedback = { type: "success" | "error" | "warning"; text: string };

const hostFrom = (value: string) => {
  const input = value.trim().toLowerCase();
  if (!input) return "";
  try { return new URL(input.includes("://") ? input : `https://${input}`).hostname.replace(/\.$/, ""); }
  catch { return input.replace(/\.$/, ""); }
};

// Linear wildcard matching avoids constructing attacker-controlled regular expressions.
const wildcard = (pattern: string, host: string) => {
  let source = 0, target = 0, star = -1, retry = 0;
  while (target < host.length) {
    if (source < pattern.length && (pattern[source] === "?" || pattern[source].toLowerCase() === host[target].toLowerCase())) { source += 1; target += 1; }
    else if (source < pattern.length && pattern[source] === "*") { star = source++; retry = target; }
    else if (star >= 0) { source = star + 1; target = ++retry; }
    else return false;
  }
  while (pattern[source] === "*") source += 1;
  return source === pattern.length;
};

const lineKey = (row: Pick<DomainLine, "type" | "domain" | "ruleId">) => `${row.type}\0${row.domain}\0${row.ruleId}`;

const matchesHost = (row: DomainLine, host: string) => {
  if (!host) return false;
  const value = row.domain.toLowerCase();
  if (row.type === "DOMAIN") return host === value;
  if (row.type === "DOMAIN-SUFFIX") return host === value || host.endsWith(`.${value}`);
  if (row.type === "DOMAIN-KEYWORD") return host.includes(value);
  if (row.type === "DOMAIN-WILDCARD") return wildcard(value, host);
  return false;
};

export function DomainView({ base, plan, impacts = [], readOnly, save, onDirty }: {
  base: BasePlan; plan?: Plan; readOnly: boolean;
  impacts?: NodeImpact[];
  save: (rules: Override[]) => Promise<void>;
  onDirty: (dirty: boolean) => void;
}) {
  const index = useMemo(() => domainIndex(base, plan), [base, plan]);
  const [query, setQuery] = useState("");
  const [mode, setMode] = useState("");
  const [ruleId, setRuleId] = useState("");
  const [affectedOnly, setAffectedOnly] = useState(false);
  const [page, setPage] = useState(1);
  const [draft, setDraft] = useState<Draft>();
  const [saving, setSaving] = useState(false);
  const [feedback, setFeedback] = useState<Feedback>();
  useEffect(() => onDirty(Boolean(draft)), [draft, onDirty]);
  useEffect(() => () => onDirty(false), [onDirty]);

  const host = hostFrom(query);
  const affectedRows = useMemo(()=>new Set(impacts.flatMap(item=>item.rules.map(rule=>`${rule.match}\0${rule.domain}`))),[impacts]);
  const affectedPolicies = useMemo(()=>new Set(impacts.flatMap(item=>[
    ...item.groups.map(group=>group.name),...item.rules.map(rule=>rule.policy),...item.removed,
  ])),[impacts]);
  const ruleTargets=useMemo(()=>{
    const parents=new Map(base.rules.map(rule=>[rule.id,rule.action]));
    return new Map(index.choices.map(choice=>[choice.id,plan?.rules.find(rule=>rule.id===choice.id)?.action||parents.get(choice.id)]));
  },[base.rules,index.choices,plan?.rules]);
  const isAffected=(row:DomainLine)=>{
    if(affectedRows.has(`${row.type}\0${row.domain}`))return true;
    const action=ruleTargets.get(row.ruleId);
    return affectedPolicies.has(row.ruleName)||Boolean(action?.policy&&affectedPolicies.has(action.policy))
      || Boolean(action?.members?.some(member=>affectedPolicies.has(member)));
  };
  const filtered = useMemo(() => index.rows.filter((row) =>
    (!mode || row.type === mode) && (!ruleId || row.ruleId === ruleId) &&
    (!affectedOnly || isAffected(row)) &&
    (!query.trim() || row.domain.toLowerCase().includes(query.trim().toLowerCase()) || matchesHost(row, host))
  ), [affectedOnly,affectedPolicies,affectedRows,host,index.rows,mode,query,ruleId,ruleTargets]);
  const rows = filtered.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE);
  const modeOptions = Object.entries(domainModes).map(([value, label]) => ({ value, label }));
  const resetPage = (callback: () => void) => { callback(); setPage(1); };
  const start = (before?: DomainLine) => {
    const choice = index.choices.find((item) => item.id === (before?.ruleId || ruleId)) || index.choices[0];
    if (!choice) return setFeedback({ type: "warning", text: "当前方案没有可引用的分流规则" });
    setDraft({ before, domain: before?.domain || host, type: before?.type || mode || "DOMAIN-SUFFIX", ruleId: choice.id });
    setFeedback(undefined);
  };
  const commit = async () => {
    if (!draft || saving || readOnly) return;
    const submitted = { ...draft };
    try {
      setSaving(true);
      await save(applyDomainEdits(base, plan, [submitted]));
      setFeedback({ type: "success", text: `已保存 ${submitted.domain.trim()}，策略自动跟随所选分流规则` });
      setQuery(submitted.domain.trim());
      setMode(submitted.type);
      setRuleId(submitted.ruleId);
      setPage(1);
      setDraft(undefined);
    } catch (error) { setFeedback({ type: "error", text: (error as Error).message }); }
    finally { setSaving(false); }
  };
  const editor = (key = "new-domain") => <tr key={key} className="domain-view-edit-row"><td data-label="域名">
    <Input aria-label="域名或匹配内容" autoFocus value={draft!.domain} onChange={(event) => setDraft({ ...draft!, domain: event.target.value })}
      onPressEnter={() => void commit()} placeholder="例如 example.com" />
  </td><td data-label="匹配模式"><Select aria-label="匹配模式" value={draft!.type} options={modeOptions} onChange={(type) => setDraft({ ...draft!, type })} /></td>
    <td data-label="引用规则"><Select aria-label="引用规则" showSearch optionFilterProp="label" value={draft!.ruleId}
      options={index.choices.map((item) => ({ value: item.id, label: item.name }))} onChange={(next) => setDraft({ ...draft!, ruleId: next })} /></td>
    <td data-label="操作"><Space><Button type="primary" size="small" icon={<SaveOutlined />} loading={saving} onClick={() => void commit()}>保存</Button>
      <Button size="small" icon={<CloseOutlined />} disabled={saving} onClick={() => setDraft(undefined)}>取消</Button></Space></td></tr>;
  return <section className="domain-view">
    {feedback && <Alert className="domain-view-feedback" showIcon closable type={feedback.type} message={feedback.text} onClose={() => setFeedback(undefined)} />}
    <div className="domain-view-tools">
      <Input prefix={<SearchOutlined />} value={query} placeholder="搜索域名或粘贴网址" allowClear disabled={Boolean(draft)}
        onChange={(event) => resetPage(() => setQuery(event.target.value))} />
      <Select aria-label="匹配模式筛选" value={mode} disabled={Boolean(draft)} options={[{ value: "", label: "全部模式" }, ...modeOptions]}
        onChange={(value) => resetPage(() => setMode(value))} />
      <Select aria-label="引用规则筛选" value={ruleId} disabled={Boolean(draft)} options={[{ value: "", label: "全部规则" }, ...index.choices.map((item) => ({ value: item.id, label: item.name }))]}
        onChange={(value) => resetPage(() => setRuleId(value))} />
      {affectedRows.size+affectedPolicies.size>0&&<Button className={affectedOnly?"domain-view-impact-active":""} icon={<WarningFilled/>} disabled={Boolean(draft)} type={affectedOnly?"primary":"default"} danger={affectedOnly} onClick={()=>resetPage(()=>setAffectedOnly(value=>!value))}>受影响</Button>}
      <Button disabled={Boolean(draft)||!(query||mode||ruleId||affectedOnly)} onClick={()=>{setQuery("");setMode("");setRuleId("");setAffectedOnly(false);setPage(1);}}>清空筛选</Button>
      {!readOnly && <Button type="primary" icon={<PlusOutlined />} disabled={Boolean(draft)} onClick={() => start()}>添加域名</Button>}
    </div>
    <div className="domain-view-scroll"><table><thead><tr><th>域名</th><th>匹配模式</th><th>引用规则</th><th>操作</th></tr></thead><tbody>
      {draft?.before === undefined && draft && editor()}
      {rows.map((row) => draft?.before && lineKey(draft.before) === lineKey(row) ? editor(lineKey(row)) : <tr key={lineKey(row)} className={isAffected(row)?"domain-view-affected":""}><td data-label="域名"><code>{row.domain}</code>{matchesHost(row, host) && <Tag color="green">匹配</Tag>}{isAffected(row)&&<Tag icon={<WarningFilled/>} color="warning">节点变化</Tag>}</td>
        <td data-label="匹配模式"><Tag>{domainModes[row.type] || row.type}</Tag></td><td data-label="引用规则"><b>{row.ruleName}</b><Text type="secondary">{row.inherited ? row.external ? "继承外部规则" : "继承公共规则" : row.external ? "外部规则" : "当前方案"}</Text></td>
        <td data-label="操作">{readOnly ? <Text type="secondary">只读</Text> : <Button type="link" icon={<EditOutlined />} disabled={Boolean(draft)} onClick={() => start(row)}>编辑</Button>}</td></tr>)}
      {!rows.length && !draft && <tr><td colSpan={4}><div className="domain-view-empty">没有匹配的域名条件</div></td></tr>}
    </tbody></table></div>
    <div className="domain-view-footer"><Text type="secondary">显示 {filtered.length} / {index.rows.length} 条。仅显示启用规则。网址可匹配精确域名、后缀、关键词和通配符，正则仅按文本筛选。</Text>
      <Pagination simple disabled={Boolean(draft)} current={page} pageSize={PAGE_SIZE} total={filtered.length} onChange={setPage} /></div>
  </section>;
}
