import { StrictMode, forwardRef, type DragEvent, type PointerEvent, type ReactNode, type WheelEvent, useCallback, useEffect, useImperativeHandle, useMemo, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import { regionMapCoordinates } from "./region-map";
import { summarizeAirportRegions } from "./airport-regions.ts";
import {
  App as AntApp,
  Alert,
  Avatar,
  Badge,
  Button,
  Card,
  Checkbox,
  Col,
  Collapse,
  ConfigProvider,
  Descriptions,
  Divider,
  Drawer,
  Dropdown,
  Empty,
  Form,
  Grid,
  Input,
  Layout,
  List,
  Menu,
  Modal,
  Progress,
  Radio,
  Result,
  Row,
  Select,
  Space,
  Spin,
  Statistic,
  Table,
  Tabs,
  Tag,
  Tooltip,
  Typography,
  Upload,
  message,
} from "antd";
import type {
  MenuProps,
  TableColumnsType,
  UploadFile,
  UploadProps,
} from "antd";
import {
  CloudUploadOutlined,
  CopyOutlined,
  DashboardOutlined,
  DatabaseOutlined,
  DeleteOutlined,
  DownloadOutlined,
  EditOutlined,
  FileTextOutlined,
  EyeOutlined,
  LinkOutlined,
  GlobalOutlined,
  HolderOutlined,
  LogoutOutlined,
  MenuOutlined,
  MinusOutlined,
  MoreOutlined,
  PlusOutlined,
  ReloadOutlined,
  SafetyCertificateOutlined,
  SettingOutlined,
  TeamOutlined,
  UserOutlined,
  WifiOutlined,
} from "@ant-design/icons";
import { parse } from "yaml";
import { isHttpSubscriptionUrl } from "./airport-url.ts";
import { preparePolicyGroupFlows } from "./policy-group-flows.ts";
import "./styles.css";
import { remainingTrafficBytes, usageProgress } from "./airport-usage.ts";
import { NodeChanges, type NodeImpact } from "./NodeChanges";
import { RoutingPage } from "./RoutingPage";

const { Header, Sider, Content } = Layout;
const { Dragger } = Upload;
const { Text, Title } = Typography;
const subscriptionUrlRule = (required: boolean) => ({
  required,
  validator: (_rule: unknown, value?: string) => {
    if (!value?.trim())
      return required
        ? Promise.reject(new Error("请输入订阅地址"))
        : Promise.resolve();
    return isHttpSubscriptionUrl(value)
      ? Promise.resolve()
      : Promise.reject(new Error("请输入有效的 HTTP/HTTPS 订阅地址"));
  },
});
// Production is served behind Nginx, which proxies /api to NestJS. A relative
// default prevents browsers from trying to reach the container-only port 3000.
const API = import.meta.env.VITE_API_URL ?? "/api";
const ActionMenu = ({ items, label = "更多操作" }: { items: MenuProps["items"]; label?: string }) => (
  <Dropdown menu={{ items }} trigger={["click"]} placement="bottomRight">
    <Button type="text" shape="circle" icon={<MoreOutlined />} aria-label={label} title={label} />
  </Dropdown>
);
const syncIntervalLabel = (minutes?: number) => {
  const labels: Record<number, string> = {
    15: "每 15 分钟",
    30: "每 30 分钟",
    60: "每小时",
    360: "每 6 小时",
    720: "每 12 小时",
    1440: "每天",
  };
  return minutes ? labels[minutes] ?? `${minutes} 分钟` : "仅手动";
};

type Role = "ADMIN" | "USER";
type DeviceClient = "OPENCLASH" | "CLASH_VERGE" | "SURGE_MAC" | "SURGE_IOS" | "STASH" | "SHADOWROCKET";
type DeviceProfile = {
  id: string;
  userId: string;
  username: string;
  name: string;
  client: DeviceClient;
  enabled: boolean;
  enableVless?: boolean;
  url: string;
  sourceGroups?: Array<{ airportId: string; group: string }>;
  updatedAt: string;
};
type ReusableClientTemplate = {
  userId: string;
  client: DeviceClient;
  updatedAt: string;
  sourceGroups?: Array<{ airportId: string; group: string }>;
};
type User = {
  id: string;
  username: string;
  role: Role;
  status?: "ACTIVE" | "DISABLED";
  createdAt?: string;
  lastLoginAt?: string;
};
type Stats = { proxies: number; proxyGroups: number; rules: number };
type Subscription = {
  id: string;
  name: string;
  url: string;
  customSlug?: string | null;
  users?: { id: string; username: string }[];
  createdAt: string;
  updatedAt?: string;
  status?: "ACTIVE" | "DISABLED";
  renderMode?: "LEGACY_FILE" | "NODE_POOL";
  stats?: Stats;
  client?: DeviceClient;
};
type AssignedNode = { id: string; name: string; protocol: string; region?: string | null };
type AssignedSource = {
  id: string;
  name: string;
  updatedAt?: string;
  nodeCount: number;
  nodes: AssignedNode[];
};
type FlowRule = {
  id?: string;
  type: string;
  value: string;
  noResolve?: boolean;
  dnsResolver?: "system";
  enabled?: boolean;
};
type PolicyRuleGroup = {
  id?: string;
  sourcePolicyGroupId?: string | null;
  name: string;
  type: "select" | "url-test" | "fallback" | "load-balance" | "direct" | "reject";
  nodeIds?: string[];
  regions?: string[];
  protocols?: string[];
  testUrl?: string;
  interval?: number;
  tolerance?: number;
  enabled?: boolean;
  groupRefs?: string[];
  isFinal?: boolean;
  flows: FlowRule[];
};
type RuleSet = {
  id: string;
  name: string;
  description?: string | null;
  enabled: boolean;
  groups?: PolicyRuleGroup[];
  groupCount?: number;
  flowCount?: number;
  subscriptionCount?: number;
  updatedAt?: string;
  syncProvider?: string | null;
  kind?: "PLAN" | "POLICY_GROUP";
  lastSyncedAt?: string | null;
  lastSyncError?: string | null;
  groupSummary?: Array<{ id: string; name: string; type: string; regions?: string[] | null; groupRefs?: string[] | null; isFinal?: boolean; flowCount: number }>;
};
type RuleConflict = { key: string; winnerGroupName: string; overriddenGroupName: string; reason: "DUPLICATE" | "OVERRIDDEN" };
type PolicyGroupLibraryItem = PolicyRuleGroup & { id: string; flowCount: number; ruleSet: { id: string; name: string; kind: "PLAN" | "POLICY_GROUP" } };
type RuleConfigurationPayload = {
  selection: { planId?: string; policyGroupIds: string[] };
  plans: RuleSet[];
  policyGroups: PolicyGroupLibraryItem[];
  conflicts: RuleConflict[];
  configUrl: string;
  preview: string;
  usesCustomRules: boolean;
};
type ProxyNode = {
  name?: string;
  type?: string;
  server?: string;
  port?: string | number;
  [key: string]: unknown;
};
type ProxyGroup = {
  name?: string;
  type?: string;
  proxies?: string[];
  [key: string]: unknown;
};
type SubscriptionDetail = {
  proxies: ProxyNode[];
  groups: ProxyGroup[];
  rules: string[];
};
type SubscriptionActivity = {
  id: string;
  type: "CREATED" | "UPDATED" | "ASSIGNED" | "STATUS_CHANGED";
  createdAt: string;
  subscription: { id: string; name: string };
};
type Airport = {
  id: string;
  name: string;
  subscribeUrl: string;
  status: "ACTIVE" | "SYNCING" | "ERROR" | "DISABLED";
  remark?: string;
  deletedAt?: string | null;
  syncIntervalMinutes: number;
  nodeCount: number;
  regions?: string[];
  protocols?: string[];
  lastSyncAt?: string;
  lastSyncStatus?: "SUCCESS" | "FAILED";
  lastSyncError?: string;
  expireAt?: string;
  traffic?: {
    total?: string | null;
    used?: string | null;
    remaining?: string | null;
    planName?: string | null;
  };
};
type PoolNode = {
  id: string;
  name: string;
  protocol: string;
  server: string;
  port: number;
  region?: string;
  country?: string;
  sourceType: "AIRPORT" | "YAML_UPLOAD" | "MANUAL";
  sourceId?: string | null;
  status: "ACTIVE" | "DISABLED" | "STALE" | "RETAINED" | "UNKNOWN";
  fingerprint: string;
  airport?: { id: string; name: string } | null;
  _count?: { subscriptions: number };
  subscriptions?: { id: string; name: string }[];
};
type Paged<T> = { items: T[]; total: number; page: number; pageSize: number };
type NodeFilterOptions = { regions: string[]; protocols: string[] };
type RegionDistribution = {
  region: string;
  nodeCount: number;
  nodes: { id: string; name: string; protocol: string }[];
};
type LoginResponse = { accessToken: string; user: User };
type DrawerSaveHandle = { save: () => Promise<void> };
type CompositionDraftAction =
  | { type: "ADD_NODES"; proxyNodeIds: string[] }
  | { type: "REMOVE_NODES"; proxyNodeIds: string[] }
  | { type: "PATCH_NODE"; proxyNodeId: string; enabled: boolean }
  | { type: "IMPORT_AIRPORT"; airportId: string; mode: "ALL" | "REGIONS" | "NODES"; regions?: string[]; proxyNodeIds?: string[] }
  | { type: "IMPORT_YAML"; sourceSubscriptionId: string }
  | { type: "DETACH_AIRPORT"; airportId: string }
  | { type: "DETACH_YAML"; sourceSubscriptionId: string }
  | { type: "REORDER_NODES"; proxyNodeIds?: string[]; restoreDefault?: boolean };

const regionPatterns: Array<[string, RegExp]> = [
  ["香港", /(?:香港|\bHK\b|🇭🇰)/i],
  ["日本", /(?:日本|\bJP\b|🇯🇵)/i],
  ["新加坡", /(?:新加坡|\bSG\b|🇸🇬)/i],
  ["台湾", /(?:台湾|台灣|\bTW\b|🇹🇼)/i],
  ["美国", /(?:美国|美國|\bUS\b|\bUSA\b|🇺🇸)/i],
  ["韩国", /(?:韩国|韓國|\bKR\b|🇰🇷)/i],
  ["英国", /(?:英国|英國|\bUK\b|\bGB\b|🇬🇧)/i],
  ["德国", /(?:德国|德國|\bDE\b|🇩🇪)/i],
  ["法国", /(?:法国|法國|\bFR\b|🇫🇷)/i],
  ["加拿大", /(?:加拿大|\bCA\b|🇨🇦)/i],
  ["澳大利亚", /(?:澳大利亚|澳洲|\bAU\b|🇦🇺)/i],
  ["印度", /(?:印度|\bIN\b|🇮🇳)/i],
  ["泰国", /(?:泰国|泰國|\bTH\b|🇹🇭)/i],
  ["越南", /(?:越南|\bVN\b|🇻🇳)/i],
  ["马来西亚", /(?:马来西亚|馬來西亞|\bMY\b|🇲🇾)/i],
  ["菲律宾", /(?:菲律宾|菲律賓|\bPH\b|🇵🇭)/i],
  ["俄罗斯", /(?:俄罗斯|俄羅斯|\bRU\b|🇷🇺)/i],
  ["土耳其", /(?:土耳其|\bTR\b|🇹🇷)/i],
  ["巴西", /(?:巴西|\bBR\b|🇧🇷)/i],
  ["阿根廷", /(?:阿根廷|\bAR\b|🇦🇷)/i],
  ["澳门", /(?:澳门|澳門|\bMO\b|🇲🇴)/i],
];
const detectRegion = (node: ProxyNode) =>
  regionPatterns.find(([, pattern]) =>
    pattern.test(`${node.name || ""} ${node.server || ""}`),
  )?.[0] || "其他";

async function request<T>(path: string, options: RequestInit = {}) {
  const token = localStorage.getItem("accessToken");
  const headers = new Headers(options.headers);
  if (token) headers.set("Authorization", `Bearer ${token}`);
  const response = await fetch(`${API}${path}`, { ...options, headers });
  if (!response.ok) {
    const payload = await response.json().catch(() => null);
    throw new Error(
      Array.isArray(payload?.message)
        ? payload.message.join("，")
        : payload?.message || "请求失败",
    );
  }
  return response.json() as Promise<T>;
}

const formatDate = (value?: string) =>
  value
    ? new Intl.DateTimeFormat("zh-CN", {
        dateStyle: "medium",
        timeStyle: "short",
      }).format(new Date(value))
    : "从未登录";
const formatTrafficG = (bytes?: string | null) => {
  if (!bytes) return "0 G";
  try {
    const value = BigInt(bytes);
    const unit = 1024n ** 3n;
    const scaled = (value * 100n + unit / 2n) / unit;
    return `${(Number(scaled) / 100).toFixed(2)} G`;
  } catch {
    return "暂无数据";
  }
};
const formatExpiryDate = (value?: string) =>
  value
    ? new Intl.DateTimeFormat("zh-CN", {
        year: "numeric",
        month: "2-digit",
        day: "2-digit",
      })
        .format(new Date(value))
        .replaceAll("/", "年")
        .replace(/年(\d{2})$/, "月$1日")
    : "暂无数据";
const initialStats = (): Record<string, Stats> =>
  JSON.parse(localStorage.getItem("subscriptionStats") || "{}");

function App() {
  const [user, setUser] = useState<User | null>(() =>
    JSON.parse(localStorage.getItem("user") || "null"),
  );
  useEffect(() => {
    if (!user) return;
    let active = true;
    const syncRole = async () => {
      if (document.hidden) return;
      try {
        const current = await request<User>("/auth/me");
        if (active && (current.role !== user.role || current.id !== user.id)) {
          localStorage.setItem("user", JSON.stringify(current));
          setUser(current);
        }
      } catch { /* The API checks permissions independently on every request. */ }
    };
    void syncRole();
    window.addEventListener("focus", syncRole);
    const timer = window.setInterval(syncRole, 60000);
    return () => {
      active = false;
      window.removeEventListener("focus", syncRole);
      window.clearInterval(timer);
    };
  }, [user]);
  return (
    <ConfigProvider
      theme={{
        token: {
          colorPrimary: "#2563eb",
          colorInfo: "#2563eb",
          borderRadius: 12,
          fontFamily:
            'Inter, ui-sans-serif, system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif',
        },
        components: {
          Layout: {
            bodyBg: "#f5f7fb",
            siderBg: "#ffffff",
            headerBg: "#ffffff",
          },
          Card: { paddingLG: 20 },
        },
      }}
    >
      <AntApp>
        {user ? (
          <Console
            key={user.id + user.role}
            onRoleChange={current => { localStorage.setItem("user", JSON.stringify(current)); setUser(current); }}
            user={user}
            onLogout={() => {
              localStorage.clear();
              setUser(null);
            }}
          />
        ) : (
          <Login onLogin={setUser} />
        )}
      </AntApp>
    </ConfigProvider>
  );
}

function Login({ onLogin }: { onLogin: (user: User) => void }) {
  const [loading, setLoading] = useState(false);
  const [form] = Form.useForm();
  const submit = async () => {
    setLoading(true);
    try {
      const result = await request<LoginResponse>("/auth/login", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(form.getFieldsValue()),
      });
      localStorage.setItem("accessToken", result.accessToken);
      localStorage.setItem("user", JSON.stringify(result.user));
      onLogin(result.user);
    } catch (error) {
      message.error((error as Error).message);
    } finally {
      setLoading(false);
    }
  };
  return (
    <main className="login-page">
      <section className="login-panel">
        <div className="login-brand">
          <img className="brand-mark" src="/cosmic-signal-logo.png" alt="CosmicSignal" />
          <div className="login-brand-copy">
            <b>CosmicSignal</b>
            <div className="login-brand-description">
              <Title level={2}>连接管理控制中心</Title>
              <Text type="secondary">
                集中管理 YAML 订阅、访问分配与用户权限。
              </Text>
            </div>
          </div>
        </div>
        <Form
          form={form}
          layout="vertical"
          requiredMark={false}
          onFinish={submit}
        >
          <Form.Item
            label="用户名"
            name="username"
            rules={[{ required: true, message: "请输入用户名" }]}
          >
            <Input
              size="large"
              prefix={<UserOutlined />}
              placeholder="输入用户名"
            />
          </Form.Item>
          <Form.Item
            label="密码"
            name="password"
            rules={[{ required: true, message: "请输入密码" }]}
          >
            <Input.Password
              size="large"
              prefix={<SafetyCertificateOutlined />}
              placeholder="输入密码"
            />
          </Form.Item>
          <Button
            type="primary"
            size="large"
            htmlType="submit"
            loading={loading}
            block
          >
            登录控制台
          </Button>
        </Form>
        <div className="login-footer">
          <Badge status="processing" text="系统服务正常" />
          <Text type="secondary">私有化部署 · 安全连接</Text>
        </div>
      </section>
      <aside className="login-aside">
        <div className="orb orb-one" />
        <div className="orb orb-two" />
        <div className="signal-card">
          <Text type="secondary">CONTROL PLANE</Text>
          <Title level={3}>订阅、用户与访问，一处掌控。</Title>
          <Space size="large">
            <Statistic title="实时分发" value="YAML" />
            <Statistic title="权限层级" value="RBAC" />
          </Space>
        </div>
      </aside>
    </main>
  );
}

