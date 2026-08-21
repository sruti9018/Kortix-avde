/**
 * Virtual Computer proxy — forwards prompts to the local bytebot-agent
 * and streams task progress back via SSE.
 *
 * The bytebot-agent runs on http://localhost:9991 and controls a desktop
 * via the bytebotd daemon on http://localhost:9990.
 */
import { Hono } from 'hono';
import { streamSSE } from 'hono/streaming';
import type { ContentfulStatusCode } from 'hono/utils/http-status';

const BYTEBOT_AGENT_URL = process.env.BYTEBOT_AGENT_URL || 'http://localhost:9991';
const BYTEBOT_DESKTOP_URL = process.env.BYTEBOT_DESKTOP_URL || 'http://localhost:9990';
const LLM_ENDPOINT = process.env.LLM_ENDPOINT || 'https://server-llm-1.onrender.com/v1';
const LLM_API_KEY = process.env.LLM_API_KEY || 'your_openai_api_key_here';

export const virtualComputerApp = new Hono();

/** Available desktop actions the bytebotd daemon supports. */
const DESKTOP_ACTIONS = `
- {"action":"application","application":"firefox"|"terminal"|"vscode"|"thunderbird"|"desktop"|"directory"}
- {"action":"wait","duration":1500}
- {"action":"type_text","text":"search query here"}
- {"action":"press_keys","keys":["Return"],"press":"down"}
- {"action":"click_mouse","coordinates":{"x":500,"y":300},"button":"left","clickCount":1}
- {"action":"move_mouse","coordinates":{"x":500,"y":300}}
- {"action":"scroll","coordinates":{"x":500,"y":300},"direction":"down","scrollCount":3}
- {"action":"screenshot"}
- {"action":"paste_text","text":"pasted content"}
- {"action":"type_keys","keys":["ctrl","a"]}
- {"action":"drag_mouse","path":[{"x":100,"y":100},{"x":500,"y":500}],"button":"left"}
- {"action":"write_file","path":"/home/user/file.txt","data":"file content"}
- {"action":"read_file","path":"/home/user/file.txt"}
`;

/** Execute a single desktop action via the bytebotd API. */
async function executeDesktopAction(action: Record<string, any>): Promise<{ ok: boolean; result?: any; error?: string }> {
  try {
    const resp = await fetch(`${BYTEBOT_DESKTOP_URL}/computer-use`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(action),
    });
    if (!resp.ok) {
      const text = await resp.text();
      return { ok: false, error: text };
    }
    const result = await resp.json();
    return { ok: true, result };
  } catch (err: any) {
    return { ok: false, error: err.message };
  }
}

/**
 * POST /v1/virtual-computer/execute — Agent loop executor.
 *
 * Works like Bytebot: screenshot → LLM reasons → execute action → repeat.
 * The LLM sees the actual screen state each iteration, so coordinates are
 * always correct and the user sees live progress in the VNC viewer.
 *
 * Body: { prompt: string, model?: { provider, name, title, contextWindow } }
 * SSE events: step_started, step_completed, step_error, task_completed, task_error
 */
