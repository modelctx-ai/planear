import { tr } from "../lib/i18n.ts";
import { Dialog } from "../ui/dialog.tsx";
import { ALT, MOD } from "../ui/keys.ts";
import { openDialog } from "../ui/overlay.tsx";

const GROUPS: [string, [keys: string, name: string][]][] = [
  [
    tr("通用", "General"),
    [
      [`${MOD} K`, tr("搜索与命令", "Search and commands")],
      ["C", tr("新建任务", "New issue")],
      [`${ALT} C`, tr("从模板新建任务", "New issue from template")],
      ["?", tr("快捷键", "Keyboard shortcuts")],
      [`${MOD} ↵`, tr("提交", "Submit")],
    ],
  ],
  [
    tr("前往", "Go to"),
    [
      ["G H", tr("等我处理", "Needs attention")],
      ["G I", tr("收件箱", "Inbox")],
      ["G M", tr("我的任务", "My issues")],
      ["G A", tr("活跃的任务", "Active issues")],
      ["G B", tr("待整理的任务", "Backlog")],
      ["G E", tr("所有任务", "All issues")],
      ["G P", tr("项目", "Projects")],
      ["G D", tr("文档", "Documents")],
      ["G S", tr("设置", "Settings")],
      ["G X", tr("归档", "Archive")],
    ],
  ],
  [
    tr("打开", "Open"),
    [
      ["O I", tr("任务", "Issue")],
      ["O P", tr("项目", "Project")],
      ["O T", tr("团队", "Team")],
      ["O C", tr("周期", "Cycle")],
      ["O V", tr("视图", "View")],
      ["O F", tr("收藏", "Favorite")],
      ["O U", tr("成员", "Member")],
      ["O D", tr("文档", "Document")],
    ],
  ],
  [
    tr("列表", "Lists"),
    [
      ["F", tr("筛选", "Filter")],
      ["⇧ V", tr("显示选项", "Display options")],
      [`${MOD} B`, tr("切换列表与看板", "Switch list and board")],
      ["[", tr("收起或展开侧栏", "Toggle sidebar")],
      ["]", tr("收起或展开统计", "Toggle breakdown")],
      ["T", tr("折叠或展开分组", "Collapse or expand group")],
      [`${ALT} T`, tr("折叠或展开全部分组", "Collapse or expand all groups")],
      [`${MOD} ← →`, tr("看板中移到相邻的列", "Move to next column on boards")],
      ["J K", tr("下移、上移", "Move down, up")],
      ["↵", tr("打开", "Open")],
      [tr("空格", "Space"), tr("预览", "Preview")],
      ["X", tr("选择", "Select")],
      ["⇧ ↓", tr("连续选择", "Extend selection")],
      [`${MOD} A`, tr("全选", "Select all")],
      ["Esc", tr("取消选择", "Clear selection")],
      [`${ALT} ↑ ↓`, tr("手动排序时移动", "Move in manual order")],
    ],
  ],
  [
    tr("任务", "Issues"),
    [
      ["S", tr("改变状态", "Change status")],
      ["A", tr("指派给", "Assign to")],
      ["I", tr("指派给我", "Assign to me")],
      ["P", tr("设置优先级", "Set priority")],
      ["L", tr("标签", "Labels")],
      ["⇧ S", tr("关注", "Follow")],
      ["⇧ D", tr("截止日期", "Due date")],
      ["⇧ H", tr("提醒我", "Remind me")],
      ["⇧ C", tr("周期", "Cycle")],
      ["⇧ M", tr("里程碑", "Milestone")],
      [`${MOD} ⇧ O`, tr("新建子任务", "New sub-issue")],
      ["M B", tr("被某条任务阻塞", "Mark as blocked by")],
      ["M X", tr("阻塞某条任务", "Mark as blocking")],
      ["M R", tr("添加相关任务", "Add related issue")],
      ["M M", tr("标为重复", "Mark as duplicate")],
      [`${MOD} ⇧ M`, tr("移到其他项目", "Move to project")],
      [`${MOD} .`, tr("复制编号", "Copy ID")],
      [`${MOD} ⇧ ,`, tr("复制链接", "Copy link")],
      [`${MOD} ⇧ .`, tr("复制分支名", "Copy branch name")],
      [`${MOD} ⌫`, tr("删除", "Delete")],
    ],
  ],
  [
    tr("收件箱", "Inbox"),
    [
      ["U", tr("标为未读或已读", "Mark as unread or read")],
      ["H", tr("稍后提醒", "Snooze")],
      ["⌫", tr("移除", "Remove")],
    ],
  ],
];

export const openShortcuts = () =>
  openDialog(
    <Dialog title={tr("快捷键", "Keyboard shortcuts")}>
      <div className="shortcuts">
        {GROUPS.map(([name, keys]) => (
          <section key={name}>
            <h3>{name}</h3>
            <dl>
              {keys.map(([combo, label]) => (
                <div key={combo}>
                  <dt>{label}</dt>
                  <dd>
                    {combo.split(/ +/).map((key) => (
                      <kbd key={key}>{key}</kbd>
                    ))}
                  </dd>
                </div>
              ))}
            </dl>
          </section>
        ))}
      </div>
    </Dialog>,
  );
