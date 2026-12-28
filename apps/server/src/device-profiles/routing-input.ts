import { BadRequestException } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { PrismaService } from '../prisma.service';
import { listSources, readSources, validateFlow } from './routing-sources';
import { Action, Flow, Override, Reference } from './routing-types';

export function reject(message: string): never { throw new BadRequestException(message); }
export function safeLabel(value: unknown, max = 96): string {
  if (typeof value !== 'string' || !value.trim() || value.length > max || /[\x00-\x1F,=\x7f]/.test(value))
    reject('名称或策略为空、过长或包含不支持的分隔符');
  return value.trim();
}
function array(value: unknown, max = 500): any[] {
  if (!Array.isArray(value) || value.length > max) reject('规则列表格式或数量无效');
  return value;
}
function labels(values: unknown, max = 500) {
  return [...new Set(array(values ?? [],max).map(x => safeLabel(x,512)))];
}
function action(input: any): Action {
  const type = input?.type;
  if (type === 'DIRECT' || type === 'REJECT') return {type};
  if (type === 'policy') return {type,policy:safeLabel(input.policy,128)};
  if (!['select','url-test','fallback','load-balance'].includes(type)) reject('请选择有效的处理方式');
  const members = labels(input.members,2000), airports = labels(input.airports), regions = labels(input.regions);
  if (!(members.length || airports.length || regions.length)) reject('请至少选择一个节点、机场、地区或策略组');
  const interval=Number(input.interval ?? 600), tolerance=Number(input.tolerance ?? 100);
  if (!Number.isInteger(interval) || interval < 1 || interval > 86400 || !Number.isInteger(tolerance) || tolerance < 0 || tolerance > 60000)
    reject('测速间隔或容差超出范围');
  return {type,members,airports,regions,interval,tolerance,excludedMembers:labels(input.excludedMembers,2000)};
}

export async function parseEdits(db: PrismaService, raw: unknown, previous: Override[], inherited: Override[]) {
  const entries = array(raw);
  const ids = new Set<string>();
  const catalog = new Map((await listSources(db)).map(x => [x.id,x]));
  const sourceIds = entries.flatMap(x => array(x?.refs ?? [],64).map(r => safeLabel(r?.sourceId,128)));
  const sources = await readSources(db,[...new Set(sourceIds)]);
  let total = 0;
  return entries.map((input): Override => {
    const id = safeLabel(input.id,150);
    if (ids.has(id)) reject('请不要重复提交同一条规则');
    ids.add(id);
    const old = previous.find(r => r.id === id);
    const base = inherited.find(r => r.id === id);
    const rule:Override={id};
    if (input.name !== undefined || !base) rule.name = safeLabel(input.name);
    if (input.enabled !== undefined && typeof input.enabled !== 'boolean') reject('启用状态无效');
    if (input.enabled !== undefined || !base) rule.enabled = input.enabled ?? true;
    if (input.action !== undefined || !base) rule.action = action(input.action);
    if (input.flows !== undefined || !base) rule.flows = array(input.flows ?? [],20000).map((f:Flow) => validateFlow(f));
    if (input.excluded !== undefined || !base) rule.excluded = labels(input.excluded,20000);
    if (input.refs !== undefined || !base) rule.refs = array(input.refs ?? [],64).map((ref):Reference => {
      if (!['static','dynamic'].includes(ref?.mode)) reject('请选择动态引用或静态复制');
      const saved=old?.refs?.find(r=>r.id===ref.id && r.sourceId===ref.sourceId && r.mode===ref.mode);
      const source=catalog.get(ref.sourceId);
      const data=(ref.mode==='static' && saved?.snapshot) || sources.get(ref.sourceId) || saved?.snapshot;
      if (!data?.length) reject('外部规则源不可用或尚未同步');
      total+=data.length;
      return {id:saved?.id ?? randomUUID(),sourceId:ref.sourceId,mode:ref.mode,
        excluded:labels(ref.excluded,20000),name:source?.name ?? saved?.name,snapshot:data};
    });
    total+=rule.flows?.length ?? 0;
    if(total>50000) reject('单个方案超过 50000 条匹配条件');
    if(!base && !old && !rule.flows?.length && !rule.refs?.length) reject('请添加域名、匹配条件或引用外部规则');
    return rule;
  });
}
