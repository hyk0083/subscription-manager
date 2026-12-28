import { useMemo, useState } from "react";
import { Button, Checkbox, Input, Pagination, Select, Space, Table, Tag, Typography, Alert } from "antd";
import { SearchOutlined } from "@ant-design/icons";
import { domainModes } from "./domain-rules";
import { domainChanges, mergedRules, prepareDomains, type DomainEntry, type DomainRow, type DomainSession } from "./domain-merge";
import "./domain-import.css";

export type Entry = DomainEntry;
export { prepareDomains, mergedRules, domainChanges };
export type { DomainSession };

const { Text } = Typography;
const PAGE_SIZE = 25;
const labels = domainModes;
const colors = { 新增: "green", 重复: "default", 冲突: "orange" } as const;

const unique = (rows: DomainRow[], key: "source" | "current") => [...new Set(rows.map((row) => row[key]).filter(Boolean))];

export function DomainImport({ session, back, preview }: { session: DomainSession; back: () => void; preview: () => void }) {
  const [feedback,setFeedback]=useState<{type:"success"|"warning"|"error";text:string}>();
  const [, redraw] = useState(0);
  const [page, setPage] = useState(1);
  const [query, setQuery] = useState("");
  const [status, setStatus] = useState("");
  const [type, setType] = useState("");
  const [source, setSource] = useState("");
  const [current, setCurrent] = useState("");
  const [batchTarget, setBatchTarget] = useState("");
  const targetMap = useMemo(() => new Map(session.targets.map((target) => [target.key, target])), [session.targets]);
  const targetOptions = useMemo(() => session.targets.map((target) => ({ value: target.key, label: target.label })), [session.targets]);
  const filtered = useMemo(() => session.rows.filter((row) =>
    (!query.trim() || row.domain.includes(query.trim().toLowerCase())) &&
    (!status || row.status === status) && (!type || row.type === type) &&
    (!source || row.source === source) && (!current || row.current === current)
  ), [session.rows, query, status, type, source, current]);
  const selectable = filtered.filter((row) => row.status !== "重复");
  const chosen = session.rows.filter((row) => row.selected && row.status !== "重复");
  const unresolved = chosen.filter((row) => !row.target || (row.status === "冲突" && !row.conflictResolved));
  const pageRows = filtered.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE);
  const refresh = () => redraw((value) => value + 1);
  const selectFiltered = (checked: boolean) => {
    selectable.forEach((row) => { row.selected = checked; });
    refresh();
  };
  const applyBatch = () => {
    if (!batchTarget) return void setFeedback({type:"warning",text:"请先选择引用规则"});
    const rows = selectable.filter((row) => row.selected);
    if (!rows.length) return void setFeedback({type:"warning",text:"当前筛选结果中没有已勾选的规则"});
    rows.forEach((row) => { row.target = batchTarget; if (row.status === "冲突") row.conflictResolved = true; });
    refresh();
    setFeedback({type:"success",text:`已为 ${rows.length} 个域名指定引用规则`});
  };
  const doPreview = () => {
    try { domainChanges(session); preview(); } catch (error) { setFeedback({type:"error",text:(error as Error).message}); }
  };
  const columns = [
    {
      title: "", width: 44,
      render: (_: unknown, row: DomainRow) => <Checkbox disabled={row.status === "重复"} checked={row.selected}
        aria-label={`选择 ${row.domain}`} onChange={(event) => { row.selected = event.target.checked; refresh(); }} />,
    },
    {
      title: "匹配域名", dataIndex: "domain",
      render: (domain: string, row: DomainRow) => <div className="domain-import-domain"><code>{domain}</code><Text type="secondary">{labels[row.type] || row.type}</Text></div>,
    },
    { title: "原配置标记", dataIndex: "source" },
    { title: "当前引用", dataIndex: "current", render: (value: string) => targetMap.get(value)?.label || "—" },
    { title: "状态", dataIndex: "status", render: (value: DomainRow["status"]) => <Tag color={colors[value]}>{value}</Tag> },
    {
      title: "引用规则", width: 220,
      render: (_: unknown, row: DomainRow) => <Select className={row.status === "冲突" && !row.conflictResolved ? "is-unresolved" : ""}
        disabled={row.status === "重复"} value={row.target || undefined} placeholder="请选择分流规则" showSearch optionFilterProp="label" options={targetOptions}
        onChange={(value) => { row.target = value; row.selected = true; if (row.status === "冲突") row.conflictResolved = true; refresh(); }} />,
    },
  ];
  const allChecked = selectable.length > 0 && selectable.every((row) => row.selected);
  const partlyChecked = selectable.some((row) => row.selected) && !allChecked;
  const resetPage = (setter: (value: string) => void) => (value: string) => { setter(value); setPage(1); };
  return <div className="domain-import">
    {feedback&&<div role="status" className="domain-import-feedback"><Alert showIcon type={feedback.type} message={feedback.text} closable onClose={()=>setFeedback(undefined)}/></div>}
    <div className="domain-import-summary">
      <div><b>导入到「{session.plan.name}」</b><p>每个域名只选择引用哪条现有分流规则。规则自身决定策略组、节点、直连或拦截。</p></div>
      <Space wrap><Tag>共 {session.rows.length}</Tag><Tag color="green">新增 {session.rows.filter((row) => row.status === "新增").length}</Tag><Tag color="orange">冲突 {session.rows.filter((row) => row.status === "冲突").length}</Tag></Space>
    </div>
    <div className="domain-import-filters">
      <Input prefix={<SearchOutlined />} value={query} placeholder="搜索域名" onChange={(event) => { setQuery(event.target.value.toLowerCase()); setPage(1); }} />
      <Select aria-label="状态" value={status} onChange={resetPage(setStatus)} options={[{ value: "", label: "全部状态" }, ...["新增", "冲突", "重复"].map((value) => ({ value, label: value }))]} />
      <Select aria-label="规则类型" value={type} onChange={resetPage(setType)} options={[{ value: "", label: "全部类型" }, { value: "DOMAIN", label: labels.DOMAIN }, { value: "DOMAIN-SUFFIX", label: labels["DOMAIN-SUFFIX"] }]} />
      <Select aria-label="原配置标记" value={source} onChange={resetPage(setSource)} options={[{ value: "", label: "全部原配置标记" }, ...unique(session.rows, "source").map((value) => ({ value, label: value }))]} />
      <Select aria-label="当前引用" value={current} onChange={resetPage(setCurrent)} options={[{ value: "", label: "全部当前引用" }, ...unique(session.rows, "current").map((value) => ({ value, label: targetMap.get(value)?.label || value }))]} />
    </div>
    <div className="domain-import-actions">
      <Checkbox checked={allChecked} indeterminate={partlyChecked} onChange={(event) => selectFiltered(event.target.checked)}>选择当前筛选结果</Checkbox>
      <Text type="secondary">当前筛选 {filtered.length} 条，可选择 {selectable.length} 条</Text>
      <Space className="domain-import-batch" wrap><Select aria-label="批量选择引用规则" value={batchTarget || undefined} placeholder="批量选择引用规则" showSearch optionFilterProp="label" options={targetOptions} onChange={setBatchTarget} /><Button onClick={applyBatch}>应用到筛选内已选域名</Button></Space>
    </div>
    <Table rowKey={(row) => `${row.type}:${row.domain}:${row.source}`} columns={columns} dataSource={pageRows} pagination={false} size="small" scroll={{ x: 850, y: 390 }} rowClassName={(row) => row.selected ? "is-selected" : row.status === "重复" ? "is-duplicate" : ""} />
    <div className="domain-import-bottom"><Text type={unresolved.length ? "danger" : "secondary"}>已选 {chosen.length} 条{unresolved.length ? ` · ${unresolved.length} 条尚未选择或确认引用规则` : chosen.length ? " · 可预览导入" : " · 请勾选要导入的域名"}</Text><Pagination simple current={page} pageSize={PAGE_SIZE} total={filtered.length} onChange={setPage} /></div>
    <div className="domain-import-footer"><Button onClick={back}>返回迁移汇总</Button><Button type="primary" disabled={!chosen.length || Boolean(unresolved.length)} onClick={doPreview}>预览导入</Button></div>
  </div>;
}
