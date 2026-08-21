'use client';

import type { AttachedFile } from '@/features/session/session-chat-input';

import { buildNewSessionCreateInput } from '@/features/workspace/project-layout/new-session-create';
import { VIRTUAL_COMPUTER_SLUG } from '@/features/workspace/project-layout/new-session-create';
import {
  ProjectHome,
  type ProjectHomeSendOptions,
} from '@/features/workspace/project-layout/project-home';
import { useAccountState } from '@/hooks/billing';
import { useNewProjectSession } from '@/hooks/projects/use-new-project-session';
import { useProjectCanRun } from '@/hooks/projects/use-project-can-run';
import {
  billingDialogArgs,
  billingStateAllowsRun,
  resolveBillingState,
} from '@/lib/billing/billing-gate-state';
import { isBillingEnabled } from '@/lib/config';
import { useComposerPrefillStore } from '@/stores/composer-prefill-store';
import { usePendingFilesStore } from '@/stores/session-composer-handoff-store';
import { useSessionBrowserStore } from '@/stores/session-browser-store';
import { useUpgradeDialogStore } from '@/stores/upgrade-dialog-store';
import { useZedComputerStore } from '@/stores/zed-computer-store';
import { getProjectDetail } from '@zed/sdk';
import { contract, qk, writeStartStash } from '@zed/sdk/react';
import { useQuery } from '@tanstack/react-query';
import { useParams, usePathname, useRouter, useSearchParams } from 'next/navigation';
import { useCallback, useEffect, useRef, useState } from 'react';

import { promptFromSearchParams } from './prompt-from-search-params';

const FREE_ONBOARDING_UPGRADE_MODAL_KEY = 'zed:free-onboarding-upgrade-modal-shown';

