'use client';

import React, { useState, useEffect, useRef, useCallback } from 'react';
import { cn } from '@/lib/utils';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import {
  CheckIcon,
  CircleNotchIcon,
  ClockIcon,
  CursorClickIcon,
  KeyboardIcon,
  GlobeIcon,
  CameraIcon,
  DesktopIcon,
  CaretDownIcon,
  CaretUpIcon,
  TerminalWindowIcon,
  CheckCircleIcon,
  WarningCircleIcon,
} from '@phosphor-icons/react';

export interface TaskStepItem {
  id: string;
  stepNumber: number;
  type: 'click' | 'type' | 'navigate' | 'screenshot' | 'boot' | 'wait' | 'tool_call' | 'response';
  title: string;
  detail?: string;
  timestamp: string;
  status: 'completed' | 'in_progress' | 'pending';
}

const DEFAULT_DEMO_STEPS: TaskStepItem[] = [
  {
    id: 'step-1',
    stepNumber: 1,
    type: 'boot',
    title: 'Initialize Virtual Computer Desktop',
    detail: 'X11 session started, websockify stream connected on port 9990',
    timestamp: '12:00:02',
    status: 'completed',
  },
  {
    id: 'step-2',
    stepNumber: 2,
    type: 'navigate',
    title: 'Launch Web Browser & Navigate',
    detail: 'Opened Chromium browser at target URL',
    timestamp: '12:00:05',
    status: 'completed',
  },
  {
    id: 'step-3',
    stepNumber: 3,
    type: 'click',
    title: 'Click Input Field',
    detail: 'Left click at (x: 450, y: 320) in viewport',
    timestamp: '12:00:08',
    status: 'completed',
  },
  {
    id: 'step-4',
    stepNumber: 4,
    type: 'type',
    title: 'Synthesize Keyboard Input',
    detail: 'Typed command prompt input into application',
    timestamp: '12:00:12',
    status: 'in_progress',
  },
  {
    id: 'step-5',
    stepNumber: 5,
    type: 'screenshot',
    title: 'Capture Frame & Verify State',
    detail: 'Comparing visual state against expected result',
    timestamp: '12:00:15',
    status: 'pending',
  },
];

export interface VirtualDesktopTaskProgressProps {
  /** When provided, fetches real task data from the bytebot-agent proxy. */
  taskId?: string;
  /** Manual step override (used when no taskId). */
  steps?: TaskStepItem[];
  currentStepIndex?: number;
  isRunning?: boolean;
  /** The original prompt used to create the task (for retry). */
  prompt?: string;
  /** Callback when retry is triggered. */
  onRetry?: (prompt: string) => void;
  className?: string;
}

/**
 * Derive a TaskStepItem from a bytebot-agent message.
 * The message has { role, content, createdAt } where content is an array of:
 * - { type: 'text', text: string } — assistant text
 * - { type: 'tool_use', name: string, input: object } — tool call
 * - { type: 'tool_result', tool_use_id: string, content: any } — tool result
 * - { type: 'image', source: { data: string } } — screenshot
 */
function messageToStep(msg: any, index: number): TaskStepItem | null {
  const content = Array.isArray(msg.content) ? msg.content : [];
  if (content.length === 0) return null;

  const timestamp = msg.createdAt
    ? new Date(msg.createdAt).toLocaleTimeString('en-US', { hour12: false })
    : new Date().toLocaleTimeString('en-US', { hour12: false });

  // Handle tool_use blocks (assistant calling a tool)
  const toolUse = content.find((c: any) => c.type === 'tool_use');
  if (toolUse) {
    const toolName: string = toolUse.name || 'unknown';
    let type: TaskStepItem['type'] = 'tool_call';
    let title = `Tool: ${toolName}`;

    if (toolName.includes('screenshot')) {
      type = 'screenshot';
      title = 'Take Screenshot';
    } else if (toolName.includes('click_mouse') || toolName.includes('click')) {
      type = 'click';
      const input = toolUse.input || {};
      const x = input.coordinate?.[0] ?? input.x ?? '?';
      const y = input.coordinate?.[1] ?? input.y ?? '?';
      title = `Click at (${x}, ${y})`;
    } else if (toolName.includes('type_text') || toolName.includes('keyboard')) {
      type = 'type';
      const input = toolUse.input || {};
      const text = input.text || input.content || '';
      title = `Type: ${text.length > 40 ? text.substring(0, 37) + '...' : text}`;
    } else if (toolName.includes('application') || toolName.includes('launch')) {
      type = 'navigate';
      const input = toolUse.input || {};
      title = `Launch: ${input.application || input.command || 'app'}`;
    } else if (toolName.includes('key') || toolName.includes('hotkey')) {
      type = 'type';
      const input = toolUse.input || {};
      title = `Press: ${input.key || input.keys?.join('+') || 'key'}`;
    }

    const detail = JSON.stringify(toolUse.input || {}).substring(0, 120);
    return {
      id: `msg-${msg.id || index}`,
      stepNumber: index + 1,
      type,
      title,
      detail: detail.length > 5 ? detail : undefined,
      timestamp,
      status: 'completed',
    };
  }

  // Handle text blocks (assistant reasoning)
  const textBlock = content.find((c: any) => c.type === 'text');
  if (textBlock?.text) {
    const text: string = textBlock.text;
    return {
      id: `msg-${msg.id || index}`,
      stepNumber: index + 1,
      type: 'response',
      title: text.length > 80 ? text.substring(0, 77) + '...' : text,
      detail: text.length > 80 ? text : undefined,
      timestamp,
      status: 'completed',
    };
  }

  // Handle tool_result blocks (skip — they follow tool_use)
  return null;
}

