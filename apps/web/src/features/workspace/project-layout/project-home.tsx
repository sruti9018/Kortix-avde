'use client';

import {
  BellIcon as Bell,
  RobotIcon as Bot,
  CalendarDotsIcon as CalendarClock,
  ShippingContainerIcon as Container,
  FileCodeIcon as FileCode,
  PackageIcon as Package,
  SidebarSimpleIcon as PanelLeft,
  SparkleIcon as SparklesSolid,
  UsersThreeIcon as UsersGroupSolid,
  SquaresFourIcon as HiOutlineViewGrid,
  EnvelopeIcon as Mail,
  MonitorIcon as Monitor,
} from '@phosphor-icons/react';
import { useQuery } from '@tanstack/react-query';
import { useTranslations } from 'next-intl';
import { useRouter } from 'next/navigation';
import { useCallback, useEffect, useRef, useState, type ComponentType, type ReactNode } from 'react';

import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import Hint from '@/components/ui/hint';
import { useSidebar } from '@/components/ui/sidebar';
import { Zed } from '@/features/icon/icons/zed';
import { Slack } from '@/features/icon/icons/slack';
import { ComposerChatInput, type ComposerOptions } from '@/features/session/composer-chat-input';
import type { AttachedFile } from '@/features/session/session-chat-input';
import { SessionWelcome } from '@/features/session/session-welcome';
import { VirtualDesktopContainer, VirtualDesktopTaskProgress } from '@/features/virtual-desktop';
import {
  CAPABILITY_TABS,
  capabilityTabHref,
  type CapabilityTab,
} from '@/features/workspace/capabilities/shared/capability-tab-routes';
import {
  sidebarOpenerLabel,
  useShowPageSidebarOpener,
} from '@/features/workspace/project-layout/sidebar-opener';
import { STARTER_PROMPTS } from '@/lib/starter-prompts';
import { cn } from '@/lib/utils';
import { useComposerPrefillStore } from '@/stores/composer-prefill-store';
import { useSettingsPanelStore } from '@/stores/settings-panel-store';
import {
  type SandboxTemplate,
  listProjectAccessRequests,
  listProjectSandboxes,
} from '@zed/sdk';
import { contract, qk, useProjectName, type Command } from '@zed/sdk/react';
import { META_SANDBOX_SLUG, chalkColors, isMetaAgentName } from '@zed/shared';
import { VIRTUAL_COMPUTER_SLUG } from '@/features/workspace/project-layout/new-session-create';

export interface ProjectHomeSendOptions extends ComposerOptions {
  sandbox_slug?: string;
}

const MODEL_OPTIONS = [
  { id: 'gemini-3.5-flash', provider: 'proxy', name: 'gemini-3.5-flash', title: 'Gemini 3.5 Flash', contextWindow: 1048576 },
  { id: 'Qwen3.5-397B-A17B', provider: 'proxy', name: 'Qwen3.5-397B-A17B', title: 'Qwen 3.5 397B', contextWindow: 131072 },
  { id: 'openai/gpt-oss-120b', provider: 'proxy', name: 'openai/gpt-oss-120b', title: 'GPT OSS 120B', contextWindow: 131072 },
  { id: 'gpt-oss-120b', provider: 'proxy', name: 'gpt-oss-120b', title: 'GPT OSS 120B (Alt)', contextWindow: 131072 },
];

