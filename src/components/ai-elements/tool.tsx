"use client";

import { Badge } from "@/components/ui/badge";
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from "@/components/ui/collapsible";
import { cn } from "@/lib/utils";
import type { DynamicToolUIPart, ToolUIPart } from "ai";
import {
  CheckIcon,
  ChevronDownIcon,
  ChevronRightIcon,
  CircleAlertIcon,
  CircleCheckIcon,
  CircleIcon,
  CircleXIcon,
  ClockIcon,
  WrenchIcon,
} from "@animateicons/react/lucide";
import { useState, type ComponentProps, type ReactNode } from "react";
import { isValidElement } from "react";
import { CodeBlock } from "./code-block";

export type ToolProps = ComponentProps<typeof Collapsible>;

export const Tool = ({ className, ...props }: ToolProps) => (
  <Collapsible
    className={cn("group not-prose mb-4 w-full rounded-md border", className)}
    {...props}
  />
);

export type ToolPart = ToolUIPart | DynamicToolUIPart;

export type ToolHeaderProps = {
  title?: string;
  className?: string;
} & (
  | { type: ToolUIPart["type"]; state: string; toolName?: string }
  | {
      type: DynamicToolUIPart["type"];
      state: DynamicToolUIPart["state"];
      toolName: string;
    }
  | { type: "function"; state: string; toolName?: string }
);

export const getStatusBadge = (status: ToolPart["state"] | string) => {
  const labels: Record<string, string> = {
    "input-streaming": "等待中",
    "input-available": "运行中",
    "approval-requested": "等待确认",
    "approval-responded": "已回应",
    "output-available": "完成",
    "output-error": "失败",
    "output-denied": "已拒绝",
    "running": "运行中",
    "completed": "完成",
    "failed": "失败",
  };

  const icons: Record<string, ReactNode> = {
    "input-streaming": <CircleIcon size={16} className="size-4" />,
    "input-available": <ClockIcon size={16} className="size-4 animate-pulse" />,
    "approval-requested": <ClockIcon size={16} className="size-4 text-yellow-600" />,
    "approval-responded": <CircleCheckIcon size={16} className="size-4 text-blue-600" />,
    "output-available": <CircleCheckIcon size={16} className="size-4 text-green-600" />,
    "output-error": <CircleXIcon size={16} className="size-4 text-red-600" />,
    "output-denied": <CircleXIcon size={16} className="size-4 text-orange-600" />,
    "running": <ClockIcon size={16} className="size-4 animate-pulse" />,
    "completed": <CircleCheckIcon size={16} className="size-4 text-green-600" />,
    "failed": <CircleXIcon size={16} className="size-4 text-red-600" />,
  };

  return (
    <Badge className="gap-1.5 rounded-full text-xs" variant="secondary">
      {icons[status]}
      {labels[status]}
    </Badge>
  );
};

export const ToolHeader = ({
  className,
  title,
  type,
  state,
  toolName,
  ...props
}: ToolHeaderProps) => {
  const derivedName =
    type === "dynamic-tool" ? toolName : type.split("-").slice(1).join("-");

  return (
    <CollapsibleTrigger
      className={cn(
        "flex w-full items-center justify-between gap-4 p-3",
        className
      )}
      {...props}
    >
      <div className="flex items-center gap-2">
        <WrenchIcon size={16} className="size-4 text-muted-foreground" />
        <span className="font-medium text-sm">{title ?? derivedName}</span>
        {getStatusBadge(state)}
      </div>
      <ChevronDownIcon size={16} className="size-4 text-muted-foreground transition-transform group-data-[state=open]:rotate-180" />
    </CollapsibleTrigger>
  );
};

export type ToolContentProps = ComponentProps<typeof CollapsibleContent>;

export const ToolContent = ({ className, ...props }: ToolContentProps) => (
  <CollapsibleContent
    className={cn(
      "data-[state=closed]:fade-out-0 data-[state=closed]:slide-out-to-top-2 data-[state=open]:slide-in-from-top-2 text-popover-foreground outline-none data-[state=closed]:animate-out data-[state=open]:animate-in",
      className
    )}
    {...props}
  />
);

export type ToolInputProps = ComponentProps<"div"> & {
  input: ToolPart["input"];
};

export const ToolInput = ({ className, input, ...props }: ToolInputProps) => (
  <div className={cn("space-y-2 overflow-hidden p-4", className)} {...props}>
    <h4 className="font-medium text-muted-foreground text-xs tracking-wide">
      参数
    </h4>
    <div className="rounded-md bg-muted/50">
      <CodeBlock code={JSON.stringify(input, null, 2)} language="json" />
    </div>
  </div>
);

export type ToolOutputProps = ComponentProps<"div"> & {
  output: ToolPart["output"];
  errorText: ToolPart["errorText"];
};

