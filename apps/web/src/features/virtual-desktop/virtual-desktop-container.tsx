'use client';

import React, { useState, useCallback } from 'react';
import { cn } from '@/lib/utils';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import {
  HandIcon,
  RobotIcon,
  ArrowClockwiseIcon,
  MonitorIcon,
} from '@phosphor-icons/react';
import {
  VirtualDesktopStatusHeader,
  type VirtualDesktopStatus,
} from './virtual-desktop-status-header';
import { VirtualDesktopViewer } from './virtual-desktop-viewer';

export interface VirtualDesktopContainerProps {
  /** Optional status override. Defaults to 'running' or 'user_control'. */
  status?: VirtualDesktopStatus;
  /** Sandbox external ID for sandbox-routed VNC websockify connection. */
  sandboxExternalId?: string;
  /** Direct WebSocket URL override. */
  wsUrl?: string;
  /** Initial view-only state (defaults to true). */
  initialViewOnly?: boolean;
  className?: string;
}

export function VirtualDesktopContainer({
  status: explicitStatus,
  sandboxExternalId,
  wsUrl,
  initialViewOnly = true,
  className,
}: VirtualDesktopContainerProps) {
  const [viewOnly, setViewOnly] = useState<boolean>(initialViewOnly);
  const [isFullscreen, setIsFullscreen] = useState<boolean>(false);
  const [reconnectCount, setReconnectCount] = useState<number>(0);

  const derivedStatus: VirtualDesktopStatus =
    explicitStatus ?? (viewOnly ? 'running' : 'user_control');

  const toggleControl = useCallback(() => {
    setViewOnly((prev) => !prev);
  }, []);

  const toggleFullscreen = useCallback(() => {
    setIsFullscreen((prev) => !prev);
  }, []);

  const handleReconnect = useCallback(() => {
    setReconnectCount((c) => c + 1);
  }, []);

  return (
    <div
      className={cn(
        'bg-background flex flex-col overflow-hidden transition-all duration-200',
        isFullscreen
          ? 'fixed inset-4 z-50 rounded-xl border border-border shadow-2xl backdrop-blur-md'
          : 'h-full w-full',
        className,
      )}
    >
      {/* Header Toolbar */}
      <div className="border-border bg-background flex shrink-0 flex-wrap items-center justify-between gap-2 border-b px-3.5 py-2">
        <VirtualDesktopStatusHeader status={derivedStatus} />

        <div className="flex items-center gap-1.5">
          {/* Mode Switcher */}
          <Button
            size="xs"
            variant={viewOnly ? 'outline' : 'default'}
            onClick={toggleControl}
            className={cn(
              'gap-1 px-2 text-xs transition-colors',
              !viewOnly && 'bg-zed-blue hover:bg-zed-blue/90 text-white',
            )}
          >
            {viewOnly ? (
              <>
                <HandIcon className="size-3.5" />
                <span>Take Control</span>
              </>
            ) : (
              <>
                <RobotIcon className="size-3.5" />
                <span>Release to Agent</span>
              </>
            )}
          </Button>

          {/* Reconnect Action */}
          <Button
            size="icon"
            variant="ghost"
            className="size-7 text-muted-foreground hover:text-foreground"
            onClick={handleReconnect}
            title="Reconnect Desktop Stream"
          >
            <ArrowClockwiseIcon className="size-3.5" />
          </Button>
        </div>
      </div>

      {/* Control Notice Bar when user is in interactive control */}
      {!viewOnly && (
        <div className="bg-zed-blue/10 border-b border-zed-blue/20 text-zed-blue flex items-center justify-between px-4 py-1.5 text-xs font-medium">
          <div className="flex items-center gap-1.5">
            <HandIcon className="size-3.5" />
            <span>Interactive Mode Active — Click canvas to interact with mouse and keyboard.</span>
          </div>
          <span className="text-[11px] opacity-80">Click &quot;Release to Agent&quot; to resume AI automation.</span>
        </div>
      )}

      {/* Canvas Viewport */}
      <div className="relative flex-1 min-h-0 bg-background overflow-hidden">
        <VirtualDesktopViewer
          key={`vnc-canvas-${reconnectCount}`}
          sandboxExternalId={sandboxExternalId}
          wsUrl={wsUrl}
          viewOnly={viewOnly}
        />
      </div>
    </div>
  );
}