export function ProjectHome({
  projectId,
  onSend,
  busy,
}: {
  projectId: string;
  onSend: (
    text: string,
    files: AttachedFile[] | undefined,
    options?: ProjectHomeSendOptions,
  ) => void;
  busy: boolean;
}) {
  const tI18nHardcoded = useTranslations('hardcodedUi');
  const { state: sidebarState, toggleSidebar, peek, peekEnter, peekLeave } = useSidebar();
  const sidebarToggleLabel = sidebarOpenerLabel({ state: sidebarState, peek });
  const showSidebarToggle = useShowPageSidebarOpener();

  const [selectedSlug, setSelectedSlug] = useState<string | null>(null);
  const [selectedAgent, setSelectedAgent] = useState<string | null>(null);
  const [prefill, setPrefill] = useState<{ text: string; id: number } | null>(null);
  const [virtualComputerMode, setVirtualComputerMode] = useState(false);
  const [activeTaskId, setActiveTaskId] = useState<string | null>(null);
  const [taskRunning, setTaskRunning] = useState(false);
  const [selectedModel, setSelectedModel] = useState<string>('gemini-3.5-flash');
  const [lastPrompt, setLastPrompt] = useState<string | null>(null);
  const smartTaskIdRef = useRef<string | null>(null);
  const [chatMessages, setChatMessages] = useState<Array<{ role: 'user' | 'assistant'; text: string; timestamp: string }>>([]);

  const sandboxesQuery = useQuery({
    queryKey: qk.project.sandboxes(projectId),
    queryFn: () => listProjectSandboxes(projectId),
    ...contract('config'),
    refetchOnWindowFocus: false,
  });
  const sandboxItems: SandboxTemplate[] = sandboxesQuery.data?.items ?? [];
  const defaultSlug = sandboxesQuery.data?.default_slug ?? 'default';
  const activeSlug = selectedSlug ?? defaultSlug;
  const metaSelected = isMetaAgentName(selectedAgent);

  useEffect(() => {
    if (metaSelected) setSelectedSlug(null);
  }, [metaSelected]);

  const showSandboxPicker = true;
  const openSettings = useSettingsPanelStore((s) => s.openSettings);
  const accessRequests = useQuery({
    queryKey: qk.project.accessRequests(projectId),
    queryFn: () => listProjectAccessRequests(projectId, { showErrors: false }),
    retry: false,
    ...contract('inventory'),
    refetchOnWindowFocus: false,
  });
  const pendingAccessCount = accessRequests.data?.requests.length ?? 0;

  const pendingPrefill = useComposerPrefillStore((s) => s.prefillByProject[projectId]);
  const consumePrefill = useComposerPrefillStore((s) => s.consume);

  useEffect(() => {
    if (!pendingPrefill) return;
    consumePrefill(projectId);
    setPrefill({ text: pendingPrefill, id: Date.now() });
  }, [pendingPrefill, projectId, consumePrefill]);

  const handleSend = useCallback(
    (text: string, files: AttachedFile[] | undefined, options: ComposerOptions) => {
      // Virtual Computer mode: smart executor (single LLM call, direct desktop execution)
      if (virtualComputerMode) {
        setTaskRunning(true);
        setLastPrompt(text);
        setChatMessages((prev) => [...prev, { role: 'user', text, timestamp: new Date().toLocaleTimeString('en-US', { hour12: false }) }]);
        const apiBase = process.env.NEXT_PUBLIC_BACKEND_URL || 'http://localhost:8008/v1';
        const smartTaskId = `smart-${Date.now()}`;
        smartTaskIdRef.current = smartTaskId;
        setActiveTaskId(smartTaskId);
        import('@/lib/auth-token').then(({ getSupabaseAccessToken }) =>
          getSupabaseAccessToken().then((token) =>
            fetch(`${apiBase}/virtual-computer/execute`, {
              method: 'POST',
              headers: {
                'Content-Type': 'application/json',
                ...(token ? { Authorization: `Bearer ${token}` } : {}),
              },
              body: JSON.stringify({
                prompt: text,
                model: MODEL_OPTIONS.find((m) => m.id === selectedModel) || MODEL_OPTIONS[0],
              }),
            })
              .then(async (resp) => {
                if (!resp.ok) {
                  setTaskRunning(false);
                  return;
                }

                // Read SSE stream from the smart executor
                const reader = resp.body?.getReader();
                const decoder = new TextDecoder();
                let buffer = '';

                while (reader) {
                  const { done, value } = await reader.read();
                  if (done) break;
                  buffer += decoder.decode(value, { stream: true });

                  const events = buffer.split('\n\n');
                  buffer = events.pop() || '';

                  for (const event of events) {
                    const eventLine = event.split('\n').find((l) => l.startsWith('event: '));
                    const dataLine = event.split('\n').find((l) => l.startsWith('data: '));
                    if (dataLine) {
                      try {
                        const data = JSON.parse(dataLine.slice(6));
                        const eventType = eventLine ? eventLine.slice(7).trim() : '';

                        // Dispatch to the task progress store via custom event
                        window.dispatchEvent(new CustomEvent('smart-executor-event', {
                          detail: { taskId: smartTaskIdRef.current, eventType, data },
                        }));

                        if (eventType === 'task_completed' || eventType === 'task_error') {
                          setTaskRunning(false);
                          if (eventType === 'task_completed') {
                            setChatMessages((prev) => [...prev, { role: 'assistant', text: data.response || `Task completed. ${data.steps?.length ?? 0} actions executed on the virtual desktop.`, timestamp: new Date().toLocaleTimeString('en-US', { hour12: false }) }]);
                          } else {
                            setChatMessages((prev) => [...prev, { role: 'assistant', text: `Task failed: ${data.error || 'Unknown error'}`, timestamp: new Date().toLocaleTimeString('en-US', { hour12: false }) }]);
                          }
                        }
                      } catch {}
                    }
                  }
                }
              })
              .catch(() => {
                setTaskRunning(false);
              })
          )
        );
        return;
      }

      onSend(text, files, {
        ...options,
        ...(metaSelected
          ? { sandbox_slug: META_SANDBOX_SLUG }
          : selectedSlug
            ? { sandbox_slug: selectedSlug }
            : {}),
      });
    },
    [metaSelected, virtualComputerMode, selectedSlug, onSend],
  );

  const handleCommand = useCallback(
    (cmd: Command, args: string | undefined, options: ComposerOptions) => {
      handleSend(`/${cmd.name}${args ? ` ${args}` : ''}`, undefined, options);
    },
    [handleSend],
  );

  const applySuggestion = (s: string) => {
    setPrefill({ text: s, id: Date.now() });
  };

  const mainBody = (
    <ProjectHomeWelcomeBody
      projectId={projectId}
      onPickSuggestion={applySuggestion}
      composer={
        <ComposerChatInput
          onSend={handleSend}
          onCommand={handleCommand}
          projectId={projectId}
          isSending={busy}
          disabled={busy}
          clearOnSend={true}
          autoFocus
          cardClassName="min-h-[120px] rounded-2xl flex flex-col justify-between shadow-xs border-border/70 bg-sidebar/95 backdrop-blur-sm"
          parentClassName="px-0 md:px-0 w-full max-w-[50rem]"
          dockClassName="right-0 left-0 md:right-0"
          underbarPlacement="inline"
          slashMenuPlacement="below"
          placeholder="Describe a task to start a session..."
          prefill={prefill}
          onAgentSelectionChange={setSelectedAgent}
          toolbarSlot={
            metaSelected ? (
              <MetaRuntimeIndicator />
            ) : showSandboxPicker ? (
              <div className="flex items-center gap-2">
                <SandboxPicker
                  items={sandboxItems}
                  activeSlug={activeSlug}
                  selectedSlug={selectedSlug}
                  virtualComputerMode={virtualComputerMode}
                  onSelect={(slug) => {
                    if (slug === VIRTUAL_COMPUTER_SLUG) {
                      setVirtualComputerMode(true);
                      setSelectedSlug(null);
                    } else {
                      setVirtualComputerMode(false);
                      setSelectedSlug(slug);
                    }
                  }}
                />
                {virtualComputerMode && (
                  <ModelSelector
                    selectedModel={selectedModel}
                    onSelect={setSelectedModel}
                  />
                )}
              </div>
            ) : null
          }
        />
      }
    />
  );

  return (
    <div
      className={cn(
        'bg-background relative flex min-h-0 flex-1 flex-col overflow-hidden',
        virtualComputerMode ? 'pl-4.5 pr-0' : 'px-4.5',
      )}
    >
      <div className="pointer-events-none absolute inset-0 z-0" aria-hidden>
        <SessionWelcome />
      </div>
      {showSidebarToggle && (
        <Button
          type="button"
          aria-label={sidebarToggleLabel}
          variant="ghost"
          size="icon"
          onClick={toggleSidebar}
          onPointerEnter={sidebarState === 'collapsed' ? peekEnter : undefined}
          onPointerLeave={sidebarState === 'collapsed' ? peekLeave : undefined}
          className="hover:bg-sidebar-accent hover:text-sidebar-foreground absolute top-2 left-2 z-20 shrink-0 cursor-pointer items-center justify-center rounded-md transition-[color,background-color,transform] duration-150 ease-out active:scale-[0.96]"
        >
          <PanelLeft className="cn-rtl-flip size-4" />
        </Button>
      )}
      {pendingAccessCount > 0 ? (
        <div className="absolute top-4 right-4 z-20">
          <Hint
            label={`${pendingAccessCount} pending access request${pendingAccessCount === 1 ? '' : 's'}`}
          >
            <Button
              type="button"
              variant="ghost"
              size="icon"
              className="bg-background/80 relative backdrop-blur-sm"
              onClick={() => openSettings('members')}
              aria-label={`${pendingAccessCount} pending access request${pendingAccessCount === 1 ? '' : 's'}`}
            >
              <Bell className="size-4" />
              <Badge
                size="xs"
                variant="new"
                className="absolute -top-1 -right-1 min-w-5 px-1 tabular-nums"
              >
                {pendingAccessCount}
              </Badge>
            </Button>
          </Hint>
        </div>
      ) : null}

      {virtualComputerMode ? (
        <div className="relative z-10 flex min-h-0 flex-1 w-full overflow-hidden">
          {/* Left 60%: Chat Messages & Composer */}
          <div className="flex h-full w-[60%] flex-col overflow-hidden pr-3">
            {chatMessages.length > 0 ? (
              <>
                <div className="flex-1 overflow-y-auto px-4 py-3 space-y-4">
                  {chatMessages.map((msg, i) => (
                    <div key={i} className={cn('flex flex-col', msg.role === 'user' ? 'items-end' : 'items-start')}>
                      {msg.role === 'user' && (
                        <div className="text-[11px] text-muted-foreground mb-1 tabular-nums">{msg.timestamp}</div>
                      )}
                      <div className="flex flex-col gap-1">
                        <div className={cn(
                          'rounded-2xl px-4 py-2 text-sm leading-relaxed inline-flex items-center',
                          msg.role === 'user'
                            ? 'bg-secondary text-secondary-foreground rounded-br-sm border border-border/50'
                            : 'bg-muted text-foreground rounded-bl-sm max-w-[85%]'
                        )}>
                          {msg.text}
                        </div>
                        {msg.role === 'user' && (
                          <button
                            type="button"
                            onClick={() => navigator.clipboard.writeText(msg.text)}
                            className="self-end p-1 text-muted-foreground hover:text-foreground transition-colors"
                            title="Copy message"
                          >
                            <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                              <rect width="14" height="14" x="8" y="8" rx="2" ry="2"/>
                              <path d="M4 16c-1.1 0-2-.9-2-2V4c0-1.1.9-2 2-2h10c1.1 0 2 .9 2 2"/>
                            </svg>
                          </button>
                        )}
                      </div>
                    </div>
                  ))}
                  {taskRunning && (
                    <div className="flex items-center gap-2 text-muted-foreground text-sm pl-1">
                      <div className="flex gap-1">
                        <span className="animate-pulse">●</span>
                        <span className="animate-pulse" style={{ animationDelay: '0.2s' }}>●</span>
                        <span className="animate-pulse" style={{ animationDelay: '0.4s' }}>●</span>
                      </div>
                      <span>Thinking</span>
                    </div>
                  )}
                </div>
                <div className="shrink-0 flex justify-center px-4 pb-4">
                  <ComposerChatInput
                    onSend={handleSend}
                    onCommand={handleCommand}
                    projectId={projectId}
                    isSending={busy}
                    disabled={busy}
                    clearOnSend={true}
                    autoFocus
                    cardClassName="min-h-[100px] rounded-2xl flex flex-col justify-between shadow-xs border-border/70 bg-sidebar/95 backdrop-blur-sm"
                    parentClassName="px-0 md:px-0 w-full max-w-[50rem]"
                    dockClassName="right-0 left-0 md:right-0"
                    underbarPlacement="inline"
                    slashMenuPlacement="below"
                    placeholder="Describe a task to start a session..."
                    prefill={prefill}
                    onAgentSelectionChange={setSelectedAgent}
                    toolbarSlot={
                      metaSelected ? (
                        <MetaRuntimeIndicator />
                      ) : showSandboxPicker ? (
                        <div className="flex items-center gap-2">
                          <SandboxPicker
                            items={sandboxItems}
                            activeSlug={activeSlug}
                            selectedSlug={selectedSlug}
                            virtualComputerMode={virtualComputerMode}
                            onSelect={(slug) => {
                              if (slug === VIRTUAL_COMPUTER_SLUG) {
                                setVirtualComputerMode(true);
                                setSelectedSlug(null);
                              } else {
                                setVirtualComputerMode(false);
                                setSelectedSlug(slug);
                              }
                            }}
                          />
                          {virtualComputerMode && (
                            <ModelSelector
                              selectedModel={selectedModel}
                              onSelect={setSelectedModel}
                            />
                          )}
                        </div>
                      ) : null
                    }
                  />
                </div>
              </>
            ) : (
              mainBody
            )}
          </div>

          {/* Right 40% Sidebar Column (Static 50%/50% Vertical Split) */}
          <div className="flex h-full w-[40%] flex-col overflow-hidden border-l border-border bg-background">
            {/* Top 50%: Virtual Computer Desktop Stream */}
            <div className="flex h-1/2 w-full flex-col overflow-hidden">
              <VirtualDesktopContainer
                status="live_view"
                className="h-full w-full"
              />
            </div>

            {/* Bottom 50%: Task Execution Progress */}
            <div className="flex h-1/2 w-full flex-col overflow-hidden border-t border-border">
              <VirtualDesktopTaskProgress
                taskId={activeTaskId ?? undefined}
                isRunning={taskRunning}
                prompt={lastPrompt ?? undefined}
                onRetry={(prompt) => {
                  setTaskRunning(true);
                  setLastPrompt(prompt);
                  setChatMessages((prev) => [...prev, { role: 'user', text: prompt, timestamp: new Date().toLocaleTimeString('en-US', { hour12: false }) }]);
                  const apiBase = process.env.NEXT_PUBLIC_BACKEND_URL || 'http://localhost:8008/v1';
                  const smartTaskId = `smart-${Date.now()}`;
                  smartTaskIdRef.current = smartTaskId;
                  setActiveTaskId(smartTaskId);
                  import('@/lib/auth-token').then(({ getSupabaseAccessToken }) =>
                    getSupabaseAccessToken().then((token) =>
                      fetch(`${apiBase}/virtual-computer/execute`, {
                        method: 'POST',
                        headers: {
                          'Content-Type': 'application/json',
                          ...(token ? { Authorization: `Bearer ${token}` } : {}),
                        },
                        body: JSON.stringify({
                          prompt,
                          model: MODEL_OPTIONS.find((m) => m.id === selectedModel) || MODEL_OPTIONS[0],
                        }),
                      })
                        .then(async (resp) => {
                          if (!resp.ok) {
                            setTaskRunning(false);
                            return;
                          }
                          const reader = resp.body?.getReader();
                          const decoder = new TextDecoder();
                          let buffer = '';
                          while (reader) {
                            const { done, value } = await reader.read();
                            if (done) break;
                            buffer += decoder.decode(value, { stream: true });
                            const events = buffer.split('\n\n');
                            buffer = events.pop() || '';
                            for (const event of events) {
                              const eventLine = event.split('\n').find((l) => l.startsWith('event: '));
                              const dataLine = event.split('\n').find((l) => l.startsWith('data: '));
                              if (dataLine) {
                                try {
                                  const data = JSON.parse(dataLine.slice(6));
                                  const eventType = eventLine ? eventLine.slice(7).trim() : '';
                                  window.dispatchEvent(new CustomEvent('smart-executor-event', {
                                    detail: { taskId: smartTaskIdRef.current, eventType, data },
                                  }));
                                  if (eventType === 'task_completed' || eventType === 'task_error') {
                                    setTaskRunning(false);
                                    if (eventType === 'task_completed') {
                                      setChatMessages((prev) => [...prev, { role: 'assistant', text: data.response || `Task completed. ${data.steps?.length ?? 0} actions executed on the virtual desktop.`, timestamp: new Date().toLocaleTimeString('en-US', { hour12: false }) }]);
                                    } else {
                                      setChatMessages((prev) => [...prev, { role: 'assistant', text: `Task failed: ${data.error || 'Unknown error'}`, timestamp: new Date().toLocaleTimeString('en-US', { hour12: false }) }]);
                                    }
                                  }
                                } catch {}
                              }
                            }
                          }
                        })
                        .catch(() => {
                          setTaskRunning(false);
                        })
                    )
                  );
                }}
                className="h-full w-full"
              />
            </div>
          </div>
        </div>
      ) : (
        <div className="relative z-10 flex min-h-0 flex-1 flex-col">{mainBody}</div>
      )}
    </div>
  );
}