function Console({ user, onLogout, onRoleChange }: { user: User; onLogout: () => void; onRoleChange: (current: User) => void }) {
  const [page, setPage] = useState("dashboard");
  const [collapsed, setCollapsed] = useState(false);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [users, setUsers] = useState<User[]>([]);
  const [subscriptions, setSubscriptions] = useState<Subscription[]>([]);
  const [deviceProfiles, setDeviceProfiles] = useState<DeviceProfile[]>([]);
  const [airports, setAirports] = useState<Airport[]>([]);
  const [poolNodes, setPoolNodes] = useState<PoolNode[]>([]);
  const [activities, setActivities] = useState<SubscriptionActivity[]>([]);
  const [regionDistribution, setRegionDistribution] = useState<RegionDistribution[]>([]);
  const [assignedSources, setAssignedSources] = useState<AssignedSource[]>([]);
  const [loading, setLoading] = useState(true);
  const [uploadOpen, setUploadOpen] = useState(false);
  const [nodePoolCreateOpen, setNodePoolCreateOpen] = useState(false);
  const [createUserOpen, setCreateUserOpen] = useState(false);
  const [editUser, setEditUser] = useState<User | null>(null);
  const [editSubscription, setEditSubscription] = useState<Subscription | null>(
    null,
  );
  const [editSubscriptionTab, setEditSubscriptionTab] = useState<"basic" | "nodes" | "rules">("basic");
  const [statsCache, setStatsCache] =
    useState<Record<string, Stats>>(initialStats);
  const screens = Grid.useBreakpoint();
  const isAdmin = user.role === "ADMIN";
  const [impacts, setImpacts] = useState<NodeImpact[]>([]);
  const [publishedReview,setPublishedReview] = useState(0);
  const [impactError, setImpactError] = useState(false);
  const reviewSeq = useRef(0);
  const checkChanges = useCallback(async () => {
    const seq = ++reviewSeq.current;
    try {
      const result = await request<NodeImpact[]>("/routing/node-changes");
      if (seq === reviewSeq.current) { setImpacts(previous => previous[0]?.revision===result[0]?.revision ? previous : result); setImpactError(false); }
    } catch {
      if (seq === reviewSeq.current) setImpactError(true);
    }
  }, []);
  useEffect(() => {
    const check = () => { if (!document.hidden) void checkChanges(); };
    const timer = window.setInterval(check, 120000);
    window.addEventListener("focus", check);
    return () => { clearInterval(timer); window.removeEventListener("focus", check); };
  }, [checkChanges]);
  const flagged = (label:string) => impacts.length
    ? <>{label} <Badge count="!" title="有节点变化待确认" color="#d97706" /></> : label;
  const refresh = async () => {
    setLoading(true);
    void checkChanges();
    try {
      if (isAdmin) {
        const [
          nextUsers,
          nextSubscriptions,
          nextActivities,
          nextAirports,
          nextNodes,
          nextRegionDistribution,
          nextDeviceProfiles,
        ] = await Promise.all([
          request<User[]>("/users"),
          request<Subscription[]>("/subscriptions"),
          request<SubscriptionActivity[]>("/subscriptions/activities"),
          request<Airport[]>("/airports"),
          request<Paged<PoolNode>>("/proxy-nodes?pageSize=100"),
          request<RegionDistribution[]>("/subscriptions/region-distribution"),
          request<DeviceProfile[]>("/devices"),
        ]);
        setUsers(nextUsers);
        setSubscriptions(nextSubscriptions);
        setActivities(nextActivities);
        setAirports(nextAirports);
        setPoolNodes(nextNodes.items);
        setRegionDistribution(nextRegionDistribution);
        setDeviceProfiles(nextDeviceProfiles);
      } else {
        const [nextSubscriptions, nextActivities, nextRegionDistribution, nextAssignedSources] = await Promise.all([
          request<Subscription[]>("/subscriptions/mine"),
          request<SubscriptionActivity[]>("/subscriptions/activities"),
          request<RegionDistribution[]>("/subscriptions/region-distribution"),
          request<AssignedSource[]>("/airports/mine"),
        ]);
        setSubscriptions(nextSubscriptions);
        setActivities(nextActivities);
        setRegionDistribution(nextRegionDistribution);
        setAssignedSources(nextAssignedSources);
      }
    } catch (error) {
      message.error((error as Error).message);
    } finally {
      setLoading(false);
    }
  };
  useEffect(() => {
    void refresh();
  }, []);
  const copy = async (url: string) => {
    try {
      await navigator.clipboard.writeText(url);
      message.success("订阅地址已复制");
    } catch {
      message.error("复制失败，请手动复制");
    }
  };
  const saveStats = (id: string, stats: Stats) => {
    const next = { ...statsCache, [id]: stats };
    setStatsCache(next);
    localStorage.setItem("subscriptionStats", JSON.stringify(next));
  };
  const openChangePassword = () => {
    Modal.confirm({
      title: "修改密码",
      okText: "确认修改",
      cancelText: "取消",
      content: (
        <div className="change-password-fields">
          <Text type="secondary">为保证账户安全，请先验证当前密码。</Text>
          <Input.Password id="current-password" placeholder="当前密码" />
          <Input.Password id="new-password" placeholder="新密码（至少 6 位）" />
          <Input.Password id="confirm-password" placeholder="确认新密码" />
        </div>
      ),
      onOk: async () => {
        const currentPassword =
          document.querySelector<HTMLInputElement>("#current-password")
            ?.value || "";
        const newPassword =
          document.querySelector<HTMLInputElement>("#new-password")?.value ||
          "";
        const confirmPassword =
          document.querySelector<HTMLInputElement>("#confirm-password")
            ?.value || "";
        if (!currentPassword || !newPassword || !confirmPassword)
          throw new Error("请完整填写密码");
        if (newPassword.length < 6) throw new Error("新密码至少 6 位");
        if (newPassword !== confirmPassword)
          throw new Error("两次输入的新密码不一致");
        await request("/auth/password", {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ currentPassword, newPassword }),
        });
        message.success("密码已修改，请在下次登录时使用新密码");
      },
    });
  };
  const menuItems: MenuProps["items"] = [
    { key: "dashboard", icon: <DashboardOutlined />, label: "仪表盘" },
    ...(isAdmin
      ? [
          { key: "users", icon: <TeamOutlined />, label: "用户管理" },
          { key: "airports", icon: <GlobalOutlined />, label: "机场管理" },
          { key: "nodes", icon: <DatabaseOutlined />, label: flagged("节点资源池") },
        ]
      : [
          { key: "my-nodes", icon: <DatabaseOutlined />, label: flagged("我的节点") },
        ]),
    { key: "rules", icon: <SettingOutlined />, label: flagged("规则管理") },
    { key: "settings", icon: <SettingOutlined />, label: "系统设置" },
  ];
  const userMenu: MenuProps = {
    items: [
      {
        key: "password",
        icon: <SafetyCertificateOutlined />,
        label: "修改密码",
      },
      { type: "divider" },
      {
        key: "logout",
        icon: <LogoutOutlined />,
        label: "退出登录",
        danger: true,
      },
    ],
    onClick: ({ key }) => {
      if (key === "logout") onLogout();
      else openChangePassword();
    },
  };
  const subscriptionStats = (item: Subscription) =>
    item.stats || statsCache[item.id];
  const dashboardSubscriptions: Subscription[] = isAdmin
    ? [
        ...deviceProfiles.map((device) => ({
          id: device.id,
          name: device.name,
          url: device.url,
          client: device.client,
          status: device.enabled ? "ACTIVE" as const : "DISABLED" as const,
          createdAt: device.updatedAt,
          updatedAt: device.updatedAt,
        })),
        ...subscriptions,
      ]
    : subscriptions;
  const activityLabel: Record<SubscriptionActivity["type"], string> = {
    CREATED: "已创建",
    UPDATED: "已更新",
    ASSIGNED: "已更新分配",
    STATUS_CHANGED: "状态已变更",
  };
  const recentActivities = activities.map((activity) => ({
    title: `${isAdmin ? "订阅" : "您的订阅"}「${activity.subscription.name}」${activityLabel[activity.type]}`,
    time: formatDate(activity.createdAt),
    icon:
      activity.type === "UPDATED" ? <CloudUploadOutlined /> : <LinkOutlined />,
  }));
  const titleMap: Record<string, [string, string]> = {
    dashboard: ["仪表盘", "订阅服务的实时概览与资源状态。"],
    users: ["用户管理", "管理成员访问权限与订阅归属。"],
    "my-nodes": ["我的节点", "查看已启用设备配置中的可用节点。"],
    airports: ["机场管理", "统一按 Mihomo（Clash Meta）导入并同步第三方订阅。"],
    nodes: ["节点资源池", "统一管理机场、YAML 与手动添加的节点资源。"],
    rules: ["规则管理", isAdmin ? "维护公共规则、子规则与设备订阅。" : "维护个人子规则与客户端订阅。"],
    settings: ["系统设置", "平台运行状态和部署信息。"],
  };
  const navigate = (key: string) => {
    setPage(key);
    setMobileMenuOpen(false);
  };
  const renderDeviceSettings = (id: string, onClose: () => void, plan: {id:string; userId:string}) => {
    const device = id ? deviceProfiles.find((item) => item.id === id) : null;
    if (id && !device)
      return <Result status="404" title="设备模板不存在" subTitle="请刷新规则工作区后重试。" extra={<Button onClick={onClose}>关闭</Button>} />;
    return (
      <DeviceProfileEditor
        plan={plan}
        open
        item={device || null}
        users={users}
        airports={airports}
        onClose={onClose}
        onSaved={() => { void refresh(); onClose(); }}
      />
    );
  };
  return (
    <Layout className="console-shell">
      <Sider
        width={248}
        collapsible
        collapsed={collapsed}
        onCollapse={setCollapsed}
        breakpoint="lg"
        collapsedWidth={screens.md ? 80 : 0}
        trigger={null}
        className="app-sider"
      >
        <div className="sider-brand">
          <img className="brand-mark" src="/cosmic-signal-logo.png" alt="CosmicSignal" />
          {!collapsed && (
            <span className="brand-name">
              <b>CosmicSignal</b>
              <small>Subscription Manager</small>
            </span>
          )}
        </div>
        <Menu
          mode="inline"
          selectedKeys={[page]}
          items={menuItems}
          onClick={({ key }) => navigate(key)}
        />
        <div className="sider-status">
          <Badge status="success" />
          {!collapsed && <span>服务运行正常</span>}
        </div>
      </Sider>
      <Drawer
        className="mobile-nav-drawer"
        title="CosmicSignal"
        placement="left"
        width={268}
        open={mobileMenuOpen}
        onClose={() => setMobileMenuOpen(false)}
      >
        <Menu
          mode="inline"
          selectedKeys={[page]}
          items={menuItems}
          onClick={({ key }) => navigate(key)}
        />
      </Drawer>
      <Layout>
        <Header className="app-header">
          <Button
            className="mobile-menu-trigger"
            type="text"
            shape="circle"
            icon={<MenuOutlined />}
            aria-label="打开导航菜单"
            title="菜单"
            onClick={() => setMobileMenuOpen(true)}
          />
          <div className="header-mobile-brand"><img src="/cosmic-signal-logo.png" alt="CosmicSignal" /></div>
          <div className="header-spacer" />
          <Space size="middle">
            <Dropdown menu={userMenu} placement="bottomRight">
              <Space className="profile-trigger">
                <Avatar
                  style={{ backgroundColor: "#dbeafe", color: "#1d4ed8" }}
                >
                  {user.username.slice(0, 1).toUpperCase()}
                </Avatar>
                <span className="profile-name">
                  <b>{user.username}</b>
                  <Text type="secondary">
                    {isAdmin ? "管理员" : "普通用户"}
                  </Text>
                </span>
              </Space>
            </Dropdown>
          </Space>
        </Header>
        <Content className={`app-content${page === "rules" ? " routing-content" : ""}`}>
          {page !== "rules" && <div className="content-heading">
            <div>
              <Title level={2}>{titleMap[page][0]}</Title>
              <Text type="secondary">{titleMap[page][1]}</Text>
            </div>
            {page === "users" && (
              <Button
                type="primary"
                icon={<PlusOutlined />}
                onClick={() => setCreateUserOpen(true)}
              >
                创建用户
              </Button>
            )}
          </div>}
          {page === "dashboard" && (
            <DashboardView
              users={users}
              subscriptions={dashboardSubscriptions}
              isAdmin={isAdmin}
              statsFor={subscriptionStats}
              activities={recentActivities}
              regions={regionDistribution}
              assignedSources={assignedSources}
              onNavigate={setPage}
              onCopy={copy}
            />
          )}
          {page === "users" && isAdmin && (
            <UsersView
              users={users}
              subscriptions={subscriptions}
              devices={deviceProfiles}
              loading={loading}
              onEdit={setEditUser}
              onRefresh={refresh}
            />
          )}
          {["nodes","my-nodes","rules","airports"].includes(page) && (
            impactError ? <Alert type="warning" message="未能检查节点变化" action={<Button onClick={checkChanges}>重试</Button>} /> :
            <NodeChanges key={impacts[0]?.revision || "none"} impacts={impacts} isAdmin={isAdmin} request={request} onChanged={async () => {await refresh(); setPublishedReview(v => v+1);}} />
          )}
          {page === "my-nodes" && !isAdmin && (
            <MyNodesView sources={assignedSources} loading={loading} />
          )}
          {page === "airports" && isAdmin && (
            <AirportsView
              impacts={impacts}
              items={airports}
              loading={loading}
              onRefresh={refresh}
            />
          )}
          {page === "nodes" && isAdmin && (
            <NodePoolView
              items={poolNodes}
              loading={loading}
              onRefresh={refresh}
            />
          )}
          {page === "rules" && <RoutingPage publishedReview={publishedReview} impacts={impacts} isAdmin={isAdmin} request={request} onChanged={refresh} legacy={isAdmin ? <RuleSetsView /> : undefined} renderSettings={isAdmin ? renderDeviceSettings : undefined} />}
          {page === "settings" && <><SettingsView />{isAdmin && <TemplateTools users={users} airports={airports} renderEditor={renderDeviceSettings}/>}{isAdmin && <LegacySubscriptionsTool traditional={<SubscriptionsView items={subscriptions.filter((item) => !item.client)} users={users} isAdmin loading={loading} statsFor={subscriptionStats} onCopy={copy} onRefresh={refresh} onEdit={(item, tab = "basic") => { setEditSubscriptionTab(tab); setEditSubscription(item); }} onViewNodes={() => undefined} onManageRules={() => setPage("rules")} />} onCreateNodePool={() => setNodePoolCreateOpen(true)} onUpload={() => setUploadOpen(true)} />}</>}
        </Content>
      </Layout>
      <UploadSubscription
        open={uploadOpen}
        users={users}
        onClose={() => setUploadOpen(false)}
        onSaved={(item) => {
          if (item.stats) saveStats(item.id, item.stats);
          setUploadOpen(false);
          void refresh();
        }}
      />
      <CreateNodePoolSubscription
        open={nodePoolCreateOpen}
        onClose={() => setNodePoolCreateOpen(false)}
        onSaved={() => {
          setNodePoolCreateOpen(false);
          void refresh();
        }}
      />
      <EditSubscription
        open={Boolean(editSubscription)}
        item={editSubscription}
        users={users}
        initialTab={editSubscriptionTab}
        onClose={() => { setEditSubscription(null); setEditSubscriptionTab("basic"); }}
        onSaved={(item) => {
          if (item.stats) saveStats(item.id, item.stats);
          setEditSubscription(null);
          void refresh();
        }}
      />
      <CreateUser
        open={createUserOpen}
        onClose={() => setCreateUserOpen(false)}
        onSaved={() => {
          setCreateUserOpen(false);
          void refresh();
        }}
      />
      <EditUser
        open={Boolean(editUser)}
        user={editUser}
        lastAdmin={editUser?.role==="ADMIN" && editUser.status==="ACTIVE" && !users.some(u=>u.id!==editUser.id && u.role==="ADMIN" && u.status==="ACTIVE")}
        onClose={() => setEditUser(null)}
        onSaved={(updated) => {
          setEditUser(null);
          if (updated.id === user.id && updated.role !== user.role) return onRoleChange(updated);
          void refresh();
        }}
      />
    </Layout>
  );
}

function DashboardView({
  users,
  subscriptions,
  isAdmin,
  statsFor,
  activities,
  regions,
  assignedSources,
  onNavigate,
  onCopy,
}: {
  users: User[];
  subscriptions: Subscription[];
  isAdmin: boolean;
  statsFor: (item: Subscription) => Stats | undefined;
  activities: { title: string; time: string; icon: React.ReactNode }[];
  regions: RegionDistribution[];
  assignedSources: AssignedSource[];
  onNavigate: (page: string) => void;
  onCopy: (url: string) => void;
}) {
  const activeUsers = users.filter((item) => item.status === "ACTIVE").length;
  const deviceSubscriptions = subscriptions.filter((item) => item.client).length;
  const assignedNodeCount = new Set(
    assignedSources.flatMap((source) => source.nodes.map((node) => node.id)),
  ).size;
  return (
    <>
      <Row gutter={[16, 16]} className="metric-row">
        <MetricCard
          title={isAdmin ? "用户数量" : "可用配置"}
          value={isAdmin ? users.length : subscriptions.length}
          prefix={<TeamOutlined />}
          trend={isAdmin ? `${activeUsers} 位活跃` : `${deviceSubscriptions} 个设备配置 · ${subscriptions.length - deviceSubscriptions} 个普通订阅`}
        />
        <MetricCard
          title={isAdmin ? "配置数量" : "可用节点"}
          value={isAdmin ? subscriptions.length : assignedNodeCount}
          prefix={isAdmin ? <FileTextOutlined /> : <DatabaseOutlined />}
          trend={isAdmin ? `${deviceSubscriptions} 个设备配置 · ${subscriptions.length - deviceSubscriptions} 个传统订阅` : `${assignedSources.length} 个设备配置`}
        />
        <MetricCard
          title="今日访问"
          value="—"
          prefix={<WifiOutlined />}
          trend="需访问日志接口"
        />
        <MetricCard
          title="在线状态"
          value="正常"
          prefix={<SafetyCertificateOutlined />}
          trend="服务健康"
        />
      </Row>
      <RegionDistributionMap regions={regions} />
      <Row gutter={[18, 18]} className="dashboard-grid">
        <Col xs={24} xl={16}>
          <Card
            className="section-card"
            title={<SectionTitle eyebrow="ROUTING LINKS" title="规则与订阅概览" />}
            extra={
              <Button type="link" onClick={() => onNavigate("rules")}>
                进入规则管理
              </Button>
            }
          >
            {subscriptions.length ? (
              <Row gutter={[14, 14]}>
                {subscriptions.slice(0, 4).map((item) => (
                  <Col xs={24} md={12} key={item.id}>
                    <SubscriptionCard
                      item={item}
                      stats={statsFor(item)}
                      onCopy={onCopy}
                      onViewNodes={item.client && !isAdmin ? () => onNavigate("my-nodes") : undefined}
                    />
                  </Col>
                ))}
              </Row>
            ) : (
              <Empty
                image={Empty.PRESENTED_IMAGE_SIMPLE}
                description="还没有订阅资源"
              >
                <Button
                  type="primary"
                  onClick={() => onNavigate("rules")}
                >
                  前往规则管理
                </Button>
              </Empty>
            )}
          </Card>
        </Col>
        <Col xs={24} xl={8}>
          <Card
            className="section-card activity-card"
            title={<SectionTitle eyebrow="ACTIVITY" title="最近活动" />}
          >
            {activities.length ? (
              <List
                dataSource={activities}
                renderItem={(activity) => (
                  <List.Item>
                    <List.Item.Meta
                      avatar={
                        <Avatar className="activity-icon">
                          {activity.icon}
                        </Avatar>
                      }
                      title={activity.title}
                      description={activity.time}
                    />
                  </List.Item>
                )}
              />
            ) : (
              <Empty
                image={Empty.PRESENTED_IMAGE_SIMPLE}
                description="暂无活动记录"
              />
            )}
          </Card>
        </Col>
      </Row>
    </>
  );
}

const worldMapImageUrl = "https://upload.wikimedia.org/wikipedia/commons/a/a0/World_map_with_points.svg";

function RegionDistributionMap({ regions }: { regions: RegionDistribution[] }) {
  const mapRef = useRef<HTMLDivElement>(null);
  const dragRef = useRef<{ pointerId: number; x: number; y: number } | null>(null);
  const [zoom, setZoom] = useState(1);
  const [pan, setPan] = useState({ x: 0, y: 0 });
  const visibleRegions = regions
    .map((region) => ({ ...region, position: regionMapCoordinates[region.region] }))
    .filter((region): region is RegionDistribution & { position: { x: number; y: number } } => Boolean(region.position));
  const constrainPan = useCallback((next: { x: number; y: number }, scale = zoom) => {
    const bounds = mapRef.current?.getBoundingClientRect();
    if (!bounds || scale === 1) return { x: 0, y: 0 };
    const maxX = (bounds.width * (scale - 1)) / 2;
    const maxY = (bounds.height * (scale - 1)) / 2;
    return { x: Math.max(-maxX, Math.min(maxX, next.x)), y: Math.max(-maxY, Math.min(maxY, next.y)) };
  }, [zoom]);
  const updateZoom = useCallback((nextZoom: number) => {
    const scale = Math.max(1, Math.min(3, Number(nextZoom.toFixed(2))));
    setZoom(scale);
    setPan((current) => constrainPan(current, scale));
  }, [constrainPan]);
  const handlePointerDown = (event: PointerEvent<HTMLDivElement>) => {
    if (zoom === 1 || (event.target as HTMLElement).closest("button, a")) return;
    event.currentTarget.setPointerCapture(event.pointerId);
    dragRef.current = { pointerId: event.pointerId, x: event.clientX, y: event.clientY };
  };
  const handlePointerMove = (event: PointerEvent<HTMLDivElement>) => {
    const drag = dragRef.current;
    if (!drag || drag.pointerId !== event.pointerId) return;
    const movement = { x: event.clientX - drag.x, y: event.clientY - drag.y };
    dragRef.current = { ...drag, x: event.clientX, y: event.clientY };
    setPan((current) => constrainPan({ x: current.x + movement.x, y: current.y + movement.y }));
  };
  const finishDragging = (event: PointerEvent<HTMLDivElement>) => {
    if (dragRef.current?.pointerId === event.pointerId) dragRef.current = null;
  };
  const handleWheel = (event: WheelEvent<HTMLDivElement>) => {
    event.preventDefault();
    updateZoom(zoom + (event.deltaY < 0 ? 0.2 : -0.2));
  };
  return (
    <Card className="section-card region-map-card" title={<SectionTitle eyebrow="GLOBAL NODES" title="节点地区分布" />} extra={<Text type="secondary">{regions.length} 个已覆盖地区</Text>}>
      {visibleRegions.length ? <div ref={mapRef} className={`region-map${zoom > 1 ? " is-zoomed" : ""}`} role="img" aria-label="订阅节点地区分布世界地图" onPointerDown={handlePointerDown} onPointerMove={handlePointerMove} onPointerUp={finishDragging} onPointerCancel={finishDragging} onWheel={handleWheel}>
        <div className="region-map-canvas" style={{ transform: `translate(${pan.x}px, ${pan.y}px) scale(${zoom})` }}>
          <img className="region-map-world" src={worldMapImageUrl} alt="" aria-hidden="true" />
          {visibleRegions.map((region) => <Tooltip key={region.region} placement="top" overlayClassName="region-map-tooltip" title={<div><b>{region.region}</b><div className="region-map-tooltip-summary">{region.nodeCount} 个节点</div><div className="region-map-tooltip-list">{region.nodes.slice(0, 10).map((node) => <div key={node.id}><Tag color="blue">{node.protocol}</Tag>{node.name}</div>)}{region.nodes.length > 10 && <Text type="secondary">另有 {region.nodes.length - 10} 个节点</Text>}</div></div>}>
            <button className="region-map-marker" style={{ left: `${region.position.x}%`, top: `${region.position.y}%` }} type="button" aria-label={`${region.region}，${region.nodeCount} 个节点`}>
              <i /><span>{region.region}</span><em>{region.nodeCount}</em>
            </button>
          </Tooltip>)}
        </div>
        <div className="region-map-controls" aria-label="地图缩放">
          <Button type="text" shape="circle" icon={<PlusOutlined />} onClick={() => updateZoom(zoom + 0.5)} disabled={zoom === 3} aria-label="放大地图" title="放大" />
          <Button type="text" shape="circle" icon={<MinusOutlined />} onClick={() => updateZoom(zoom - 0.5)} disabled={zoom === 1} aria-label="缩小地图" title="缩小" />
        </div>
        <a className="region-map-attribution" href="https://commons.wikimedia.org/wiki/File:World_map_with_points.svg" target="_blank" rel="noreferrer">
          底图未修改：© Domaina / Wikimedia Commons · CC BY-SA 3.0
        </a>
      </div> : <Empty className="region-map-empty" image={Empty.PRESENTED_IMAGE_SIMPLE} description="当前可访问订阅中暂无可定位的节点地区" />}
    </Card>
  );
}

function MetricCard({
  title,
  value,
  prefix,
  trend,
}: {
  title: string;
  value: string | number;
  prefix: React.ReactNode;
  trend: string;
}) {
  return (
    <Col xs={12} lg={6}>
      <Card className="metric-card">
        <div className="metric-icon">{prefix}</div>
        <Statistic title={title} value={value} />
        <Text type="secondary">{trend}</Text>
      </Card>
    </Col>
  );
}
function SectionTitle({ eyebrow, title }: { eyebrow: string; title: string }) {
  return (
    <div>
      <Text className="section-eyebrow">{eyebrow}</Text>
      <div className="section-title">{title}</div>
    </div>
  );
}

type VisibleAssignedNode = AssignedNode & { sources: Array<{ id: string; name: string }> };

function MyNodesView({ sources, loading }: { sources: AssignedSource[]; loading: boolean }) {
  const [search, setSearch] = useState("");
  const [sourceId, setSourceId] = useState("ALL");
  const [protocol, setProtocol] = useState("ALL");
  const [region, setRegion] = useState("ALL");
  const nodes = useMemo(() => {
    const byId = new Map<string, VisibleAssignedNode>();
    for (const source of sources) {
      for (const node of source.nodes || []) {
        const existing = byId.get(node.id);
        if (existing) {
          if (!existing.sources.some((item) => item.id === source.id))
            existing.sources.push({ id: source.id, name: source.name });
        } else {
          byId.set(node.id, {
            ...node,
            region: node.region || "其他",
            sources: [{ id: source.id, name: source.name }],
          });
        }
      }
    }
    return [...byId.values()].sort((left, right) => left.name.localeCompare(right.name, "zh-CN"));
  }, [sources]);
  const protocols = useMemo(
    () => [...new Set(nodes.map((node) => node.protocol))].sort(),
    [nodes],
  );
  const regions = useMemo(
    () => [...new Set(nodes.map((node) => node.region || "其他"))].sort((a, b) => a.localeCompare(b, "zh-CN")),
    [nodes],
  );
  const filtered = useMemo(() => {
    const keyword = search.trim().toLocaleLowerCase();
    return nodes.filter((node) =>
      (sourceId === "ALL" || node.sources.some((source) => source.id === sourceId)) &&
      (protocol === "ALL" || node.protocol === protocol) &&
      (region === "ALL" || (node.region || "其他") === region) &&
      (!keyword || `${node.name} ${node.protocol} ${node.region || "其他"} ${node.sources.map((source) => source.name).join(" ")}`.toLocaleLowerCase().includes(keyword)),
    );
  }, [nodes, protocol, region, search, sourceId]);
  const columns: TableColumnsType<VisibleAssignedNode> = [
    { title: "节点", dataIndex: "name", render: (name) => <Text strong>{name}</Text> },
    { title: "协议", dataIndex: "protocol", width: 130, render: (value) => <Tag color="blue">{String(value).toUpperCase()}</Tag> },
    { title: "地区", dataIndex: "region", width: 140, render: (value) => <Tag color={value === "其他" ? undefined : "cyan"}>{value || "其他"}</Tag> },
    {
      title: "设备配置",
      dataIndex: "sources",
      render: (nodeSources: VisibleAssignedNode["sources"]) => (
        <Space size={[4, 4]} wrap>
          {nodeSources.map((source) => <Tag key={source.id}>{source.name}</Tag>)}
        </Space>
      ),
    },
  ];
  return (
    <>
      <Card className="section-card assigned-source-card" title={<SectionTitle eyebrow="DEVICE SOURCES" title="设备节点来源" />}>
        {loading ? <Spin /> : sources.length ? (
          <Row gutter={[12, 12]}>
            {sources.map((source) => (
              <Col xs={24} sm={12} xl={8} key={source.id}>
                <Card size="small" hoverable onClick={() => setSourceId(source.id)}>
                  <Space direction="vertical" size={2}>
                    <Text strong>{source.name}</Text>
                    <Text type="secondary">{source.nodeCount ?? source.nodes.length} 个节点</Text>
                    <Text type="secondary">{source.updatedAt ? `更新于 ${formatDate(source.updatedAt)}` : "已随设备配置生成"}</Text>
                  </Space>
                </Card>
              </Col>
            ))}
          </Row>
        ) : <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="已启用设备配置中暂无节点" />}
      </Card>
      <Card className="section-card table-card" styles={{ body: { padding: 0 } }}>
        <div className="my-nodes-toolbar">
          <Input
            allowClear
            value={search}
            onChange={(event) => setSearch(event.target.value)}
            prefix={<DatabaseOutlined />}
            placeholder="搜索节点、协议、地区或设备"
          />
          <Select
            value={sourceId}
            onChange={setSourceId}
            options={[{ value: "ALL", label: `全部设备 (${nodes.length})` }, ...sources.map((source) => ({ value: source.id, label: `${source.name} (${source.nodeCount ?? source.nodes.length})` }))]}
          />
          <Select
            value={protocol}
            onChange={setProtocol}
            options={[{ value: "ALL", label: "全部协议" }, ...protocols.map((value) => ({ value, label: value.toUpperCase() }))]}
          />
          <Select
            value={region}
            onChange={setRegion}
            options={[{ value: "ALL", label: "全部地区" }, ...regions.map((value) => ({ value, label: value }))]}
          />
          <div className="my-nodes-actions">
            {/* Device-source import controls can be inserted here when the import workflow is enabled. */}
          </div>
        </div>
        <Table<VisibleAssignedNode>
          rowKey="id"
          loading={loading}
          dataSource={filtered}
          columns={columns}
          pagination={{ defaultPageSize: 20, pageSizeOptions: [20, 50, 100], showSizeChanger: true, showTotal: (total) => `显示 ${total} / ${nodes.length} 个节点` }}
          scroll={{ x: 720 }}
          locale={{ emptyText: <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description={nodes.length ? "没有符合筛选条件的节点" : "暂无可用节点"} /> }}
        />
      </Card>
    </>
  );
}

function SubscriptionCard({
  item,
  stats,
  onCopy,
  onViewNodes,
}: {
  item: Subscription;
  stats?: Stats;
  onCopy: (url: string) => void;
  onViewNodes?: () => void;
}) {
  const copyUrl = () => item.client
    ? copyDeviceCredential(item.url, item.name)
    : onCopy(item.url);
  return (
    <Card className="subscription-card" size="small">
      <div className="subscription-card-head">
        <div>
          <Text strong>{item.name}</Text>
          <div>
            <Tag color="success">{item.status || "ACTIVE"}</Tag>
            {item.client && <Tag color="blue">{deviceClientLabels[item.client]}</Tag>}
          </div>
        </div>
        {item.client
          ? onViewNodes && <Button type="text" shape="circle" icon={<DatabaseOutlined />} aria-label="查看可用节点" onClick={onViewNodes} />
          : <Button type="text" shape="circle" icon={<MoreOutlined />} />}
      </div>
      <div className="subscription-stats">
        <div>
          <b>{stats?.proxies ?? "—"}</b>
          <span>proxies</span>
        </div>
        <div>
          <b>{stats?.proxyGroups ?? "—"}</b>
          <span>groups</span>
        </div>
        <div>
          <b>{stats?.rules ?? "—"}</b>
          <span>rules</span>
        </div>
      </div>
      <Text className="subscription-url" ellipsis>
        {item.client ? maskedDeviceUrl(item.url) : item.url}
      </Text>
      <div className="subscription-card-footer">
        <Text type="secondary">
          更新于 {formatDate(item.updatedAt || item.createdAt)}
        </Text>
        <Button
          size="small"
          type="link"
          icon={<CopyOutlined />}
          onClick={() => void copyUrl()}
        >
          复制地址
        </Button>
      </div>
    </Card>
  );
}

