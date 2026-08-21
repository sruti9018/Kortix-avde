'use client';

import React, { useRef, useEffect, useState, useCallback } from 'react';
import { cn } from '@/lib/utils';
import { ArrowClockwiseIcon, MonitorIcon, WarningCircleIcon } from '@phosphor-icons/react';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';

export interface VirtualDesktopViewerProps {
  /** Explicit WebSocket URL to websockify endpoint (e.g. ws://host:9990/websockify). */
  wsUrl?: string;
  /** Sandbox external ID to resolve proxy route automatically. */
  sandboxExternalId?: string;
  /** When true, mouse and keyboard events are not sent to the remote desktop. */
  viewOnly?: boolean;
  /** Callback fired when VNC screen connects successfully. */
  onConnected?: () => void;
  /** Callback fired when VNC screen disconnects or errors. */
  onDisconnected?: (error?: Error) => void;
  className?: string;
}

export function VirtualDesktopViewer({
  wsUrl: explicitWsUrl,
  sandboxExternalId,
  viewOnly = true,
  onConnected,
  onDisconnected,
  className,
}: VirtualDesktopViewerProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const [VncComponent, setVncComponent] = useState<any>(null);
  const [resolvedWsUrl, setResolvedWsUrl] = useState<string | null>(null);
  const [connectionState, setConnectionState] = useState<'connecting' | 'connected' | 'error'>('connecting');
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [reconnectKey, setReconnectKey] = useState(0);

  useEffect(() => {
    // Dynamic import to prevent SSR evaluation
    import('react-vnc')
      .then(({ VncScreen }) => {
        setVncComponent(() => VncScreen);
      })
      .catch((err) => {
        console.error('[VirtualDesktop] Failed to load react-vnc:', err);
        setErrorMessage('Failed to load VNC viewer module');
        setConnectionState('error');
      });
  }, []);

  useEffect(() => {
    if (typeof window === 'undefined') return;

    if (explicitWsUrl) {
      setResolvedWsUrl(explicitWsUrl);
      return;
    }

    const proto = window.location.protocol === 'https:' ? 'wss' : 'ws';
    const host = window.location.host;

    if (sandboxExternalId) {
      // Proxied sandbox websockify endpoint via API gateway / proxy
      setResolvedWsUrl(`${proto}://${host}/v1/p/${encodeURIComponent(sandboxExternalId)}/9990/websockify`);
    } else {
      // Local fallback
      const apiHost = window.location.hostname;
      setResolvedWsUrl(`${proto}://${apiHost}:9990/websockify`);
    }
  }, [explicitWsUrl, sandboxExternalId]);

  const handleConnect = useCallback(() => {
    setConnectionState('connected');
    setErrorMessage(null);
    onConnected?.();
  }, [onConnected]);

  const handleDisconnect = useCallback(() => {
    setConnectionState('error');
    setErrorMessage('Desktop session disconnected');
    onDisconnected?.();
  }, [onDisconnected]);

  const handleRetry = useCallback(() => {
    setConnectionState('connecting');
    setErrorMessage(null);
    setReconnectKey((k) => k + 1);
  }, []);

  return (
    <div
      ref={containerRef}
      className={cn(
        'relative flex h-full w-full flex-col items-center justify-center overflow-hidden bg-background font-sans',
        className,
      )}
    >
      {connectionState === 'connecting' && (
        <div className="absolute inset-0 z-10 flex flex-col items-center justify-center gap-3 bg-background/80 backdrop-blur-sm">
          <Skeleton className="h-48 w-72 rounded-lg bg-muted/60" />
          <div className="flex items-center gap-2 text-xs text-muted-foreground">
            <ArrowClockwiseIcon className="size-4 animate-spin text-muted-foreground" />
            <span>Connecting to Virtual Desktop stream...</span>
          </div>
        </div>
      )}

      {connectionState === 'error' && (
        <div className="absolute inset-0 z-20 flex flex-col items-center justify-center gap-3 bg-background/95 p-6 text-center">
          <div className="flex size-10 items-center justify-center rounded-full bg-destructive/10 text-destructive">
            <WarningCircleIcon className="size-5" />
          </div>
          <div className="space-y-1">
            <h4 className="text-foreground text-sm font-semibold">Desktop Connection Offline</h4>
            <p className="text-muted-foreground max-w-sm text-xs">
              {errorMessage || 'Unable to establish WebSocket connection to the desktop server (port 9990).'}
            </p>
          </div>
          <Button size="sm" variant="outline" onClick={handleRetry} className="gap-1.5 mt-2">
            <ArrowClockwiseIcon className="size-3.5" />
            Retry Connection
          </Button>
        </div>
      )}

      {VncComponent && resolvedWsUrl && (
        <div className="h-full w-full overflow-hidden bg-zinc-900 flex items-center justify-center [&_canvas]:!h-full [&_canvas]:!w-full [&_canvas]:!object-fill [&_div]:!h-full [&_div]:!w-full">
          <VncComponent
            key={`${resolvedWsUrl}-${reconnectKey}-${viewOnly ? 'view' : 'interactive'}`}
            url={resolvedWsUrl}
            rfbOptions={{
              secure: resolvedWsUrl.startsWith('wss://'),
              shared: true,
            }}
            scaleViewport
            resizeSession
            viewOnly={viewOnly}
            onConnect={handleConnect}
            onDisconnect={handleDisconnect}
            style={{ width: '100%', height: '100%' } as object}
          />
        </div>
      )}

      {!VncComponent && connectionState !== 'error' && (
        <div className="flex flex-col items-center gap-2 text-zinc-500">
          <MonitorIcon className="size-8" />
          <span className="text-xs">Initializing Virtual Desktop viewer...</span>
        </div>
      )}
    </div>
  );
}