function MetaRuntimeIndicator() {
  return (
    <Hint label="Meta uses a fixed minimal sandbox. It starts specialized sessions for project work.">
      <span className="text-muted-foreground inline-flex h-8 items-center gap-1.5 px-2.5 text-xs font-medium">
        <Container className="size-3.5" />
        Meta runtime
      </span>
    </Hint>
  );
}

/**
 * The project-home empty-state body, laid out with the centered welcome heading,
 * the composer directly beneath it, and the starter-prompt chips right under the input,
 * with the setup pills at the bottom of the viewport.
 */
export function ProjectHomeWelcomeBody({
  projectId,
  composer,
  onPickSuggestion,
}: {
  projectId: string;
  composer?: ReactNode;
  onPickSuggestion?: (text: string) => void;
}) {
  const name = useProjectName(projectId) ?? '';
  const displayName = name.trim() || 'this project';

  return (
    <div className="relative z-10 flex min-h-0 flex-1 flex-col">
      <div className="flex min-h-0 flex-1 flex-col overflow-y-auto">
        <div className="m-auto flex w-full max-w-[52rem] flex-col items-center gap-8 px-2 py-8 sm:px-4">
          <h1 className="text-muted-foreground max-w-2xl text-center text-4xl leading-[1.2] tracking-tight text-balance max-sm:text-3xl">
            Give <span className="text-foreground">{displayName}</span>{' '}
            something real to work on.
          </h1>

          {composer || onPickSuggestion ? (
            <div className="flex w-full flex-col items-center gap-4">
              {composer}
              {onPickSuggestion ? <StarterPromptChips onPick={onPickSuggestion} /> : null}
            </div>
          ) : null}
        </div>
      </div>

      <div className="flex shrink-0 justify-center px-4 pb-6">
        <ProjectHomeSections projectId={projectId} />
      </div>
    </div>
  );
}