const deviceClientLabels: Record<DeviceClient, string> = {
  OPENCLASH: "Home OpenClash / Mihomo",
  CLASH_VERGE: "Clash Verge",
  SURGE_MAC: "Surge 新版",
  SURGE_IOS: "Surge 旧版",
  STASH: "Stash",
  SHADOWROCKET: "Shadowrocket",
};

const maskedDeviceUrl = (url: string) => {
  try {
    const parsed = new URL(url);
    const parts = parsed.pathname.split("/");
    const token = parts.at(-1) || "";
    parts[parts.length - 1] = token.length > 14
      ? `${token.slice(0, 8)}…${token.slice(-4)}`
      : "••••••••";
    return `${parsed.origin}${parts.join("/")}`;
  } catch {
    return "••••••••";
  }
};

const copyDeviceCredential = async (url: string, deviceName: string) => {
  if (window.isSecureContext && navigator.clipboard?.writeText) {
    try {
      await navigator.clipboard.writeText(url);
      message.success(`已复制 ${deviceName} 的设备链接`);
      return;
    } catch {
      // Continue with the local selection fallback below.
    }
  }
  const input = document.createElement("textarea");
  input.value = url;
  input.readOnly = true;
  input.style.position = "fixed";
  input.style.left = "-9999px";
  input.style.opacity = "0";
  document.body.appendChild(input);
  input.select();
  let copied = false;
  try {
    copied = document.execCommand("copy");
  } catch {
    copied = false;
  }
  input.remove();
  if (copied) {
    message.success(`已复制 ${deviceName} 的设备链接`);
    return;
  }
  Modal.info({
    title: `手动复制 ${deviceName} 的设备链接`,
    width: 620,
    okText: "关闭",
    content: (
      <div style={{ marginTop: 14 }}>
        <Alert
          type="warning"
          showIcon
          message="此链接等同访问凭证，请勿发送给其他人。"
          style={{ marginBottom: 12 }}
        />
        <Input.TextArea
          readOnly
          autoFocus
          rows={3}
          value={url}
          onFocus={(event) => event.currentTarget.select()}
        />
      </div>
    ),
  });
};

function TemplateTools({renderEditor,users,airports}:{
  renderEditor:(id:string,done:()=>void,plan:{id:string;userId:string})=>ReactNode;
  users:User[];
  airports:Airport[];
}) {
  const [data,setData]=useState<import("./routing-types").Workspace>();
  const [templates,setTemplates]=useState<ReusableClientTemplate[]>([]);
  const [selectedUser,setSelectedUser]=useState<string>();
  const [selected,setSelected]=useState<string>();
  const [editing,setEditing]=useState<string>();
  const [templateClient,setTemplateClient]=useState<DeviceClient>();
  const load=()=>Promise.all([
    request<import("./routing-types").Workspace>("/routing"),
    request<ReusableClientTemplate[]>("/devices/templates"),
  ]).then(([workspace,nextTemplates])=>{
    setData(workspace);setTemplates(nextTemplates);
    const eligible=users.filter(user=>user.status==="ACTIVE");
    setSelectedUser(current=>current&&eligible.some(user=>user.id===current)?current:eligible[0]?.id);
  }).catch(e=>message.error(e.message));
  const plan=data?.plans.find(p=>p.id===selected);
  const links=data?.devices.filter(d=>d.planId===selected)??[];
  const userTemplates=templates.filter(template=>template.userId===selectedUser);
  return <Collapse style={{marginBlock:16}} onChange={keys=>{if(keys.length)void load()}}
    items={[{key:"templates",label:"客户端模板管理（管理员）",children:<Space direction="vertical" style={{width:"100%"}}>
      <Alert type="info" showIcon message="可复用基础模板与订阅链接分开维护"
        description="基础模板按用户和客户端保存，仅在生成该客户端链接时复制。保存模板不会创建、更新或启用任何订阅链接。模板内容属于敏感配置，平台不会回显。"/>
      <Space wrap><Select showSearch optionFilterProp="label" style={{width:290}} placeholder="选择用户" value={selectedUser} onChange={value=>{setSelectedUser(value);setTemplateClient(undefined)}}
        options={users.filter(user=>user.status==="ACTIVE").map(user=>({label:user.username,value:user.id}))}/></Space>
      {selectedUser&&<List bordered dataSource={Object.entries(deviceClientLabels)} renderItem={([client,label])=>{
        const saved=userTemplates.find(template=>template.client===client);
        return <List.Item actions={[<Button key="template" onClick={()=>setTemplateClient(client as DeviceClient)}>{saved?"替换基础模板":"添加基础模板"}</Button>]}>
          <Space wrap><Text strong>{label}</Text>{saved?<Tag color="success">已配置</Tag>:<Tag>未配置</Tag>}
            {saved&&<Text type="secondary">更新于 {formatDate(saved.updatedAt)} · {saved.sourceGroups?.length||0} 个机场绑定</Text>}</Space>
        </List.Item>;
      }}/>}
      {selectedUser&&templateClient&&<DeviceProfileEditor
        plan={{id:"",userId:selectedUser}} open item={null} users={[]} airports={airports}
        reusable={{client:templateClient,sourceGroups:userTemplates.find(template=>template.client===templateClient)?.sourceGroups||[]}}
        onClose={()=>setTemplateClient(undefined)} onSaved={()=>{setTemplateClient(undefined);void load()}}/>}
      <Divider>具体订阅链接模板</Divider>
      <Text type="secondary">用于私有两跳或某条链接的特殊模板。这里的修改只影响所选链接。新建自定义配置仍会创建一条停用链接。</Text>
      <Space wrap><Select showSearch optionFilterProp="label" style={{width:290}} placeholder="按用户、子规则选择" value={selected} onChange={setSelected}
        options={data?.plans.map(p=>({label:p.username+" · "+p.name,value:p.id}))}/>
        <Button disabled={!plan} onClick={()=>setEditing("")}>创建私有 / 自定义链接</Button></Space>
      {plan&&<List dataSource={links} renderItem={d=><List.Item actions={[<Button key="edit" onClick={()=>setEditing(d.id)}>编辑模板</Button>]}>
        {deviceClientLabels[d.client as DeviceClient]} · {d.name}（{d.enabled?"已启用":"已停用"}）</List.Item>}/>}
      {plan&&editing!==undefined&&renderEditor(editing,()=>{setEditing(undefined);void load()},plan)}
    </Space>}]}/>;
}

function DeviceProfileEditor({
  plan,
  open,
  item,
  users,
  airports,
  reusable,
  onClose,
  onSaved,
}: {
  plan: {id:string; userId:string};
  open: boolean;
  item: DeviceProfile | null;
  users: User[];
  airports: Airport[];
  reusable?: {client:DeviceClient;sourceGroups:Array<{airportId:string;group:string}>};
  onClose: () => void;
  onSaved: () => void;
}) {
  const [form] = Form.useForm();

  const [saving, setSaving] = useState(false);
  const editing = Boolean(item);
  const reusableOnly = Boolean(reusable);
  useEffect(() => {
    if (!open) return;
    form.setFieldsValue({
      userId: item?.userId ?? plan.userId,
      name: item?.name,
      client: item?.client ?? reusable?.client,
      template: undefined,
      enabled: item?.enabled ?? false,

      sourceGroups: item?.sourceGroups || reusable?.sourceGroups || [],
    });
  }, [open, item, form, plan.userId, reusable]);
  const submit = async () => {
    const values = await form.validateFields();
    const payload: Record<string, unknown> = {};
    if (!reusableOnly) payload.name = values.name.trim();
    if (editing) payload.enabled = Boolean(values.enabled);

    if (values.template?.trim()) payload.template = values.template;
    payload.sourceGroups = (values.sourceGroups || []).map((binding: { airportId: string; group: string }) => ({
      airportId: binding.airportId,
      group: binding.group.trim(),
    }));
    if (reusableOnly) {
      payload.userId = plan.userId;
      payload.client = reusable!.client;
    } else if (!editing) {
      payload.userId = plan.userId;
      payload.planId = plan.id;
      payload.client = values.client;
      payload.rules = [];
    }
    setSaving(true);
    try {
      await request(reusableOnly ? "/devices/templates" : editing ? `/devices/${item!.id}` : "/devices", {
        method: reusableOnly ? "PUT" : editing ? "PATCH" : "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      message.success(reusableOnly ? "可复用基础模板已保存，现有链接未改变" : editing ? "设备配置已更新" : "设备配置已创建，默认保持停用");
      onSaved();
    } catch (error) {
      message.error((error as Error).message);
    } finally {
      setSaving(false);
    }
  };
  return (
    <Modal
      open={open}
      width={760}
      title={reusableOnly ? `设置基础模板 · ${deviceClientLabels[reusable!.client]}` : editing ? `编辑设备 · ${item?.name}` : "创建设备配置"}
      okText={reusableOnly ? "保存基础模板" : editing ? "保存配置" : "创建草稿"}
      cancelText="取消"
      confirmLoading={saving}
      onCancel={onClose}
      onOk={() => void submit()}
      destroyOnHidden
    >
      <Alert
        type="warning"
        showIcon
        message={reusableOnly?"基础模板不会创建订阅链接":"设备链接等同访问凭证"}
        description={reusableOnly?"保存后仅供这个用户生成对应客户端链接。现有链接和配置不会自动变更，私有两跳模板不能保存为可复用模板。":"请为每台设备使用独立链接。链接泄露后可单独轮换，不会影响其他设备。"}
        style={{ marginBottom: 18 }}
      />
      <Form form={form} layout="vertical" requiredMark={false}>
          <Row gutter={16}>
            {!editing && !reusableOnly && (
              <Col xs={24} md={12}>
                <Form.Item name="userId" label="所属用户" rules={[{ required: true, message: "请选择用户" }]}>
                  <Select
                    disabled placeholder="选择用户"
                    options={users.map((user) => ({ label: user.username, value: user.id }))}
                  />
                </Form.Item>
              </Col>
            )}
            {!reusableOnly&&<Col xs={24} md={editing ? 24 : 12}>
              <Form.Item name="name" label="设备名称" rules={[{ required: true, message: "请输入设备名称" }]}>
                <Input placeholder="例如 家庭路由器" />
              </Form.Item>
            </Col>}
            {!editing && !reusableOnly && (
              <Col xs={24} md={12}>
                <Form.Item name="client" label="客户端" rules={[{ required: true, message: "请选择客户端" }]}>
                  <Select
                    placeholder="选择客户端"
                    options={Object.entries(deviceClientLabels).map(([value, label]) => ({ value, label }))}

                  />
                </Form.Item>
              </Col>
            )}
            {editing && !reusableOnly && (
              <Col xs={24} md={12}>
                <Form.Item name="enabled" valuePropName="checked" label="分发状态">
                  <Checkbox>允许通过设备链接下载</Checkbox>
                </Form.Item>
              </Col>
            )}
          </Row>
          <Form.Item
            name="template"
            label={reusableOnly?"可复用基础模板":editing ? "替换客户端模板（可选）" : "客户端模板"}
            rules={editing ? [] : [{ required: true, message: "请上传或粘贴客户端模板" }]}
            extra={reusableOnly?"必须重新上传或粘贴完整模板。平台只返回已配置状态，不会回显敏感内容。":editing ? "模板属于敏感配置，平台不会回显。留空表示保留现有模板。" : "模板可以包含节点、策略组及客户端基础设置。"}
          >
            <Input.TextArea rows={6} placeholder="上传配置文件，或在这里粘贴模板内容" />
          </Form.Item>
          <Upload
            accept=".yaml,.yml,.conf,.ini,.txt"
            showUploadList={false}
            beforeUpload={(file) => {
              void file.text().then((text) => {
                form.setFieldValue("template", text);
                message.success(`已读取 ${file.name}`);
              });
              return false;
            }}
          >
            <Button icon={<CloudUploadOutlined />}>读取本地模板文件</Button>
          </Upload>
          <>
            <Divider>机场 → 模板策略组绑定</Divider>
            <Alert
              type="info"
              showIcon
              message="绑定模板中已经存在的专用策略组"
              description="策略组名称必须与模板完全一致，并且该组只包含所选机场的节点。机场同步后会更新同一绑定。平台统一按 Mihomo（Clash Meta）读取机场；Surge 新版支持 AnyTLS 与兼容的 VLESS，旧版仅转换 AnyTLS，转换时会保留各客户端原有规则。留空表示使用静态模板。"
              style={{ marginBottom: 12 }}
            />
            <Form.List name="sourceGroups">
              {(fields, { add, remove }) => (
                <div className="device-binding-list">
                  {fields.map((field) => (
                    <Row gutter={10} key={field.key} align="middle" wrap={false}>
                      <Col flex="auto">
                        <Form.Item name={[field.name, "airportId"]} rules={[{ required: true, message: "请选择机场" }]}>
                          <Select
                            showSearch
                            optionFilterProp="label"
                            placeholder="选择启用的机场"
                            options={airports.filter((airport) => !airport.deletedAt && (airport.status === "ACTIVE" || item?.sourceGroups?.some(binding => binding.airportId === airport.id) || reusable?.sourceGroups.some(binding => binding.airportId === airport.id))).map((airport) => ({ value: airport.id, label: airport.status === "ACTIVE" ? airport.name : airport.name + "（保留上次配置）" }))}
                          />
                        </Form.Item>
                      </Col>
                      <Col flex="auto">
                        <Form.Item name={[field.name, "group"]} rules={[{ required: true, whitespace: true, message: "请输入模板策略组名称" }]}>
                          <Input placeholder="例如 香港节点" />
                        </Form.Item>
                      </Col>
                      <Col flex="40px"><Button type="text" danger icon={<DeleteOutlined />} aria-label="删除机场绑定" onClick={() => remove(field.name)} /></Col>
                    </Row>
                  ))}
                  {!fields.length && <Text type="secondary">未绑定机场，配置将使用静态模板内容。</Text>}
                  <Button type="dashed" icon={<PlusOutlined />} onClick={() => add({})}>绑定机场策略组</Button>
                </div>
              )}
            </Form.List>
          </>
      </Form>
    </Modal>
  );
}

function UsersView({
  users,
  subscriptions,
  devices,
  loading,
  onEdit,
  onRefresh,
}: {
  users: User[];
  subscriptions: Subscription[];
  devices: DeviceProfile[];
  loading: boolean;
  onEdit: (user: User) => void;
  onRefresh: () => void;
}) {
  const toggleStatus = async (item: User) => {
    try {
      await request(`/users/${item.id}/status`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          status: item.status === "ACTIVE" ? "DISABLED" : "ACTIVE",
        }),
      });
      message.success(`用户已${item.status === "ACTIVE" ? "禁用" : "启用"}`);
      onRefresh();
    } catch (error) {
      message.error((error as Error).message);
    }
  };
  const columns: TableColumnsType<User> = [
    {
      title: "用户",
      dataIndex: "username",
      render: (_, item) => (
        <Space>
          <Avatar
            style={{
              background: item.role === "ADMIN" ? "#e0e7ff" : "#e0f2fe",
              color: "#2563eb",
            }}
          >
            {item.username.slice(0, 1).toUpperCase()}
          </Avatar>
          <div>
            <Text strong>{item.username}</Text>
            <div>
              <Text type="secondary">
                {item.role === "ADMIN" ? "管理员" : "普通用户"}
              </Text>
            </div>
          </div>
        </Space>
      ),
    },
    {
      title: "状态",
      dataIndex: "status",
      render: (status) => (
        <Tag color={status === "ACTIVE" ? "success" : "default"}>
          {status === "ACTIVE" ? "正常" : "已禁用"}
        </Tag>
      ),
    },
    {
      title: "配置数量",
      render: (_, item) =>
        subscriptions.filter((sub) =>
          sub.users?.some((owner) => owner.id === item.id),
        ).length + devices.filter((device) => device.userId === item.id).length,
    },
    {
      title: "最后登录",
      dataIndex: "lastLoginAt",
      render: (value) => <Text type="secondary">{formatDate(value)}</Text>,
    },
    {
      title: "操作",
      key: "action",
      width: 72,
      fixed: "right",
      align: "right",
      render: (_, item) => <ActionMenu label={`用户 ${item.username} 的操作`} items={[
        { key: "edit", icon: <EditOutlined />, label: "查看 / 编辑", onClick: () => onEdit(item) },
        { key: "toggle", icon: <SafetyCertificateOutlined />, danger: item.status === "ACTIVE", label: item.status === "ACTIVE" ? "禁用" : "启用", onClick: () => void toggleStatus(item) },
      ]} />,
    },
  ];
  return (
    <Card className="section-card table-card" styles={{ body: { padding: 0 } }}>
      <div className="table-toolbar">
        <Input
          prefix={<UserOutlined />}
          placeholder="搜索用户"
          style={{ maxWidth: 260 }}
        />
        <Text type="secondary">共 {users.length} 位用户</Text>
      </div>
      <Table<any>
        rowKey="id"
        columns={columns}
        dataSource={users}
        loading={loading}
        scroll={{ x: 760 }}
        pagination={{ pageSize: 8, showSizeChanger: false }}
      />
    </Card>
  );
}

function RuleSetsView() {
  const [items, setItems] = useState<RuleSet[]>([]);
  const [loading, setLoading] = useState(true);
  const [editing, setEditing] = useState<RuleSet | null>(null);
  const [expanded, setExpanded] = useState<string[]>([]);
  const [syncing, setSyncing] = useState(false);
  const load = async () => {
    setLoading(true);
    try {
      setItems(await request<RuleSet[]>("/rule-sets"));
    } catch (error) {
      message.error((error as Error).message);
    } finally {
      setLoading(false);
    }
  };
  useEffect(() => { void load(); }, []);
  const syncAcl4ssr = async () => {
    setSyncing(true);
    try {
      const result = await request<{ updated: number; failed: number; failures?: { name: string; error: string }[] }>("/rule-sets/sync/acl4ssr", { method: "POST" });
      if (result.failed) message.warning(`ACL4SSR 同步完成：成功 ${result.updated} 个，失败 ${result.failed} 个`);
      else message.success(`ACL4SSR 规则已同步，共更新 ${result.updated} 个规则集`);
      await load();
    } catch (error) { message.error((error as Error).message); } finally { setSyncing(false); }
  };
  const remove = (item: RuleSet) => {
    Modal.confirm({
      title: `删除规则「${item.name}」？`,
      content: "已关联此规则的订阅会自动解除关联；生成的订阅地址将不再包含这些分流规则。",
      okText: "删除规则",
      okButtonProps: { danger: true },
      onOk: async () => {
        await request(`/rule-sets/${item.id}`, { method: "DELETE" });
        message.success("规则已删除");
        await load();
      },
    });
  };
  const sourceLabel = (item: RuleSet) => item.syncProvider === "ACL4SSR" ? "ACL4SSR" : item.syncProvider === "TOWER" ? "Tower" : "自定义";
  const planItems = items.filter((item) => item.kind !== "POLICY_GROUP");
  const policyGroupLibraries = items.filter((item) => item.kind === "POLICY_GROUP");
  const createRuleSet = (kind: "PLAN" | "POLICY_GROUP") => setEditing({
    id: "", kind, name: "", enabled: true,
    groups: [{ name: kind === "POLICY_GROUP" ? "自定义策略组" : "默认策略", type: "select", flows: [] }],
  });
  const columns: TableColumnsType<RuleSet> = [
    {
      title: "名称", dataIndex: "name", width: 260,
      render: (_value, item) => <Space direction="vertical" size={1}><Text strong>{item.name}</Text><Text type="secondary" ellipsis style={{ maxWidth: 240 }}>{item.description || "暂无说明"}</Text></Space>,
    },
    { title: "来源", width: 120, render: (_value, item) => <Tag color={item.syncProvider === "ACL4SSR" ? "blue" : item.syncProvider === "TOWER" ? "cyan" : undefined}>{sourceLabel(item)}</Tag> },
    { title: "状态", dataIndex: "enabled", width: 90, render: (enabled) => enabled ? <Tag color="success">启用</Tag> : <Tag>停用</Tag> },
    { title: "策略组", dataIndex: "groupCount", width: 100, render: (value) => `${value || 0} 个` },
    { title: "规则流", dataIndex: "flowCount", width: 100, render: (value) => `${value || 0} 条` },
    { title: "订阅引用", dataIndex: "subscriptionCount", width: 110, render: (value) => `${value || 0} 个` },
    {
      title: "最近同步", width: 180,
      render: (_value, item) => item.syncProvider === "ACL4SSR"
        ? <Text type={item.lastSyncError ? "danger" : "secondary"}>{item.lastSyncError || (item.lastSyncedAt ? formatDate(item.lastSyncedAt) : "等待首次同步")}</Text>
        : <Text type="secondary">—</Text>,
    },
    {
      title: "操作", width: 72, fixed: "right", align: "right",
      render: (_value, item) => <ActionMenu label={`规则 ${item.name} 的操作`} items={[
        { key: "groups", icon: <EyeOutlined />, label: expanded.includes(item.id) ? "收起策略组" : "查看策略组", onClick: () => setExpanded((current) => current.includes(item.id) ? current.filter((id) => id !== item.id) : [...current, item.id]) },
        { key: "edit", icon: <EditOutlined />, label: "编辑", onClick: () => setEditing(item) },
        { key: "delete", icon: <DeleteOutlined />, label: "删除", danger: true, onClick: () => remove(item) },
      ]} />,
      },
  ];
  const renderRuleTable = (dataSource: RuleSet[], emptyText: string) => <Table<RuleSet>
    rowKey="id"
    columns={columns}
    dataSource={dataSource}
    scroll={{ x: 1150 }}
    pagination={{ pageSize: 10, showSizeChanger: true, pageSizeOptions: ["10", "20", "50", "100"], showTotal: (total) => `共 ${total} 条` }}
    locale={{ emptyText }}
    expandable={{
      expandedRowKeys: expanded,
      onExpand: (open, item) => setExpanded((current) => open ? [...new Set([...current, item.id])] : current.filter((id) => id !== item.id)),
      expandedRowRender: (item) => <Table
        rowKey="id"
        size="small"
        pagination={false}
        dataSource={item.groupSummary || []}
        columns={[
          { title: "策略组", dataIndex: "name", render: (name, group) => <Space size={4}><Text>{name}</Text>{group.isFinal && <Tag color="gold">最终兜底</Tag>}</Space> },
          { title: "策略类型", dataIndex: "type", render: (type) => policyLabel(type) },
          { title: "分流规则", dataIndex: "flowCount", render: (count) => `${count} 条` },
          { title: "地区筛选", dataIndex: "regions", render: (regions) => regions?.length ? regions.join(" / ") : "全部节点" },
          { title: "引用策略组", dataIndex: "groupRefs", render: (refs) => refs?.length ? refs.join("、") : "—" },
        ]}
      />,
    }}
  />;
  return (
    <>
      <Card className="section-card table-card" styles={{ body: { padding: 0 } }}>
        <div className="table-toolbar">
          <div>
            <Text strong>高级规则方案（仅传统节点池订阅）</Text>
            <br />
            <Text type="secondary">规则方案用于订阅单选；策略分组库可按需追加到规则方案前面。</Text>
          </div>
          <Space><Button icon={<ReloadOutlined />} loading={syncing} onClick={() => void syncAcl4ssr()}>同步 ACL4SSR</Button><Button icon={<PlusOutlined />} onClick={() => createRuleSet("POLICY_GROUP")}>新建策略分组</Button><Button type="primary" icon={<PlusOutlined />} onClick={() => createRuleSet("PLAN")}>新建规则方案</Button></Space>
        </div>
        {loading ? <Spin style={{ display: "block", margin: 36 }} /> : <>
          <div className="rule-library-heading"><div><Text strong>规则方案</Text><br /><Text type="secondary">订阅每次最多选择一个完整方案。</Text></div></div>
          {renderRuleTable(planItems, "暂未创建规则方案")}
          <Divider style={{ margin: "20px 0 0" }} />
          <div className="rule-library-heading"><div><Text strong>策略分组库</Text><br /><Text type="secondary">可复用的独立策略组，订阅可追加多个并调整优先级。</Text></div></div>
          {renderRuleTable(policyGroupLibraries, "暂未创建策略分组")}
        </>}
      </Card>
      <RuleSetEditor
        ruleSet={editing}
        open={Boolean(editing)}
        onClose={() => setEditing(null)}
        onSaved={() => { setEditing(null); void load(); }}
      />
    </>
  );
}

