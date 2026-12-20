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
import { SegmentedControl, Select } from '@/components/ui/mellow';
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
              <SegmentedControl
                size="md"
                aria-label="抓取分支模式"
                value={branchMode}
                onValueChange={(value) => {
                  const next = value as BranchMode;
                  setBranchMode(next);
                  if (next === 'specific' && !branchValue && branchOptions[0]) {
                    setBranchValue(branchOptions[0]);
                  }
                  setFormErrors((prev) => ({ ...prev, branch: undefined }));
                }}
                options={[
                  { value: 'current', label: '仅当前分支' },
                  { value: 'all', label: '全部分支（推荐，不漏提交）' },
                  { value: 'specific', label: '指定分支' },
                ]}
              />
              {branchMode === 'specific' && (
                <>
                  <Select
                    size="lg"
                    aria-label="选择指定分支"
                    aria-invalid={Boolean(formErrors.branch)}
                    placeholder={loadingGitMeta ? '正在读取分支列表…' : '选择分支'}
                    triggerClassName={cn('font-mono text-xs', formErrors.branch && SETTINGS_INPUT_ERR)}
                    value={branchValue}
                    onValueChange={(value) => {
                      setBranchValue(value);
                      setFormErrors((prev) => ({ ...prev, branch: undefined }));
                    }}
                    options={branchOptions.map((b) => ({
                      value: b,
                      label: b,
                      itemClassName: 'font-mono text-xs',
                    }))}
                  />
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
              <SegmentedControl
                size="md"
                aria-label="统计作者模式"
                value={authorMode}
                onValueChange={(value) => {
                  const next = value as AuthorMode;
                  setAuthorMode(next);
                  if (next === 'specific' && !authorValue && authorOptions[0]) {
                    setAuthorValue(authorOptions[0]);
                  }
                  setFormErrors((prev) => ({ ...prev, author: undefined }));
                }}
                options={[
                  { value: 'inherit', label: '继承全局作者筛选' },
                  { value: 'all', label: '全部作者' },
                  { value: 'specific', label: '指定作者' },
                ]}
              />
              {authorMode === 'specific' ? (
                <>
                  <Select
                    size="lg"
                    aria-label="选择指定作者"
                    aria-invalid={Boolean(formErrors.author)}
                    placeholder={loadingGitMeta ? '正在读取作者列表…' : '选择作者'}
                    triggerClassName={cn(formErrors.author && SETTINGS_INPUT_ERR)}
                    value={authorValue}
                    onValueChange={(value) => {
                      setAuthorValue(value);
                      setFormErrors((prev) => ({ ...prev, author: undefined }));
                    }}
                    options={authorOptions.map((a) => ({ value: a, label: a }))}
                  />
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