/**
 * Starter prompt suggestions rendered as a centered, wrapping row of quiet
 * pills directly beneath the composer.
 */
export function StarterPromptChips({ onPick }: { onPick: (text: string) => void }) {
  return (
    <div className="flex flex-wrap items-center justify-center gap-2">
      {STARTER_PROMPTS.map((p, i) => {
        const ChipIcon = p.icon;
        const chalk = chalkColors(p.label);
        return (
          <Button
            key={p.id}
            onClick={() => onPick(p.prompt)}
            variant="outline"
            size="sm"
            className={cn(
              'bg-background/60 shrink-0 gap-1.5 rounded-md backdrop-blur-sm',
              i >= 4 && 'max-sm:hidden',
            )}
          >
            <ChipIcon
              className="size-3.5 shrink-0"
              style={{ color: chalk.foreground }}
              aria-hidden
            />
            {p.label}
          </Button>
        );
      })}
    </div>
  );
}

function ModelSelector({
  selectedModel,
  onSelect,
}: {
  selectedModel: string;
  onSelect: (modelId: string) => void;
}) {
  const current = MODEL_OPTIONS.find((m) => m.id === selectedModel) || MODEL_OPTIONS[0];
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <button
          type="button"
          className="text-muted-foreground hover:text-foreground hover:bg-muted inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-full px-2.5 text-xs font-medium transition-colors duration-200"
        >
          <Bot className="size-3.5 shrink-0" />
          <span className="max-w-[9rem] truncate">{current.title}</span>
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" className="w-64">
        <DropdownMenuLabel>Model</DropdownMenuLabel>
        <DropdownMenuSeparator />
        {MODEL_OPTIONS.map((model) => (
          <DropdownMenuItem
            key={model.id}
            className="flex items-start gap-2"
            onSelect={() => onSelect(model.id)}
          >
            <Bot className="text-muted-foreground mt-0.5 size-4" />
            <div className="min-w-0 flex-1">
              <div className="flex items-center gap-2">
                <span className="text-sm font-medium">{model.title}</span>
                {model.id === selectedModel && (
                  <Badge variant="outline" size="xs">
                    selected
                  </Badge>
                )}
              </div>
              <div className="text-muted-foreground text-xs">
                {model.provider} · {(model.contextWindow / 1000).toFixed(0)}K context
              </div>
            </div>
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

function SandboxPicker({
  items,
  activeSlug,
  selectedSlug,
  virtualComputerMode,
  onSelect,
}: {
  items: SandboxTemplate[];
  activeSlug: string;
  selectedSlug: string | null;
  virtualComputerMode?: boolean;
  onSelect: (slug: string | null) => void;
}) {
  const tI18nHardcoded = useTranslations('hardcodedUi');
  const fallbackDefault: SandboxTemplate = {
    template_id: 'default',
    slug: 'default',
    name: 'Agent environment',
    is_default: true,
    daytona_state: 'active',
  };
  const active = items.find((t) => t.slug === activeSlug) ?? items[0] ?? fallbackDefault;
  const ActiveIcon = virtualComputerMode
    ? Monitor
    : active.is_default
      ? Container
      : active.has_image
        ? Package
        : FileCode;
  const activeLabel = virtualComputerMode
    ? 'Virtual Computer'
    : selectedSlug
      ? active.name
      : 'Agent environment';
  const activeStateTone =
    virtualComputerMode
      ? 'bg-zed-blue'
      : active.daytona_state === 'active'
        ? 'bg-zed-green'
        : ['pulling', 'building'].includes(active.daytona_state)
          ? 'bg-zed-blue'
          : active.daytona_state === 'missing'
            ? 'bg-muted-foreground/40'
            : 'bg-destructive';
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <button
          type="button"
          aria-label={tI18nHardcoded.raw(
            'autoFeaturesCoWorkerProjectLayoutProjectHomeJsxAttrAria4acf4ecd',
          )}
          className="text-muted-foreground hover:text-foreground hover:bg-muted inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-full px-2.5 text-xs font-medium transition-colors duration-200"
        >
          <ActiveIcon className="size-3.5 shrink-0" />
          <span className="max-w-[7rem] truncate">
            {activeLabel}
          </span>
          <span className={cn('size-1.5 shrink-0 rounded-full', activeStateTone)} />
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" className="w-80">
        <DropdownMenuLabel>
          {tI18nHardcoded.raw('autoFeaturesCoWorkerProjectLayoutProjectHomeJsxTextSandboxe9c5fbaa')}
        </DropdownMenuLabel>
        <DropdownMenuSeparator />
        <DropdownMenuItem className="flex items-start gap-2" onSelect={() => onSelect(null)}>
          <Bot className="text-muted-foreground mt-0.5 size-4" />
          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-2">
              <span className="text-sm font-medium">Agent environment</span>
              {!virtualComputerMode && selectedSlug === null && (
                <Badge variant="outline" size="xs">
                  selected
                </Badge>
              )}
            </div>
            <div className="text-muted-foreground text-xs">
              Uses the selected agent, project, or platform default.
            </div>
          </div>
        </DropdownMenuItem>
        <DropdownMenuItem
          className="flex items-start gap-2"
          onSelect={() => onSelect(VIRTUAL_COMPUTER_SLUG)}
        >
          <Monitor className="text-muted-foreground mt-0.5 size-4" />
          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-2">
              <span className="text-sm font-medium">Virtual Computer mode</span>
              {virtualComputerMode && (
                <Badge variant="outline" size="xs">
                  selected
                </Badge>
              )}
            </div>
            <div className="text-muted-foreground text-xs">
              Runs sessions in a persistent virtual desktop environment.
            </div>
          </div>
        </DropdownMenuItem>
        <DropdownMenuSeparator />
        {items.map((tpl) => {
          const Icon = tpl.is_default ? Container : tpl.has_image ? Package : FileCode;
          const subtitle = tpl.is_default
            ? 'Platform default · clones workspace at boot'
            : tpl.has_image
              ? `Image: ${tpl.image}`
              : `Dockerfile: ${tpl.dockerfile_path}`;
          const stateTone =
            tpl.daytona_state === 'active'
              ? 'text-zed-green'
              : ['pulling', 'building'].includes(tpl.daytona_state)
                ? 'text-zed-blue'
                : tpl.daytona_state === 'missing'
                  ? 'text-muted-foreground'
                  : 'text-destructive';
          const stateLabel =
            tpl.daytona_state === 'active'
              ? 'Ready'
              : ['pulling', 'building'].includes(tpl.daytona_state)
                ? 'Building — session will wait'
                : tpl.daytona_state === 'missing'
                  ? 'Not built — first session will build it'
                  : tpl.daytona_state.replace('_', ' ');
          return (
            <DropdownMenuItem
              key={tpl.template_id ?? `tpl-${tpl.slug}`}
              className="flex items-start gap-2"
              onSelect={() => onSelect(tpl.slug)}
            >
              <Icon className="text-muted-foreground mt-0.5 size-4" />
              <div className="min-w-0 flex-1">
                <div className="flex items-center gap-2">
                  <span className="text-sm font-medium">{tpl.name}</span>
                  {tpl.slug === selectedSlug && (
                    <Badge variant="outline" size="xs">
                      selected
                    </Badge>
                  )}
                </div>
                <div className="text-muted-foreground truncate text-xs">{subtitle}</div>
                <div className={cn('mt-0.5 text-xs capitalize', stateTone)}>{stateLabel}</div>
              </div>
            </DropdownMenuItem>
          );
        })}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

type SetupTile = {
  icon: ComponentType<{ className?: string }>;
  title: string;
  desc: string;
  section: string | CapabilityTab['key'];
};

const isCapabilityTabKey = (section: SetupTile['section']): section is CapabilityTab['key'] =>
  CAPABILITY_TABS.some((tab) => tab.key === section);

const PROJECT_SETUP_TILES: SetupTile[] = [
  {
    icon: HiOutlineViewGrid,
    title: 'Connectors',
    desc: 'Connect tools your agent can act in.',
    section: 'connectors',
  },
  {
    icon: Mail,
    title: 'Email',
    desc: 'Run this project via email.',
    section: 'channels',
  },
  {
    icon: CalendarClock,
    title: 'Scheduled tasks',
    desc: 'Run work on a schedule or from an event.',
    section: 'schedules',
  },
  {
    icon: SparklesSolid,
    title: 'Skills',
    desc: 'Repeatable workflows your agent reuses.',
    section: 'skills',
  },
  {
    icon: Slack,
    title: 'Slack',
    desc: 'Run this project right from chat.',
    section: 'channels',
  },
  {
    icon: UsersGroupSolid,
    title: 'Your team',
    desc: 'Invite people to run and review work.',
    section: 'members',
  },
  {
    icon: Zed,
    title: 'Agent',
    desc: 'Shape how your agent thinks and acts.',
    section: 'agent',
  },
];

function ProjectHomeSections({ projectId }: { projectId: string }) {
  const openSettings = useSettingsPanelStore((s) => s.openSettings);
  const router = useRouter();
  const tiles = PROJECT_SETUP_TILES;

  return (
    <div className="flex w-full max-w-3xl flex-wrap items-center justify-center gap-2">
      {tiles.map((tile) => {
        const { icon: TileIcon, title, desc, section } = tile;

        return (
          <Hint key={title} label={desc} side="top">
            <Button
              variant="outline"
              size="sm"
              onClick={() =>
                isCapabilityTabKey(section)
                  ? router.push(capabilityTabHref(projectId, section))
                  : openSettings(section as any)
              }
              className="bg-background/60 gap-1.5 rounded-md backdrop-blur-sm"
            >
              <TileIcon className="text-muted-foreground size-4 shrink-0" />
              {title}
            </Button>
          </Hint>
        );
      })}
    </div>
  );
}