virtualComputerApp.post('/execute', async (c) => {
  const body = await c.req.json<{
    prompt: string;
    model?: { provider: string; name: string; title: string; contextWindow: number };
  }>();
  const { prompt } = body;

  if (!prompt?.trim()) {
    return c.json({ error: 'prompt is required' }, 400);
  }

  const modelName = body.model?.name || 'gemini-3.5-flash';

  return streamSSE(c, async (stream) => {
    const taskId = crypto.randomUUID();
    const actions: string[] = [];
    const MAX_ITERATIONS = 15;

    try {
      await stream.writeSSE({
        event: 'step_started',
        data: JSON.stringify({ stepNumber: 0, title: 'Taking initial screenshot...', type: 'screenshot' }),
      });

      // Take initial screenshot so LLM can see current state
      const initScreenshot = await executeDesktopAction({ action: 'screenshot' });
      let screenshotBase64 = initScreenshot.result?.image || initScreenshot.result?.screenshot || '';

      await stream.writeSSE({
        event: 'step_completed',
        data: JSON.stringify({ stepNumber: 0, title: 'Initial screenshot captured', type: 'screenshot' }),
      });

      const conversationHistory: Array<{ role: string; content: any[] }> = [];

      for (let iteration = 0; iteration < MAX_ITERATIONS; iteration++) {
        // Ask LLM what to do next given the current screen
        const systemMessage = `You are a desktop automation agent controlling a Linux desktop (1440x900). You can see the screen via screenshots.

Your task: ${prompt}

Available actions (return ONE action as JSON):
- {"action":"application","application":"firefox"|"terminal"|"vscode"|"thunderbird"|"desktop"|"directory"}
- {"action":"wait","duration":1500}
- {"action":"type_text","text":"search query here"}
- {"action":"press_keys","keys":["Return"],"press":"down"}
- {"action":"click_mouse","coordinates":{"x":500,"y":300},"button":"left","clickCount":1}
- {"action":"move_mouse","coordinates":{"x":500,"y":300}}
- {"action":"scroll","coordinates":{"x":500,"y":300},"direction":"down","scrollCount":3}
- {"action":"screenshot"}
- {"action":"type_keys","keys":["ctrl","a"]}

Rules:
- Return ONLY a single JSON object with one action
- Look at the screenshot carefully to find correct coordinates
- After typing in a browser address bar, press Return to navigate
- To search in Google, type in the search box and press Return
- When the task is COMPLETE (you can see the results), return: {"action":"done","summary":"describe what you accomplished"}
- If you need to read text from the screen, take a screenshot first
- Be efficient: combine related actions when possible`;

        const userContent: any[] = [];
        if (screenshotBase64) {
          userContent.push({
            type: 'image_url',
            image_url: { url: `data:image/png;base64,${screenshotBase64}` },
          });
        }
        userContent.push({
          type: 'text',
          text: iteration === 0
            ? `This is the current screen. What is the first action I should take to accomplish: "${prompt}"?`
            : `This is the current screen after my last action. What should I do next? Reply with ONE action JSON.`,
        });

        conversationHistory.push({ role: 'user', content: userContent });

        await stream.writeSSE({
          event: 'step_started',
          data: JSON.stringify({ stepNumber: iteration + 1, title: 'Thinking...', type: 'thinking', total: MAX_ITERATIONS }),
        });

        const llmResp = await fetch(`${LLM_ENDPOINT}/chat/completions`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'Authorization': `Bearer ${LLM_API_KEY}`,
          },
          body: JSON.stringify({
            model: modelName,
            messages: [
              { role: 'system', content: systemMessage },
              ...conversationHistory,
            ],
            temperature: 0.1,
            max_tokens: 1000,
          }),
        });

        if (!llmResp.ok) {
          const errText = await llmResp.text();
          await stream.writeSSE({
            event: 'task_error',
            data: JSON.stringify({ error: `LLM failed (iteration ${iteration + 1}): ${errText}` }),
          });
          return;
        }

        const llmData = await llmResp.json();
        const content = llmData.choices?.[0]?.message?.content || '';

        // Parse the LLM response
        let action: Record<string, any>;
        try {
          const jsonMatch = content.match(/\{[\s\S]*\}/);
          if (!jsonMatch) throw new Error('No JSON found');
          action = JSON.parse(jsonMatch[0]);
        } catch {
          // LLM response was truncated (finish_reason: length) or malformed.
          // Try to salvage the action from partial content.
          const actionMatch = content.match(/"action"\s*:\s*"([^"]+)"/);
          if (actionMatch) {
            action = { action: actionMatch[1] };
            // Try to extract coordinates if present
            const xMatch = content.match(/"x"\s*:\s*(\d+)/);
            const yMatch = content.match(/"y"\s*:\s*(\d+)/);
            if (xMatch && yMatch) {
              action.coordinates = { x: parseInt(xMatch[1]), y: parseInt(yMatch[1]) };
            }
            // Try to extract text if present
            const textMatch = content.match(/"text"\s*:\s*"([^"]+)"/);
            if (textMatch) action.text = textMatch[1];
            // Try to extract key if present
            const keyMatch = content.match(/"key"\s*:\s*"([^"]+)"/);
            if (keyMatch) action.key = keyMatch[1];
          } else {
            // Cannot salvage — skip this iteration instead of failing the whole task
            await stream.writeSSE({
              event: 'step_error',
              data: JSON.stringify({ stepNumber: iteration + 1, error: `LLM response unreadable, retrying...`, type: 'warning' }),
            });
            iteration++;
            continue;
          }
        }

        conversationHistory.push({ role: 'assistant', content: [{ type: 'text', text: JSON.stringify(action) }] });

        // Check if agent says task is done
        if (action.action === 'done') {
          const summary = action.summary || 'Task completed.';

          await stream.writeSSE({
            event: 'step_completed',
            data: JSON.stringify({ stepNumber: iteration + 1, title: 'Task complete', type: 'done' }),
          });

          // Take final screenshot
          const finalShot = await executeDesktopAction({ action: 'screenshot' });

          // Ask LLM to produce a user-facing summary
          const summaryResp = await fetch(`${LLM_ENDPOINT}/chat/completions`, {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              'Authorization': `Bearer ${LLM_API_KEY}`,
            },
            body: JSON.stringify({
              model: modelName,
              messages: [
                { role: 'system', content: 'You are a helpful assistant. Summarize what was accomplished on the desktop in 2-3 sentences. Be specific about what you found or did. Do not describe technical steps — describe the result the user would care about.' },
                { role: 'user', content: `User asked: "${prompt}"\n\nAgent performed these actions: ${actions.join('; ')}\n\nAgent summary: ${summary}\n\nWrite a concise user-facing response.` },
              ],
              temperature: 0.3,
              max_tokens: 500,
            }),
          });

          let responseText = summary;
          if (summaryResp.ok) {
            const summaryData = await summaryResp.json();
            responseText = summaryData.choices?.[0]?.message?.content || summary;
          }

          await stream.writeSSE({
            event: 'task_completed',
            data: JSON.stringify({ taskId, steps: actions.map((a, i) => ({ stepNumber: i + 1, title: a, status: 'completed' })), prompt, response: responseText }),
          });
          return;
        }

        // Execute the action
        const actionLabel = describeAction(action);
        actions.push(actionLabel);

        await stream.writeSSE({
          event: 'step_completed',
          data: JSON.stringify({ stepNumber: iteration + 1, title: actionLabel, type: action.action, total: MAX_ITERATIONS }),
        });

        const result = await executeDesktopAction(action);

        if (!result.ok) {
          await stream.writeSSE({
            event: 'step_error',
            data: JSON.stringify({ stepNumber: iteration + 1, title: actionLabel, error: result.error }),
          });
        }

        // Wait for the action to take effect on screen
        const waitMs = action.action === 'application' ? 3000 : action.action === 'wait' ? (action.duration || 1500) : 800;
        await new Promise((r) => setTimeout(r, waitMs));

        // Take screenshot to see result of action
        const shotResult = await executeDesktopAction({ action: 'screenshot' });
        screenshotBase64 = shotResult.result?.image || shotResult.result?.screenshot || '';
      }

      // Exceeded max iterations
      await stream.writeSSE({
        event: 'task_completed',
        data: JSON.stringify({ taskId, steps: actions.map((a, i) => ({ stepNumber: i + 1, title: a, status: 'completed' })), prompt, response: `I performed ${actions.length} actions on the desktop: ${actions.join(', ')}. The task may not be fully complete.` }),
      });
    } catch (err: any) {
      await stream.writeSSE({
        event: 'task_error',
        data: JSON.stringify({ error: err.message || 'Execution failed' }),
      });
    }
  });
});

