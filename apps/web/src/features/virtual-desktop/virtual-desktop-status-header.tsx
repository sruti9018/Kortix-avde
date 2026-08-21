'use client';

import React from 'react';
import { cn } from '@/lib/utils';
import {
  MonitorIcon,
  PlayIcon,
  HandIcon,
  WarningCircleIcon,
  CheckCircleIcon,
  XCircleIcon,
  ClockIcon,
} from '@phosphor-icons/react';

export type VirtualDesktopStatus =
  | 'running'
  | 'needs_attention'
  | 'failed'
  | 'canceled'
  | 'pending'
  | 'user_control'
  | 'completed'
  | 'live_view';

interface StatusConfig {
  icon: React.ComponentType<{ className?: string }>;
  tone: string;
  badgeTone: string;
  text: string;
  subtext: string;
}

const STATUS_CONFIGS: Record<VirtualDesktopStatus, StatusConfig> = {
  live_view: {
    icon: MonitorIcon,
    tone: 'text-zinc-400',
    badgeTone: 'bg-zinc-500/10 text-zinc-400 border-zinc-500/20',
    text: 'Live Desktop View',
    subtext: 'Mirroring sandbox display',
  },
  running: {
    icon: PlayIcon,
    tone: 'text-zed-green',
    badgeTone: 'bg-zed-green/10 text-zed-green border-zed-green/20',
    text: 'Agent Running',
    subtext: 'Executing GUI automation actions',
  },
  needs_attention: {
    icon: WarningCircleIcon,
    tone: 'text-amber-500',
    badgeTone: 'bg-amber-500/10 text-amber-500 border-amber-500/20',
    text: 'Needs Attention',
    subtext: 'User confirmation required',
  },
  failed: {
    icon: XCircleIcon,
    tone: 'text-destructive',
    badgeTone: 'bg-destructive/10 text-destructive border-destructive/20',
    text: 'Failed',
    subtext: 'Action execution failed',
  },
  canceled: {
    icon: XCircleIcon,
    tone: 'text-muted-foreground',
    badgeTone: 'bg-muted text-muted-foreground border-border',
    text: 'Canceled',
    subtext: 'Task canceled',
  },
  pending: {
    icon: ClockIcon,
    tone: 'text-muted-foreground',
    badgeTone: 'bg-muted text-muted-foreground border-border',
    text: 'Pending',
    subtext: 'Waiting for desktop boot',
  },
  user_control: {
    icon: HandIcon,
    tone: 'text-zed-blue',
    badgeTone: 'bg-zed-blue/10 text-zed-blue border-zed-blue/20',
    text: 'Interactive Control',
    subtext: 'You have direct mouse & keyboard control',
  },
  completed: {
    icon: CheckCircleIcon,
    tone: 'text-zed-green',
    badgeTone: 'bg-zed-green/10 text-zed-green border-zed-green/20',
    text: 'Completed',
    subtext: 'Task finished successfully',
  },
};

export interface VirtualDesktopStatusHeaderProps {
  status: VirtualDesktopStatus;
  subtext?: string;
  className?: string;
}

export function VirtualDesktopStatusHeader({
  status,
  subtext,
  className,
}: VirtualDesktopStatusHeaderProps) {
  const config = STATUS_CONFIGS[status] ?? STATUS_CONFIGS.live_view;
  const Icon = config.icon;

  return (
    <div className={cn('flex items-center gap-2.5', className)}>
      <div className={cn('flex size-6 items-center justify-center rounded-md border', config.badgeTone)}>
        <Icon className={cn('size-3.5 shrink-0', config.tone)} />
      </div>
      <div className="flex flex-col">
        <span className="text-foreground text-xs font-medium leading-tight">
          {config.text}
        </span>
        <span className="text-muted-foreground text-[10px] leading-normal">
          {subtext || config.subtext}
        </span>
      </div>
    </div>
  );
}