export function VirtualDesktopTaskProgress({
  taskId,
  steps: manualSteps,
  currentStepIndex: manualCurrentIndex,
  isRunning: manualRunning,
  prompt: retryPrompt,
  onRetry,
  className,
}: VirtualDesktopTaskProgressProps) {
  const [expandedLogs, setExpandedLogs] = useState<boolean>(true);
  const [elapsedSeconds, setElapsedSeconds] = useState<number>(0);
  const [realSteps, setRealSteps] = useState<TaskStepItem[]>([]);
  const [taskStatus, setTaskStatus] = useState<string>('pending');
  const [error, setError] = useState<string | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const startTimeRef = useRef<number>(Date.now());
  const pollRef = useRef<NodeJS.Timeout | null>(null);
  const smartExecutorRef = useRef<boolean>(false);
  const taskIdRef = useRef<string | null>(null);

  const apiBase = process.env.NEXT_PUBLIC_BACKEND_URL || 'http://localhost:8008/v1';

  const isSmartTask = taskId?.startsWith('smart-');

  // Keep taskIdRef in sync with prop
  useEffect(() => {
    taskIdRef.current = taskId ?? null;
  }, [taskId]);

  // Smart executor: listen for custom events from the window — always active for smart tasks
  useEffect(() => {
    if (!isSmartTask) return;
    smartExecutorRef.current = true;
    setTaskStatus('running');

    const handler = (e: Event) => {
      const detail = (e as CustomEvent).detail;
      if (detail.taskId !== taskIdRef.current) return;

      const { eventType, data } = detail;

      if (eventType === 'step_started') {
        setRealSteps((prev) => [
          ...prev,
          {
            id: `smart-step-${data.stepNumber}`,
            stepNumber: data.stepNumber,
            type: data.type || 'tool_call',
            title: data.title,
            detail: data.total ? `Step ${data.stepNumber} of ${data.total}` : undefined,
            timestamp: new Date().toLocaleTimeString('en-US', { hour12: false }),
            status: 'in_progress',
          },
        ]);
      } else if (eventType === 'step_completed') {
        setRealSteps((prev) =>
          prev.map((s) =>
            s.id === `smart-step-${data.stepNumber}`
              ? { ...s, status: 'completed' as const }
              : s,
          ),
        );
      } else if (eventType === 'step_error') {
        setRealSteps((prev) =>
          prev.map((s) =>
            s.id === `smart-step-${data.stepNumber}`
              ? { ...s, status: 'completed' as const, detail: `Error: ${data.error}` }
              : s,
          ),
        );
      } else if (eventType === 'task_completed') {
        setTaskStatus('completed');
        setRealSteps((prev) =>
          prev.map((s, i) => (i === prev.length - 1 ? { ...s, status: 'completed' as const } : s)),
        );
      } else if (eventType === 'task_error') {
        setTaskStatus('failed');
        setErrorMessage(data.error || 'Execution failed');
      }
    };

    window.addEventListener('smart-executor-event', handler);
    return () => window.removeEventListener('smart-executor-event', handler);
  }, [isSmartTask]);

  // Legacy: Poll bytebot-agent for task updates when taskId is provided (non-smart tasks)
  const fetchTaskData = useCallback(async () => {
    if (!taskId || !apiBase || isSmartTask) return;

    try {
      // Get auth token
      const { getSupabaseAccessToken } = await import('@/lib/auth-token');
      const token = await getSupabaseAccessToken();
      const headers: Record<string, string> = token ? { Authorization: `Bearer ${token}` } : {};

      // Fetch task status
      const taskResp = await fetch(`${apiBase}/virtual-computer/tasks/${taskId}`, { headers });
      if (taskResp.ok) {
        const task = await taskResp.json();
        setTaskStatus(task.status?.toLowerCase() || 'running');
        if (task.status === 'FAILED') {
          setErrorMessage(task.error || task.failureReason || 'All LLM models are rate-limited. Wait a few minutes and retry, or configure a paid API key in bytebot-agent.');
        } else {
          setErrorMessage(null);
        }
      }

      // Fetch messages
      const msgsResp = await fetch(`${apiBase}/virtual-computer/tasks/${taskId}/messages?limit=50`, { headers });
      if (msgsResp.ok) {
        const messages = await msgsResp.json();
        const steps = messages
          .map((msg: any, i: number) => messageToStep(msg, i))
          .filter(Boolean) as TaskStepItem[];
        setRealSteps(steps);
      }

      setError(null);
    } catch {
      setError('Failed to fetch task updates');
    }
  }, [taskId, apiBase]);

  useEffect(() => {
    if (!taskId || isSmartTask) return;

    // Initial fetch
    fetchTaskData();

    // Poll every 2 seconds
    pollRef.current = setInterval(fetchTaskData, 2000);

    return () => {
      if (pollRef.current) clearInterval(pollRef.current);
    };
  }, [taskId, fetchTaskData, isSmartTask]);

  // Timer
  useEffect(() => {
    const isActive = taskId ? taskStatus === 'running' || taskStatus === 'pending' : manualRunning;
    if (!isActive) return;

    const timer = setInterval(() => {
      setElapsedSeconds(Math.floor((Date.now() - startTimeRef.current) / 1000));
    }, 1000);
    return () => clearInterval(timer);
  }, [taskId, taskStatus, manualRunning]);

  // Use real steps when available, fall back to manual/demo steps
  const steps = taskId ? (realSteps.length > 0 ? realSteps : DEFAULT_DEMO_STEPS) : (manualSteps || DEFAULT_DEMO_STEPS);
  const currentStepIndex = taskId
    ? (realSteps.length > 0 ? realSteps.length - 1 : 3)
    : (manualCurrentIndex ?? 3);
  const isRunning = taskId
    ? (taskStatus === 'running' || taskStatus === 'pending')
    : (manualRunning ?? true);

  const completedCount = steps.filter((s) => s.status === 'completed').length;
  const progressPercent = steps.length > 0 ? Math.round((completedCount / steps.length) * 100) : 0;

  const formatTime = (secs: number) => {
    const m = Math.floor(secs / 60);
    const s = secs % 60;
    return `${m.toString().padStart(2, '0')}:${s.toString().padStart(2, '0')}`;
  };

  const getStepIcon = (type: TaskStepItem['type']) => {
    switch (type) {
      case 'click':
        return CursorClickIcon;
      case 'type':
        return KeyboardIcon;
      case 'navigate':
        return GlobeIcon;
      case 'screenshot':
        return CameraIcon;
      case 'boot':
        return DesktopIcon;
      case 'tool_call':
        return TerminalWindowIcon;
      default:
        return TerminalWindowIcon;
    }
  };

  return (
    <div
      className={cn(
        'border-border bg-background flex flex-col overflow-hidden text-foreground',
        className,
      )}
    >
      {/* Task Header Bar — Matching Kortix Header Styling */}
      <div className="border-border bg-background flex shrink-0 items-center justify-between border-b px-3.5 py-2">
        <div className="flex items-center gap-2">
          <div className="bg-muted text-muted-foreground flex size-6 items-center justify-center rounded-md border border-border/50">
            <DesktopIcon className="size-3.5" />
          </div>
          <div className="flex flex-col">
            <span className="text-foreground text-xs font-medium leading-tight">
              Task Execution Progress
            </span>
            <span className="text-muted-foreground text-[10px]">
              {taskId ? 'Bytebot Agent Control' : 'Computer-Use Agent Loop'}
            </span>
          </div>
        </div>

        <div className="flex items-center gap-1.5">
          <div className="bg-muted/50 border border-border/60 text-muted-foreground flex items-center gap-1 rounded-md px-2 py-0.5 text-[11px] font-mono">
            <ClockIcon className="size-3" />
            <span>{formatTime(elapsedSeconds)}</span>
          </div>

          <Badge
            variant="outline"
            className={cn(
              'h-6 gap-1 px-2 text-[11px] font-medium border-border/60',
              isRunning
                ? 'bg-zed-green/10 text-zed-green border-zed-green/20'
                : error || taskStatus === 'failed'
                ? 'bg-destructive/10 text-destructive border-destructive/20'
                : 'bg-muted text-muted-foreground',
            )}
          >
            {isRunning ? (
              <>
                <CircleNotchIcon className="size-3 animate-spin text-zed-green" />
                <span>Working</span>
              </>
            ) : error || taskStatus === 'failed' ? (
              <>
                <WarningCircleIcon className="size-3 text-destructive" />
                <span>Failed</span>
              </>
            ) : (
              <>
                <CheckCircleIcon className="size-3 text-zed-green" />
                <span>Completed</span>
              </>
            )}
          </Badge>

          <Button
            size="icon"
            variant="ghost"
            className="size-6 text-muted-foreground hover:text-foreground"
            onClick={() => setExpandedLogs((prev) => !prev)}
            title={expandedLogs ? 'Collapse details' : 'Expand details'}
          >
            {expandedLogs ? <CaretUpIcon className="size-3" /> : <CaretDownIcon className="size-3" />}
          </Button>
        </div>
      </div>

      {/* Step Counter Sub-Header (Without progress bar line) */}
      <div className="border-border/40 bg-muted/10 border-b px-3.5 py-1.5 text-xs text-muted-foreground font-medium">
        <span>Step {currentStepIndex + 1} of {steps.length}</span>
      </div>

      {/* Error Message Banner */}
      {(errorMessage || (error && !isRunning)) && (
        <div className="border-destructive/20 bg-destructive/5 border-b px-3.5 py-2.5">
          <div className="flex items-start gap-2">
            <WarningCircleIcon className="size-4 mt-0.5 shrink-0 text-destructive" />
            <div className="flex-1 min-w-0">
              <p className="text-destructive text-xs font-medium">Task Failed</p>
              <p className="text-muted-foreground mt-0.5 text-[11px] leading-relaxed">
                {errorMessage || error || 'Unknown error occurred.'}
              </p>
              {onRetry && retryPrompt && (
                <Button
                  size="sm"
                  variant="outline"
                  className="mt-2 h-7 gap-1.5 text-[11px] border-destructive/30 text-destructive hover:bg-destructive/10"
                  onClick={() => onRetry(retryPrompt)}
                >
                  <CircleNotchIcon className="size-3" />
                  Retry with same prompt
                </Button>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Timeline Steps List — Matching Kortix Audit / Execution Trail */}
      {expandedLogs && (
        <div className="flex-1 overflow-y-auto px-3.5 py-3">
          <div className="border-border/40 relative ml-3.5 space-y-3.5 border-l pl-3.5">
            {steps.map((step, index) => {
              const Icon = getStepIcon(step.type);
              const isDone = step.status === 'completed';
              const isCurrent = step.status === 'in_progress';
              // Mark the last step as in_progress if task is still running
              const isLatest = index === steps.length - 1 && isRunning && !isCurrent;

              return (
                <div key={step.id} className="relative flex items-start gap-3">
                  {/* Icon Node Dot */}
                  <div
                    className={cn(
                      'absolute -left-[23px] top-0.5 flex size-4.5 items-center justify-center rounded-full border text-[10px] transition-colors',
                      isDone && !isLatest && 'border-zed-green/30 bg-zed-green/10 text-zed-green',
                      (isCurrent || isLatest) && 'border-primary/40 bg-primary/10 text-primary',
                      !isDone && !isCurrent && !isLatest && 'border-border/60 bg-muted/60 text-muted-foreground',
                    )}
                  >
                    {isDone && !isLatest ? (
                      <CheckIcon className="size-2.5 stroke-[3]" />
                    ) : (
                      <Icon className={cn('size-2.5', isLatest && 'animate-pulse')} />
                    )}
                  </div>

                  {/* Step Content Card */}
                  <div className="flex-1 min-w-0 space-y-0.5">
                    <div className="flex items-baseline justify-between gap-2">
                      <span
                        className={cn(
                          'text-xs leading-tight',
                          (isCurrent || isLatest) ? 'font-semibold text-foreground' : isDone ? 'font-medium text-foreground/90' : 'text-muted-foreground',
                        )}
                      >
                        {step.title}
                      </span>
                      <span className="text-muted-foreground shrink-0 text-[10px] font-mono">
                        {step.timestamp}
                      </span>
                    </div>

                    {step.detail && (
                      <p className="text-muted-foreground text-[11px] leading-normal truncate">
                        {step.detail}
                      </p>
                    )}
                  </div>
                </div>
              );
            })}

            {steps.length === 0 && !isRunning && (
              <div className="text-muted-foreground py-4 text-center text-xs">
                No task steps yet. Send a prompt to start the agent.
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