/** Human-readable description of a desktop action. */
function describeAction(action: Record<string, any>): string {
  switch (action.action) {
    case 'application':
      return `Launch: ${action.application}`;
    case 'wait':
      return `Wait ${action.duration}ms`;
    case 'type_text':
      return `Type: ${(action.text || '').length > 40 ? action.text.substring(0, 37) + '...' : action.text}`;
    case 'press_keys':
      return `Press: ${action.keys?.join('+') || 'key'}`;
    case 'click_mouse':
      return `Click at (${action.coordinates?.x}, ${action.coordinates?.y})`;
    case 'move_mouse':
      return `Move to (${action.coordinates?.x}, ${action.coordinates?.y})`;
    case 'scroll':
      return `Scroll ${action.direction} ${action.scrollCount}x`;
    case 'screenshot':
      return 'Take screenshot';
    case 'paste_text':
      return `Paste: ${(action.text || '').length > 40 ? action.text.substring(0, 37) + '...' : action.text}`;
    case 'type_keys':
      return `Keys: ${action.keys?.join('+') || 'key'}`;
    case 'write_file':
      return `Write file: ${action.path}`;
    case 'read_file':
      return `Read file: ${action.path}`;
    default:
      return `Action: ${action.action}`;
  }
}

/**
 * POST /v1/virtual-computer/tasks — Create a new task in bytebot-agent
 * and stream task updates back via SSE.
 *
 * Body: { prompt: string, model?: { provider, name, title, contextWindow } }
 */
