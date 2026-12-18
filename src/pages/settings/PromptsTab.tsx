import { Fragment, useEffect, useMemo, useState } from 'react';
import {
  CheckIcon,
  CopyIcon,
  PencilIcon,
  SaveIcon,
  TrashIcon,
  TriangleAlertIcon,
} from '@animateicons/react/lucide';
import { toast } from '@yusufceng1z/ding-react';
import {
  CUSTOM_TEMPLATE_ID,
  DEFAULT_TEMPLATE_ID,
  PROMPT_TEMPLATES,
  USER_TEMPLATE_PREFIX,
  type PromptTemplate,
  addUserTemplate,
  hasCommitsVariable,
  removeUserTemplate,
  selectTemplate,
  updateUserTemplate,
  validateTemplateName,
} from '@/store/prompt-templates';
import { cn } from '@/lib/utils';
import type { AppSettings } from '@/types';
import { PromptTemplateDialog, type TemplateDialogState } from './PromptTemplateDialog';
import {
  ConfirmDialog,
  SETTINGS_BTN,
  SETTINGS_BTN_DANGER,
  SETTINGS_BTN_PRIMARY,
  SETTINGS_BTN_SM,
  SETTINGS_CARD,
  SETTINGS_INPUT,
  SettingsChip,
} from './shared';

interface Props {
  settings: AppSettings;
  onSettingsChange: (updater: (prev: AppSettings) => AppSettings) => void;
  editing: boolean;
  onEditingChange: (editing: boolean) => void;
  newDialogRequestId: number;
}

type DisplayTemplate = PromptTemplate & { kind: 'builtin' | 'user' | 'custom-unsaved' };

// 高亮正文里的 {{...}} 模板变量（不拼接 HTML，避免 XSS）
function renderHighlightedContent(content: string) {
  const parts = content.split(/(\{\{[^}]+\}\})/g);
  return parts.map((part, idx) =>
    /^\{\{[^}]+\}\}$/.test(part) ? (
      <span
        key={idx}
        className="rounded-[6px] bg-[var(--sp-primary-soft)] px-1.5 py-[1px] font-mono text-xs text-[var(--sp-primary-ink)]"
      >
        {part}
      </span>
    ) : (
      <Fragment key={idx}>{part}</Fragment>
    ),
  );
}

