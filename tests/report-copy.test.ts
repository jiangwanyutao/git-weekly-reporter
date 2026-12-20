import test from 'node:test';
import assert from 'node:assert/strict';
import { parseDingTalkWeeklyReport } from '../src/lib/dingtalk-fill/parser.ts';
import {
  extractReportLeadingSection,
  extractReportTrailingSections,
  parseReportGroups,
} from '../src/lib/agent/citations.ts';
import {
  extractReportCopyData,
  parseTrailingBlocks,
  resolveGroupItemCopyTexts,
  stripReportInlineMarkdown,
} from '../src/lib/report-copy.ts';

// 真实研发四组周报样本（2 个项目、共 25 条工作内容 + 底部 3 个字段）
const REAL_RD4_WEEKLY_REPORT = `**周报周期：** 2026-12-14 - 2026-12-18

**工作内容情况：**

**【科研管理赋能平台】**
1. **AI 助手接入真实科研数据：** 申报预检、写作助手、统计分析和病历检索不再使用演示数据，科研人员可以在助手内直接完成这些工作，减少在多个页面之间来回切换。
2. **AI 助手按权限取数并可回溯引用：** 助手只会调用当前用户有权查看的数据，回答中的引用可以逐条追溯来源，避免越权查看数据，也让结论有据可查。
3. **AI 助手界面与设置整合：** 对话区、运行过程查看和设置弹窗重新整理，模型配置与数据源偏好集中到一处，并按用户保存，换设备后不用重新设置。
4. **登录页按设计稿重做：** 登录页整体对齐设计稿，接入真实登录与验证码，去掉示例分机号和版本号等占位内容，并支持 7 天内免登录，减少重复输入账号密码。
5. **启动与暗色模式体验修复：** 新增启动加载画面，消除暗色模式下刷新时出现的白屏闪烁。
6. **工作台与待办统一汇总：** 工作台概览、我的待办、截止日程、办事大厅、通知公告和消息中心按新设计改版，个人待办由后台统一汇总，用户不必再到各业务页面分别查找。
7. **项目与合同业务改版：** 项目台账、申报立项、评审组织、中检结题、横向合同、质控巡检和代办授权按新设计改版；代办人可以查看被授权代办的项目，被代办人不必再线下转交材料。
8. **伦理与临床业务改版：** 伦理受理审查、审查会议、批件意见函、跟踪审查、人遗与继续医学教育按新设计改版，审查流程中的各环节在同一处完成。
9. **经费业务改版：** 经费卡、到账认领、支出报销、经费外拨、绩效分配与预算调整按新设计改版，经费相关操作集中呈现。
10. **成果业务改版：** 成果库、审核认领、采集期刊、专利年费、奖励申报、转化与诚信按新设计改版。
11. **资源与考核业务改版：** 科研画像、专家库、科研平台、考核批次、成果分摊、奖励核算按新设计改版。
12. **统计报表改版：** 科研驾驶舱、统计报表和经费执行报表按新设计改版，管理层查看科研与经费情况更直观。
13. **系统管理与个人中心改版：** 用户、部门、角色权限、菜单、字典参数、文件、监控日志和个人中心按新设计改版。
14. **科室与岗位改用医院组织结构：** 科室和岗位改为对接医院现有组织结构，人员归属与实际组织保持一致，减少重复维护。
15. **编号改为可读形式：** 旧项目编号和经费卡号改为可读编号，业务人员看编号即可辨认归属，不用再对照编码表。
16. **业务下拉选项统一取自数据字典：** 科研业务中的各类下拉选项改由数据字典统一提供，后续调整选项不必逐页修改。
17. **全局搜索、语音输入与实时数据源接入：** 平台支持全局搜索、语音输入，AI 数据源改为实时获取，查找信息和录入内容更省事。
18. **文件存储与上传校验完善：** 系统文件改用对象存储，并补充上传大小校验和字典启停状态，降低文件丢失和误传风险。
19. **导航与界面细节修复：** 侧栏去掉重复的 AI 入口并合并系统管理分组，修复悬浮导航快速划出后不收起、长页面滚动后顶部导航显示、窄屏横向溢出、表头暗色残留灰底等问题。
20. **报错提示统一为中文：** 默认区域固定为简体中文，后台报错统一转为中文提示，用户遇到问题能直接看懂原因。
21. **头像与手机号校验修复：** 修复个人头像不显示和手机号校验错误的问题。
22. **前端目录整理与无用组件清理：** 前端按业务领域重新整理目录并删除未用组件，后续开发定位代码更快，也减少维护负担。

**【生成式his】**
1. **院区夜景灯光修复：** 修复新增参数化大楼、自定义标牌和院区路灯在夜晚不亮灯的问题，夜间院区展示更完整。
2. **昼夜切换全屏同步修复：** 修复三维外部建模与 CAD 建模在昼夜切换时未全屏同步、夜间控件白底的问题，切换后画面与控件表现一致。
3. **院区全景缩放与构图优化：** 院区全景支持缩小到 0.45 倍，并优化顶部菜单栏留白，查看整体院区时视野更完整。

**项目耗时：** 科研管理赋能平台/生成式his，40 小时
**下周工作简单说明：** 继续处理科研管理赋能平台/生成式his需求
**总工时：** 40`;

