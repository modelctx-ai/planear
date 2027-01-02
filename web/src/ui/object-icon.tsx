import {
  BookOpen,
  Bot,
  Box,
  Briefcase,
  Bug,
  Building2,
  Calendar,
  ChartNoAxesColumn,
  Clock,
  Cloud,
  Code,
  Coffee,
  Compass,
  Cpu,
  Database,
  FileText,
  Flag,
  Flame,
  FlaskConical,
  Gamepad2,
  Gift,
  GitBranch,
  Globe,
  Heart,
  House,
  Image,
  KeyRound,
  Layers,
  LayoutTemplate,
  Leaf,
  Lightbulb,
  Lock,
  type LucideIcon,
  Mail,
  Map as MapIcon,
  Megaphone,
  MessageCircle,
  Monitor,
  Music,
  Palette,
  PenTool,
  Plane,
  Puzzle,
  Rocket,
  Server,
  Settings,
  Shield,
  ShoppingCart,
  Smartphone,
  SquareTerminal,
  Star,
  Target,
  UsersRound,
  Video,
  Wallet,
  Wrench,
  Zap,
} from "lucide-react";
import { type CSSProperties, useState } from "react";
import type { ColorName, IconName } from "../../../src/contract/index.ts";
import { tr } from "../lib/i18n.ts";
import { type Menu, showMenu } from "./overlay.tsx";

const ICONS: Record<IconName, [icon: LucideIcon, name: string]> = {
  box: [Box, tr("盒子", "Box")],
  team: [UsersRound, tr("团队", "Team")],
  layers: [Layers, tr("图层", "Layers")],
  rocket: [Rocket, tr("火箭", "Rocket")],
  target: [Target, tr("靶心", "Target")],
  flag: [Flag, tr("旗子", "Flag")],
  star: [Star, tr("星星", "Star")],
  heart: [Heart, tr("爱心", "Heart")],
  bolt: [Zap, tr("闪电", "Bolt")],
  flame: [Flame, tr("火焰", "Flame")],
  bulb: [Lightbulb, tr("灯泡", "Light bulb")],
  bug: [Bug, tr("虫子", "Bug")],
  code: [Code, tr("代码", "Code")],
  terminal: [SquareTerminal, tr("终端", "Terminal")],
  git_branch: [GitBranch, tr("分支", "Branch")],
  database: [Database, tr("数据库", "Database")],
  server: [Server, tr("服务器", "Server")],
  cloud: [Cloud, tr("云", "Cloud")],
  cpu: [Cpu, tr("芯片", "Chip")],
  robot: [Bot, tr("机器人", "Robot")],
  globe: [Globe, tr("地球", "Globe")],
  phone: [Smartphone, tr("手机", "Phone")],
  monitor: [Monitor, tr("显示器", "Monitor")],
  layout: [LayoutTemplate, tr("布局", "Layout")],
  palette: [Palette, tr("调色板", "Palette")],
  pen: [PenTool, tr("钢笔", "Pen")],
  image: [Image, tr("图片", "Image")],
  video: [Video, tr("视频", "Video")],
  music: [Music, tr("音乐", "Music")],
  book: [BookOpen, tr("书", "Book")],
  file: [FileText, tr("文件", "File")],
  mail: [Mail, tr("邮件", "Mail")],
  chat: [MessageCircle, tr("聊天", "Chat")],
  megaphone: [Megaphone, tr("喇叭", "Megaphone")],
  calendar: [Calendar, tr("日历", "Calendar")],
  clock: [Clock, tr("时钟", "Clock")],
  chart: [ChartNoAxesColumn, tr("图表", "Chart")],
  wallet: [Wallet, tr("钱包", "Wallet")],
  cart: [ShoppingCart, tr("购物车", "Cart")],
  gift: [Gift, tr("礼物", "Gift")],
  briefcase: [Briefcase, tr("公文包", "Briefcase")],
  building: [Building2, tr("大楼", "Building")],
  home: [House, tr("房子", "Home")],
  map: [MapIcon, tr("地图", "Map")],
  compass: [Compass, tr("指南针", "Compass")],
  key: [KeyRound, tr("钥匙", "Key")],
  lock: [Lock, tr("锁", "Lock")],
  shield: [Shield, tr("盾牌", "Shield")],
  wrench: [Wrench, tr("扳手", "Wrench")],
  gear: [Settings, tr("齿轮", "Gear")],
  flask: [FlaskConical, tr("烧瓶", "Flask")],
  puzzle: [Puzzle, tr("拼图", "Puzzle")],
  leaf: [Leaf, tr("叶子", "Leaf")],
  coffee: [Coffee, tr("咖啡", "Coffee")],
  plane: [Plane, tr("飞机", "Plane")],
  gamepad: [Gamepad2, tr("手柄", "Gamepad")],
};