const policyTypeOptions = [
  { value: "select", label: "手动选择" }, { value: "url-test", label: "自动选择（延迟测试）" },
  { value: "fallback", label: "故障转移" }, { value: "load-balance", label: "负载均衡" },
  { value: "direct", label: "直接连接（DIRECT）" }, { value: "reject", label: "拒绝连接（REJECT）" },
];
const flowTypes = ["DOMAIN", "DOMAIN-SUFFIX", "DOMAIN-KEYWORD", "IP-CIDR", "IP-CIDR6", "GEOIP", "GEOSITE", "PROCESS-NAME"];
const policyLabel = (type: string) => policyTypeOptions.find((item) => item.value === type)?.label || type;

function RuleSetEditor({ ruleSet, open, onClose, onSaved }: { ruleSet: RuleSet | null; open: boolean; onClose: () => void; onSaved: () => void }) {
  const [form] = Form.useForm();
  const [groupForm] = Form.useForm();
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [groups, setGroups] = useState<PolicyRuleGroup[]>([]);
  const [draggingGroup, setDraggingGroup] = useState<number | null>(null);
  const [editingGroup, setEditingGroup] = useState<number | null>(null);
  const [groupOpen, setGroupOpen] = useState(false);
  const [advancedOpen, setAdvancedOpen] = useState(false);
  const [draftFlows, setDraftFlows] = useState<FlowRule[]>([]);
  const [filterOptions, setFilterOptions] = useState<NodeFilterOptions>({ regions: [], protocols: [] });
  const [nodes, setNodes] = useState<PoolNode[]>([]);
  const [libraryItems, setLibraryItems] = useState<RuleSet[]>([]);
  const [libraryPickerOpen, setLibraryPickerOpen] = useState(false);
  const [libraryQuery, setLibraryQuery] = useState("");
  const [importingLibraryId, setImportingLibraryId] = useState<string>();
  const policyType = Form.useWatch("type", groupForm);
  const isTerminal = policyType === "direct" || policyType === "reject";
  // A policy-group library can reference another library group.  Once
  // ACL4SSR groups are split into independent library entries, limiting this
  // list to the groups in the current rule set makes valid dependencies (such
  // as "自动选择") impossible to add back from the editor.
  const strategyReferenceOptions = (() => {
    const candidates = [
      ...groups
        .filter((group, index) => index !== editingGroup)
        .map((group) => ({ name: group.name, type: group.type })),
      ...libraryItems
        .filter((item) => item.id !== ruleSet?.id)
        .flatMap((item) => item.groupSummary || [])
        .map((group) => ({ name: group.name, type: group.type })),
    ];
    const seen = new Set<string>();
    return [
      { value: "DIRECT", label: "直接连接（DIRECT）" },
      { value: "REJECT", label: "拒绝连接（REJECT）" },
      ...candidates
        .filter((group) => group.name && !seen.has(group.name) && Boolean(seen.add(group.name)))
        .map((group) => ({ value: group.name, label: `${group.name} · ${policyLabel(group.type)}` })),
    ];
  })();

  useEffect(() => {
    if (!open || !ruleSet) return;
    const load = async () => {
      setLoading(true);
      try {
        const [options, nodePage, detail, library] = await Promise.all([
          request<NodeFilterOptions>("/proxy-nodes/filter-options"), request<Paged<PoolNode>>("/proxy-nodes?pageSize=100"),
          ruleSet.id ? request<RuleSet>(`/rule-sets/${ruleSet.id}`) : Promise.resolve(ruleSet),
          request<RuleSet[]>("/rule-sets"),
        ]);
        setFilterOptions(options); setNodes(nodePage.items); setLibraryItems(library.filter((item) => item.kind === "POLICY_GROUP"));
        form.setFieldsValue({ name: detail.name, description: detail.description, enabled: detail.enabled !== false });
        setGroups(detail.groups || []);
      } catch (error) { message.error((error as Error).message); onClose(); }
      finally { setLoading(false); }
    };
    void load();
  }, [open, ruleSet?.id]);

  const openGroup = (index?: number) => {
    const group = index === undefined ? undefined : groups[index];
    setEditingGroup(index ?? null);
    setAdvancedOpen(Boolean(group?.nodeIds?.length || group?.regions?.length || group?.protocols?.length));
    groupForm.setFieldsValue({
      ...(group || { name: "", type: "select", testUrl: "https://www.gstatic.com/generate_204", interval: 300, tolerance: 50 }),
    });
    setDraftFlows(group?.flows || []);
    setGroupOpen(true);
  };
  const saveGroup = async () => {
    try {
      const value = await groupForm.validateFields();
      const flows = preparePolicyGroupFlows(draftFlows).map((flow) => ({ ...flow, enabled: true }));
      const importedGroup = editingGroup === null ? undefined : groups[editingGroup];
      const next: PolicyRuleGroup = {
        ...(importedGroup || {}), ...value, flows, enabled: true,
        ...(importedGroup?.sourcePolicyGroupId ? { sourcePolicyGroupId: null } : {}),
        interval: value.interval ? Number(value.interval) : undefined,
        tolerance: value.tolerance ? Number(value.tolerance) : undefined,
      };
      const nextGroups = [...groups];
      if (editingGroup === null) nextGroups.push(next); else nextGroups[editingGroup] = next;
      if (importedGroup?.sourcePolicyGroupId) message.info("已解除与策略分组库的同步，当前分组将独立编辑");
      setGroups(nextGroups); setGroupOpen(false);
    } catch (error) { if (error instanceof Error) message.error(error.message); }
  };
  const updateDraftFlow = (index: number, patch: Partial<FlowRule>) =>
    setDraftFlows((current) => current.map((flow, itemIndex) => itemIndex === index ? { ...flow, ...patch } : flow));
  const moveGroup = (from: number, to: number) => {
    if (from === to || to < 0 || to >= groups.length) return;
    setGroups((current) => {
      const next = [...current];
      const [moved] = next.splice(from, 1);
      next.splice(to, 0, moved);
      return next;
    });
  };
  const startGroupDrag = (event: DragEvent<HTMLElement>, index: number) => {
    event.dataTransfer.effectAllowed = "move";
    event.dataTransfer.setData("text/plain", String(index));
    setDraggingGroup(index);
  };
  const dropGroup = (event: DragEvent<HTMLTableRowElement>, target: number) => {
    event.preventDefault();
    const source = draggingGroup ?? Number(event.dataTransfer.getData("text/plain"));
    if (Number.isInteger(source)) moveGroup(source, target);
    setDraggingGroup(null);
  };
  const importLibraryItem = async (item: RuleSet) => {
    setImportingLibraryId(item.id);
    try {
      const details = new Map<string, RuleSet>();
      const pending = [item];
      while (pending.length) {
        const current = pending.shift()!;
        if (details.has(current.id)) continue;
        const detail = await request<RuleSet>(`/rule-sets/${current.id}`);
        details.set(current.id, detail);
        const references = new Set(detail.groups?.flatMap((group) => group.groupRefs || []) || []);
        for (const candidate of libraryItems) {
          if (candidate.syncProvider !== "ACL4SSR" || details.has(candidate.id)) continue;
          if (candidate.groupSummary?.some((group) => references.has(group.name))) pending.push(candidate);
        }
      }
      const imported = [...details.values()].flatMap((detail) => detail.groups || []).map(({ id, flows, ...group }) => ({
        ...group, sourcePolicyGroupId: id,
        flows: flows.map(({ id: _flowId, ...flow }) => flow),
      }));
      const existingNames = new Set(groups.map((group) => group.name));
      const additions = imported.filter((group) => !existingNames.has(group.name));
      setGroups((current) => [...current, ...additions]);
      message.success(additions.length ? `已加入 ${additions.length} 个策略分组` : "所选策略分组已在当前方案中");
      setLibraryPickerOpen(false);
    } catch (error) { message.error((error as Error).message || "导入策略分组失败"); }
    finally { setImportingLibraryId(undefined); }
  };
  const selectableLibraryItems = libraryItems.filter((item) =>
    `${item.name} ${item.description || ""} ${item.syncProvider || "自定义"}`.toLocaleLowerCase().includes(libraryQuery.trim().toLocaleLowerCase()),
  );
  const save = async () => {
    try {
      const value = await form.validateFields();
      if (!groups.length) throw new Error("请至少添加一个策略分组");
      setSaving(true);
      await request(ruleSet?.id ? `/rule-sets/${ruleSet.id}` : "/rule-sets", {
        method: ruleSet?.id ? "PATCH" : "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ ...value, kind: ruleSet?.kind || "PLAN", groups }),
      });
      message.success("规则已保存"); onSaved();
    } catch (error) { if (error instanceof Error) message.error(error.message); }
    finally { setSaving(false); }
  };
  return <>
    <Drawer title={`${ruleSet?.id ? "编辑" : "新建"}${ruleSet?.kind === "POLICY_GROUP" ? "策略分组" : "规则方案"}`} open={open} onClose={onClose} size="large" footer={<div className="drawer-action-bar"><Button onClick={onClose}>取消</Button><Button type="primary" loading={saving} onClick={() => void save()}>保存规则</Button></div>}>
      {loading ? <Spin tip="正在加载规则…" /> : <>
        {ruleSet?.syncProvider === "ACL4SSR" && <Card size="small" style={{ marginBottom: 16, background: "#faf5ff", borderColor: "#e9d5ff" }}>
          <Text strong style={{ color: "#7e22ce" }}>ACL4SSR 同步规则</Text><br />
          <Text type="secondary">此规则集会在下一次同步时以 ACL4SSR 仓库内容更新。若需要长期保留自定义改动，请新建一条本地规则后再编辑。</Text>
        </Card>}
        <Form form={form} layout="vertical" initialValues={{ enabled: true }}>
          <Tag color={ruleSet?.kind === "POLICY_GROUP" ? "purple" : "blue"} style={{ marginBottom: 14 }}>{ruleSet?.kind === "POLICY_GROUP" ? "策略分组库：可追加到任意订阅" : "规则方案：订阅只能选择一个"}</Tag>
          <Row gutter={16}><Col xs={24} md={15}><Form.Item name="name" label="规则名称" rules={[{ required: true, message: "请输入规则名称" }]}><Input maxLength={80} placeholder="例如：AI 服务分流" /></Form.Item></Col><Col xs={24} md={9}><Form.Item name="enabled" label="状态"><Select options={[{ value: true, label: "启用" }, { value: false, label: "停用" }]} /></Form.Item></Col></Row>
          <Form.Item name="description" label="说明"><Input maxLength={300} placeholder="说明该规则的用途（可选）" /></Form.Item>
        </Form>
        <Divider />
        <Space style={{ width: "100%", justifyContent: "space-between", marginBottom: 12 }}><div><Title level={5} style={{ margin: 0 }}>策略分组</Title><Text type="secondary">一个分组决定流量走向，并包含多条分流规则。</Text></div><Space>{ruleSet?.kind === "PLAN" && <Button onClick={() => setLibraryPickerOpen(true)}>从策略分组库添加</Button>}<Button type="primary" icon={<PlusOutlined />} onClick={() => openGroup()}>添加分组</Button></Space></Space>
        <Table<PolicyRuleGroup> className="policy-group-sort-table" size="small" rowKey={(_, index) => String(index)} pagination={false} locale={{ emptyText: "尚未添加策略分组" }} dataSource={groups} onRow={(_, index) => ({
          className: draggingGroup === index ? "is-dragging" : undefined,
          onDragOver: (event) => event.preventDefault(),
          onDrop: (event) => dropGroup(event, index!),
        })} columns={[
          { title: "排序", width: 58, align: "center", render: (_, __, index) => <Button className="policy-group-drag-handle" type="text" size="small" icon={<HolderOutlined />} draggable onDragStart={(event) => startGroupDrag(event, index)} onDragEnd={() => setDraggingGroup(null)} aria-label="拖拽排序" title="拖拽排序" /> },
          { title: "策略分组", dataIndex: "name", render: (value, group) => <div><Text strong>{value}</Text><div><Text type="secondary">{group.flows.length} 条分流规则</Text></div></div> },
          { title: "策略类型", dataIndex: "type", render: (value) => <Tag color={value === "reject" ? "red" : value === "direct" ? "green" : "blue"}>{policyLabel(value)}</Tag> },
          { title: "节点范围", render: (_, group) => group.type === "direct" || group.type === "reject" ? "系统策略" : group.groupRefs?.length ? `引用 ${group.groupRefs.join("、")}` : group.nodeIds?.length || group.regions?.length || group.protocols?.length ? [group.nodeIds?.length ? `${group.nodeIds.length} 节点` : "", group.regions?.join("/") || "", group.protocols?.join("/") || ""].filter(Boolean).join(" · ") : "订阅全部节点" },
          { title: "操作", width: 72, fixed: "right", align: "right", render: (_, _group, index) => <ActionMenu label="策略分组操作" items={[
            { key: "move-up", icon: <HolderOutlined />, label: "上移", disabled: index === 0, onClick: () => moveGroup(index, index - 1) },
            { key: "move-down", icon: <HolderOutlined />, label: "下移", disabled: index === groups.length - 1, onClick: () => moveGroup(index, index + 1) },
            { key: "edit", icon: <EditOutlined />, label: "编辑", onClick: () => openGroup(index) },
            { key: "delete", icon: <DeleteOutlined />, label: "删除", danger: true, onClick: () => { if (groups.length === 1) return message.warning("至少保留一个策略分组"); setGroups(groups.filter((_, itemIndex) => itemIndex !== index)); } },
          ]} /> },
        ]} />
      </>}
    </Drawer>
    <Modal title="从策略分组库添加" open={libraryPickerOpen} onCancel={() => setLibraryPickerOpen(false)} footer={null} width={760} afterClose={() => setLibraryQuery("")}>
      <Text type="secondary" style={{ display: "block", marginBottom: 12 }}>ACL4SSR 策略组如有引用依赖，会一并加入当前方案；库分组更新会同步到方案，若在方案内编辑则自动转为独立分组。</Text>
      <Input.Search value={libraryQuery} onChange={(event) => setLibraryQuery(event.target.value)} placeholder="搜索策略组或来源" allowClear style={{ marginBottom: 12 }} />
      <List bordered dataSource={selectableLibraryItems} locale={{ emptyText: "没有匹配的策略分组" }} renderItem={(item) => <List.Item actions={[<Button key="add" type="link" loading={importingLibraryId === item.id} onClick={() => void importLibraryItem(item)}>加入方案</Button>]}>
        <List.Item.Meta title={<Space><Text strong>{item.name}</Text><Tag color={item.syncProvider === "ACL4SSR" ? "blue" : item.syncProvider === "TOWER" ? "cyan" : undefined}>{item.syncProvider === "ACL4SSR" ? "ACL4SSR" : item.syncProvider === "TOWER" ? "Tower" : "自定义"}</Tag></Space>} description={`${item.groupCount || 0} 个策略组 · ${item.flowCount || 0} 条规则流${item.description ? ` · ${item.description}` : ""}`} />
      </List.Item>} />
    </Modal>
    <Modal title={editingGroup === null ? "添加策略分组" : "编辑策略分组"} open={groupOpen} onCancel={() => setGroupOpen(false)} onOk={() => void saveGroup()} okText="保存分组" width={880}>
      <Form form={groupForm} layout="vertical">
        <Row gutter={16}><Col xs={24} md={12}><Form.Item name="name" label="分组名称" rules={[{ required: true, message: "请输入分组名称" }]}><Input maxLength={80} placeholder="例如：AI 自动选择" /></Form.Item></Col><Col xs={24} md={12}><Form.Item name="type" label="策略类型" rules={[{ required: true }]}><Select options={policyTypeOptions} /></Form.Item></Col></Row>
        {policyType === "select" && <Form.Item name="groupRefs" label="可选策略" extra="可组合 DIRECT、REJECT 与其他策略分组；客户端会显示为此分组下可手动选择的选项。"><Select mode="multiple" allowClear placeholder="例如选择 DIRECT、节点选择、自动选择" options={strategyReferenceOptions} /></Form.Item>}
        {!isTerminal && <>
          <Button type="link" size="small" onClick={() => setAdvancedOpen(!advancedOpen)}>{advancedOpen ? "收起" : "展开"}节点筛选与探测设置</Button>
          {advancedOpen && <Card size="small" style={{ margin: "8px 0 16px" }}><Form.Item name="nodeIds" label="指定节点" extra="节点、地区和协议条件为并集；全不选则使用订阅全部节点。"><Select mode="multiple" allowClear options={nodes.map((node) => ({ value: node.id, label: `${node.name} · ${node.region || "其他"} · ${node.protocol}` }))} /></Form.Item><Row gutter={12}><Col xs={24} md={12}><Form.Item name="regions" label="地区筛选"><Select mode="multiple" allowClear options={filterOptions.regions.map((value) => ({ value, label: value }))} /></Form.Item></Col><Col xs={24} md={12}><Form.Item name="protocols" label="协议筛选"><Select mode="multiple" allowClear options={filterOptions.protocols.map((value) => ({ value, label: value.toUpperCase() }))} /></Form.Item></Col></Row>{["url-test", "fallback", "load-balance"].includes(policyType) && <Row gutter={12}><Col xs={24} md={12}><Form.Item name="testUrl" label="测试 URL"><Input /></Form.Item></Col><Col xs={12} md={6}><Form.Item name="interval" label="间隔（秒）"><Input type="number" min={60} /></Form.Item></Col><Col xs={12} md={6}><Form.Item name="tolerance" label="容差（毫秒）"><Input type="number" min={0} /></Form.Item></Col></Row>}</Card>}
        </>}
        <Space style={{ width: "100%", justifyContent: "space-between", marginBottom: 8 }}><Text strong>分流规则</Text><Button type="dashed" size="small" icon={<PlusOutlined />} onClick={() => setDraftFlows((current) => [...current, { type: "DOMAIN-SUFFIX", value: "", noResolve: false, enabled: true }])}>添加规则</Button></Space>
        <Table<FlowRule> size="small" rowKey={(_, index) => String(index)} pagination={false} scroll={{ x: 720, y: 280 }} locale={{ emptyText: "暂未添加分流规则（可选）" }} dataSource={draftFlows} columns={[
          { title: "规则类型", width: 190, render: (_, flow, index) => <Select value={flow.type} style={{ width: "100%" }} options={flowTypes.map((value) => ({ value, label: value }))} onChange={(type) => updateDraftFlow(index, {
            type,
            noResolve: ["IP-CIDR", "IP-CIDR6"].includes(type) ? flow.noResolve : false,
            dnsResolver: ["DOMAIN", "DOMAIN-SUFFIX"].includes(type) ? flow.dnsResolver : undefined,
          })} /> },
          { title: "匹配值", render: (_, flow, index) => <Input value={flow.value} maxLength={512} placeholder="例如 microsoft.com 或 1.1.1.0/24" onChange={(event) => updateDraftFlow(index, { value: event.target.value })} /> },
          { title: "DNS", width: 135, render: (_, flow, index) => {
            const supportsSystemDns = ["DOMAIN", "DOMAIN-SUFFIX"].includes(flow.type);
            const supportsNoResolve = ["IP-CIDR", "IP-CIDR6"].includes(flow.type);
            const value = flow.dnsResolver === "system" ? "system" : flow.noResolve ? "no-resolve" : "default";
            return <Select value={value} options={[
              { value: "default", label: "默认" },
              ...(supportsNoResolve ? [{ value: "no-resolve", label: "no-resolve" }] : []),
              ...(supportsSystemDns ? [{ value: "system", label: "系统" }] : []),
            ]} onChange={(next) => updateDraftFlow(index, { noResolve: next === "no-resolve", dnsResolver: next === "system" ? "system" : undefined })} />;
          } },
          { title: "操作", width: 72, fixed: "right", align: "right", render: (_, __, index) => <ActionMenu label="分流规则操作" items={[{ key: "delete", icon: <DeleteOutlined />, label: "删除", danger: true, onClick: () => setDraftFlows((current) => current.filter((_, itemIndex) => itemIndex !== index)) }]} /> },
        ]} />
        <Text type="secondary">分流规则为可选项。IP-CIDR、IP-CIDR6 可选择 <code>no-resolve</code>；域名规则可选择“系统”，将使用系统 DNS 并排除 Fake-IP。</Text>
      </Form>
    </Modal>
  </>;
}

function LegacySubscriptionsTool({ traditional, onCreateNodePool, onUpload }: {
  traditional: ReactNode;
  onCreateNodePool: () => void;
  onUpload: () => void;
}) {
  return (
    <Collapse
      className="legacy-subscriptions-tool"
      items={[{
        key: "traditional",
        label: "传统订阅工具（兼容旧用户）",
        children: <><Alert type="info" showIcon message="传统 YAML 与节点池订阅" description="仅用于旧客户端和旧用户；日常设备订阅请在规则管理中维护。" action={<Space wrap><Button icon={<DatabaseOutlined />} onClick={onCreateNodePool}>从节点池创建</Button><Button icon={<CloudUploadOutlined />} onClick={onUpload}>上传订阅</Button></Space>} style={{ marginBottom: 16 }} />{traditional}</>,
      }]}
    />
  );
}