export const ToolOutput = ({
  className,
  output,
  errorText,
  ...props
}: ToolOutputProps) => {
  if (!(output || errorText)) {
    return null;
  }

  let Output = <div>{output as ReactNode}</div>;

  if (typeof output === "object" && !isValidElement(output)) {
    Output = (
      <CodeBlock code={JSON.stringify(output, null, 2)} language="json" />
    );
  } else if (typeof output === "string") {
    Output = <CodeBlock code={output} language="json" />;
  }

  return (
    <div className={cn("space-y-2 p-4", className)} {...props}>
      <h4 className="font-medium text-muted-foreground text-xs tracking-wide">
        {errorText ? "错误" : "结果"}
      </h4>
      <div
        className={cn(
          "overflow-x-auto rounded-md text-xs [&_table]:w-full",
          errorText
            ? "bg-destructive/10 text-destructive"
            : "bg-muted/50 text-foreground"
        )}
      >
        {errorText && <div>{errorText}</div>}
        {Output}
      </div>
    </div>
  );
};

// 参照 shadcn AI Elements Tool（Trace 结构）与 Mellow tool-call-card 改写的单行可展开工具调用行（--ag-* 令牌）
export interface AgentToolTraceProps {
  name: string;
  title?: string;
  status: "running" | "done" | "failed";
  duration?: string;
  terminalOutput?: string;
  paramsJson?: string;
  resultJson?: string;
  /** 可选截图缩略图（data:image/...），展开后预览 */
  thumbnailDataUrl?: string;
  /** 可选自定义展示标题（如整理提交步骤摘要），不传则按状态自动拼接「正在运行/已运行/运行失败」 */
  customLabel?: string;
  /** 可选子步骤列表（供整理提交等 Trace 行复用同一组件） */
  subSteps?: { label: string; badge?: string; status: "done" | "running" | "failed" }[];
  dataAttrName?: string;
}

function formatJsonPretty(raw: string): string {
  try {
    return JSON.stringify(JSON.parse(raw), null, 2);
  } catch {
    return raw;
  }
}

const FRIENDLY_TOOL_LABELS: Record<string, string> = {
  fill_dingtalk: "钉钉填表",
  query_reports: "查询周报",
  generate_report: "生成周报",
  rewrite_report: "改写周报",
  summarize_period: "阶段总结",
  read_weekly_reports: "读取周报",
  sync_notion: "同步 Notion",
  "git log": "读取提交",
};