const COLORS: Record<ColorName, string> = {
  gray: tr("灰色", "Gray"),
  indigo: tr("靛蓝", "Indigo"),
  blue: tr("蓝色", "Blue"),
  teal: tr("青色", "Teal"),
  green: tr("绿色", "Green"),
  yellow: tr("黄色", "Yellow"),
  orange: tr("橙色", "Orange"),
  red: tr("红色", "Red"),
  pink: tr("粉色", "Pink"),
  purple: tr("紫色", "Purple"),
};

export interface Look {
  icon?: IconName | null | undefined;
  color?: ColorName | null | undefined;
}
/** 没有设置图标时各类对象用的图标。 */
const DEFAULTS = { project: "box", team: "team", view: "layers" } as const;
export type Kind = keyof typeof DEFAULTS;

export const tint = (color: ColorName | null | undefined) =>
  ({ "--tint": `var(--tint-${color ?? "gray"})` }) as CSSProperties;

/** 项目、团队、视图的图标。还没读到时用默认的。 */
export function ObjectIcon({
  kind,
  of: look,
  title,
}: {
  kind: Kind;
  of?: Look | null | undefined;
  title?: string;
}) {
  const [Icon] = ICONS[look?.icon ?? DEFAULTS[kind]];
  return (
    <Icon
      className="tinted"
      style={tint(look?.color)}
      {...(title && { role: "img", "aria-label": title })}
    />
  );
}

export const Colors = ({
  value,
  onChange,
}: {
  value: ColorName;
  onChange: (color: ColorName) => void;
}) => (
  <fieldset
    className="colors"
    aria-label={tr("颜色", "Color")}
    // 焦点留在输入框，在菜单里可接着用方向键选图标。
    onMouseDown={(event) => event.preventDefault()}
  >
    {(Object.keys(COLORS) as ColorName[]).map((name) => (
      <button
        key={name}
        type="button"
        aria-label={COLORS[name]}
        title={COLORS[name]}
        aria-pressed={name === value}
        style={tint(name)}
        onClick={() => onChange(name)}
      />
    ))}
  </fieldset>
);

/** 上方选颜色，下方选图标。选颜色后不关闭，可接着选图标。 */
function lookMenu(kind: Kind, look: Look, save: (change: Look) => unknown): Menu {
  let { color } = look;
  // 颜色和图标接连选时，后一次等前一次存完。
  let last: Promise<unknown> = Promise.resolve();
  const submit = (change: Look) => {
    last = last.then(() => save(change));
  };
  return {
    placeholder: tr("查找图标", "Find an icon"),
    grid: 8,
    head: (refresh) => (
      <Colors
        value={color ?? "gray"}
        onChange={(name) => {
          color = name;
          submit({ color });
          refresh();
        }}
      />
    ),
    items: () =>
      (Object.keys(ICONS) as IconName[]).map((name) => ({
        key: name,
        label: ICONS[name][1],
        icon: <ObjectIcon kind={kind} of={{ icon: name, color }} />,
        selected: name === (look.icon ?? DEFAULTS[kind]),
        run: () => submit({ icon: name }),
      })),
  };
}

export const LookButton = ({
  kind,
  of: look,
  save,
}: {
  kind: Kind;
  of: Look;
  save: (change: Look) => unknown;
}) => (
  <button
    type="button"
    className="bare look"
    aria-label={tr("图标与颜色", "Icon and color")}
    title={tr("图标与颜色", "Icon and color")}
    onClick={(event) => void showMenu(lookMenu(kind, look, save), event.currentTarget)}
  >
    <ObjectIcon kind={kind} of={look} />
  </button>
);

/** 新建表单里的图标，随表单提交。 */
export function LookField({ kind, of = {} }: { kind: Kind; of?: Look }) {
  const [look, setLook] = useState(of);
  return (
    <>
      <LookButton
        kind={kind}
        of={look}
        save={(change) => setLook((now) => ({ ...now, ...change }))}
      />
      <input type="hidden" name="icon" value={look.icon ?? ""} />
      <input type="hidden" name="color" value={look.color ?? ""} />
    </>
  );
}
export const lookOf = (form: FormData) => ({
  icon: (form.get("icon") || null) as IconName | null,
  color: (form.get("color") || null) as ColorName | null,
});