export function PromptsTab({
  settings,
  onSettingsChange,
  editing,
  onEditingChange,
  newDialogRequestId,
}: Props) {
  const userTemplates = settings.customTemplates ?? [];
  const hasCustomUnsaved = settings.promptTemplateId === CUSTOM_TEMPLATE_ID;

  const allTemplates = useMemo<DisplayTemplate[]>(() => {
    const builtins: DisplayTemplate[] = PROMPT_TEMPLATES.map((t) => ({ ...t, kind: 'builtin' }));
    const mine: DisplayTemplate[] = userTemplates.map((t) => ({ ...t, kind: 'user' }));
    if (hasCustomUnsaved) {
      mine.unshift({
        id: CUSTOM_TEMPLATE_ID,
        name: '未保存为模板的修改',
        description: '当前使用的提示词来自未保存的修改，可保存为自定义模板',
        content: settings.promptTemplate,
        kind: 'custom-unsaved',
      });
    }
    return [...builtins, ...mine];
  }, [userTemplates, hasCustomUnsaved, settings.promptTemplate]);

  const [selectedId, setSelectedId] = useState<string>(
    settings.promptTemplateId || DEFAULT_TEMPLATE_ID,
  );
  const [editBuffer, setEditBuffer] = useState('');
  const [dialog, setDialog] = useState<TemplateDialogState | null>(null);
  const [pendingDelete, setPendingDelete] = useState<DisplayTemplate | null>(null);

  useEffect(() => {
    if (!allTemplates.some((t) => t.id === selectedId)) {
      setSelectedId(settings.promptTemplateId || DEFAULT_TEMPLATE_ID);
      onEditingChange(false);
    }
  }, [allTemplates, selectedId, settings.promptTemplateId, onEditingChange]);

  useEffect(() => {
    if (newDialogRequestId === 0) return;
    if (editing) {
      toast.warning('模板还在编辑中', { description: '先保存或取消，再新建模板' });
      return;
    }
    setDialog({
      mode: 'new',
      name: '',
      description: '',
      content: '请根据下面的提交记录写一份周报：\n\n{{commits}}',
      nameError: null,
    });
  }, [newDialogRequestId, editing]);

  const selectedTemplate = allTemplates.find((t) => t.id === selectedId) ?? allTemplates[0];
  const isCurrent = settings.promptTemplateId === selectedTemplate.id;
  const activeContent = editing ? editBuffer : selectedTemplate.content;
  const hasCommits = hasCommitsVariable(activeContent);

  const handleSelectItem = (id: string) => {
    if (editing && id !== selectedId) {
      toast.warning('模板还在编辑中', { description: '先保存或取消，再查看其他模板' });
      return;
    }
    setSelectedId(id);
  };

  const handleUseSelected = () => {
    if (selectedTemplate.kind === 'custom-unsaved') return;
    onSettingsChange((prev) => selectTemplate(prev, selectedTemplate.id));
    toast.info(`当前模板改为「${selectedTemplate.name}」`, { description: '保存配置后生效' });
  };

  const handleStartEdit = () => {
    if (selectedTemplate.kind !== 'user') return;
    setEditBuffer(selectedTemplate.content);
    onEditingChange(true);
  };

  const handleSaveEdit = () => {
    onSettingsChange((prev) => updateUserTemplate(prev, selectedTemplate.id, { content: editBuffer }));
    onEditingChange(false);
    toast.success('模板内容已更新', { description: '保存配置后生效' });
  };

  const handleSubmitDialog = () => {
    if (!dialog) return;
    const trimmedName = dialog.name.trim();
    if (trimmedName.length > 30) {
      setDialog({ ...dialog, nameError: '模板名称最多 30 字' });
      return;
    }
    const err = validateTemplateName(
      trimmedName,
      userTemplates,
      dialog.mode === 'rename' ? dialog.id : undefined,
    );
    if (err) {
      setDialog({ ...dialog, nameError: err });
      return;
    }

    if (dialog.mode === 'rename') {
      onSettingsChange((prev) => updateUserTemplate(prev, dialog.id, { name: trimmedName }));
      toast.success('模板已重命名', { description: '保存配置后生效' });
      setDialog(null);
      return;
    }

    if (dialog.mode === 'save-custom') {
      let createdId = '';
      onSettingsChange((prev) => {
        const next = addUserTemplate(prev, {
          name: trimmedName,
          description: dialog.description,
          content: dialog.content,
        });
        createdId = next.promptTemplateId ?? '';
        return next;
      });
      if (createdId) setSelectedId(createdId);
      toast.success(`已保存为模板「${trimmedName}」`, { description: '保存配置后生效' });
      setDialog(null);
      return;
    }

    const newTpl: PromptTemplate = {
      id: `${USER_TEMPLATE_PREFIX}${crypto.randomUUID()}`,
      name: trimmedName,
      description: dialog.description.trim(),
      content: dialog.content,
    };
    onSettingsChange((prev) => ({
      ...prev,
      customTemplates: [...(prev.customTemplates ?? []), newTpl],
    }));
    setSelectedId(newTpl.id);
    toast.success(`已创建「${trimmedName}」`, {
      description: '在右侧可以继续编辑，设为当前后生成周报会用它',
    });
    setDialog(null);
  };

  const handleConfirmDelete = () => {
    if (!pendingDelete) return;
    const target = pendingDelete;
    const wasCurrent = settings.promptTemplateId === target.id;
    onSettingsChange((prev) => removeUserTemplate(prev, target.id));
    setSelectedId(wasCurrent ? DEFAULT_TEMPLATE_ID : settings.promptTemplateId || DEFAULT_TEMPLATE_ID);
    toast.success(`已删除「${target.name}」`, {
      description: wasCurrent ? '已改用「按功能归并（默认）」，保存配置后生效' : '保存配置后生效',
    });
  };

  const builtinItems = allTemplates.filter((t) => t.kind === 'builtin');
  const myItems = allTemplates.filter((t) => t.kind !== 'builtin');

  const renderListItem = (item: DisplayTemplate) => {
    const active = selectedTemplate.id === item.id;
    const current = settings.promptTemplateId === item.id;
    return (
      <button
        key={item.id}
        type="button"
        data-template-item={item.id}
        onClick={() => handleSelectItem(item.id)}
        className={cn(
          'flex w-full flex-col gap-[3px] rounded-[10px] border border-transparent px-3 py-[11px] text-left transition-colors',
          active
            ? 'border-[color-mix(in_srgb,var(--sp-primary)_35%,transparent)] bg-[var(--sp-primary-soft)]'
            : 'hover:bg-[var(--sp-surface-2)]',
        )}
      >
        <span className="flex items-center gap-2">
          <b className={cn('min-w-0 flex-1 truncate text-[13px] font-semibold', active ? 'text-[var(--sp-primary-ink)]' : 'text-[var(--sp-ink)]')}>
            {item.name}
          </b>
          {current && <SettingsChip tone="ok"><CheckIcon size={11} />当前</SettingsChip>}
        </span>
        <small className="line-clamp-2 text-xs text-[var(--sp-ink-3)]">{item.description || '没有说明'}</small>
      </button>
    );
  };

  return (
    <div className="sp-prompts-layout grid max-w-[1180px] grid-cols-[320px_minmax(0,1fr)] items-start gap-4">
      <div className={cn(SETTINGS_CARD, 'sp-prompts-list sticky top-0 p-2')}>
        <div className="flex justify-between px-2.5 pb-1.5 pt-2.5 text-[11px] font-medium text-[var(--sp-ink-3)]">
          <span>内置模板</span>
          <span>{builtinItems.length}</span>
        </div>
        <div className="flex flex-col gap-0.5">{builtinItems.map(renderListItem)}</div>

        <div className="mt-1 flex justify-between px-2.5 pb-1.5 pt-2.5 text-[11px] font-medium text-[var(--sp-ink-3)]">
          <span>我的模板</span>
          <span>{myItems.length}</span>
        </div>
        {myItems.length > 0 ? (
          <div className="flex flex-col gap-0.5">{myItems.map(renderListItem)}</div>
        ) : (
          <div className="px-2.5 pb-3 pt-1.5 text-xs text-[var(--sp-ink-3)]">
            还没有自建模板，点右上角「新建模板」
          </div>
        )}
      </div>

      <section data-template-detail className={cn(SETTINGS_CARD, 'sp-prompt-detail flex min-h-[560px] flex-col px-6 py-[22px]')}>
        <div className="sp-prompt-detail-head flex items-start gap-3 border-b border-[var(--sp-line)] pb-4">
          <div className="min-w-0 flex-1">
            <h2 className="flex flex-wrap items-center gap-2 text-lg font-semibold tracking-[-0.01em] text-[var(--sp-ink)]">
              <span>{selectedTemplate.name}</span>
              <SettingsChip tone={selectedTemplate.kind === 'builtin' ? 'default' : selectedTemplate.kind === 'user' ? 'pri' : 'warn'}>
                {selectedTemplate.kind === 'builtin' ? '内置' : selectedTemplate.kind === 'user' ? '我的模板' : '未保存修改'}
              </SettingsChip>
              {isCurrent && <SettingsChip tone="ok"><CheckIcon size={11} />当前使用</SettingsChip>}
              {editing && <SettingsChip tone="warn">编辑中</SettingsChip>}
            </h2>
            <p className="mt-1 text-[13px] text-[var(--sp-ink-3)]">{selectedTemplate.description || '没有说明'}</p>
          </div>

          <div className="sp-prompt-detail-acts ml-auto flex shrink-0 items-center gap-1.5">
            {editing ? (
              <>
                <button type="button" className={SETTINGS_BTN} onClick={() => onEditingChange(false)}>取消</button>
                <button type="button" className={SETTINGS_BTN_PRIMARY} onClick={handleSaveEdit}>
                  <CheckIcon size={14} />保存内容
                </button>
              </>
            ) : selectedTemplate.kind === 'custom-unsaved' ? (
              <button
                type="button"
                className={cn(SETTINGS_BTN_PRIMARY, SETTINGS_BTN_SM)}
                onClick={() =>
                  setDialog({
                    mode: 'save-custom',
                    name: '',
                    description: '从已修改的提示词保存',
                    content: settings.promptTemplate,
                    nameError: null,
                  })
                }
              >
                <SaveIcon size={13} />保存为模板
              </button>
            ) : (
              <>
                {!isCurrent && (
                  <button type="button" className={cn(SETTINGS_BTN_PRIMARY, SETTINGS_BTN_SM)} onClick={handleUseSelected}>
                    设为当前
                  </button>
                )}
                {selectedTemplate.kind === 'builtin' ? (
                  <button
                    type="button"
                    className={cn(SETTINGS_BTN, SETTINGS_BTN_SM)}
                    onClick={() =>
                      setDialog({
                        mode: 'new',
                        name: `${selectedTemplate.name} 副本`.slice(0, 30),
                        description: selectedTemplate.description,
                        content: selectedTemplate.content,
                        nameError: null,
                      })
                    }
                  >
                    <CopyIcon size={13} />复制为新模板
                  </button>
                ) : (
                  <>
                    <button type="button" className={cn(SETTINGS_BTN, SETTINGS_BTN_SM)} onClick={handleStartEdit}>
                      <PencilIcon size={13} />编辑
                    </button>
                    <button
                      type="button"
                      className={cn(SETTINGS_BTN, SETTINGS_BTN_SM)}
                      onClick={() => setDialog({ mode: 'rename', id: selectedTemplate.id, name: selectedTemplate.name, nameError: null })}
                    >
                      重命名
                    </button>
                    <button
                      type="button"
                      aria-label="删除模板"
                      title="删除"
                      className={cn(SETTINGS_BTN_DANGER, SETTINGS_BTN_SM, 'w-7 px-0')}
                      onClick={() => setPendingDelete(selectedTemplate)}
                    >
                      <TrashIcon size={13} />
                    </button>
                  </>
                )}
              </>
            )}
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-3.5 py-3 text-xs text-[var(--sp-ink-3)]">
          <span>约 {activeContent.length} 字</span>
          {hasCommits ? (
            <SettingsChip tone="ok"><CheckIcon size={11} />包含 {'{{commits}}'}</SettingsChip>
          ) : (
            <SettingsChip tone="warn"><TriangleAlertIcon size={11} />缺少 {'{{commits}}'}</SettingsChip>
          )}
          {selectedTemplate.kind === 'builtin' && <span>内置模板不能直接修改，复制后再改</span>}
        </div>

        {editing ? (
          <>
            <textarea
              aria-label="模板内容"
              autoFocus
              value={editBuffer}
              onChange={(e) => setEditBuffer(e.target.value)}
              className={cn(SETTINGS_INPUT, 'min-h-[460px] flex-1 resize-y py-3 font-mono text-[12.5px] leading-relaxed')}
            />
            {!hasCommits && (
              <div className="mt-2.5 flex items-start gap-2 rounded-[10px] bg-[var(--sp-warn-soft)] px-3 py-2.5 text-xs text-[var(--sp-warn)]">
                <TriangleAlertIcon size={15} className="mt-0.5 shrink-0" />
                <span>内容里没有 {'{{commits}}'}，生成时提交记录不会传给模型。</span>
              </div>
            )}
          </>
        ) : (
          <div className="max-h-[600px] flex-1 overflow-auto whitespace-pre-wrap rounded-[12px] border border-[var(--sp-line)] bg-[var(--sp-surface-2)] px-5 py-[18px] text-[13px] leading-[1.75] text-[var(--sp-ink)]">
            {renderHighlightedContent(selectedTemplate.content)}
          </div>
        )}
      </section>

      <PromptTemplateDialog dialog={dialog} onChange={setDialog} onSubmit={handleSubmitDialog} />

      <ConfirmDialog
        open={Boolean(pendingDelete)}
        title={pendingDelete ? `删除「${pendingDelete.name}」？` : ''}
        description={
          pendingDelete && settings.promptTemplateId === pendingDelete.id
            ? '它是当前使用的模板，删除后改用「按功能归并（默认）」'
            : '保存配置后才会真正删除'
        }
        confirmLabel="删除"
        onOpenChange={(open) => !open && setPendingDelete(null)}
        onConfirm={handleConfirmDelete}
      />
    </div>
  );
}
