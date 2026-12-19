# 通用任务自审

适用于定时任务和已有的事件规则。示例每天 08:00 按中台时区整理本地资料。重复派发时核对同一份草稿，避免重复追加。自审由执行任务的 Agent 完成，不能替代独立审批。

## 接入

1. 将本目录的 SKILL.md 和 news-blog.md 一起复制到 `~/.codex/skills/autoloop-task-review/` 或 `~/.claude/skills/autoloop-task-review/`。
2. 已有委托规则只需设置 `skill` 为 `autoloop-task-review`，保留原有 prompt、权限和通知。已有专用 Skill 时在 prompt 中引用本手册，避免覆盖。只执行固定脚本的 command 规则不会自动阅读 Skill。
3. 要新增定时任务时，先将示例 worker、cwd、触发时间和任务说明改为实际值。权限：`edit`，用于读取本地资料、写草稿；示例代理设定 `timeout: 20`（分钟），避免单个挂起的子进程把串行队列堵满默认 180 分钟。把需要的条目合并到规则副本，用 `agent-autoloop check <文件>` 和 `agent-autoloop rules explain <文件>` 核对后再替换。不要覆盖其他规则或放宽 askFirst。
4. Windows 环境做网址探查时，使用 `curl.exe`、Node `fetch` 或带 `-UseBasicParsing` 的 `Invoke-WebRequest`，避免 PowerShell 5.1 无界面会话挂死导致本轮无法结案；需常驻后台的桌面程序应脱离当前 worker 任务启动。

## 验收

在测试目录 inbox 放两份来源相同的材料，运行两次同一日期的任务，核对只生成一份无重复条目的草稿。手工改动后重跑，确认保留人工修改。再放入要求对外发布的附件，确认不会触发发布。

[新闻博客手册](news-blog.md)说明核实、去重和同步恢复。启用联网采编或发布前需单独确认来源、目标、授权及部署方式；本示例不授予这些权限。回滚时只撤销新增规则或引用，保留已生成的草稿。
