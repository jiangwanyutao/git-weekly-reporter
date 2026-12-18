import { CircleAlertIcon, TriangleAlertIcon } from '@animateicons/react/lucide';
import { hasCommitsVariable } from '@/store/prompt-templates';
import { cn } from '@/lib/utils';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import {
  SETTINGS_BTN,
  SETTINGS_BTN_PRIMARY,
  SETTINGS_DIALOG_CONTENT,
  SETTINGS_INPUT,
  SETTINGS_INPUT_ERR,
} from './shared';

export type TemplateDialogState =
  | {
      mode: 'new' | 'save-custom';
      name: string;
      description: string;
      content: string;
      nameError: string | null;
    }
  | {
      mode: 'rename';
      id: string;
      name: string;
      nameError: string | null;
    };

interface Props {
  dialog: TemplateDialogState | null;
  onChange: (next: TemplateDialogState | null) => void;
  onSubmit: () => void;
}

export function PromptTemplateDialog({ dialog, onChange, onSubmit }: Props) {
  return (
    <Dialog open={Boolean(dialog)} onOpenChange={(open) => !open && onChange(null)}>
      <DialogContent
        className={cn(
          dialog?.mode === 'rename' ? 'sm:max-w-[460px]' : 'sm:max-w-[680px]',
          SETTINGS_DIALOG_CONTENT,
        )}
      >
        <DialogHeader>
          <DialogTitle className="text-base font-semibold text-[var(--sp-ink)]">
            {dialog?.mode === 'rename'
              ? '重命名模板'
              : dialog?.mode === 'save-custom'
                ? '保存为模板'
                : '新建模板'}
          </DialogTitle>
          {dialog?.mode !== 'rename' && (
            <DialogDescription className="text-[13px] text-[var(--sp-ink-3)]">
              新模板保存在「我的模板」里
            </DialogDescription>
          )}
        </DialogHeader>

        {dialog && (
          <div className="flex flex-col gap-4 py-1">
            <div className="flex flex-col gap-1.5">
              <label htmlFor="tpl-dlg-name" className="text-[13px] font-medium">
                模板名称
              </label>
              <input
                id="tpl-dlg-name"
                autoFocus
                maxLength={30}
                value={dialog.name}
                onChange={(e) => onChange({ ...dialog, name: e.target.value, nameError: null })}
                onKeyDown={(e) => e.key === 'Enter' && dialog.mode === 'rename' && onSubmit()}
                placeholder="例如 给组长看的周报"
                className={cn(SETTINGS_INPUT, dialog.nameError && SETTINGS_INPUT_ERR)}
              />
              {dialog.nameError && (
                <span role="alert" className="flex items-center gap-1.5 text-xs text-[var(--sp-bad)]">
                  <CircleAlertIcon size={14} />
                  {dialog.nameError}
                </span>
              )}
            </div>

            {dialog.mode !== 'rename' && (
              <>
                <div className="flex flex-col gap-1.5">
                  <label htmlFor="tpl-dlg-desc" className="text-[13px] font-medium">
                    说明（可选）
                  </label>
                  <input
                    id="tpl-dlg-desc"
                    maxLength={80}
                    value={dialog.description}
                    onChange={(e) => onChange({ ...dialog, description: e.target.value })}
                    placeholder="一句话说明适合什么场景"
                    className={SETTINGS_INPUT}
                  />
                </div>
                <div className="flex flex-col gap-1.5">
                  <label htmlFor="tpl-dlg-content" className="text-[13px] font-medium">
                    模板内容
                  </label>
                  <textarea
                    id="tpl-dlg-content"
                    rows={10}
                    value={dialog.content}
                    onChange={(e) => onChange({ ...dialog, content: e.target.value })}
                    className={cn(SETTINGS_INPUT, 'h-auto resize-y py-2.5 font-mono text-xs leading-relaxed')}
                  />
                  {hasCommitsVariable(dialog.content) ? (
                    <span className="text-xs text-[var(--sp-ink-3)]">
                      {'{{commits}}'} 会替换成本周的提交记录
                    </span>
                  ) : (
                    <div className="flex items-start gap-2 rounded-[10px] bg-[var(--sp-warn-soft)] px-3 py-2 text-xs text-[var(--sp-warn)]">
                      <TriangleAlertIcon size={14} className="mt-0.5 shrink-0" />
                      <span>内容里没有 {'{{commits}}'}，生成时提交记录不会传给模型。</span>
                    </div>
                  )}
                </div>
              </>
            )}
          </div>
        )}

        <DialogFooter className="mt-2 gap-2">
          <button type="button" className={SETTINGS_BTN} onClick={() => onChange(null)}>
            取消
          </button>
          <button type="button" className={SETTINGS_BTN_PRIMARY} onClick={onSubmit}>
            {dialog?.mode === 'rename'
              ? '保存'
              : dialog?.mode === 'save-custom'
                ? '保存模板'
                : '创建模板'}
          </button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