test('report-copy: 真实研发四组周报每条复制文本与 parser.ts 逐条完全一致，底部 3 字段一致', () => {
  const parsed = parseDingTalkWeeklyReport(REAL_RD4_WEEKLY_REPORT);
  const groups = parseReportGroups(REAL_RD4_WEEKLY_REPORT);
  const copyData = extractReportCopyData(REAL_RD4_WEEKLY_REPORT, 'weekly');
  const resolvedItems = resolveGroupItemCopyTexts(groups, copyData, 'weekly');

  assert.equal(parsed.format, 'rd4_template');
  assert.equal(groups.length, 2);
  assert.equal(parsed.workItems.length, 25);
  assert.equal(resolvedItems.length, parsed.workItems.length);

  // 逐条严格比对：必须与钉钉填写用的 workItems 完全一致（无序号、无 Markdown 标记、无提交哈希）
  for (let i = 0; i < parsed.workItems.length; i += 1) {
    assert.equal(resolvedItems[i], parsed.workItems[i], `第 ${i + 1} 条与 parser.ts 不一致`);
    assert.equal(resolvedItems[i].includes('**'), false, `第 ${i + 1} 条不应包含 Markdown 粗体标记`);
    assert.equal(/^\d+[.、)]\s/.test(resolvedItems[i]), false, `第 ${i + 1} 条不应带序号`);
  }

  // 每个项目首条带【项目名】换行，同项目其余条目不重复带项目名
  assert.ok(resolvedItems[0].startsWith('【科研管理赋能平台】\nAI 助手接入真实科研数据：'));
  assert.ok(resolvedItems[1].startsWith('AI 助手按权限取数并可回溯引用：'));
  assert.ok(resolvedItems[22].startsWith('【生成式his】\n院区夜景灯光修复：'));
  assert.ok(resolvedItems[23].startsWith('昼夜切换全屏同步修复：'));

  // 底部 3 个字段与 parser.ts 完全一致
  const trailing = extractReportTrailingSections(REAL_RD4_WEEKLY_REPORT);
  const blocks = parseTrailingBlocks(trailing, copyData);
  const byKey = new Map(
    blocks.filter((b) => b.type === 'bottomField').map((b) => [b.key, b.copyText]),
  );

  assert.equal(byKey.get('projectHours'), parsed.projectHoursText);
  assert.equal(byKey.get('nextWeek'), parsed.nextWeekSummary);
  assert.equal(byKey.get('totalHours'), parsed.totalHours);
  assert.equal(byKey.get('projectHours'), '科研管理赋能平台/生成式his，40 小时');
  assert.equal(byKey.get('nextWeek'), '继续处理科研管理赋能平台/生成式his需求');
  assert.equal(byKey.get('totalHours'), '40');
});

test('report-copy: 月度/年度总结保留概况与尾部脉络/下阶段重点，条目复制为纯文本且不加项目前缀', () => {
  const yearlySample = `**年度概况：**
2026 年围绕核心系统推进，覆盖 34 周、累计 5570 条提交。

**主要成果（按项目）：**

**【生成式 HIS】**
1. **物资资产全链路交付：** 完成采购、库存与固定资产模块迁移。
2. **三维院区升级：** 支持夜间模式与业务发布。

**季度脉络：**
- **Q1-Q2：** 完成核心框架搭建。
- **Q3-Q4：** 平台化收口。

**下阶段重点：**
1. **验收收敛：** 推进已交付模块验收。
2. **质量门禁：** 固化自动化测试流程。`;

  const leading = extractReportLeadingSection(yearlySample);
  assert.ok(leading.includes('年度概况'));
  assert.equal(leading.includes('主要成果（按项目）'), false);

  const groups = parseReportGroups(yearlySample);
  assert.equal(groups.length, 1);
  assert.equal(groups[0].name, '生成式 HIS');
  assert.equal(groups[0].items.length, 2);

  const copyData = extractReportCopyData(yearlySample, 'yearly');
  const resolved = resolveGroupItemCopyTexts(groups, copyData, 'yearly');
  assert.deepEqual(resolved, [
    '物资资产全链路交付： 完成采购、库存与固定资产模块迁移。',
    '三维院区升级： 支持夜间模式与业务发布。',
  ]);

  const trailing = extractReportTrailingSections(yearlySample);
  assert.ok(trailing.includes('季度脉络'));
  assert.ok(trailing.includes('下阶段重点'));

  assert.equal(
    stripReportInlineMarkdown('**标题：** 使用 `code` 与 [链接](https://example.com)'),
    '标题： 使用 code 与 链接',
  );
});