export default function ProjectIndexPage() {
  const { id: projectId } = useParams<{ id: string }>();
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();

  const { data: projectDetail } = useQuery({
    queryKey: qk.project.detail(projectId),
    queryFn: () => getProjectDetail(projectId),
    enabled: !!projectId,
    ...contract('config'),
  });
  const projectAccountId = projectDetail?.project?.account_id ?? undefined;
  const { canRun, isLoading: billingLoading } = useProjectCanRun(projectId);
  const { data: accountState } = useAccountState({ accountId: projectAccountId });
  const openUpgradeDialog = useUpgradeDialogStore((s) => s.openUpgradeDialog);

  const newSession = useNewProjectSession(projectId);
  // Composer sending state: spans Enter → create confirmed → navigation. Reset
  // only on create failure (success navigates this page away).
  const [sending, setSending] = useState(false);

  // One-time "you're on Free" onboarding pitch. Keyed off the SAME resolved
  // billing state every other surface uses — the old `tier_key === 'free'`
  // guess pitched the Free plan to per-seat Team accounts, whose tier_key stays
  // 'free' (the PR #5141 lesson).
  useEffect(() => {
    if (!isBillingEnabled() || !accountState || !projectAccountId) return;
    if (resolveBillingState(accountState) !== 'no_subscription') return;

    const storageKey = `${FREE_ONBOARDING_UPGRADE_MODAL_KEY}:${projectAccountId}`;
    if (window.localStorage.getItem(storageKey) === '1') return;

    window.localStorage.setItem(storageKey, '1');
    openUpgradeDialog(billingDialogArgs('no_subscription', accountState, projectAccountId));
  }, [accountState, projectAccountId, openUpgradeDialog]);

  // `/projects/start?q=<prompt>` forwards its query string onto this route
  // unchanged (see `withCurrentQuery` in `../start/page.tsx`), landing here as
  // `/projects/<id>?q=<prompt>`. Seed the one-shot prefill store — ProjectHome
  // already consumes it (project-home.tsx) — then strip `q` from the URL so a
  // refresh doesn't re-seed the same prompt. `seededRef` guards against
  // re-seeding on every render once the strip lands.
  const seededRef = useRef(false);
  useEffect(() => {
    if (seededRef.current) return;
    const prompt = promptFromSearchParams(searchParams);
    if (!prompt || !projectId) return;

    seededRef.current = true;
    useComposerPrefillStore.getState().setPrefill(projectId, prompt);

    const nextParams = new URLSearchParams(searchParams);
    nextParams.delete('q');
    const query = nextParams.toString();
    router.replace(query ? `${pathname}?${query}` : pathname, { scroll: false });
  }, [searchParams, pathname, projectId, router]);

  const handleSend = useCallback(
    (text: string, files: AttachedFile[] | undefined, options?: ProjectHomeSendOptions) => {
      if (!text.trim() && !files?.length) return;

      if (isBillingEnabled() && billingLoading) return;

      // Gate accounts that cannot run before navigating so we never strand the
      // user on a shell that cannot provision. Free accounts with the monthly
      // sandbox grant are allowed through because their state is `active`.
      const billingState = isBillingEnabled() ? resolveBillingState(accountState) : null;
      if (isBillingEnabled() && !billingLoading && !billingStateAllowsRun(billingState)) {
        openUpgradeDialog(billingDialogArgs(billingState, accountState, projectAccountId));
        return;
      }

      // Virtual Computer mode: proxy the prompt to the local bytebot-agent
      // instead of creating a Zed session. The bytebot-agent controls the
      // desktop via bytebotd and streams task progress back via SSE.
      if (options?.sandbox_slug === VIRTUAL_COMPUTER_SLUG) {
        setSending(true);
        const apiBase = process.env.NEXT_PUBLIC_BACKEND_URL || 'http://localhost:8008/v1';
        fetch(`${apiBase}/v1/virtual-computer/tasks`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ prompt: text, model: options?.model ?? undefined }),
        })
          .then(async (resp) => {
            if (!resp.ok) {
              const err = await resp.json().catch(() => ({ error: 'Failed' }));
              throw new Error(err.error || 'Failed to create task');
            }
            // Store the task ID so the task progress component can track it
            const reader = resp.body?.getReader();
            if (reader) {
              const decoder = new TextDecoder();
              let buffer = '';
              while (true) {
                const { done, value } = await reader.read();
                if (done) break;
                buffer += decoder.decode(value, { stream: true });
              }
            }
            setSending(false);
          })
          .catch(() => {
            setSending(false);
          });
        return;
      }

      // Identical create-first path to every other new-session entry point: the
      // composer shows a sending spinner for the create RTT (~one round trip),
      // then navigates into the instant shell, which auto-sends `text` once the
      // box is ready. No server-side initial_prompt — the shell shows the
      // message + inline boot status, matching the global dashboard composer.
      // Bind the chosen agent at session birth so `project_sessions.agent_name`
      // is honest from turn one: the grant re-mint and connector authz resolve
      // against that name, so an unbound session would mint the wrong agent's
      // tokens for the first prompt (see buildNewSessionCreateInput). The proxy
      // no longer refuses a prompt whose agent differs — switching is allowed.
      setSending(true);
      newSession({
        create: {
          ...buildNewSessionCreateInput(options),
          pending_prompt: {
            text,
            agent: options?.agent ?? null,
            model: options?.model ?? null,
            variant: options?.variant ?? null,
            attachment_names:
              files?.map((file) => (file.kind === 'local' ? file.file.name : file.filename)) ?? [],
          },
        },
        scope: options?.scope,
        // Create failed (already surfaced by the hook) — we never left this
        // page, so just unlock the composer with the text still in it.
        onError: () => setSending(false),
        onNavigate: (sessionId) => {
          // `sessionId` here is the route/Zed session id, not the OpenCode
          // pin the session page resolves later (`useCanonicalRuntimeSession`
          // /`ensureOpencodeSessionPin` mint a separate id). Stash under the
          // route id via the SDK's canonical `writeStartStash` — the session
          // page's `migrateStash` hands this off onto the resolved pin once it
          // exists, and `readStartStash` (instant shell, `useSession`) reads it
          // uniformly either side of that migration.
          writeStartStash(sessionId, {
            prompt: text,
            agent: options?.agent ?? null,
            model: options?.model ?? null,
            variant: options?.variant ?? null,
          });
          if (files?.length) {
            usePendingFilesStore.getState().setPendingFiles(files);
          }
          // Virtual Computer mode: pre-open the Desktop panel view so the VNC
          // canvas mounts as soon as the session shell renders.
          if (options?.sandbox_slug === VIRTUAL_COMPUTER_SLUG) {
            useSessionBrowserStore.getState().setView(sessionId, 'desktop');
            useZedComputerStore.getState().setIsSidePanelOpen(true);
          }
        },
      });
    },
    [billingLoading, accountState, projectAccountId, openUpgradeDialog, newSession],
  );

  return <ProjectHome projectId={projectId} onSend={handleSend} busy={sending} />;
}
