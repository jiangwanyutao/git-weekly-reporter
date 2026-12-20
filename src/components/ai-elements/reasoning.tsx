"use client";

import { useControllableState } from "@radix-ui/react-use-controllable-state";
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from "@/components/ui/collapsible";
import { cn } from "@/lib/utils";
import { cjk } from "@streamdown/cjk";
import { code } from "@streamdown/code";
import { math } from "@streamdown/math";
import { mermaid } from "@streamdown/mermaid";
import { BrainIcon, CheckIcon, ChevronDownIcon, ChevronRightIcon } from "@animateicons/react/lucide";
import type { ComponentProps, ReactNode } from "react";
import { createContext, memo, useContext, useEffect, useState } from "react";
import { Streamdown } from "streamdown";
import { Shimmer } from "./shimmer";

interface ReasoningContextValue {
  isStreaming: boolean;
  isOpen: boolean;
  setIsOpen: (open: boolean) => void;
  duration: number | undefined;
}

const ReasoningContext = createContext<ReasoningContextValue | null>(null);

export const useReasoning = () => {
  const context = useContext(ReasoningContext);
  if (!context) {
    throw new Error("Reasoning components must be used within Reasoning");
  }
  return context;
};

export type ReasoningProps = ComponentProps<typeof Collapsible> & {
  isStreaming?: boolean;
  open?: boolean;
  defaultOpen?: boolean;
  onOpenChange?: (open: boolean) => void;
  duration?: number;
};

const AUTO_CLOSE_DELAY = 1000;
const MS_IN_S = 1000;

export const Reasoning = memo(
  ({
    className,
    isStreaming = false,
    open,
    defaultOpen = true,
    onOpenChange,
    duration: durationProp,
    children,
    ...props
  }: ReasoningProps) => {
    const [isOpen, setIsOpen] = useControllableState({
      prop: open,
      defaultProp: defaultOpen,
      onChange: onOpenChange,
    });
    const [duration, setDuration] = useControllableState({
      prop: durationProp,
      defaultProp: undefined,
    });

    const [hasAutoClosed, setHasAutoClosed] = useState(false);
    const [startTime, setStartTime] = useState<number | null>(null);

    // Track duration when streaming starts and ends
    useEffect(() => {
      if (isStreaming) {
        if (startTime === null) {
          setStartTime(Date.now());
        }
      } else if (startTime !== null) {
        setDuration(Math.ceil((Date.now() - startTime) / MS_IN_S));
        setStartTime(null);
      }
    }, [isStreaming, startTime, setDuration]);

    // Auto-open when streaming starts, auto-close when streaming ends (once only)
    useEffect(() => {
      if (defaultOpen && !isStreaming && isOpen && !hasAutoClosed) {
        // Add a small delay before closing to allow user to see the content
        const timer = setTimeout(() => {
          setIsOpen(false);
          setHasAutoClosed(true);
        }, AUTO_CLOSE_DELAY);

        return () => clearTimeout(timer);
      }
    }, [isStreaming, isOpen, defaultOpen, setIsOpen, hasAutoClosed]);

    const handleOpenChange = (newOpen: boolean) => {
      setIsOpen(newOpen);
    };

    return (
      <ReasoningContext.Provider
        value={{ isStreaming, isOpen, setIsOpen, duration }}
      >
        <Collapsible
          className={cn("not-prose mb-4", className)}
          onOpenChange={handleOpenChange}
          open={isOpen}
          {...props}
        >
          {children}
        </Collapsible>
      </ReasoningContext.Provider>
    );
  }
);

export type ReasoningTriggerProps = ComponentProps<
  typeof CollapsibleTrigger
> & {
  getThinkingMessage?: (isStreaming: boolean, duration?: number) => ReactNode;
};

const defaultGetThinkingMessage = (isStreaming: boolean, duration?: number) => {
  if (isStreaming || duration === 0) {
    return <Shimmer duration={1}>Thinking...</Shimmer>;
  }
  if (duration === undefined) {
    return <p>Thought for a few seconds</p>;
  }
  return <p>Thought for {duration} seconds</p>;
};

export const ReasoningTrigger = memo(
  ({
    className,
    children,
    getThinkingMessage = defaultGetThinkingMessage,
    ...props
  }: ReasoningTriggerProps) => {
    const { isStreaming, isOpen, duration } = useReasoning();

    return (
      <CollapsibleTrigger
        className={cn(
          "flex w-full items-center gap-2 text-muted-foreground text-sm transition-colors hover:text-foreground",
          className
        )}
        {...props}
      >
        {children ?? (
          <>
            <BrainIcon size={16} className="size-4" />
            {getThinkingMessage(isStreaming, duration)}
            <ChevronDownIcon
              size={16}
              className={cn(
                "size-4 transition-transform",
                isOpen ? "rotate-180" : "rotate-0"
              )}
            />
          </>
        )}
      </CollapsibleTrigger>
    );
  }
);

export type ReasoningContentProps = ComponentProps<
  typeof CollapsibleContent
> & {
  children: string;
};