function SubscriptionsView({
  items,
  users,
  isAdmin,
  loading,
  statsFor,
  onCopy,
  onRefresh,
  onEdit,
  onViewNodes,
  onManageRules,
}: {
  items: Subscription[];
  users: User[];
  isAdmin: boolean;
  loading: boolean;
  statsFor: (item: Subscription) => Stats | undefined;
  onCopy: (url: string) => void;
  onRefresh: () => void;
  onEdit: (item: Subscription, tab?: "basic" | "nodes" | "rules") => void;
  onViewNodes: () => void;
  onManageRules: () => void;
}) {
  const [assigning, setAssigning] = useState<Subscription | null>(null);
  const [assignedUsers, setAssignedUsers] = useState<string[]>([]);
  const [detail, setDetail] = useState<Subscription | null>(null);
  const [detailData, setDetailData] = useState<SubscriptionDetail | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [regionFilter, setRegionFilter] = useState("全部");
  const [nodeSearch, setNodeSearch] = useState("");
  const detailUrlFor = (item: Subscription) =>
    item.renderMode === "NODE_POOL"
      ? `${item.url.replace(/\/$/, "").replace(/\.yaml$/, "")}/config`
      : item.url;
  const downloadYaml = async (item: Subscription) => {
    try {
      const response = await fetch(detailUrlFor(item));
      if (!response.ok) throw new Error("订阅文件不可下载");
      const objectUrl = URL.createObjectURL(await response.blob());
      const anchor = document.createElement("a");
      anchor.href = objectUrl;
      anchor.download = `${item.name || "subscription"}.yaml`;
      document.body.appendChild(anchor);
      anchor.click();
      anchor.remove();
      URL.revokeObjectURL(objectUrl);
      message.success("YAML 已开始下载");
    } catch (error) {
      message.error((error as Error).message || "下载失败");
    }
  };
  const assign = async () => {
    if (!assigning) return;
    try {
      await request(`/subscriptions/${assigning.id}/assign`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ userIds: assignedUsers }),
      });
      message.success("分配已更新");
      setAssigning(null);
      onRefresh();
    } catch (error) {
      message.error((error as Error).message);
    }
  };
  const openDetail = async (item: Subscription) => {
    setDetail(item);
    setDetailData(null);
    setDetailLoading(true);
    setRegionFilter("全部");
    setNodeSearch("");
    try {
      const response = await fetch(detailUrlFor(item));
      if (!response.ok) throw new Error("订阅文件不可访问");
      const document = parse(await response.text()) as Record<string, unknown>;
      setDetailData({
        proxies: Array.isArray(document?.proxies)
          ? (document.proxies as ProxyNode[])
          : [],
        groups: Array.isArray(document?.["proxy-groups"])
          ? (document["proxy-groups"] as ProxyGroup[])
          : [],
        rules: Array.isArray(document?.rules) ? document.rules.map(String) : [],
      });
    } catch (error) {
      message.error((error as Error).message || "无法解析订阅详情");
    } finally {
      setDetailLoading(false);
    }
  };
  const regions = useMemo(
    () =>
      detailData
        ? [
            "全部",
            ...Array.from(new Set(detailData.proxies.map(detectRegion))).sort(
              (a, b) => a.localeCompare(b, "zh-CN"),
            ),
          ]
        : ["全部"],
    [detailData],
  );
  const filteredNodes = useMemo(
    () =>
      detailData?.proxies.filter(
        (node) =>
          (regionFilter === "全部" || detectRegion(node) === regionFilter) &&
          `${node.name || ""} ${node.server || ""} ${node.type || ""}`
            .toLocaleLowerCase()
            .includes(nodeSearch.trim().toLocaleLowerCase()),
      ) || [],
    [detailData, nodeSearch, regionFilter],
  );
  const proxyColumns: TableColumnsType<ProxyNode> = [
    {
      title: "名称",
      dataIndex: "name",
      render: (value) => value || "未命名节点",
    },
    {
      title: "地区",
      key: "region",
      render: (_, node) => (
        <Tag color={detectRegion(node) === "其他" ? "default" : "cyan"}>
          {detectRegion(node)}
        </Tag>
      ),
    },
    {
      title: "协议",
      dataIndex: "type",
      render: (value) => <Tag color="blue">{value || "—"}</Tag>,
    },
    ...(isAdmin
      ? [
          {
            title: "服务器",
            dataIndex: "server",
            render: (value: string | undefined) => value || "—",
          },
          {
            title: "端口",
            dataIndex: "port",
            render: (value: string | number | undefined) => value || "—",
          },
        ]
      : []),
  ];
  const rotateDeviceLink = (item: Subscription) => Modal.confirm({
    title: `轮换 ${item.name} 的设备链接？`,
    content: "旧链接会立即失效，需要在该设备中更新订阅地址。",
    okText: "确认轮换",
    okButtonProps: { danger: true },
    cancelText: "取消",
    onOk: async () => {
      await request(`/devices/${item.id}/rotate`, { method: "POST" });
      message.success("设备链接已轮换");
      onRefresh();
    },
  });
  const menuFor = (item: Subscription): MenuProps["items"] => item.client ? [
    {
      key: "nodes",
      icon: <DatabaseOutlined />,
      label: "查看可用节点",
      onClick: onViewNodes,
    },
    {
      key: "copy",
      icon: <CopyOutlined />,
      label: "复制设备链接",
      onClick: () => void copyDeviceCredential(item.url, item.name),
    },
    {
      key: "rotate",
      icon: <ReloadOutlined />,
      label: "轮换设备链接",
      onClick: () => rotateDeviceLink(item),
    },
  ] : [
    {
      key: "detail",
      icon: <EyeOutlined />,
      label: "查看详情",
      onClick: () => void openDetail(item),
    },
    ...(isAdmin
      ? [
          {
            key: "edit",
            icon: <EditOutlined />,
            label: "编辑 / 替换 YAML",
            onClick: () => onEdit(item),
          },
          {
            key: "assign",
            icon: <TeamOutlined />,
            label: "分配用户",
            onClick: () => {
              setAssignedUsers(item.users?.map((owner) => owner.id) || []);
              setAssigning(item);
            },
          },
          {
            key: "rule-sets",
            icon: <SettingOutlined />,
            label: "关联分流规则",
            onClick: () => onEdit(item, "rules"),
          },
          {
            key: "nodes",
            icon: <DatabaseOutlined />,
            label: "节点编排",
            onClick: () => onEdit(item, "nodes"),
          },
          {
            key: "download",
            icon: <DownloadOutlined />,
            label: "下载 YAML",
            onClick: () => void downloadYaml(item),
          },
          {
            key: "delete",
            icon: <DeleteOutlined />,
            label: "删除订阅",
            danger: true,
            onClick: () => {
              Modal.confirm({
                title: `删除订阅「${item.name}」？`,
                content:
                  "删除后该订阅地址将立即失效；如为上传 YAML 订阅，其资源池节点及相关订阅编排引用也会一并移除，且无法恢复。",
                okText: "确认删除",
                okButtonProps: { danger: true },
                onOk: async () => {
                  try {
                    await request(`/subscriptions/${item.id}`, {
                      method: "DELETE",
                    });
                    if (detail?.id === item.id) setDetail(null);
                    message.success("订阅已删除");
                    onRefresh();
                  } catch (error) {
                    message.error((error as Error).message);
                  }
                },
              });
            },
          },
        ]
      : []),
  ];
  return (
    <>
      <Card className="subscription-hero">
        <div>
          <Text className="section-eyebrow">RESOURCE CENTER</Text>
          <Title level={3}>集中分发每一条安全连接</Title>
          <Text type="secondary">
            {isAdmin ? "每份 YAML 都具备独立 URL、状态与归属信息。" : "普通订阅与设备配置均使用独立链接；设备链接会脱敏显示。"}
          </Text>
        </div>
        <Button icon={<SettingOutlined />} onClick={onManageRules}>管理规则</Button>
      </Card>
      <div className="subscription-grid">
        {loading
          ? Array.from({ length: 3 }).map((_, index) => (
              <Card key={index} loading />
            ))
          : items.map((item) => (
              <Card
                className="manage-subscription-card"
                key={item.id}
              >
                <div className="subscription-list-card">
                  <div className="resource-identity">
                    <div className="resource-icon">
                      <FileTextOutlined />
                    </div>
                    <div>
                      {item.client
                        ? <Button type="link" className="subscription-name-link" onClick={onViewNodes}>{item.name}</Button>
                        : <Text strong>{item.name}</Text>}
                      <div>
                        <Tag color="success">{item.status || "ACTIVE"}</Tag>
                        {item.client && <Tag color="blue">{deviceClientLabels[item.client]}</Tag>}
                      </div>
                    </div>
                  </div>
                  <div className="resource-metrics">
                    <span>
                      <b>{statsFor(item)?.proxies ?? "—"}</b> proxies
                    </span>
                    <span>
                      <b>{statsFor(item)?.proxyGroups ?? "—"}</b> groups
                    </span>
                    <span>
                      <b>{statsFor(item)?.rules ?? "—"}</b> rules
                    </span>
                  </div>
                  <div className="resource-url">
                    <LinkOutlined />
                    <Text ellipsis>{item.client ? maskedDeviceUrl(item.url) : item.url}</Text>
                    <Button type="text" size="small" icon={<CopyOutlined />} aria-label="复制订阅地址" onClick={() => item.client ? void copyDeviceCredential(item.url, item.name) : onCopy(item.url)} />
                  </div>
                  {isAdmin && (
                    <div className="resource-owner">
                      <Text type="secondary">分配用户</Text>
                      <div>
                        {item.users?.length ? (
                          <Avatar.Group size="small" max={{ count: 3 }}>
                            {item.users.map((owner) => (
                              <Avatar key={owner.id}>
                                {owner.username.slice(0, 1).toUpperCase()}
                              </Avatar>
                            ))}
                          </Avatar.Group>
                        ) : (
                          <Text type="secondary">未分配</Text>
                        )}
                      </div>
                    </div>
                  )}
                  <div className="resource-actions" onClick={(event) => event.stopPropagation()}>
                    <ActionMenu label={`订阅 ${item.name} 的操作`} items={menuFor(item)} />
                  </div>
                </div>
              </Card>
            ))}
        {!loading && !items.length && (
          <div className="full-empty">
            <Empty description="暂无订阅资源" />
          </div>
        )}
      </div>
      <Modal
        title={`分配订阅 · ${assigning?.name || ""}`}
        open={Boolean(assigning)}
        onCancel={() => setAssigning(null)}
        onOk={() => void assign()}
        okText="保存分配"
      >
        <Form layout="vertical">
          <Form.Item
            label="选择用户"
            extra="可同时选择多个普通用户；留空则取消全部分配。"
          >
            <Select
              mode="multiple"
              value={assignedUsers}
              onChange={setAssignedUsers}
              allowClear
              placeholder="选择一个或多个用户"
            >
              {users
                .filter(
                  (user) => user.role === "USER" && user.status === "ACTIVE",
                )
                .map((user) => (
                  <Select.Option key={user.id} value={user.id}>
                    {user.username}
                  </Select.Option>
                ))}
            </Select>
          </Form.Item>
        </Form>
      </Modal>
      <Drawer
        title={`订阅详情 · ${detail?.name || ""}`}
        open={Boolean(detail)}
        onClose={() => setDetail(null)}
        size="large"
        extra={
          detail && (
            <Button icon={<CopyOutlined />} onClick={() => onCopy(detailUrlFor(detail))}>
              复制地址
            </Button>
          )
        }
      >
        {detailLoading ? (
          <div className="detail-loading">
            <Spin tip="正在解析 YAML 文件…" />
          </div>
        ) : (
          detailData && (
            <>
              <Descriptions size="small" column={1} bordered>
                <Descriptions.Item label={detail?.renderMode === "NODE_POOL" ? "配置订阅地址" : "订阅地址"}>
                  <Text copyable={{ text: detail ? detailUrlFor(detail) : "" }}>{detail ? detailUrlFor(detail) : ""}</Text>
                </Descriptions.Item>
                <Descriptions.Item label="资源概览">
                  {detailData.proxies.length} 个节点 ·{" "}
                  {detailData.groups.length} 个分组 · {detailData.rules.length}{" "}
                  条规则
                </Descriptions.Item>
              </Descriptions>
              <Tabs
                className="subscription-detail-tabs"
                items={[
                  {
                    key: "proxies",
                    label: `节点 (${detailData.proxies.length})`,
                    children: (
                      <>
                        <div className="node-filter-bar">
                          <Input
                            value={nodeSearch}
                            onChange={(event) =>
                              setNodeSearch(event.target.value)
                            }
                            allowClear
                            placeholder="搜索节点名称、服务器或协议"
                          />
                          <Select
                            value={regionFilter}
                            onChange={setRegionFilter}
                            options={regions.map((region) => ({
                              label:
                                region === "全部"
                                  ? `全部地区 (${detailData.proxies.length})`
                                  : `${region} (${detailData.proxies.filter((node) => detectRegion(node) === region).length})`,
                              value: region,
                            }))}
                          />
                          <Text type="secondary">
                            显示 {filteredNodes.length} /{" "}
                            {detailData.proxies.length} 个节点
                          </Text>
                        </div>
                        <Table
                          size="small"
                          rowKey={(row, index) =>
                            `${row.name || "proxy"}-${index}`
                          }
                          pagination={{
                            defaultPageSize: 10,
                            pageSizeOptions: [10, 20, 50, 100],
                            showSizeChanger: true,
                            showTotal: (total) => `共 ${total} 个节点`,
                          }}
                          scroll={{ x: isAdmin ? 740 : 500 }}
                          columns={proxyColumns}
                          dataSource={filteredNodes}
                        />
                      </>
                    ),
                  },
                  {
                    key: "groups",
                    label: `分组 (${detailData.groups.length})`,
                    children: (
                      <Table
                        size="small"
                        rowKey={(row, index) =>
                          `${row.name || "group"}-${index}`
                        }
                        pagination={{ pageSize: 8, showSizeChanger: false }}
                        scroll={{ x: 640 }}
                        columns={[
                          {
                            title: "分组名称",
                            dataIndex: "name",
                            render: (value) => value || "未命名分组",
                          },
                          {
                            title: "类型",
                            dataIndex: "type",
                            render: (value) => (
                              <Tag color="purple">{value || "—"}</Tag>
                            ),
                          },
                          {
                            title: "包含节点 / 子分组",
                            dataIndex: "proxies",
                            render: (value?: string[]) =>
                              value?.length ? (
                                <Space size={[4, 4]} wrap>
                                  {value.map((name) => (
                                    <Tag key={name}>{name}</Tag>
                                  ))}
                                </Space>
                              ) : (
                                "—"
                              ),
                          },
                        ]}
                        dataSource={detailData.groups}
                      />
                    ),
                  },
                  {
                    key: "rules",
                    label: `规则 (${detailData.rules.length})`,
                    children: (
                      <Table
                        size="small"
                        rowKey={(_, index) => String(index)}
                        pagination={{ pageSize: 10, showSizeChanger: false }}
                        columns={[
                          {
                            title: "规则",
                            dataIndex: "rule",
                            render: (value) => <Text code>{value}</Text>,
                          },
                        ]}
                        dataSource={detailData.rules.map((rule) => ({ rule }))}
                      />
                    ),
                  },
                ]}
              />
            </>
          )
        )}
      </Drawer>
    </>
  );
}

function EditSubscription({
  open,
  item,
  users,
  onClose,
  onSaved,
  initialTab = "basic",
}: {
  open: boolean;
  item: Subscription | null;
  users: User[];
  onClose: () => void;
  onSaved: (item: Subscription) => void;
  initialTab?: "basic" | "nodes" | "rules";
}) {
  const [saving, setSaving] = useState(false);
  const [activeTab, setActiveTab] = useState<"basic" | "nodes" | "rules">("basic");
  const [form] = Form.useForm();
  const composerRef = useRef<DrawerSaveHandle>(null);
  const ruleConfigurationRef = useRef<DrawerSaveHandle>(null);
  useEffect(() => {
    if (open && item) {
      form.setFieldsValue({
        name: item.name,
        customSlug: item.customSlug || "",
        userIds: item.users?.map((user) => user.id) || [],
      });
      setActiveTab(initialTab);
    }
  }, [form, item, open, initialTab]);
  const save = async () => {
    if (!item) return;
    try {
      const fields = await form.validateFields();
      setSaving(true);
      const body = new FormData();
      body.append("name", fields.name);
      body.append("customSlug", fields.customSlug || "");
      const [updated, assignment] = await Promise.all([
        request<Subscription>("/subscriptions/" + item.id, { method: "PATCH", body }),
        request<Subscription>(`/subscriptions/${item.id}/assign`, {
          method: "PATCH", headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ userIds: fields.userIds || [] }),
        }),
      ]);
      message.success(
        "订阅信息已更新",
      );
      onSaved({ ...updated, users: assignment.users });
    } catch (error) {
      if (error instanceof Error) message.error(error.message);
    } finally {
      setSaving(false);
    }
  };
  const saveActiveTab = async () => {
    if (activeTab === "basic") return save();
    setSaving(true);
    try {
      if (activeTab === "nodes") await composerRef.current?.save();
      else await ruleConfigurationRef.current?.save();
    } finally {
      setSaving(false);
    }
  };
  const saveLabel = activeTab === "basic"
    ? "保存基本信息"
    : activeTab === "nodes"
      ? "保存节点编排"
      : "保存规则配置";
  return (
    <Drawer
      title={`编辑订阅 · ${item?.name || ""}`}
      open={open}
      onClose={onClose}
      size="large"
      footer={<div className="drawer-action-bar"><Button onClick={onClose}>取消</Button><Button type="primary" loading={saving} onClick={() => void saveActiveTab()}>{saveLabel}</Button></div>}
    >
      <Tabs activeKey={activeTab} onChange={(key) => setActiveTab(key as typeof activeTab)} items={[
        { key: "basic", label: "基本信息", children: <Form form={form} layout="vertical" requiredMark={false}>
        <Row gutter={12}>
          <Col span={12}>
            <Form.Item
              name="name"
              label="订阅名称"
              rules={[{ required: true, message: "请输入订阅名称" }]}
            >
              <Input />
            </Form.Item>
          </Col>
          <Col span={12}>
            <Form.Item
              name="customSlug"
              label="自定义订阅地址"
              extra="设置后地址为 /sub/地址，不带 .yaml 后缀；留空使用安全 Token 地址。"
            >
              <Input prefix="/sub/" placeholder="例如 tata" />
            </Form.Item>
          </Col>
        </Row>
        <Form.Item name="userIds" label="分配用户" extra="可同时分配给多个普通用户；留空则取消全部分配。">
          <Select mode="multiple" allowClear placeholder="选择一个或多个用户" options={users.filter((user) => user.role === "USER" && user.status === "ACTIVE").map((user) => ({ value: user.id, label: user.username }))} />
        </Form.Item>
        <Text type="secondary">YAML 不支持在此直接替换。如需使用其他 YAML 的节点，请在“节点编排”中通过“导入 YAML”关联来源。</Text>
        </Form> },
        { key: "nodes", label: "节点编排", children: item ? <SubscriptionComposer ref={composerRef} embedded open={open} subscription={item} onClose={() => undefined} onSaved={() => onSaved(item)} /> : null },
        { key: "rules", label: "规则配置", children: item ? <SubscriptionRuleConfiguration ref={ruleConfigurationRef} open={open} subscription={item} onSaved={() => onSaved(item)} /> : null },
      ]} />
    </Drawer>
  );
}

function UploadSubscription({
  open,
  users,
  onClose,
  onSaved,
}: {
  open: boolean;
  users: User[];
  onClose: () => void;
  onSaved: (item: Subscription) => void;
}) {
  const [file, setFile] = useState<File | null>(null);
  const [preview, setPreview] = useState<Stats | null>(null);
  const [saving, setSaving] = useState(false);
  const [form] = Form.useForm();
  const parseFile = async (nextFile: File) => {
    if (!/\.ya?ml$/i.test(nextFile.name)) {
      message.error("仅支持 YAML 文件");
      return false;
    }
    try {
      const doc = parse(await nextFile.text()) as Record<string, unknown>;
      const stats = {
        proxies: Array.isArray(doc?.proxies) ? doc.proxies.length : 0,
        proxyGroups: Array.isArray(doc?.["proxy-groups"])
          ? doc["proxy-groups"].length
          : 0,
        rules: Array.isArray(doc?.rules) ? doc.rules.length : 0,
      };
      setFile(nextFile);
      setPreview(stats);
      if (!form.getFieldValue("name"))
        form.setFieldValue("name", nextFile.name.replace(/\.ya?ml$/i, ""));
    } catch {
      message.error("无法解析 YAML 文件");
    }
    return false;
  };
  const props: UploadProps = {
    maxCount: 1,
    accept: ".yaml,.yml",
    beforeUpload: parseFile,
    fileList: file
      ? [{ uid: "yaml", name: file.name, status: "done" } as UploadFile]
      : [],
    onRemove: () => {
      setFile(null);
      setPreview(null);
    },
    showUploadList: true,
  };
  const save = async () => {
    try {
      const fields = await form.validateFields();
      if (!file) return message.warning("请先选择 YAML 文件");
      setSaving(true);
      const body = new FormData();
      body.append("file", file);
      Object.entries(fields).forEach(([key, value]) => {
        if (value) body.append(key, String(value));
      });
      const item = await request<Subscription>("/subscriptions", {
        method: "POST",
        body,
      });
      message.success("订阅已上传并生成地址");
      form.resetFields();
      setFile(null);
      setPreview(null);
      onSaved({ ...item, stats: item.stats || preview || undefined });
    } catch (error) {
      if (error instanceof Error) message.error(error.message);
    } finally {
      setSaving(false);
    }
  };
  return (
    <Modal
      title="上传 YAML 订阅"
      open={open}
      onCancel={onClose}
      onOk={() => void save()}
      okText="确认保存"
      confirmLoading={saving}
      width={720}
      destroyOnHidden
      forceRender
    >
      <div className="upload-steps">
        <span className={file ? "done" : "current"}>1. 选择 YAML</span>
        <span className={preview ? "current" : ""}>2. 预览解析</span>
        <span>3. 保存分发</span>
      </div>
      <Form form={form} layout="vertical" requiredMark={false}>
        <Form.Item label="订阅文件" required>
          <Dragger {...props} className="yaml-dragger">
            <p className="ant-upload-drag-icon">
              <CloudUploadOutlined />
            </p>
            <p className="ant-upload-text">拖入 YAML 文件，或点击选择</p>
            <p className="ant-upload-hint">
              支持 Clash、Clash Meta、Stash 与 Shadowrocket 兼容格式
            </p>
          </Dragger>
        </Form.Item>
        {preview && (
          <Card size="small" className="yaml-preview">
            <Space direction="vertical" size={12} style={{ width: "100%" }}>
              <Text strong>解析预览</Text>
              <Descriptions size="small" column={3}>
                <Descriptions.Item label="名称">
                  {form.getFieldValue("name") || file?.name}
                </Descriptions.Item>
                <Descriptions.Item label="节点">
                  {preview.proxies}
                </Descriptions.Item>
                <Descriptions.Item label="策略组">
                  {preview.proxyGroups}
                </Descriptions.Item>
                <Descriptions.Item label="规则" span={3}>
                  {preview.rules}
                </Descriptions.Item>
              </Descriptions>
              <Progress percent={100} size="small" status="success" />
            </Space>
          </Card>
        )}
        <Row gutter={12}>
          <Col span={12}>
            <Form.Item name="name" label="订阅名称">
              <Input placeholder="例如：香港线路" />
            </Form.Item>
          </Col>
          <Col span={12}>
            <Form.Item name="userId" label="初始分配（可选）">
              <Select allowClear placeholder="暂不分配">
                {users
                  .filter(
                    (user) => user.role === "USER" && user.status === "ACTIVE",
                  )
                  .map((user) => (
                    <Select.Option key={user.id} value={user.id}>
                      {user.username}
                    </Select.Option>
                  ))}
              </Select>
            </Form.Item>
          </Col>
        </Row>
        <Form.Item
          name="customSlug"
          label="自定义订阅地址（可选）"
          extra="设置后地址不带 .yaml 后缀"
        >
          <Input prefix="/sub/" placeholder="例如 hk-premium" />
        </Form.Item>
      </Form>
    </Modal>
  );
}

function CreateNodePoolSubscription({
  open,
  onClose,
  onSaved,
}: {
  open: boolean;
  onClose: () => void;
  onSaved: () => void;
}) {
  const [form] = Form.useForm();
  const [saving, setSaving] = useState(false);
  const save = async () => {
    try {
      const values = await form.validateFields();
      setSaving(true);
      await request("/subscriptions/node-pool", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(values),
      });
      message.success("节点池订阅已创建，请继续添加机场或手动节点");
      form.resetFields();
      onSaved();
    } catch (error) {
      if (error instanceof Error) message.error(error.message);
    } finally {
      setSaving(false);
    }
  };
  return (
    <Modal
      title="从节点池创建订阅"
      open={open}
      onCancel={onClose}
      onOk={() => void save()}
      okText="创建并开始编排"
      confirmLoading={saving}
    >
      <Form
        form={form}
        layout="vertical"
      >
        <Form.Item
          name="name"
          label="订阅名称"
          rules={[{ required: true, message: "请输入订阅名称" }]}
        >
          <Input placeholder="例如：AI 专用线路" />
        </Form.Item>
        <Form.Item
          name="customSlug"
          label="自定义订阅地址（可选）"
          extra="设置后地址为 /sub/地址，不带 .yaml 后缀。"
        >
          <Input prefix="/sub/" placeholder="例如 ai-premium" />
        </Form.Item>
        <Text type="secondary">
          创建后订阅地址立即生成；添加资源引用后，该地址会返回通用订阅内容，
          可直接导入支持 SS、VMess、VLESS、Trojan 的常见客户端。
        </Text>
      </Form>
    </Modal>
  );
}

function UserRoleField({ lastAdmin = false }: { lastAdmin?: boolean }) {
  return <Form.Item name="role" label="用户角色" rules={[{required:true}]}
    extra={lastAdmin ? "这是最后一位可用管理员。请先设置另一位管理员，再更改角色。" :
      "普通用户只能编辑自己的规则和策略组，可查看和引用公共配置。管理员还可维护公共规则、公共策略组、用户、机场及节点资源池。"}>
    <Radio.Group optionType="button" buttonStyle="solid" options={[
      { label: "普通用户", value: "USER", disabled: lastAdmin },
      { label: "管理员", value: "ADMIN" },
    ]}/>
  </Form.Item>;
}

