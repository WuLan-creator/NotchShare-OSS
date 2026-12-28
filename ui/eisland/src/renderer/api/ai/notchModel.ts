import type { ModelSelection } from '@notchshare/../sdk/candidate';
import type { AiChatMessage } from '../../store/types';

// Only complete turns from this exact model session may cross the provider
// boundary. Untagged local history and replies from previous sessions stay local.
export function modelConversation(messages: AiChatMessage[], selection: ModelSelection) {
  const trial = selection.profileId === 'notch-free';
  let start = messages.length - 1;
  if (!selection.contextId) return messages.slice(start);
  for (let count = 0; start >= 2 && (!trial || count < 3); count++) {
    const answer = messages[start - 1], question = messages[start - 2];
    if (answer.role !== 'assistant' || !answer.finalized || answer.modelContext !== selection.contextId ||
        question.role !== 'user' || question.modelContext !== selection.contextId ||
        (trial && question.attachments?.length)) break;
    start -= 2;
  }
  return messages.slice(start);
}

/** The main process resolves the selected model and holds the API credentials. */
export async function streamNotchModel(
  messages: {role: string; content: string}[], effort: string,
  onChunk: (text: string, reasoning: string) => void, signal: AbortSignal, selection?: ModelSelection | null,
): Promise<void> {
  const models = window.notchCandidate?.models;
  const legacy = window.notchCandidate?.kimi;
  const api = models || legacy;
  if (!api) throw new Error('kimi_unavailable');
  if (signal.aborted) throw new DOMException('Cancelled', 'AbortError');
  const id = crypto.randomUUID();
  const unsubscribe = api.onEvent(event => {
    if (event.id === id && !signal.aborted) onChunk(event.text, event.reasoning);
  });
  const abort = (): void => { void api.abort(id).catch(() => {}); };
  signal.addEventListener('abort', abort, {once: true});
  try {
    const fields = { id, messages, effort };
    if (models && !selection) throw new Error('model_missing_selection');
    const response = models && selection ? await models.chat({ ...fields, selection }) : await legacy!.chat(fields);
    if (signal.aborted) throw new DOMException('Cancelled', 'AbortError');
    if (!response.ok) {
      const code = response.error ?? '';
      throw new Error(/^(kimi|model)_[a-z_]+$/.test(code) ? code : 'model_network');
    }
  } finally {
    unsubscribe(); signal.removeEventListener('abort', abort);
  }
}