virtualComputerApp.post('/tasks', async (c) => {
  const body = await c.req.json<{
    prompt: string;
    model?: { provider: string; name: string; title: string; contextWindow: number };
  }>();
  const { prompt, model } = body;

  if (!prompt?.trim()) {
    return c.json({ error: 'prompt is required' }, 400);
  }

  // Default to the proxy model which is pre-configured in the bytebot-agent
  const taskModel = model || {
    provider: 'proxy',
    name: 'gemini-3.5-flash',
    title: 'Gemini 3.5 Flash',
    contextWindow: 1048576,
  };

  try {
    // Create task in bytebot-agent
    const createResp = await fetch(`${BYTEBOT_AGENT_URL}/tasks`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        description: prompt,
        model: taskModel,
        createdBy: 'USER',
      }),
    });

    if (!createResp.ok) {
      const text = await createResp.text();
      return c.json({ error: `bytebot-agent error: ${text}` }, createResp.status as ContentfulStatusCode);
    }

    const task = await createResp.json();

    // Stream task updates via SSE
    return streamSSE(c, async (stream) => {
      // Send initial task
      await stream.writeSSE({
        event: 'task_created',
        data: JSON.stringify(task),
      });

      // Poll for task updates
      const taskId = task.id;
      let lastMessageCount = 0;
      let attempts = 0;
      const maxAttempts = 300; // 5 minutes at 1s intervals

      while (attempts < maxAttempts) {
        await new Promise((resolve) => setTimeout(resolve, 1000));
        attempts++;

        try {
          // Fetch task status
          const taskResp = await fetch(`${BYTEBOT_AGENT_URL}/tasks/${taskId}`);
          if (!taskResp.ok) break;
          const currentTask = await taskResp.json();

          // Send task update
          await stream.writeSSE({
            event: 'task_updated',
            data: JSON.stringify(currentTask),
          });

          // Check for new messages
          const msgsResp = await fetch(
            `${BYTEBOT_AGENT_URL}/tasks/${taskId}/messages?limit=50`,
          );
          if (msgsResp.ok) {
            const messages = await msgsResp.json();
            if (messages.length > lastMessageCount) {
              // Send new messages
              for (let i = lastMessageCount; i < messages.length; i++) {
                await stream.writeSSE({
                  event: 'new_message',
                  data: JSON.stringify(messages[i]),
                });
              }
              lastMessageCount = messages.length;
            }
          }

          // Terminal states
          if (
            currentTask.status === 'COMPLETED' ||
            currentTask.status === 'FAILED' ||
            currentTask.status === 'CANCELLED'
          ) {
            break;
          }
        } catch {
          // Polling error, continue
        }
      }

      await stream.writeSSE({
        event: 'done',
        data: JSON.stringify({ taskId }),
      });
    });
  } catch (err: any) {
    return c.json({ error: err.message || 'Failed to create task' }, 500);
  }
});

/**
 * POST /v1/virtual-computer/tasks/:id/messages — Add a follow-up message
 * to an existing bytebot-agent task.
 */
virtualComputerApp.post('/tasks/:id/messages', async (c) => {
  const taskId = c.req.param('id');
  const body = await c.req.json<{ message: string }>();

  if (!body.message?.trim()) {
    return c.json({ error: 'message is required' }, 400);
  }

  try {
    const resp = await fetch(`${BYTEBOT_AGENT_URL}/tasks/${taskId}/messages`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ message: body.message }),
    });

    if (!resp.ok) {
      const text = await resp.text();
      return c.json({ error: text }, resp.status as ContentfulStatusCode);
    }

    const task = await resp.json();
    return c.json(task);
  } catch (err: any) {
    return c.json({ error: err.message || 'Failed to add message' }, 500);
  }
});

/**
 * GET /v1/virtual-computer/tasks/:id — Get task status.
 */
virtualComputerApp.get('/tasks/:id', async (c) => {
  const taskId = c.req.param('id');

  try {
    const resp = await fetch(`${BYTEBOT_AGENT_URL}/tasks/${taskId}`);
    if (!resp.ok) {
      return c.json({ error: 'Task not found' }, 404);
    }
    const task = await resp.json();
    return c.json(task);
  } catch (err: any) {
    return c.json({ error: err.message || 'Failed to get task' }, 500);
  }
});

/**
 * GET /v1/virtual-computer/tasks/:id/messages — Get task messages.
 */
virtualComputerApp.get('/tasks/:id/messages', async (c) => {
  const taskId = c.req.param('id');
  const limit = c.req.query('limit') || '50';
  const page = c.req.query('page') || '1';

  try {
    const resp = await fetch(
      `${BYTEBOT_AGENT_URL}/tasks/${taskId}/messages?limit=${limit}&page=${page}`,
    );
    if (!resp.ok) {
      return c.json({ error: 'Messages not found' }, 404);
    }
    const messages = await resp.json();
    return c.json(messages);
  } catch (err: any) {
    return c.json({ error: err.message || 'Failed to get messages' }, 500);
  }
});

/**
 * POST /v1/virtual-computer/tasks/:id/cancel — Cancel a task.
 */
virtualComputerApp.post('/tasks/:id/cancel', async (c) => {
  const taskId = c.req.param('id');

  try {
    const resp = await fetch(`${BYTEBOT_AGENT_URL}/tasks/${taskId}/cancel`, {
      method: 'POST',
    });
    if (!resp.ok) {
      const text = await resp.text();
      return c.json({ error: text }, resp.status as ContentfulStatusCode);
    }
    const task = await resp.json();
    return c.json(task);
  } catch (err: any) {
    return c.json({ error: err.message || 'Failed to cancel task' }, 500);
  }
});