function CreateUser({
  open,
  onClose,
  onSaved,
}: {
  open: boolean;
  onClose: () => void;
  onSaved: () => void;
}) {
  const [form] = Form.useForm();
  const [saving, setSaving] = useState(false);
  const save = async () => {
    try {
      const values = await form.validateFields();
      setSaving(true);
      await request("/users", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(values),
      });
      message.success(values.role === "ADMIN" ? "管理员已创建" : "普通用户已创建");
      form.resetFields();
      onSaved();
    } catch (error) {
      if (error instanceof Error) message.error(error.message);
    } finally {
      setSaving(false);
    }
  };
  return (
    <Modal
      title="创建用户"
      open={open}
      onCancel={onClose}
      onOk={() => void save()}
      okText="创建用户"
      confirmLoading={saving}
      forceRender
    >
      <Form form={form} layout="vertical" initialValues={{role:"USER"}}>
        <Form.Item
          name="username"
          label="用户名"
          rules={[{ required: true, message: "请输入用户名" }]}
        >
          <Input prefix={<UserOutlined />} />
        </Form.Item>
        <Form.Item
          name="password"
          label="初始密码"
          rules={[{ required: true, min: 6, message: "密码至少 6 位" }]}
        >
          <Input.Password />
        </Form.Item>
        <UserRoleField />
      </Form>
    </Modal>
  );
}
function EditUser({
  open,
  user,
  lastAdmin,
  onClose,
  onSaved,
}: {
  open: boolean;
  user: User | null;
  lastAdmin: boolean;
  onClose: () => void;
  onSaved: (updated:User) => void;
}) {
  const [form] = Form.useForm();
  const [saving, setSaving] = useState(false);
  useEffect(() => {
    form.setFieldsValue({ password: "", role: user?.role });
  }, [user]);
  const save = async () => {
    if (!user) return;
    try {
      const { password, role } = await form.validateFields();
      if (!password && role === user.role) return onClose();
      setSaving(true);
      const updated = await request<User>(`/users/${user.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ...(password ? { password } : {}), ...(role !== user.role ? { role } : {}) }),
      });
      message.success("用户设置已更新");
      onSaved(updated);
    } catch (error) {
      if (error instanceof Error) message.error(error.message);
    } finally {
      setSaving(false);
    }
  };
  return (
    <Drawer
      title="编辑用户"
      open={open}
      onClose={onClose}
      size="default"
      forceRender
      footer={<div className="drawer-action-bar"><Button onClick={onClose}>取消</Button><Button type="primary" loading={saving} onClick={() => void save()}>保存</Button></div>}
    >
      <Result
        icon={
          <Avatar
            size={68}
            style={{ background: "#dbeafe", color: "#1d4ed8", fontSize: 28 }}
          >
            {user?.username.slice(0, 1).toUpperCase()}
          </Avatar>
        }
        title={user?.username}
        subTitle={`${user?.role === "ADMIN" ? "管理员" : "普通用户"} · ${user?.status === "ACTIVE" ? "正常" : "已禁用"}`}
      />
      <Descriptions column={1} size="small" bordered>
        <Descriptions.Item label="创建时间">
          {formatDate(user?.createdAt)}
        </Descriptions.Item>
        <Descriptions.Item label="最后登录">
          {formatDate(user?.lastLoginAt)}
        </Descriptions.Item>
      </Descriptions>
      <Divider />
      <Form form={form} layout="vertical">
        <UserRoleField lastAdmin={lastAdmin} />
        <Form.Item
          name="password"
          label="重置密码"
          rules={[{ min: 6, message: "密码至少 6 位" }]}
          extra="留空则不修改密码"
        >
          <Input.Password placeholder="输入新密码" />
        </Form.Item>
      </Form>
    </Drawer>
  );
}

const SubscriptionRuleConfiguration = forwardRef<DrawerSaveHandle, { open: boolean; subscription: Subscription; onSaved: () => void }>(function SubscriptionRuleConfiguration({ open, subscription, onSaved }, ref) {
  const [payload, setPayload] = useState<RuleConfigurationPayload | null>(null);
  const [planId, setPlanId] = useState<string>();
  const [policyGroupIds, setPolicyGroupIds] = useState<string[]>([]);
  const [pickerOpen, setPickerOpen] = useState(false);
  const [groupQuery, setGroupQuery] = useState("");
  const [saving, setSaving] = useState(false);
  useEffect(() => {
    if (!open) return;
    void (async () => {
      try {
        const result = await request<RuleConfigurationPayload>(`/subscriptions/${subscription.id}/rule-configuration`);
        setPayload(result); setPlanId(result.selection.planId); setPolicyGroupIds(result.selection.policyGroupIds);
      } catch (error) { message.error((error as Error).message); }
    })();
  }, [open, subscription.id]);
  const selectedGroups = payload?.policyGroups.filter((group) => policyGroupIds.includes(group.id)) || [];
  const selectableGroups = payload?.policyGroups.filter((group) =>
    `${group.name} ${group.ruleSet.name} ${policyLabel(group.type)}`.toLocaleLowerCase().includes(groupQuery.trim().toLocaleLowerCase()),
  ) || [];
  const save = async () => {
    setSaving(true);
    try {
      const result = await request<RuleConfigurationPayload>(`/subscriptions/${subscription.id}/rule-configuration`, {
        method: "PATCH", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ planId, policyGroupIds }),
      });
      setPayload(result); setPlanId(result.selection.planId); setPolicyGroupIds(result.selection.policyGroupIds);
      message.success(planId || policyGroupIds.length ? "规则配置已保存" : "已恢复原 YAML 规则"); onSaved();
    } catch (error) { message.error((error as Error).message); } finally { setSaving(false); }
  };
  useImperativeHandle(ref, () => ({ save }));
  const move = (index: number, direction: -1 | 1) => {
    const next = [...policyGroupIds]; const target = index + direction;
    if (target < 0 || target >= next.length) return;
    [next[index], next[target]] = [next[target], next[index]]; setPolicyGroupIds(next);
  };
  if (!payload) return <Spin tip="正在加载规则配置…" />;
  return <Space direction="vertical" size={18} style={{ width: "100%" }}>
    <Alert type="info" showIcon message="规则配置说明" description="先选择一个完整规则方案，再按需追加策略分组。追加分组优先匹配；清空所有选择并保存即可恢复上传 YAML 原有规则。" />
    {payload.conflicts.length > 0 && <Alert type="warning" showIcon message="规则冲突已按优先级处理" description={payload.conflicts.filter((item) => item.reason === "OVERRIDDEN").slice(0, 3).map((item) => `「${item.winnerGroupName}」覆盖「${item.overriddenGroupName}」`).join("；") || "存在重复规则，已自动去重。"} />}
    <div>
      <Text strong>规则方案</Text>
      <div className="rule-plan-grid">
        <button type="button" className={`rule-plan-card ${!planId ? "selected" : ""}`} onClick={() => setPlanId(undefined)}>
          <span className="rule-plan-check">{!planId ? "✓" : ""}</span><b>不使用规则方案</b><span>仅使用追加策略组；若也未追加则恢复原 YAML。</span>
        </button>
        {payload.plans.map((plan) => <button key={plan.id} type="button" className={`rule-plan-card ${planId === plan.id ? "selected" : ""}`} onClick={() => setPlanId(plan.id)}>
          <span className="rule-plan-check">{planId === plan.id ? "✓" : ""}</span><b>{plan.name}</b><span>{plan.description || "完整分流规则方案"}</span><small>{plan.groupCount || 0} 个策略组 · {plan.flowCount || 0} 条规则流</small>
        </button>)}
      </div>
    </div>
    <div>
      <Space style={{ width: "100%", justifyContent: "space-between" }}><Text strong>追加策略组</Text><Button icon={<PlusOutlined />} onClick={() => setPickerOpen(true)}>添加策略组</Button></Space>
      {selectedGroups.length ? <List className="appended-policy-groups" size="small" bordered dataSource={selectedGroups} renderItem={(group, index) => <List.Item actions={[
        <Button key="up" type="link" disabled={index === 0} onClick={() => move(index, -1)}>上移</Button>,
        <Button key="down" type="link" disabled={index === selectedGroups.length - 1} onClick={() => move(index, 1)}>下移</Button>,
        <Button key="remove" type="link" danger onClick={() => setPolicyGroupIds((ids) => ids.filter((id) => id !== group.id))}>移除</Button>,
      ]}><List.Item.Meta title={<Space><Text strong>{group.name}</Text><Tag>{policyLabel(group.type)}</Tag></Space>} description={`${group.ruleSet.name} · ${group.flowCount} 条规则流`} /></List.Item>} /> : <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="暂未追加策略分组" />}
    </div>
    <Modal title="添加策略组" open={pickerOpen} onCancel={() => setPickerOpen(false)} onOk={() => setPickerOpen(false)} okText="完成" width={720} afterClose={() => setGroupQuery("")}>
      <Input.Search value={groupQuery} onChange={(event) => setGroupQuery(event.target.value)} placeholder="搜索策略组、来源或策略类型" allowClear style={{ marginBottom: 12 }} />
      <List className="policy-group-picker" bordered dataSource={selectableGroups} locale={{ emptyText: "没有匹配的策略组" }} renderItem={(group) => {
        const checked = policyGroupIds.includes(group.id);
        return <List.Item onClick={() => setPolicyGroupIds((ids) => checked ? ids.filter((id) => id !== group.id) : [...ids, group.id])}>
          <Checkbox checked={checked} onClick={(event) => event.stopPropagation()} onChange={() => setPolicyGroupIds((ids) => checked ? ids.filter((id) => id !== group.id) : [...ids, group.id])} />
          <List.Item.Meta title={<Space><Text strong>{group.name}</Text><Tag>{policyLabel(group.type)}</Tag></Space>} description={`${group.ruleSet.name} · ${group.flowCount} 条规则流${group.regions?.length ? ` · ${group.regions.join(" / ")}` : ""}`} />
        </List.Item>;
      }} />
      <Text type="secondary" style={{ display: "block", marginTop: 12 }}>可多选；添加后可在上方列表调整优先级。排在前面的策略组优先匹配。</Text>
    </Modal>
  </Space>;
});

function SubscriptionRuleBinding({ open, subscription, onClose, onSaved }: { open: boolean; subscription: Subscription | null; onClose: () => void; onSaved: () => void }) {
  const [payload, setPayload] = useState<{ configUrl: string; assigned: { ruleSetId: string; enabled: boolean }[]; available: RuleSet[]; preview: string; usesCustomRules: boolean } | null>(null);
  const [selected, setSelected] = useState<string[]>([]);
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  useEffect(() => {
    if (!open || !subscription) return;
    const load = async () => {
      setLoading(true);
      try {
        const result = await request<{ configUrl: string; assigned: { ruleSetId: string; enabled: boolean }[]; available: RuleSet[]; preview: string; usesCustomRules: boolean }>(`/subscriptions/${subscription.id}/rule-sets`);
        setPayload(result);
        setSelected(result.assigned.filter((item) => item.enabled).map((item) => item.ruleSetId));
      } catch (error) {
        message.error((error as Error).message);
        onClose();
      } finally { setLoading(false); }
    };
    void load();
  }, [open, subscription?.id]);
  const save = async () => {
    if (!subscription) return;
    setSaving(true);
    try {
      const result = await request<typeof payload>(`/subscriptions/${subscription.id}/rule-sets`, {
        method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ ruleSetIds: selected }),
      });
      setPayload(result);
      message.success(selected.length ? "分流规则已关联并覆盖原规则" : "已取消规则关联，恢复原 YAML 规则");
      onSaved();
    } catch (error) { message.error((error as Error).message); } finally { setSaving(false); }
  };
  const copy = async () => {
    if (!payload?.configUrl) return;
    try { await navigator.clipboard.writeText(payload.configUrl); message.success("新的配置订阅地址已复制"); }
    catch { message.error("复制失败，请手动复制"); }
  };
  const isUploadedYaml = subscription?.renderMode !== "NODE_POOL";
  return <Drawer title={`关联分流规则 · ${subscription?.name || ""}`} open={open} onClose={onClose} size="large" extra={<Button icon={<CopyOutlined />} onClick={() => void copy()}>复制订阅地址</Button>} footer={<div className="drawer-action-bar"><Button onClick={onClose}>取消</Button><Button type="primary" loading={saving} onClick={() => void save()}>保存关联</Button></div>}>
    {loading || !payload ? <Spin tip="正在加载规则…" /> : <>
      <Card size="small" className="yaml-preview">
        <Text strong>{isUploadedYaml ? "原订阅地址" : "朋友使用的配置订阅地址"}</Text><br />
        <Text type="secondary">{isUploadedYaml ? "关联规则后，此地址会以当前节点和所选规则生成新的 Clash YAML；清空选择并保存后，会继续返回上传 YAML 原有的分组和规则。" : "该地址会把本订阅当前节点与下方规则集实时合成为 Clash YAML；机场同步和规则修改会自动生效。"}</Text><br />
        <Text copyable={{ text: payload.configUrl }}>{payload.configUrl}</Text>
      </Card>
      {payload.usesCustomRules && <><Divider /><Text type="warning">当前订阅已在“节点编排”中设置专属规则与分组；此处关联会保留，但不会参与生成。恢复关联规则后才会重新生效。</Text></>}
      <Divider />
      <Form layout="vertical"><Form.Item label="选择分流规则" extra={isUploadedYaml ? "可选择多个规则覆盖上传 YAML 的原有规则；清空选择并保存即可恢复原 YAML。" : "可选择多个规则，按当前选择顺序依次写入生成配置。"}>
        <Select mode="multiple" value={selected} onChange={setSelected} optionFilterProp="label" placeholder="选择要应用的规则集" options={payload.available.filter((item) => item.enabled).map((item) => ({ value: item.id, label: `${item.name}（${item.groupCount || 0} 个策略分组，${item.flowCount || 0} 条分流规则）` }))} />
      </Form.Item></Form>
      <Table<RuleSet> size="small" rowKey="id" pagination={false} dataSource={payload.available.filter((item) => selected.includes(item.id))} columns={[
        { title: "已关联规则", dataIndex: "name" },
        { title: "策略分组", dataIndex: "groupCount", render: (value) => `${value || 0} 个` },
        { title: "分流规则", dataIndex: "flowCount", render: (value) => `${value || 0} 条` },
      ]} />
      <Divider />
      <Title level={5}>生成预览</Title>
      <Input.TextArea value={payload.preview} rows={12} readOnly />
    </>}
  </Drawer>;
}
type GeneratedConfigGroup = {
  id: string;
  name: string;
  type: "select" | "url-test" | "fallback" | "load-balance";
  nodeIds?: string[];
  regions?: string[];
  protocols?: string[];
  url?: string;
  interval?: number;
  tolerance?: number;
  enabled?: boolean;
};
type GeneratedConfigRule = {
  id: string;
  type: string;
  value: string;
  groupId?: string;
  noResolve?: boolean;
  enabled?: boolean;
};
type GeneratedConfig = {
  name?: string;
  groups?: GeneratedConfigGroup[];
  rules?: GeneratedConfigRule[];
  finalGroupId?: string;
};
type ConfigurationPayload = {
  config: GeneratedConfig;
  configUrl: string;
  nodes: PoolNode[];
  preview: string;
  usesCustomRules: boolean;
};
const newConfigId = (prefix: string) =>
  `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;

function ConfigurationEditor({
  open,
  subscription,
  onClose,
  onSaved,
}: {
  open: boolean;
  subscription: Subscription | null;
  onClose: () => void;
  onSaved: () => void;
}) {
  const [payload, setPayload] = useState<ConfigurationPayload | null>(null);
  const [config, setConfig] = useState<GeneratedConfig>({});
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [groupOpen, setGroupOpen] = useState(false);
  const [ruleOpen, setRuleOpen] = useState(false);
  const [groupIndex, setGroupIndex] = useState<number | undefined>();
  const [ruleIndex, setRuleIndex] = useState<number | undefined>();
  const [groupForm] = Form.useForm();
  const [ruleForm] = Form.useForm();
  const load = async () => {
    if (!subscription) return;
    setLoading(true);
    try {
      const result = await request<ConfigurationPayload>(
        `/subscriptions/${subscription.id}/configuration`,
      );
      setPayload(result);
      setConfig(result.config);
    } catch (error) {
      message.error((error as Error).message);
      onClose();
    } finally {
      setLoading(false);
    }
  };
  useEffect(() => {
    if (open) void load();
  }, [open, subscription?.id]);

  const groups = config.groups || [];
  const rules = config.rules || [];
  const regions = useMemo(
    () =>
      [...new Set((payload?.nodes || []).map((node) => node.region || "其他"))].sort(
        (a, b) => a.localeCompare(b, "zh-CN"),
      ),
    [payload],
  );
  const protocols = useMemo(
    () => [...new Set((payload?.nodes || []).map((node) => node.protocol))].sort(),
    [payload],
  );
  const updateConfig = (next: Partial<GeneratedConfig>) =>
    setConfig((current) => ({ ...current, ...next }));
  const openGroup = (index?: number) => {
    setGroupIndex(index);
    const group = index === undefined ? undefined : groups[index];
    groupForm.setFieldsValue(
      group || {
        name: "",
        type: "select",
        nodeIds: [],
        regions: [],
        protocols: [],
        url: "https://www.gstatic.com/generate_204",
        interval: 300,
        tolerance: 50,
        enabled: true,
      },
    );
    setGroupOpen(true);
  };
  const saveGroup = async () => {
    try {
      const values = await groupForm.validateFields();
      const next: GeneratedConfigGroup = {
        ...values,
        interval: values.interval ? Number(values.interval) : undefined,
        tolerance: values.tolerance ? Number(values.tolerance) : undefined,
        id: groupIndex === undefined ? newConfigId("group") : groups[groupIndex].id,
      };
      const nextGroups = [...groups];
      if (groupIndex === undefined) nextGroups.push(next);
      else nextGroups[groupIndex] = next;
      updateConfig({
        groups: nextGroups,
        finalGroupId: config.finalGroupId || nextGroups[0]?.id,
      });
      setGroupOpen(false);
    } catch (error) {
      if (error instanceof Error) message.error(error.message);
    }
  };
  const removeGroup = (group: GeneratedConfigGroup) => {
    if (groups.length === 1) return message.warning("至少保留一个策略分组");
    Modal.confirm({
      title: `删除分组「${group.name}」？`,
      content: "引用该分组的规则会在生成时自动回退到最终策略。",
      okButtonProps: { danger: true },
      onOk: () => {
        const nextGroups = groups.filter((item) => item.id !== group.id);
        updateConfig({
          groups: nextGroups,
          finalGroupId:
            config.finalGroupId === group.id
              ? nextGroups[0]?.id
              : config.finalGroupId,
        });
      },
    });
  };
  const openRule = (index?: number) => {
    setRuleIndex(index);
    ruleForm.setFieldsValue(
      index === undefined
        ? { type: "DOMAIN-SUFFIX", value: "", groupId: groups[0]?.id, noResolve: false, enabled: true }
        : rules[index],
    );
    setRuleOpen(true);
  };
  const saveRule = async () => {
    try {
      const values = await ruleForm.validateFields();
      const next: GeneratedConfigRule = {
        ...values,
        id: ruleIndex === undefined ? newConfigId("rule") : rules[ruleIndex].id,
      };
      const nextRules = [...rules];
      if (ruleIndex === undefined) nextRules.push(next);
      else nextRules[ruleIndex] = next;
      updateConfig({ rules: nextRules });
      setRuleOpen(false);
    } catch (error) {
      if (error instanceof Error) message.error(error.message);
    }
  };
  const save = async () => {
    if (!subscription) return;
    setSaving(true);
    try {
      const result = await request<ConfigurationPayload>(
        `/subscriptions/${subscription.id}/configuration`,
        {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ config }),
        },
      );
      setPayload(result);
      setConfig(result.config);
      message.success("配置已保存并生成");
      onSaved();
    } catch (error) {
      message.error((error as Error).message);
    } finally {
      setSaving(false);
    }
  };
  const copyConfigUrl = async () => {
    if (!payload?.configUrl) return;
    try {
      await navigator.clipboard.writeText(payload.configUrl);
      message.success("配置地址已复制");
    } catch {
      message.error("复制失败，请手动复制");
    }
  };
  const restoreAssociatedRules = async () => {
    if (!subscription) return;
    setSaving(true);
    try {
      const result = await request<ConfigurationPayload>(`/subscriptions/${subscription.id}/configuration`, { method: "DELETE" });
      setPayload(result);
      setConfig(result.config);
      message.success("已恢复使用关联分流规则");
      onSaved();
    } catch (error) {
      message.error((error as Error).message);
    } finally {
      setSaving(false);
    }
  };
  return (
    <>
      <Drawer
        title={`配置编辑 · ${subscription?.name || ""}`}
        open={open}
        onClose={onClose}
        size="large"
        extra={
          <Space>
            <Button icon={<CopyOutlined />} onClick={() => void copyConfigUrl()}>
              复制配置地址
            </Button>
            {payload?.usesCustomRules && <Button danger loading={saving} onClick={() => void restoreAssociatedRules()}>
              恢复关联规则
            </Button>}
          </Space>
        }
        footer={<div className="drawer-action-bar"><Button onClick={onClose}>取消</Button><Button type="primary" loading={saving} onClick={() => void save()}>保存并生成</Button></div>}
      >
        {loading || !payload ? (
          <Spin tip="正在加载配置…" />
        ) : (
          <>
            <Card size="small" className="yaml-preview">
              <Form layout="vertical">
                <Form.Item label="配置名称" extra="用于生成的 Clash 配置标识。">
                  <Input
                    value={config.name || ""}
                    maxLength={80}
                    onChange={(event) => updateConfig({ name: event.target.value })}
                  />
                </Form.Item>
                <Form.Item label="最终策略" extra="未匹配自定义规则的流量会进入此分组。">
                  <Select
                    value={config.finalGroupId}
                    onChange={(value) => updateConfig({ finalGroupId: value })}
                    options={groups.map((group) => ({ value: group.id, label: group.name }))}
                  />
                </Form.Item>
              </Form>
              <Text type="secondary">
                保存后将启用本订阅的专属规则与分组，原有关联规则不会叠加生效；恢复关联规则后可回退。
              </Text>
              <br />
              <Text copyable={{ text: payload.configUrl }}>{payload.configUrl}</Text>
            </Card>
            <Divider />
            <Space style={{ width: "100%", justifyContent: "space-between" }}>
              <Title level={5} style={{ margin: 0 }}>策略分组</Title>
              <Button type="primary" size="small" icon={<PlusOutlined />} onClick={() => openGroup()}>
                添加分组
              </Button>
            </Space>
            <Table<GeneratedConfigGroup>
              size="small"
              rowKey="id"
              pagination={false}
              dataSource={groups}
              columns={[
                { title: "名称", dataIndex: "name" },
                { title: "类型", dataIndex: "type", render: (value) => <Tag color="blue">{value}</Tag> },
                {
                  title: "节点条件",
                  render: (_, group) =>
                    group.nodeIds?.length || group.regions?.length || group.protocols?.length
                      ? `${group.nodeIds?.length || 0} 节点 · ${group.regions?.join("/") || "全部地区"} · ${group.protocols?.join("/") || "全部协议"}`
                      : "全部已编排节点",
                },
                {
                  title: "操作",
                  width: 72,
                  fixed: "right",
                  align: "right",
                  render: (_, group, index) => <ActionMenu label="专属策略分组操作" items={[
                    { key: "edit", icon: <EditOutlined />, label: "编辑", onClick: () => openGroup(index) },
                    { key: "delete", icon: <DeleteOutlined />, label: "删除", danger: true, onClick: () => removeGroup(group) },
                  ]} />,
                },
              ]}
              scroll={{ x: 760 }}
            />
            <Divider />
            <Space style={{ width: "100%", justifyContent: "space-between" }}>
              <Title level={5} style={{ margin: 0 }}>自定义规则</Title>
              <Button type="primary" size="small" icon={<PlusOutlined />} onClick={() => openRule()}>
                添加规则
              </Button>
            </Space>
            <Table<GeneratedConfigRule>
              size="small"
              rowKey="id"
              pagination={{ pageSize: 6, showSizeChanger: false }}
              dataSource={rules}
              columns={[
                { title: "类型", dataIndex: "type", render: (value) => <Tag>{value}</Tag> },
                { title: "匹配值", dataIndex: "value" },
                { title: "策略", render: (_, rule) => groups.find((group) => group.id === rule.groupId)?.name || "最终策略" },
                { title: "DNS", render: (_, rule) => rule.noResolve ? "no-resolve" : "默认" },
                {
                  title: "操作",
                  width: 72,
                  fixed: "right",
                  align: "right",
                  render: (_, rule, index) => <ActionMenu label="专属规则操作" items={[
                    { key: "edit", icon: <EditOutlined />, label: "编辑", onClick: () => openRule(index) },
                    { key: "delete", icon: <DeleteOutlined />, label: "删除", danger: true, onClick: () => updateConfig({ rules: rules.filter((item) => item.id !== rule.id) }) },
                  ]} />,
                },
              ]}
              scroll={{ x: 720 }}
            />
            <Divider />
            <Title level={5}>配置预览</Title>
            <Input.TextArea value={payload.preview} rows={12} readOnly />
          </>
        )}
      </Drawer>
      <Modal
        title={groupIndex === undefined ? "添加策略分组" : "编辑策略分组"}
        open={groupOpen}
        onCancel={() => setGroupOpen(false)}
        onOk={() => void saveGroup()}
        okText="保存分组"
      >
        <Form form={groupForm} layout="vertical">
          <Form.Item name="name" label="分组名称" rules={[{ required: true, message: "请输入分组名称" }]}>
            <Input maxLength={80} />
          </Form.Item>
          <Form.Item name="type" label="分组类型">
            <Select options={[
              { value: "select", label: "手动选择" },
              { value: "url-test", label: "自动选择（延迟测试）" },
              { value: "fallback", label: "故障转移" },
              { value: "load-balance", label: "负载均衡" },
              { value: "direct", label: "直接连接（DIRECT）" },
              { value: "reject", label: "拒绝连接（REJECT）" },
            ]} />
          </Form.Item>
          <Form.Item name="nodeIds" label="指定节点" extra="与地区、协议条件为并集；都不选则包含全部节点。">
            <Select mode="multiple" allowClear options={(payload?.nodes || []).map((node) => ({ value: node.id, label: `${node.name} · ${node.region || "其他"} · ${node.protocol}` }))} />
          </Form.Item>
          <Form.Item name="regions" label="地区筛选">
            <Select mode="multiple" allowClear options={regions.map((value) => ({ value, label: value }))} />
          </Form.Item>
          <Form.Item name="protocols" label="协议筛选">
            <Select mode="multiple" allowClear options={protocols.map((value) => ({ value, label: value.toUpperCase() }))} />
          </Form.Item>
          <Form.Item name="url" label="测试 URL" extra="自动选择、故障转移和负载均衡会使用此 URL。">
            <Input />
          </Form.Item>
          <Form.Item name="interval" label="测试间隔（秒）">
            <Input type="number" min={60} />
          </Form.Item>
          <Form.Item name="tolerance" label="延迟容差（毫秒）">
            <Input type="number" min={0} />
          </Form.Item>
        </Form>
      </Modal>
      <Modal
        title={ruleIndex === undefined ? "添加自定义规则" : "编辑自定义规则"}
        open={ruleOpen}
        onCancel={() => setRuleOpen(false)}
        onOk={() => void saveRule()}
        okText="保存规则"
      >
        <Form form={ruleForm} layout="vertical">
          <Form.Item name="type" label="规则类型" rules={[{ required: true, message: "请选择规则类型" }]}>
            <Select options={["DOMAIN", "DOMAIN-SUFFIX", "DOMAIN-KEYWORD", "IP-CIDR", "GEOIP", "PROCESS-NAME"].map((value) => ({ value, label: value }))} />
          </Form.Item>
          <Form.Item name="value" label="匹配值" rules={[{ required: true, message: "请输入匹配值" }]}>
            <Input placeholder="例如 openai.com 或 1.1.1.0/24" maxLength={512} />
          </Form.Item>
          <Form.Item name="groupId" label="流量策略">
            <Select options={groups.map((group) => ({ value: group.id, label: group.name }))} />
          </Form.Item>
          <Form.Item name="noResolve" label="DNS 解析" extra="IP-CIDR 等规则可选择 no-resolve。">
            <Select options={[{ value: false, label: "默认" }, { value: true, label: "no-resolve" }]} />
          </Form.Item>
        </Form>
      </Modal>
    </>
  );
}

const SubscriptionComposer = forwardRef<DrawerSaveHandle, {
  open: boolean;
  subscription: Subscription | null;
  onClose: () => void;
  onSaved: () => void;
  embedded?: boolean;
}>(function SubscriptionComposer({
  open,
  subscription,
  onClose,
  onSaved,
  embedded = false,
}, ref) {
  const [composition, setComposition] = useState<any>();
  const [airports, setAirports] = useState<Airport[]>([]);
  const [poolNodes, setPoolNodes] = useState<PoolNode[]>([]);
  const [yamlSubscriptions, setYamlSubscriptions] = useState<Subscription[]>([]);
  const [airportId, setAirportId] = useState<string>();
  const [yamlSourceId, setYamlSourceId] = useState<string>();
  const [airportImportOpen, setAirportImportOpen] = useState(false);
  const [yamlImportOpen, setYamlImportOpen] = useState(false);
  const [mode, setMode] = useState<"ALL" | "REGIONS" | "NODES">("ALL");
  const [selection, setSelection] = useState<string[]>([]);
  const [poolSelection, setPoolSelection] = useState<string[]>([]);
  const [composedNodeSelection, setComposedNodeSelection] = useState<string[]>([]);
  const [usesCustomRules, setUsesCustomRules] = useState(false);
  const [nodeSortOpen, setNodeSortOpen] = useState(false);
  const [nodeSortMode, setNodeSortMode] = useState<"source" | "region">("source");
  const [nodeSortKeys, setNodeSortKeys] = useState<string[]>([]);
  const [draggingNodeSortKey, setDraggingNodeSortKey] = useState<string>();
  const [draftActions, setDraftActions] = useState<CompositionDraftAction[]>([]);
  const [savingDraft, setSavingDraft] = useState(false);
  const load = async () => {
    if (!subscription) return;
    try {
      const [next, configuration, nextAirports, nextNodes, nextSubscriptions] = await Promise.all([
        request<any>(`/subscriptions/${subscription.id}/nodes`),
        request<ConfigurationPayload>(`/subscriptions/${subscription.id}/configuration`),
        request<Airport[]>("/airports"),
        request<Paged<PoolNode>>("/proxy-nodes?pageSize=100"),
        request<Subscription[]>("/subscriptions"),
      ]);
      setComposition(next);
      setDraftActions([]);
      setComposedNodeSelection((current) => current.filter((id) => next.nodes.some((node: any) => node.proxyNodeId === id)));
      setUsesCustomRules(configuration.usesCustomRules);
      setAirports(nextAirports);
      setPoolNodes(nextNodes.items);
      setYamlSubscriptions(nextSubscriptions.filter((candidate) => candidate.id !== subscription.id && candidate.renderMode !== "NODE_POOL"));
    } catch (error) {
      message.error((error as Error).message);
    }
  };
  useEffect(() => {
    if (open) void load();
  }, [open, subscription?.id]);
  const queue = (action: CompositionDraftAction) => setDraftActions((current) => [...current, action]);
  const applyDraftAction = async (action: CompositionDraftAction) => {
    if (!subscription) return;
    const base = `/subscriptions/${subscription.id}`;
    if (action.type === "ADD_NODES") {
      await request(`${base}/nodes`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ proxyNodeIds: action.proxyNodeIds }) });
    } else if (action.type === "REMOVE_NODES") {
      await request(`${base}/nodes`, { method: "DELETE", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ proxyNodeIds: action.proxyNodeIds }) });
    } else if (action.type === "PATCH_NODE") {
      await request(`${base}/nodes/${action.proxyNodeId}`, { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ enabled: action.enabled }) });
    } else if (action.type === "IMPORT_AIRPORT") {
      await request(`${base}/nodes/import`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ airportId: action.airportId, mode: action.mode, regions: action.regions, proxyNodeIds: action.proxyNodeIds }) });
    } else if (action.type === "IMPORT_YAML") {
      await request(`${base}/nodes/import-yaml`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ sourceSubscriptionId: action.sourceSubscriptionId }) });
    } else if (action.type === "REORDER_NODES") {
      await request(`${base}/nodes/order`, { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ proxyNodeIds: action.proxyNodeIds, restoreDefault: action.restoreDefault }) });
    } else if (action.type === "DETACH_AIRPORT") {
      await request(`${base}/airports/${action.airportId}`, { method: "DELETE" });
    } else {
      await request(`${base}/yaml-sources/${action.sourceSubscriptionId}`, { method: "DELETE" });
    }
  };
  const saveDraft = async () => {
    if (!subscription) return;
    if (!draftActions.length) {
      message.info("节点编排没有待保存的修改");
      return;
    }
    setSavingDraft(true);
    try {
      for (const action of draftActions) await applyDraftAction(action);
      await load();
      message.success("节点编排已保存并生效");
      onSaved();
    } catch (error) {
      message.error(error instanceof Error ? error.message : "保存节点编排失败");
    } finally {
      setSavingDraft(false);
    }
  };
  useImperativeHandle(ref, () => ({ save: saveDraft }));
  const withSourceCounts = (next: any) => ({
    ...next,
    airports: (next.airports || []).map((source: any) => ({
      ...source,
      nodeCount: (next.nodes || []).filter((node: any) => node.proxyNode.airport?.id === source.id).length,
    })),
    yamlSources: (next.yamlSources || []).map((source: any) => ({
      ...source,
      nodeCount: (next.nodes || []).filter((node: any) => node.proxyNode.sourceType === "YAML_UPLOAD" && node.proxyNode.sourceId === source.id).length,
    })),
  });
  const addDraftNodes = (nodes: PoolNode[]) => setComposition((current: any) => {
    if (!current) return current;
    const existing = new Set(current.nodes.map((node: any) => node.proxyNodeId));
    const additions = nodes.filter((node) => !existing.has(node.id));
    const defaultSortStart = Math.max(-1, ...current.nodes.map((node: any) => node.defaultSortOrder ?? node.sortOrder ?? -1)) + 1;
    const next = { ...current, nodes: [...current.nodes, ...additions.map((node, index) => ({ proxyNodeId: node.id, enabled: true, sortOrder: current.nodes.length + index, defaultSortOrder: defaultSortStart + index, proxyNode: node }))] };
    return withSourceCounts(next);
  });
  const importNodes = async () => {
    if (!subscription || !airportId) return message.warning("请选择机场");
    try {
      const selected = sourceNodes.filter((node) => mode === "ALL"
        ? true
        : mode === "REGIONS"
          ? selection.includes(node.region || "其他")
          : selection.includes(node.id));
      const airport = airports.find((item) => item.id === airportId);
      if (!selected.length) return message.warning("未找到可导入节点");
      setComposition((current: any) => {
        if (!current) return current;
        const linked = current.airports.some((item: any) => item.id === airportId);
        const next = { ...current, airports: linked || !airport ? current.airports : [...current.airports, { ...airport, nodeCount: 0 }], nodes: current.nodes };
        return withSourceCounts(next);
      });
      addDraftNodes(selected);
      queue({ type: "IMPORT_AIRPORT", airportId, mode, ...(mode === "REGIONS" ? { regions: selection } : mode === "NODES" ? { proxyNodeIds: selection } : {}) });
      message.success("节点已加入本次编辑草稿");
      setSelection([]);
      setAirportImportOpen(false);
    } catch (error) {
      message.error((error as Error).message);
    }
  };
  const addPoolNodes = async () => {
    if (!subscription || !poolSelection.length)
      return message.warning("请选择节点资源");
    try {
      addDraftNodes(poolNodes.filter((node) => poolSelection.includes(node.id)));
      queue({ type: "ADD_NODES", proxyNodeIds: poolSelection });
      message.success("节点资源已加入本次编辑草稿");
      setPoolSelection([]);
    } catch (error) {
      message.error((error as Error).message);
    }
  };
  const patchNode = async (nodeId: string, data: Record<string, unknown>) => {
    if (!subscription) return;
    setComposition((current: any) => current ? {
      ...current,
      nodes: current.nodes.map((node: any) => node.proxyNodeId === nodeId ? { ...node, ...data } : node),
    } : current);
    queue({ type: "PATCH_NODE", proxyNodeId: nodeId, enabled: Boolean(data.enabled) });
  };
  const removeNode = async (nodeId: string) => {
    if (!subscription) return;
    setComposition((current: any) => current ? withSourceCounts({ ...current, nodes: current.nodes.filter((node: any) => node.proxyNodeId !== nodeId) }) : current);
    queue({ type: "REMOVE_NODES", proxyNodeIds: [nodeId] });
  };
  const removeSelectedNodes = () => {
    if (!subscription || !composedNodeSelection.length) return;
    Modal.confirm({
      title: `移除 ${composedNodeSelection.length} 个已编排节点？`,
      content: "仅解除当前订阅对这些节点的引用，不会删除节点资源池或机场中的节点。",
      okText: "移除节点",
      okButtonProps: { danger: true },
      onOk: async () => {
        setComposition((current: any) => current ? withSourceCounts({ ...current, nodes: current.nodes.filter((node: any) => !composedNodeSelection.includes(node.proxyNodeId)) }) : current);
        queue({ type: "REMOVE_NODES", proxyNodeIds: composedNodeSelection });
        setComposedNodeSelection([]);
        message.success("节点已从本次编辑草稿移除");
      },
    });
  };
  const detachAirport = (airport: { id: string; name: string; nodeCount: number }) => {
    if (!subscription) return;
    Modal.confirm({
      title: `解除机场「${airport.name}」？`,
      content: `将从当前订阅移除该机场关联的 ${airport.nodeCount} 个节点，不会删除机场或资源池节点。`,
      okText: "解除关联",
      okButtonProps: { danger: true },
      onOk: async () => {
        setComposition((current: any) => current ? withSourceCounts({ ...current, airports: current.airports.filter((item: any) => item.id !== airport.id), nodes: current.nodes.filter((node: any) => node.proxyNode.airport?.id !== airport.id) }) : current);
        queue({ type: "DETACH_AIRPORT", airportId: airport.id });
        message.success("机场已从本次编辑草稿解除关联");
      },
    });
  };
  const importYaml = async () => {
    if (!subscription || !yamlSourceId) return message.warning("请选择 YAML 订阅来源");
    try {
      const source = yamlSubscriptions.find((item) => item.id === yamlSourceId);
      const nodes = poolNodes.filter((node) => node.sourceType === "YAML_UPLOAD" && node.sourceId === yamlSourceId && (node.status === "ACTIVE" || node.status === "UNKNOWN"));
      if (!source || !nodes.length) return message.warning("该 YAML 没有可导入节点");
      setComposition((current: any) => {
        if (!current) return current;
        const linked = current.yamlSources.some((item: any) => item.id === source.id);
        return withSourceCounts({ ...current, yamlSources: linked ? current.yamlSources : [...current.yamlSources, { ...source, nodeCount: 0 }] });
      });
      addDraftNodes(nodes);
      queue({ type: "IMPORT_YAML", sourceSubscriptionId: yamlSourceId });
      message.success("YAML 节点已导入本次编辑草稿");
      setYamlSourceId(undefined);
      setYamlImportOpen(false);
    } catch (error) { message.error((error as Error).message); }
  };
  const detachYaml = (source: { id: string; name: string; nodeCount: number }) => {
    if (!subscription) return;
    Modal.confirm({
      title: `移除 YAML「${source.name}」？`,
      content: `将从当前订阅移除该 YAML 导入的 ${source.nodeCount} 个节点，不会删除原 YAML 订阅。`,
      okText: "移除 YAML",
      okButtonProps: { danger: true },
      onOk: async () => {
        setComposition((current: any) => current ? withSourceCounts({ ...current, yamlSources: current.yamlSources.filter((item: any) => item.id !== source.id), nodes: current.nodes.filter((node: any) => !(node.proxyNode.sourceType === "YAML_UPLOAD" && node.proxyNode.sourceId === source.id)) }) : current);
        queue({ type: "DETACH_YAML", sourceSubscriptionId: source.id });
        message.success("YAML 来源已从本次编辑草稿移除");
      },
    });
  };
  const nodeSortGroups = (sortMode: "source" | "region") => {
    const groups = new Map<string, { key: string; label: string; nodes: any[] }>();
    for (const node of composition?.nodes || []) {
      const proxy = node.proxyNode;
      let key: string;
      let label: string;
      if (sortMode === "region") {
        label = proxy.region || "其他";
        key = `region:${label}`;
      } else if (proxy.airport?.id) {
        label = proxy.airport.name;
        key = `airport:${proxy.airport.id}`;
      } else if (proxy.sourceType === "YAML_UPLOAD" && proxy.sourceId) {
        label = composition?.yamlSources?.find((source: any) => source.id === proxy.sourceId)?.name || "YAML 来源";
        key = `yaml:${proxy.sourceId}`;
      } else {
        label = "手动 / 其他节点";
        key = `other:${proxy.sourceType || "manual"}`;
      }
      const group = groups.get(key) || { key, label, nodes: [] };
      group.nodes.push(node);
      groups.set(key, group);
    }
    return [...groups.values()];
  };
  const openNodeSort = () => {
    const groups = nodeSortGroups(nodeSortMode);
    setNodeSortKeys(groups.map((group) => group.key));
    setNodeSortOpen(true);
  };
  const changeNodeSortMode = (sortMode: "source" | "region") => {
    setNodeSortMode(sortMode);
    setNodeSortKeys(nodeSortGroups(sortMode).map((group) => group.key));
  };
  const moveNodeSortGroup = (from: number, to: number) => {
    if (from === to || to < 0 || to >= nodeSortKeys.length) return;
    setNodeSortKeys((current) => {
      const next = [...current];
      next.splice(to, 0, next.splice(from, 1)[0]);
      return next;
    });
  };
  const applyNodeSort = () => {
    const groupByKey = new Map(nodeSortGroups(nodeSortMode).map((group) => [group.key, group]));
    const proxyNodeIds = nodeSortKeys.flatMap((key) => groupByKey.get(key)?.nodes.map((node) => node.proxyNodeId) || []);
    if (!proxyNodeIds.length) return;
    const nodesById = new Map<string, any>((composition?.nodes || []).map((node: any) => [node.proxyNodeId, node]));
    setComposition((current: any) => current ? { ...current, nodes: proxyNodeIds.map((id, sortOrder) => ({ ...nodesById.get(id), sortOrder })) } : current);
    queue({ type: "REORDER_NODES", proxyNodeIds });
    setNodeSortOpen(false);
    message.success("节点排序已加入本次编辑草稿");
  };
  const restoreDefaultNodeSort = () => {
    const proxyNodeIds = [...(composition?.nodes || [])]
      .sort((left: any, right: any) => (left.defaultSortOrder ?? left.sortOrder) - (right.defaultSortOrder ?? right.sortOrder))
      .map((node: any) => node.proxyNodeId);
    setComposition((current: any) => current ? { ...current, nodes: proxyNodeIds.map((id) => current.nodes.find((node: any) => node.proxyNodeId === id)) } : current);
    queue({ type: "REORDER_NODES", restoreDefault: true });
    setNodeSortOpen(false);
    message.success("已恢复默认顺序，保存节点编排后生效");
  };
  const sourceNodes = poolNodes.filter(
    (node) => node.airport?.id === airportId && node.status === "ACTIVE",
  );
  const options =
    mode === "REGIONS"
      ? [...new Set(sourceNodes.map((node) => node.region || "其他"))].map(
          (value) => ({ value, label: value }),
        )
      : sourceNodes.map((node) => ({
          value: node.id,
          label: `${node.name} · ${node.region || "其他"} · ${node.protocol}`,
        }));
  const ComposerShell = ({ children }: { children: ReactNode }) =>
    embedded ? <>{children}</> : <Drawer title={`节点编排 · ${subscription?.name || ""}`} open={open} onClose={onClose} size="large" footer={<div className="drawer-action-bar"><Button onClick={onClose}>取消</Button><Button type="primary" loading={savingDraft} onClick={() => void saveDraft()}>保存节点编排</Button></div>}>{children}</Drawer>;
  return (
    <>
    <ComposerShell>
      {draftActions.length > 0 && <Alert className="composer-draft-alert" type="warning" showIcon message={`当前有 ${draftActions.length} 项节点编排修改尚未保存`} description="关闭编辑窗口或切换到其他订阅时，未保存的节点编排不会生效。" />}
      <Card size="small" className="yaml-preview">
        <Descriptions size="small" column={2}>
          <Descriptions.Item label="分发模式">
            通用订阅
          </Descriptions.Item>
          <Descriptions.Item label="已编排节点">
            {composition?.nodes?.length || 0}
          </Descriptions.Item>
          <Descriptions.Item label="规则模式">
            {usesCustomRules ? <Tag color="blue">专属规则（覆盖关联规则）</Tag> : <Tag>关联规则</Tag>}
          </Descriptions.Item>
        </Descriptions>
        <Text type="secondary">
          节点仅按资源引用编排，不复制任何节点配置。设置专属规则后，原有关联规则和分组将不再参与生成。
        </Text>
      </Card>
      <Divider />
      <Space style={{ width: "100%", justifyContent: "space-between" }}>
        <div><Title level={5} style={{ margin: 0 }}>已关联机场 / YAML</Title><Text type="secondary">订阅 → 机场 / YAML → 节点。移除来源只影响当前订阅。</Text></div>
        <Space><Text type="secondary">{(composition?.airports?.length || 0) + (composition?.yamlSources?.length || 0)} 个来源</Text><Button onClick={() => setAirportImportOpen(true)}>关联机场</Button><Button type="primary" onClick={() => setYamlImportOpen(true)}>导入 YAML</Button></Space>
      </Space>
      <Table<any>
        style={{ marginTop: 12 }}
        size="small"
        rowKey="id"
        pagination={false}
        locale={{ emptyText: "尚未关联机场或导入 YAML 节点" }}
        dataSource={[
          ...(composition?.airports || []).map((item: any) => ({ ...item, sourceKind: "AIRPORT" })),
          ...(composition?.yamlSources || []).map((item: any) => ({ ...item, sourceKind: "YAML" })),
        ]}
        expandable={{
          rowExpandable: (source) => source.nodeCount > 0,
          expandedRowRender: (source) => <Table<any>
            rowKey="proxyNodeId"
            size="small"
            pagination={false}
            dataSource={(composition?.nodes || []).filter((node: any) => source.sourceKind === "AIRPORT"
              ? node.proxyNode.airport?.id === source.id
              : node.proxyNode.sourceType === "YAML_UPLOAD" && node.proxyNode.sourceId === source.id)}
            columns={[
              { title: "节点", render: (_value, node) => node.proxyNode.name },
              { title: "地区", render: (_value, node) => node.proxyNode.region || "其他" },
              { title: "协议", render: (_value, node) => <Tag color="blue">{node.proxyNode.protocol}</Tag> },
              { title: "状态", render: (_value, node) => node.enabled ? "已启用" : "已停用" },
            ]}
          />,
        }}
        columns={[
          { title: "来源名称", dataIndex: "name", render: (value, source) => <Space><Text strong>{value}</Text>{source.deletedAt && <Tag>已删除</Tag>}</Space> },
          { title: "类型", dataIndex: "sourceKind", render: (kind) => <Tag color={kind === "AIRPORT" ? "cyan" : "purple"}>{kind === "AIRPORT" ? "机场" : "YAML"}</Tag> },
          { title: "状态", dataIndex: "status", render: (value) => <Tag color={value === "ACTIVE" ? "success" : "default"}>{value}</Tag> },
          { title: "关联节点", dataIndex: "nodeCount", render: (value) => `${value} 个节点` },
          { title: "操作", width: 72, fixed: "right", align: "right", render: (_value, source) => <ActionMenu label="来源操作" items={[{ key: "remove", icon: <DeleteOutlined />, label: source.sourceKind === "AIRPORT" ? "解除关联" : "移除 YAML", danger: true, onClick: () => source.sourceKind === "AIRPORT" ? detachAirport(source) : detachYaml(source) }]} /> },
        ]}
        scroll={{ x: 740 }}
      />
      <Divider />
      <Title level={5}>从节点资源池添加</Title>
      <Space.Compact style={{ width: "100%" }}>
        <Select
          mode="multiple"
          value={poolSelection}
          onChange={setPoolSelection}
          style={{ width: "100%" }}
          placeholder="搜索并选择机场节点、YAML 节点或手动节点"
          options={poolNodes
            .filter(
              (node) => node.status === "ACTIVE" || node.status === "UNKNOWN",
            )
            .map((node) => ({
              value: node.id,
              label: `${node.name} · ${node.airport?.name || node.sourceType} · ${node.protocol}`,
            }))}
        />
        <Button type="primary" onClick={() => void addPoolNodes()}>
          添加
        </Button>
      </Space.Compact>
      <Divider />
      <Space style={{ width: "100%", justifyContent: "space-between" }}>
        <div><Title level={5} style={{ margin: 0 }}>已编排节点</Title><Text type="secondary">可按来源或地区排序；可多选后批量移除，仅解除订阅引用。</Text></div>
        <Space><Button icon={<HolderOutlined />} disabled={!composition?.nodes?.length} onClick={openNodeSort}>节点排序</Button><Button danger disabled={!composedNodeSelection.length} onClick={removeSelectedNodes}>移除所选（{composedNodeSelection.length}）</Button></Space>
      </Space>
      <Table<any>
        style={{ marginTop: 12 }}
        size="small"
        rowKey="proxyNodeId"
        rowSelection={{ selectedRowKeys: composedNodeSelection, onChange: (keys) => setComposedNodeSelection(keys.map(String)) }}
        pagination={{ pageSize: 8 }}
        dataSource={composition?.nodes || []}
        columns={[
          { title: "名称", render: (_, item) => item.proxyNode.name },
          {
            title: "来源",
            render: (_, item) =>
              item.proxyNode.airport?.name || item.proxyNode.sourceType,
          },
          {
            title: "地区",
            render: (_, item) => item.proxyNode.region || "其他",
          },
          {
            title: "协议",
            render: (_, item) => (
              <Tag color="blue">{item.proxyNode.protocol}</Tag>
            ),
          },
          {
            title: "状态",
            render: (_, item) => (
              <Button
                type="link"
                onClick={() =>
                  void patchNode(item.proxyNodeId, { enabled: !item.enabled })
                }
              >
                {item.enabled ? "已启用" : "已停用"}
              </Button>
            ),
          },
          {
            title: "操作", width: 72, fixed: "right",
            align: "right",
            render: (_, item) => <ActionMenu label="已编排节点操作" items={[{ key: "remove", icon: <DeleteOutlined />, label: "移除", danger: true, onClick: () => void removeNode(item.proxyNodeId) }]} />,
          },
        ]}
        scroll={{ x: 760 }}
      />
    </ComposerShell>
    <Modal title="节点排序" open={nodeSortOpen} onCancel={() => setNodeSortOpen(false)} onOk={applyNodeSort} okText="应用排序" width={520}>
      <Text type="secondary">拖拽分组调整顺序；同一分组内保留当前节点顺序。</Text>
      <Radio.Group value={nodeSortMode} onChange={(event) => changeNodeSortMode(event.target.value)} style={{ display: "block", margin: "16px 0" }}>
        <Radio value="source">按来源排序</Radio>
        <Radio value="region">按地区排序</Radio>
      </Radio.Group>
      <List bordered size="small" dataSource={nodeSortKeys} locale={{ emptyText: "暂无可排序节点" }} renderItem={(key, index) => {
        const group = nodeSortGroups(nodeSortMode).find((item) => item.key === key);
        return <List.Item><div draggable onDragStart={() => setDraggingNodeSortKey(key)} onDragOver={(event) => event.preventDefault()} onDrop={() => { const from = nodeSortKeys.indexOf(draggingNodeSortKey || ""); moveNodeSortGroup(from, index); setDraggingNodeSortKey(undefined); }} onDragEnd={() => setDraggingNodeSortKey(undefined)} style={{ display: "flex", alignItems: "center", gap: 8, width: "100%", cursor: "grab" }}><HolderOutlined /><Text strong>{group?.label || "未知分组"}</Text><Text type="secondary">{group?.nodes.length || 0} 个节点</Text></div></List.Item>;
      }} />
      <Divider />
      <Space direction="vertical" size={2}><Text strong>恢复默认顺序</Text><Text type="secondary">恢复为节点首次导入到当前订阅时的顺序。</Text><Button size="small" onClick={restoreDefaultNodeSort}>恢复默认顺序</Button></Space>
    </Modal>
    <Modal
      title="关联机场并导入节点"
      open={airportImportOpen}
      onCancel={() => setAirportImportOpen(false)}
      onOk={() => void importNodes()}
      okText="关联并导入"
    >
      <Form layout="vertical">
        <Form.Item label="机场" required>
          <Select
            value={airportId}
            onChange={(value) => { setAirportId(value); setSelection([]); }}
            placeholder="选择机场"
            options={airports.filter((airport) => airport.status === "ACTIVE").map((airport) => ({ value: airport.id, label: airport.name }))}
          />
        </Form.Item>
        <Form.Item label="导入方式">
          <Select
            value={mode}
            onChange={(value) => { setMode(value); setSelection([]); }}
            options={[{ value: "ALL", label: "全部节点" }, { value: "REGIONS", label: "按地区选择" }, { value: "NODES", label: "指定节点" }]}
          />
        </Form.Item>
        {mode !== "ALL" && <Form.Item label={mode === "REGIONS" ? "选择地区" : "选择节点"}>
          <Select mode="multiple" value={selection} onChange={setSelection} placeholder={mode === "REGIONS" ? "选择一个或多个地区" : "搜索并选择节点"} options={options} />
        </Form.Item>}
      </Form>
    </Modal>
    <Modal
      title="导入 YAML"
      open={yamlImportOpen}
      onCancel={() => setYamlImportOpen(false)}
      onOk={() => void importYaml()}
      okText="导入 YAML"
    >
      <Form layout="vertical">
        <Form.Item label="已上传的 YAML 订阅" required extra="导入后作为独立来源管理；移除来源不会删除原 YAML 订阅。">
          <Select value={yamlSourceId} onChange={setYamlSourceId} placeholder="选择 YAML 订阅" options={yamlSubscriptions.map((source) => ({ value: source.id, label: `${source.name} · ${source.stats?.proxies ?? "—"} 个节点` }))} />
        </Form.Item>
      </Form>
    </Modal>
    </>
  );
});

