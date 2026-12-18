import type { Project } from '../types/index.ts';

// 缺省视为启用，兼容没有 enabled 字段的老数据
export function isProjectEnabled(project: Pick<Project, 'enabled'>): boolean {
  return project.enabled !== false;
}

// 过滤出参与周报统计的启用项目
export function filterEnabledProjects<T extends Pick<Project, 'enabled'>>(projects: T[]): T[] {
  return projects.filter(isProjectEnabled);
}

// 统计项目总数、启用数与停用数
export function countProjectStatus(projects: Pick<Project, 'enabled'>[]): {
  total: number;
  enabled: number;
  disabled: number;
} {
  const enabled = projects.filter(isProjectEnabled).length;
  return {
    total: projects.length,
    enabled,
    disabled: projects.length - enabled,
  };
}
