import { config } from '../config';
import { resolveFeatureFlag } from '../feature-flags/registry';

/** True only when the platform gateway is available and this project opted in. */
export function projectLlmGatewayEnabled(metadata: unknown): boolean {
  if (config.LLM_GATEWAY_ENABLED) return true;
  return resolveFeatureFlag(metadata, 'llm_gateway');
}
