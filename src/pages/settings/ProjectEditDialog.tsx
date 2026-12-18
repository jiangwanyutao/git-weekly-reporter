import { useEffect, useMemo, useState } from 'react';
import { CircleAlertIcon } from '@animateicons/react/lucide';
import { toast } from '@yusufceng1z/ding-react';
import { getProjectAuthors, getProjectBranches } from '@/lib/git';
import { cn } from '@/lib/utils';
import type { AuthorMode, BranchMode, Project } from '@/types';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import {
  SETTINGS_BTN,
  SETTINGS_BTN_PRIMARY,
  SETTINGS_DIALOG_CONTENT,
  SETTINGS_INPUT,
  SETTINGS_INPUT_ERR,
} from './shared';

interface Props {
  project: Project | null;
  globalAuthorName: string;
  onClose: () => void;
  onSave: (id: string, patch: Partial<Project>) => void;
}

export function ProjectEditDialog({ project, globalAuthorName, onClose, onSave }: Props) {
  const [aliasInput, setAliasInput] = useState('');
  const [branchMode, setBranchMode] = useState<BranchMode>('all');
  const [branchValue, setBranchValue] = useState('');
  const [authorMode, setAuthorMode] = useState<AuthorMode>('inherit');
  const [authorValue, setAuthorValue] = useState('');
  const [formErrors, setFormErrors] = useState<{ branch?: string; author?: string }>({});
  const [branches, setBranches] = useState<string[]>([]);
  const [authors, setAuthors] = useState<string[]>([]);
  const [loadingGitMeta, setLoadingGitMeta] = useState(false);

  useEffect(() => {
    if (!project) return;
    setAliasInput(project.alias ?? '');
    setBranchMode(project.branchMode ?? 'all');
    setBranchValue(project.branch ?? '');
    setAuthorMode(project.authorMode ?? 'inherit');
    setAuthorValue(project.author ?? '');
    setFormErrors({});

    let cancelled = false;
    setLoadingGitMeta(true);
    setBranches([]);
    setAuthors([]);
    Promise.all([getProjectBranches(project.path), getProjectAuthors(project.path)])
      .then(([branchList, authorList]) => {
        if (cancelled) return;
        setBranches(branchList);
        setAuthors(authorList);
      })
      .catch((error) => console.warn('加载项目分支和作者列表失败:', error))
      .finally(() => {
        if (!cancelled) setLoadingGitMeta(false);
      });
    return () => {
      cancelled = true;
    };
  }, [project]);

  const branchOptions = useMemo(() => {
    if (branchValue && !branches.includes(branchValue)) return [branchValue, ...branches];
    return branches;
  }, [branches, branchValue]);

  const authorOptions = useMemo(() => {
    if (authorValue && !authors.includes(authorValue)) return [authorValue, ...authors];
    return authors;
  }, [authors, authorValue]);

  const handleSave = () => {
    if (!project) return;
    const errors: { branch?: string; author?: string } = {};
    if (branchMode === 'specific' && !branchValue.trim()) errors.branch = '请选择指定分支';
    if (authorMode === 'specific' && !authorValue.trim()) errors.author = '请选择指定作者';
    if (Object.keys(errors).length > 0) {
      setFormErrors(errors);
      return;
    }
    const trimmedAlias = aliasInput.trim();
    onSave(project.id, {
      alias: trimmedAlias || undefined,
      branchMode,
      branch: branchMode === 'specific' ? branchValue.trim() : project.branch,
      authorMode,
      author: authorMode === 'specific' ? authorValue.trim() : project.author,
    });
    toast.success(`已更新「${trimmedAlias || project.name}」`);
    onClose();
  };

  return (
    <Dialog open={Boolean(project)} onOpenChange={(open) => !open && onClose()}>
      <DialogContent className={cn('sm:max-w-[520px]', SETTINGS_DIALOG_CONTENT)}>
        <DialogHeader>
          <DialogTitle className="text-base font-semibold text-[var(--sp-ink)]">编辑项目</DialogTitle>
          <DialogDescription className="truncate font-mono text-xs text-[var(--sp-ink-3)]">
            {project?.path}
          </DialogDescription>
        </DialogHeader>

        {project && (
          <div className="flex flex-col gap-4 py-1">
            <div className="flex flex-col gap-1.5">
              <label htmlFor="edit-proj-alias" className="text-[13px] font-medium text-[var(--sp-ink)]">
                别名
              </label>
              <input
                id="edit-proj-alias"
                className={SETTINGS_INPUT}
                value={aliasInput}
                onChange={(e) => setAliasInput(e.target.value)}
                placeholder={project.name}
              />
            </div>

            <div className="flex flex-col gap-2">
              <span className="text-[13px] font-medium text-[var(--sp-ink)]">抓取分支</span>
              <div className="inline-flex w-fit flex-wrap gap-0.5 rounded-[10px] bg-[var(--sp-sunken)] p-[3px]">
                {(
                  [
                    ['current', '仅当前分支'],
                    ['all', '全部分支（推荐，不漏提交）'],
                    ['specific', '指定分支'],
                  ] as const
                ).map(([value, label]) => (
                  <button
                    key={value}
                    type="button"
                    onClick={() => {
                      setBranchMode(value);
                      if (value === 'specific' && !branchValue && branchOptions[0]) {
                        setBranchValue(branchOptions[0]);
                      }
                      setFormErrors((prev) => ({ ...prev, branch: undefined }));
                    }}
                    className={cn(
                      'h-[30px] rounded-[8px] px-3 text-xs font-medium transition-all',
                      branchMode === value
                        ? 'bg-[var(--sp-surface)] text-[var(--sp-primary-ink)] shadow-[0_1px_2px_rgb(40_30_120/0.12)]'
                        : 'text-[var(--sp-ink-2)] hover:text-[var(--sp-ink)]',
                    )}
                  >
                    {label}
                  </button>
                ))}
              </div>
              {branchMode === 'specific' && (
                <>
                  <Select
                    value={branchValue}
                    onValueChange={(value) => {
                      setBranchValue(value);
                      setFormErrors((prev) => ({ ...prev, branch: undefined }));
                    }}
                  >
                    <SelectTrigger
                      aria-label="选择指定分支"
                      className={cn(
                        'h-9 rounded-[9px] border-[var(--sp-line-2)] bg-[var(--sp-surface)] font-mono text-xs text-[var(--sp-ink)]',
                        formErrors.branch && SETTINGS_INPUT_ERR,
                      )}
                    >
                      <SelectValue placeholder={loadingGitMeta ? '正在读取分支列表…' : '选择分支'} />
                    </SelectTrigger>
                    <SelectContent>
                      {branchOptions.map((b) => (
                        <SelectItem key={b} value={b} className="font-mono text-xs">
                          {b}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                  {formErrors.branch && (
                    <span className="flex items-center gap-1.5 text-xs text-[var(--sp-bad)]">
                      <CircleAlertIcon size={14} />
                      {formErrors.branch}
                    </span>
                  )}
                </>
              )}
            </div>

            <div className="flex flex-col gap-2">
              <span className="text-[13px] font-medium text-[var(--sp-ink)]">统计作者</span>
              <div className="inline-flex w-fit flex-wrap gap-0.5 rounded-[10px] bg-[var(--sp-sunken)] p-[3px]">
                {(
                  [
                    ['inherit', '继承全局作者筛选'],
                    ['all', '全部作者'],
                    ['specific', '指定作者'],
                  ] as const
                ).map(([value, label]) => (
                  <button
                    key={value}
                    type="button"
                    onClick={() => {
                      setAuthorMode(value);
                      if (value === 'specific' && !authorValue && authorOptions[0]) {
                        setAuthorValue(authorOptions[0]);
                      }
                      setFormErrors((prev) => ({ ...prev, author: undefined }));
                    }}
                    className={cn(
                      'h-[30px] rounded-[8px] px-3 text-xs font-medium transition-all',
                      authorMode === value
                        ? 'bg-[var(--sp-surface)] text-[var(--sp-primary-ink)] shadow-[0_1px_2px_rgb(40_30_120/0.12)]'
                        : 'text-[var(--sp-ink-2)] hover:text-[var(--sp-ink)]',
                    )}
                  >
                    {label}
                  </button>
                ))}
              </div>
              {authorMode === 'specific' ? (
                <>
                  <Select
                    value={authorValue}
                    onValueChange={(value) => {
                      setAuthorValue(value);
                      setFormErrors((prev) => ({ ...prev, author: undefined }));
                    }}
                  >
                    <SelectTrigger
                      aria-label="选择指定作者"
                      className={cn(
                        'h-9 rounded-[9px] border-[var(--sp-line-2)] bg-[var(--sp-surface)] text-[13px] text-[var(--sp-ink)]',
                        formErrors.author && SETTINGS_INPUT_ERR,
                      )}
                    >
                      <SelectValue placeholder={loadingGitMeta ? '正在读取作者列表…' : '选择作者'} />
                    </SelectTrigger>
                    <SelectContent>
                      {authorOptions.map((a) => (
                        <SelectItem key={a} value={a}>
                          {a}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                  {formErrors.author && (
                    <span className="flex items-center gap-1.5 text-xs text-[var(--sp-bad)]">
                      <CircleAlertIcon size={14} />
                      {formErrors.author}
                    </span>
                  )}
                </>
              ) : (
                <span className="text-xs text-[var(--sp-ink-3)]">
                  {authorMode === 'inherit'
                    ? `当前全局作者：${globalAuthorName.trim() || '所有人'}`
                    : '统计这个仓库里所有人的提交'}
                </span>
              )}
            </div>
          </div>
        )}

        <DialogFooter className="mt-2 gap-2">
          <button type="button" className={SETTINGS_BTN} onClick={onClose}>
            取消
          </button>
          <button type="button" className={SETTINGS_BTN_PRIMARY} onClick={handleSave}>
            保存
          </button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