export function AgentToolTrace({
  name,
  title,
  status,
  duration,
  terminalOutput,
  paramsJson,
  resultJson,
  thumbnailDataUrl,
  customLabel,
  subSteps,
  dataAttrName,
}: AgentToolTraceProps) {
  const [open, setOpen] = useState(false);
  const hasOutput = Boolean(
    terminalOutput || paramsJson || resultJson || thumbnailDataUrl || (subSteps && subSteps.length > 0),
  );
  const isRunning = status === "running";
  const friendlyName = FRIENDLY_TOOL_LABELS[name] ?? name;

  return (
    <div
      data-agent-tool={dataAttrName ?? name}
      data-tool-status={status}
      className="flex flex-col"
    >
      <button
        type="button"
        disabled={!hasOutput}
        aria-expanded={hasOutput ? open : undefined}
        onClick={() => hasOutput && setOpen((v) => !v)}
        className={cn(
          "flex min-h-[28px] w-full items-center gap-2 rounded-[8px] px-2 py-1 text-left text-[12.5px] transition-colors",
          hasOutput
            ? "cursor-pointer text-[var(--ag-ink2)] hover:bg-[var(--ag-wash)]"
            : "cursor-default text-[var(--ag-ink2)]",
        )}
      >
        {/* 状态图标 */}
        <span className="grid h-[18px] w-[18px] shrink-0 place-items-center" aria-hidden="true">
          {isRunning ? (
            <span className="h-[11px] w-[11px] animate-spin rounded-full border-2 border-[var(--ag-hair-strong)] border-t-[var(--ag-canopy)]" />
          ) : status === "failed" ? (
            <CircleAlertIcon size={14} className="text-[var(--ag-cutaway)]" />
          ) : (
            <CheckIcon size={14} className="text-[var(--ag-landed)]" />
          )}
        </span>

        {/* 标题（友好中文工具徽标 + 步骤说明，运行中带 ag-shimmer 流光扫过效果） */}
        <span className="flex min-w-0 flex-1 items-center gap-2 truncate">
          {customLabel ? (
            <span
              data-shimmer-label={isRunning ? "" : undefined}
              className={cn(
                "truncate",
                isRunning
                  ? "ag-shimmer font-medium"
                  : status === "failed"
                    ? "text-[var(--ag-cutaway-text)]"
                    : "text-[var(--ag-ink)]",
              )}
            >
              {customLabel}
            </span>
          ) : (
            <>
              <span
                className={cn(
                  "inline-flex h-[19px] shrink-0 items-center rounded-[5px] border px-1.5 text-[11px] font-semibold",
                  status === "failed"
                    ? "border-[rgba(227,54,90,.25)] bg-[rgba(227,54,90,.07)] text-[var(--ag-cutaway-text)]"
                    : isRunning
                      ? "border-[rgba(255,98,51,.28)] bg-[var(--ag-card-on)] text-[var(--ag-accent-text)]"
                      : "border-[var(--ag-hair)] bg-[var(--ag-surface)] text-[var(--ag-ink2)]",
                )}
              >
                {friendlyName}
              </span>
              {title && (
                <span
                  data-shimmer-label={isRunning ? "" : undefined}
                  className={cn(
                    "truncate",
                    isRunning
                      ? "ag-shimmer font-medium"
                      : status === "failed"
                        ? "font-medium text-[var(--ag-cutaway-text)]"
                        : "text-[var(--ag-ink)]",
                  )}
                >
                  {title}
                </span>
              )}
            </>
          )}
        </span>

        {/* 耗时 */}
        {duration && (
          <span className="shrink-0 font-mono text-[11px] tabular-nums text-[var(--ag-ink3)]">
            {duration}
          </span>
        )}

        {/* 仅在有参数或输出时显示展开箭头 */}
        {hasOutput && (
          <ChevronRightIcon
            size={13}
            className={cn(
              "shrink-0 text-[var(--ag-ink3)] transition-transform",
              open && "rotate-90",
            )}
          />
        )}
      </button>

      {/* Trace 折叠详情区：左侧细竖线串联参数与结果 */}
      {hasOutput && open && (
        <div
          data-agent-tool-output
          className="mb-1.5 ml-[17px] mt-0.5 flex flex-col gap-1.5 border-l border-[var(--ag-hair)] pl-3.5"
        >
          {subSteps && subSteps.length > 0 && (
            <div className="flex flex-col gap-0.5">
              {subSteps.map((s, idx) => (
                <div
                  key={idx}
                  className="flex min-h-[24px] items-center gap-2 rounded-[6px] px-1.5 py-0.5 text-[12px] text-[var(--ag-ink2)]"
                >
                  <span
                    className={cn(
                      "h-1.5 w-1.5 shrink-0 rounded-full",
                      s.status === "failed"
                        ? "bg-[var(--ag-cutaway)]"
                        : s.status === "running"
                          ? "bg-[var(--ag-canopy)] ag-breathe"
                          : "bg-[var(--ag-landed)]",
                    )}
                  />
                  <span>{s.label}</span>
                  {s.badge && (
                    <span className="inline-flex h-[18px] items-center rounded-[5px] border border-[var(--ag-hair)] bg-[var(--ag-card)] px-1.5 text-[10.5px] font-semibold text-[var(--ag-ink2)]">
                      {s.badge}
                    </span>
                  )}
                </div>
              ))}
            </div>
          )}

          {terminalOutput && (
            <pre
              data-agent-terminal
              className="no-scrollbar max-h-[220px] overflow-y-auto overflow-x-hidden whitespace-pre-wrap break-words rounded-[10px] bg-[#15171c] px-3 py-2.5 font-mono text-[11px] leading-[1.65] text-[#d8dbe2]"
            >
              {terminalOutput}
            </pre>
          )}

          {paramsJson && (
            <div className="overflow-hidden rounded-[8px] border border-[var(--ag-hair)] bg-[var(--ag-sunken)]">
              <div className="border-b border-[var(--ag-hair)] px-2.5 py-1 text-[10.5px] font-semibold text-[var(--ag-ink3)]">
                参数
              </div>
              <pre className="no-scrollbar m-0 max-h-[140px] overflow-auto whitespace-pre-wrap px-2.5 py-1.5 font-mono text-[11px] leading-[1.55] text-[var(--ag-ink2)]">
                {formatJsonPretty(paramsJson)}
              </pre>
            </div>
          )}

          {resultJson && (
            <div className="overflow-hidden rounded-[8px] border border-[var(--ag-hair)] bg-[var(--ag-sunken)]">
              <div className="border-b border-[var(--ag-hair)] px-2.5 py-1 text-[10.5px] font-semibold text-[var(--ag-ink3)]">
                结果
              </div>
              <pre className="no-scrollbar m-0 max-h-[160px] overflow-auto whitespace-pre-wrap px-2.5 py-1.5 font-mono text-[11px] leading-[1.55] text-[var(--ag-ink2)]">
                {formatJsonPretty(resultJson)}
              </pre>
            </div>
          )}

          {thumbnailDataUrl && (
            <div className="overflow-hidden rounded-[8px] border border-[var(--ag-hair)] bg-[var(--ag-sunken)] p-1.5">
              <img
                src={thumbnailDataUrl}
                alt={`${title || name} 截图`}
                className="max-h-[200px] w-auto rounded-[6px] border border-[var(--ag-hair)] object-contain"
              />
            </div>
          )}
        </div>
      )}
    </div>
  );
}