export const ReasoningContent = memo(
  ({ className, children, ...props }: ReasoningContentProps) => (
    <CollapsibleContent
      className={cn(
        "mt-4 text-sm",
        "data-[state=closed]:fade-out-0 data-[state=closed]:slide-out-to-top-2 data-[state=open]:slide-in-from-top-2 text-muted-foreground outline-none data-[state=closed]:animate-out data-[state=open]:animate-in",
        className
      )}
      {...props}
    >
      <Streamdown plugins={{ code, mermaid, math, cjk }} {...props}>
        {children}
      </Streamdown>
    </CollapsibleContent>
  )
);

Reasoning.displayName = "Reasoning";
ReasoningTrigger.displayName = "ReasoningTrigger";
ReasoningContent.displayName = "ReasoningContent";

// 改编自 Mellow thinking-loader / text-shimmer / thinking-state 的 Agent 思考行组件（使用 --ag-* 变量）
const THINKING_RAYS = [0, 45, 90, 135, 180, 225, 270, 315] as const;

export interface AgentThinkingBlockProps {
  content: string;
  streaming?: boolean;
  durationSec?: number;
  note?: string;
  className?: string;
}

export function AgentThinkingBlock({
  content,
  streaming = false,
  durationSec,
  note,
  className,
}: AgentThinkingBlockProps) {
  const [open, setOpen] = useState(false);
  const [liveSec, setLiveSec] = useState(() => Math.max(0, durationSec ?? 0));

  // 进行中实时计时（每秒递增），结束后定格并自动折叠
  useEffect(() => {
    if (!streaming) {
      setOpen(false);
      return;
    }
    const base = Math.max(0, durationSec ?? 0);
    const startMs = Date.now() - base * 1000;
    setLiveSec(base);
    const timer = window.setInterval(() => {
      setLiveSec(Math.max(1, Math.floor((Date.now() - startMs) / 1000)));
    }, 1000);
    return () => window.clearInterval(timer);
  }, [streaming]);

  const hasContent = content.trim().length > 0;
  const shownSec = streaming ? liveSec : Math.max(1, durationSec ?? liveSec ?? 1);

  return (
    <div
      data-agent-reasoning
      data-reasoning-streaming={streaming ? "true" : "false"}
      className={cn("flex flex-col gap-1", className)}
    >
      <button
        type="button"
        disabled={!hasContent}
        aria-expanded={hasContent ? open : undefined}
        onClick={() => hasContent && setOpen((v) => !v)}
        className={cn(
          "inline-flex min-h-[26px] w-fit max-w-full items-center gap-1.5 rounded-[8px] px-1.5 py-0.5 text-left text-[12.5px] transition-colors",
          hasContent
            ? "cursor-pointer text-[var(--ag-ink2)] hover:bg-[var(--ag-wash)] hover:text-[var(--ag-ink)]"
            : "cursor-default text-[var(--ag-ink2)]",
        )}
      >
        <span className="relative grid h-4 w-4 shrink-0 place-items-center" aria-hidden="true">
          {streaming ? (
            <svg viewBox="0 0 16 16" className="h-3.5 w-3.5 overflow-visible">
              {THINKING_RAYS.map((angle, idx) => (
                <line
                  key={angle}
                  x1="8"
                  y1="1.75"
                  x2="8"
                  y2="4.75"
                  transform={`rotate(${angle} 8 8)`}
                  stroke="var(--ag-canopy)"
                  strokeWidth="1.35"
                  strokeLinecap="round"
                  style={{
                    animation: "ag-ray 800ms linear infinite",
                    animationDelay: `${-(800 - idx * 100)}ms`,
                  }}
                />
              ))}
            </svg>
          ) : (
            <CheckIcon size={13} className="text-[var(--ag-landed)]" />
          )}
        </span>

        {streaming ? (
          <span className="inline-flex items-center gap-1.5">
            <span data-shimmer-label className="ag-shimmer font-medium">
              正在思考…
            </span>
            {shownSec > 0 && (
              <span className="font-mono text-[11px] tabular-nums text-[var(--ag-ink3)]">
                {shownSec} 秒
              </span>
            )}
          </span>
        ) : (
          <span className="text-[var(--ag-ink2)] tabular-nums">已思考 {shownSec} 秒</span>
        )}

        {note && (
          <span className="inline-flex h-[18px] items-center rounded-[5px] border border-[var(--ag-hair)] bg-[var(--ag-card)] px-1.5 text-[10.5px] font-medium text-[var(--ag-ink3)]">
            {note}
          </span>
        )}

        {hasContent && (
          <ChevronRightIcon
            size={12}
            className={cn(
              "shrink-0 text-[var(--ag-ink3)] transition-transform",
              open && "rotate-90",
            )}
          />
        )}
      </button>

      {hasContent && open && (
        <div
          data-reasoning-content
          className="no-scrollbar ml-[22px] max-h-[220px] max-w-[68ch] overflow-y-auto whitespace-pre-wrap rounded-[8px] border border-[var(--ag-hair)] bg-[var(--ag-card)] px-3 py-2 text-[12px] leading-[1.65] text-[var(--ag-ink2)]"
        >
          {content}
        </div>
      )}
    </div>
  );
}