function AirportsView({
  impacts,
  items,
  loading,
  onRefresh,
}: {
  impacts:NodeImpact[];
  items: Airport[];
  loading: boolean;
  onRefresh: () => void;
}) {
  const [editing, setEditing] = useState<Airport | null | undefined>(undefined);
  const [form] = Form.useForm();
  const [saving, setSaving] = useState(false);
  useEffect(() => {
    if (editing !== undefined)
      form.setFieldsValue(
        editing
          ? { name: editing.name, remark: editing.remark, syncIntervalMinutes: editing.syncIntervalMinutes }
          : { name: "", subscribeUrl: "", remark: "", syncIntervalMinutes: 0 },
      );
  }, [editing, form]);
  const save = async () => {
    try {
      const values = await form.validateFields();
      setSaving(true);
      if (editing)
        await request(`/airports/${editing.id}`, {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(values),
        });
      else
        await request("/airports", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(values),
        });
      message.success(editing ? "机场已更新" : "机场已添加并完成首次同步");
      setEditing(undefined);
      onRefresh();
    } catch (error) {
      if (error instanceof Error) message.error(error.message);
    } finally {
      setSaving(false);
    }
  };
  const sync = async (airport: Airport) => {
    try {
      const result = await request<Airport>(`/airports/${airport.id}/sync`, { method: "POST" });
      if (result.lastSyncError) message.warning(result.lastSyncError);
      else message.success("机场同步已完成");
      onRefresh();
    } catch (error) {
      message.error((error as Error).message);
    }
  };
  const remove = (airport: Airport) =>
    Modal.confirm({
      title: `删除机场「${airport.name}」？`,
      content: "该操作会移除该机场在节点资源池中的节点，并解除相关订阅编排引用。机场记录会保留为已删除状态。",
      okButtonProps: { danger: true },
      onOk: async () => {
        await request(`/airports/${airport.id}`, { method: "DELETE" });
        message.success("机场已软删除");
        onRefresh();
      },
    });
  const columns: TableColumnsType<Airport> = [
    {
      title: "机场",
      width: 260,
      render: (_, item) => (
        <div className="airport-cell">
          <Text className="airport-cell-primary">{item.name}</Text>
          <Text className="airport-cell-secondary airport-subscribe-url" ellipsis={{ tooltip: item.subscribeUrl }}>
            {item.subscribeUrl}
          </Text>
        </div>
      ),
    },
    {
      title: "状态",
      dataIndex: "status",
      width: 92,
      render: (value, item) => (item.lastSyncError?.startsWith("节点发生变化") || item.lastSyncError?.startsWith("客户端转换失败") && impacts.some(i=>i.airportId===item.id)) ? <Tag color="warning">待确认</Tag> : (
        <Tag
          color={
            value === "ACTIVE"
              ? "success"
              : value === "ERROR"
                ? "error"
                : value === "SYNCING"
                  ? "processing"
                  : "default"
          }
        >
          {value}
        </Tag>
      ),
    },
    {
      title: "节点 / 地区",
      width: 300,
      render: (_, item) => {
        const regions = summarizeAirportRegions(item.regions);
        const hasRegions = regions.primary.length || regions.other.length;
        return (
          <div className="airport-cell">
            <Text className="airport-cell-primary">{item.nodeCount} 个节点</Text>
            <Text className="airport-cell-secondary airport-regions">
              {!hasRegions
                ? "暂无数据"
                : <>
                    {regions.primary.join(" · ")}
                    {regions.primary.length && regions.other.length ? " · " : null}
                    {regions.other.length ? (
                      <Tooltip title={regions.other.join(" · ")}>
                        <span className="airport-regions-other">其他</span>
                      </Tooltip>
                    ) : null}
                  </>}
            </Text>
          </div>
        );
      },
    },
    {
      title: "协议",
      dataIndex: "protocols",
      width: 100,
      render: (value?: string[]) =>
        value?.length
          ? value.map((protocol) => (
              <Tag key={protocol} color="blue">
                {protocol}
              </Tag>
            ))
          : "暂无数据",
    },
    {
      title: "用量",
      width: 210,
      render: (_, item) => {
        const progress = usageProgress(item.traffic?.used, item.traffic?.total);
        const remaining = remainingTrafficBytes(item.traffic?.used, item.traffic?.total);
        return item.traffic?.total && progress ? (
          <div className="airport-cell airport-usage-cell">
            <Text className="airport-cell-primary">
              {formatTrafficG(remaining)} / {formatTrafficG(item.traffic.total)}
            </Text>
            <Progress percent={progress.percent} status={progress.status} showInfo={false} size="small" />
          </div>
        ) : (
          <Text className="airport-cell-secondary">暂无数据</Text>
        );
      },
    },
    {
      title: "到期时间",
      width: 150,
      render: (_, item) => (
        <Text className="airport-cell-primary airport-date-text">
          {formatExpiryDate(item.expireAt)}
        </Text>
      ),
    },
    {
      title: "最近同步",
      width: 205,
      render: (_, item) => (
        <div className="airport-cell">
          <Text className="airport-cell-primary airport-date-text">
            {item.lastSyncAt ? formatDate(item.lastSyncAt) : "从未同步"}
          </Text>
          <Text className="airport-cell-secondary">
            自动：{syncIntervalLabel(item.syncIntervalMinutes)}
          </Text>
          {item.lastSyncError && (
            <Text type="danger">{item.lastSyncError}</Text>
          )}
        </div>
      ),
    },
    {
      title: "操作",
      width: 72,
      fixed: "right",
      align: "right",
      render: (_, item) => <ActionMenu label={`机场 ${item.name} 的操作`} items={[
        { key: "sync", icon: <ReloadOutlined />, label: "同步", onClick: () => void sync(item) },
        { key: "edit", icon: <EditOutlined />, label: "编辑", onClick: () => setEditing(item) },
        { key: "delete", icon: <DeleteOutlined />, label: "删除", danger: true, onClick: () => remove(item) },
      ]} />,
    },
  ];
  return (
    <>
      <Alert
        type="info"
        showIcon
        message="机场订阅统一按 Mihomo（Clash Meta）配置导入"
        description="无需为单个机场选择格式。设备模板可将机场绑定到专用策略组；后续同步会继续更新同一绑定。"
        style={{ marginBottom: 16 }}
      />
      <Card
        className="section-card"
        title={<SectionTitle eyebrow="AIRPORTS" title="机场资源" />}
        extra={
          <Button
            type="primary"
            icon={<PlusOutlined />}
            onClick={() => setEditing(null)}
          >
            添加机场
          </Button>
        }
      >
        <Table
          className="airport-table"
          rowKey="id"
          loading={loading}
          columns={columns}
          dataSource={items}
          scroll={{ x: 1480 }}
          pagination={{
            pageSize: 10,
            showSizeChanger: true,
            pageSizeOptions: [10, 20, 50, 100],
          }}
        />
      </Card>
      <Modal
        title={editing ? `编辑机场 · ${editing.name}` : "添加机场"}
        open={editing !== undefined}
        onCancel={() => setEditing(undefined)}
        onOk={() => void save()}
        confirmLoading={saving}
        okText={editing ? "保存" : "保存并同步"}
      >
        <Form form={form} layout="vertical">
          <Form.Item
            name="name"
            label="机场名称"
            rules={[{ required: true, message: "请输入机场名称" }]}
          >
            <Input />
          </Form.Item>
          <Form.Item
            name="subscribeUrl"
            label="订阅地址"
            rules={
              editing
                ? [subscriptionUrlRule(false)]
                : [subscriptionUrlRule(true)]
            }
            extra={
              editing
                ? "留空则不修改订阅地址。订阅统一按 Mihomo（Clash Meta）读取。"
                : "地址会加密存储，列表仅显示脱敏结果；订阅统一按 Mihomo（Clash Meta）读取。"
            }
          >
            <Input.Password placeholder="https://example.com/sub/..." />
          </Form.Item>
          <Form.Item name="remark" label="备注">
            <Input.TextArea rows={3} />
          </Form.Item>
          <Form.Item
            name="syncIntervalMinutes"
            label="自动同步"
            extra="开启后，平台会按设定频率拉取订阅、更新节点池与机场状态。受限网络地址仍会被安全拦截。"
          >
            <Select
              options={[
                { value: 0, label: "关闭（仅手动同步）" },
                { value: 15, label: "每 15 分钟" },
                { value: 30, label: "每 30 分钟" },
                { value: 60, label: "每小时" },
                { value: 360, label: "每 6 小时" },
                { value: 720, label: "每 12 小时" },
                { value: 1440, label: "每天" },
              ]}
            />
          </Form.Item>
        </Form>
      </Modal>
    </>
  );
}

function NodePoolView({
  items,
  loading,
  onRefresh,
}: {
  items: PoolNode[];
  loading: boolean;
  onRefresh: () => void;
}) {
  const [detail, setDetail] = useState<PoolNode | null>(null);
  const [manualOpen, setManualOpen] = useState(false);
  const [selectedNodeIds, setSelectedNodeIds] = useState<string[]>([]);
  const [nodes, setNodes] = useState<PoolNode[]>(items);
  const [total, setTotal] = useState(items.length);
  const [queryLoading, setQueryLoading] = useState(false);
  const [filterOptions, setFilterOptions] = useState<NodeFilterOptions>({
    regions: [],
    protocols: [],
  });
  const [region, setRegion] = useState<string>();
  const [sourceType, setSourceType] = useState<string>();
  const [protocol, setProtocol] = useState<string>();
  const [searchInput, setSearchInput] = useState("");
  const [search, setSearch] = useState("");
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(20);
  const [form] = Form.useForm();
  const [saving, setSaving] = useState(false);
  const loadNodes = useCallback(async () => {
    setQueryLoading(true);
    try {
      const params = new URLSearchParams({
        page: String(page),
        pageSize: String(pageSize),
      });
      if (region) params.set("region", region);
      if (sourceType) params.set("sourceType", sourceType);
      if (protocol) params.set("protocol", protocol);
      if (search) params.set("search", search);
      const result = await request<Paged<PoolNode>>(`/proxy-nodes?${params}`);
      setNodes(result.items);
      setTotal(result.total);
    } catch (error) {
      message.error((error as Error).message);
    } finally {
      setQueryLoading(false);
    }
  }, [page, pageSize, protocol, region, search, sourceType]);
  useEffect(() => {
    void loadNodes();
  }, [loadNodes, items]);
  useEffect(() => {
    void request<NodeFilterOptions>("/proxy-nodes/filter-options")
      .then(setFilterOptions)
      .catch((error) => message.error((error as Error).message));
  }, []);
  useEffect(() => {
    setSelectedNodeIds([]);
  }, [page, pageSize, protocol, region, search, sourceType]);
  const openDetail = async (node: PoolNode) => {
    try {
      setDetail(await request<PoolNode>(`/proxy-nodes/${node.id}`));
    } catch (error) {
      message.error((error as Error).message);
    }
  };
  const save = async () => {
    try {
      const values = await form.validateFields();
      setSaving(true);
      await request("/proxy-nodes", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          ...values,
          port: Number(values.port),
          config: JSON.parse(values.config || "{}"),
        }),
      });
      message.success("手动节点已加入资源池");
      form.resetFields();
      setManualOpen(false);
      onRefresh();
      await loadNodes();
    } catch (error) {
      message.error(error instanceof Error ? error.message : "保存失败");
    } finally {
      setSaving(false);
    }
  };
  const toggle = async (node: PoolNode) => {
    try {
      await request(`/proxy-nodes/${node.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          status: node.status === "DISABLED" ? "ACTIVE" : "DISABLED",
        }),
      });
      onRefresh();
      await loadNodes();
    } catch (error) {
      message.error((error as Error).message);
    }
  };
  const bulkRemove = () => {
    if (!selectedNodeIds.length) return;
    Modal.confirm({
      title: `删除 ${selectedNodeIds.length} 个手动节点？`,
      content: "删除后无法恢复；已被订阅引用的节点需要先在订阅编排中解除引用。",
      okText: "确认删除",
      okButtonProps: { danger: true },
      onOk: async () => {
        try {
          const result = await request<{ deletedCount: number }>(
            "/proxy-nodes/bulk-delete",
            {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({ ids: selectedNodeIds }),
            },
          );
          message.success(`已删除 ${result.deletedCount} 个手动节点`);
          setSelectedNodeIds([]);
          onRefresh();
          await loadNodes();
        } catch (error) {
          message.error((error as Error).message);
        }
      },
    });
  };
  const columns: TableColumnsType<PoolNode> = [
    {
      title: "节点",
      width: 250,
      render: (_, item) => (
        <Button className="node-pool-node-name" type="link" onClick={() => void openDetail(item)} title={item.name}>
          {item.name}
        </Button>
      ),
    },
    {
      title: "来源",
      width: 230,
      render: (_, item) => (
        <Space className="node-pool-source" size={6}>
          <Tag>{item.sourceType}</Tag>
          <Text type="secondary" ellipsis={{ tooltip: item.airport?.name || "本地资源" }}>{item.airport?.name || "本地资源"}</Text>
        </Space>
      ),
    },
    { title: "地区", dataIndex: "region", width: 86, render: (value) => value || "其他" },
    {
      title: "协议",
      dataIndex: "protocol",
      width: 100,
      render: (value) => <Tag color="blue">{value}</Tag>,
    },
    { title: "服务器", dataIndex: "server", width: 170, ellipsis: { showTitle: true } },
    { title: "端口", dataIndex: "port", width: 86 },
    {
      title: "状态",
      dataIndex: "status",
      width: 112,
      render: (value) => (
        <Tag
          color={
            value === "ACTIVE"
              ? "success"
              : value === "UNKNOWN"
                ? "warning"
                : "default"
          }
        >
          {value === "STALE" ? "⚠ 订阅已删除" : value === "RETAINED" ? "本地保留" : value}
        </Tag>
      ),
    },
    { title: "引用", width: 72, render: (_, item) => item._count?.subscriptions || 0 },
    {
      title: "操作",
      width: 72,
      fixed: "right",
      align: "right",
      render: (_, item) => <ActionMenu label={`节点 ${item.name} 的操作`} items={[
        { key: "detail", icon: <EyeOutlined />, label: "详情", onClick: () => void openDetail(item) },
        { key: "toggle", disabled: item.status === "STALE" || item.status === "RETAINED", icon: <SafetyCertificateOutlined />, label: item.status === "DISABLED" ? "启用" : "禁用", onClick: () => void toggle(item) },
      ]} />,
    },
  ];
  return (
    <>
      <Card
        className="section-card"
        title={<SectionTitle eyebrow="NODE POOL" title="节点资源" />}
        extra={
          <Space>
            <Button
              danger
              icon={<DeleteOutlined />}
              disabled={!selectedNodeIds.length}
              onClick={bulkRemove}
            >
              批量删除{selectedNodeIds.length ? ` (${selectedNodeIds.length})` : ""}
            </Button>
            <Button
              type="primary"
              icon={<PlusOutlined />}
              onClick={() => setManualOpen(true)}
            >
              手动添加节点
            </Button>
          </Space>
        }
      >
        <div className="table-toolbar">
          <Space wrap>
            <Input.Search
              value={searchInput}
              onChange={(event) => setSearchInput(event.target.value)}
              onSearch={(value) => {
                setPage(1);
                setSearch(value.trim());
              }}
              allowClear
              placeholder="搜索节点名称或服务器"
              style={{ width: 240 }}
            />
            <Select
              value={region}
              onChange={(value) => {
                setPage(1);
                setRegion(value);
              }}
              allowClear
              placeholder="全部地区"
              style={{ width: 140 }}
              options={filterOptions.regions.map((value) => ({ value, label: value }))}
            />
            <Select
              value={sourceType}
              onChange={(value) => {
                setPage(1);
                setSourceType(value);
              }}
              allowClear
              placeholder="全部来源"
              style={{ width: 150 }}
              options={[
                { value: "AIRPORT", label: "机场管理" },
                { value: "YAML_UPLOAD", label: "YAML 上传" },
                { value: "MANUAL", label: "手动添加" },
              ]}
            />
            <Select
              value={protocol}
              onChange={(value) => {
                setPage(1);
                setProtocol(value);
              }}
              allowClear
              placeholder="全部协议"
              style={{ width: 130 }}
              options={filterOptions.protocols.map((value) => ({ value, label: value.toUpperCase() }))}
            />
          </Space>
          <Text type="secondary">共 {total} 个节点</Text>
        </div>
        <Table
          className="node-pool-table"
          rowKey="id"
          loading={loading || queryLoading}
          columns={columns}
          dataSource={nodes}
          rowSelection={{
            selectedRowKeys: selectedNodeIds,
            onChange: (keys) => setSelectedNodeIds(keys.map(String)),
            getCheckboxProps: (node) => ({
              disabled: node.sourceType !== "MANUAL",
              title:
                node.sourceType !== "MANUAL"
                  ? "机场或 YAML 导入的节点不能从资源池删除"
                  : undefined,
            }),
          }}
          pagination={{
            current: page,
            pageSize,
            total,
            showSizeChanger: true,
            pageSizeOptions: [10, 20, 50, 100],
            showTotal: (value) => `共 ${value} 个节点`,
          }}
          onChange={(pagination) => {
            setPage(pagination.current || 1);
            setPageSize(pagination.pageSize || 20);
          }}
          tableLayout="fixed"
          scroll={{ x: 1260 }}
        />
      </Card>
      <Drawer
        title={`节点详情 · ${detail?.name || ""}`}
        open={Boolean(detail)}
        onClose={() => setDetail(null)}
        size="large"
      >
        {detail && (
          <>
            <Descriptions bordered column={2}>
              <Descriptions.Item label="协议">
                <Tag color="blue">{detail.protocol}</Tag>
              </Descriptions.Item>
              <Descriptions.Item label="状态">
                <Tag>{detail.status}</Tag>
              </Descriptions.Item>
              <Descriptions.Item label="服务器">
                {detail.server}
              </Descriptions.Item>
              <Descriptions.Item label="端口">{detail.port}</Descriptions.Item>
              <Descriptions.Item label="地区">
                {detail.region || "其他"}
              </Descriptions.Item>
              <Descriptions.Item label="来源">
                {detail.airport?.name || detail.sourceType}
              </Descriptions.Item>
              <Descriptions.Item label="指纹" span={2}>
                {detail.fingerprint}
              </Descriptions.Item>
            </Descriptions>
            <Divider />
            <Text strong>订阅引用</Text>
            <List
              dataSource={detail.subscriptions || []}
              renderItem={(item) => <List.Item>{item.name}</List.Item>}
              locale={{ emptyText: "尚未被订阅引用" }}
            />
            <Divider />
            <Text type="secondary">
              完整节点配置已加密保存，不会在管理界面展示
              UUID、密码或其他敏感字段。
            </Text>
          </>
        )}
      </Drawer>
      <Modal
        title="手动添加节点"
        open={manualOpen}
        onCancel={() => setManualOpen(false)}
        onOk={() => void save()}
        confirmLoading={saving}
      >
        <Form
          form={form}
          layout="vertical"
          initialValues={{ protocol: "ss", port: 443, config: "{}" }}
        >
          <Form.Item name="name" label="节点名称" rules={[{ required: true }]}>
            <Input />
          </Form.Item>
          <Row gutter={12}>
            <Col span={12}>
              <Form.Item name="protocol" label="协议">
                <Select
                  options={["ss", "vmess", "vless", "trojan"].map((value) => ({
                    value,
                    label: value.toUpperCase(),
                  }))}
                />
              </Form.Item>
            </Col>
            <Col span={12}>
              <Form.Item name="port" label="端口" rules={[{ required: true }]}>
                <Input type="number" />
              </Form.Item>
            </Col>
          </Row>
          <Form.Item name="server" label="服务器" rules={[{ required: true }]}>
            <Input />
          </Form.Item>
          <Form.Item name="region" label="地区">
            <Input />
          </Form.Item>
          <Form.Item
            name="config"
            label="配置 JSON"
            rules={[{ required: true }]}
          >
            <Input.TextArea rows={4} />
          </Form.Item>
        </Form>
      </Modal>
    </>
  );
}

function SettingsView() {
  return (
    <Row gutter={[18, 18]}>
      <Col xs={24} lg={14}>
        <Card
          className="section-card"
          title={<SectionTitle eyebrow="SYSTEM" title="服务状态" />}
        >
          <List>
            <List.Item extra={<Tag color="success">运行正常</Tag>}>
              API 服务
            </List.Item>
            <List.Item extra={<Tag color="success">已连接</Tag>}>
              SQLite 数据库
            </List.Item>
            <List.Item extra={<Tag color="processing">已启用</Tag>}>
              订阅文件存储
            </List.Item>
          </List>
        </Card>
      </Col>
      <Col xs={24} lg={10}>
        <Card
          className="section-card"
          title={<SectionTitle eyebrow="SECURITY" title="访问控制" />}
        >
          <Space direction="vertical">
            <Text>所有管理操作均需要 JWT 鉴权。</Text>
            <Text type="secondary">
              生产环境请使用强随机 JWT 密钥并通过 HTTPS 访问。
            </Text>
          </Space>
        </Card>
      </Col>
    </Row>
  );
}

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
