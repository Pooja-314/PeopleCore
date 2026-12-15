'use client';

import React, { useRef, useState } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import {
  Sparkles,
  Send,
  StopCircle,
  ThumbsUp,
  ThumbsDown,
  Bot,
  CheckCircle2,
  XCircle,
  ShieldCheck,
  BookOpen,
} from 'lucide-react';
import { apiRequest } from '@/lib/api';
import { useAuth } from '@/context/AuthContext';

export default function AssistantPage() {
  const { can } = useAuth();
  const qc = useQueryClient();
  const [tab, setTab] = useState<'rag' | 'agent'>('rag');

  // RAG Chat State
  const [prompt, setPrompt] = useState('');
  const [conversationId, setConversationId] = useState<string | undefined>();
  const [messages, setMessages] = useState<Array<{ id?: string; role: string; content: string; sources?: any[]; blocked?: boolean }>>([]);
  const [loadingChat, setLoadingChat] = useState(false);
  const abortRef = useRef<AbortController | null>(null);

  // Agent State
  const [agentPrompt, setAgentPrompt] = useState(
    'Analyze the current leave requests for my department, identify staffing conflicts, summarize the impact and prepare an approval recommendation.'
  );
  const [agentFeedback, setAgentFeedback] = useState<string | null>(null);

  const {
    data: conversations = [],
    isLoading: loadingConversations,
    error: conversationsError,
  } = useQuery({
    queryKey: ['ai-conversations'],
    queryFn: () => apiRequest<any[]>('/ai/conversations'),
  });

  const handleSelectConversation = (conv: any) => {
    setConversationId(conv.id);
    setMessages(
      (conv.messages || []).map((m: any) => ({
        id: m.id,
        role: m.role,
        content: m.content,
        sources: Array.isArray(m.sourcesJson) ? m.sourcesJson : [],
      }))
    );
  };

  const handleNewConversation = () => {
    setConversationId(undefined);
    setMessages([]);
  };

  const { data: executions = [] } = useQuery({
    queryKey: ['agent-executions'],
    queryFn: () => apiRequest<any[]>('/ai/agent/executions'),
    enabled: can('agent:run'),
  });

  const runAgentMut = useMutation({
    mutationFn: () =>
      apiRequest<any>('/ai/agent/executions', {
        method: 'POST',
        body: JSON.stringify({
          prompt: agentPrompt,
          idempotencyKey: `ui-agent-${Date.now()}`,
        }),
      }),
    onSuccess: () => {
      setAgentFeedback('Agent workflow executed and paused at Human-in-the-Loop approval gate.');
      qc.invalidateQueries({ queryKey: ['agent-executions'] });
    },
    onError: (err: any) => setAgentFeedback(err.message),
  });

  const hitlMut = useMutation({
    mutationFn: ({ approvalId, decision }: { approvalId: string; decision: 'APPROVED' | 'REJECTED' }) =>
      apiRequest(`/ai/agent/approvals/${approvalId}/decide`, {
        method: 'POST',
        body: JSON.stringify({ decision, note: `${decision} by authorized operator in PeopleCore UI` }),
      }),
    onSuccess: (_data, vars) => {
      setAgentFeedback(`Human-in-the-loop proposal ${vars.decision}. Checkpoint state updated.`);
      qc.invalidateQueries({ queryKey: ['agent-executions'] });
    },
    onError: (err: any) => setAgentFeedback(err.message),
  });

  const handleSendChat = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!prompt.trim() || loadingChat) return;
    const text = prompt.trim();
    setPrompt('');
    setMessages((prev) => [...prev, { role: 'USER', content: text }]);
    setLoadingChat(true);

    abortRef.current = new AbortController();
    try {
      const res = await apiRequest<any>('/ai/chat', {
        method: 'POST',
        body: JSON.stringify({ conversationId, message: text, stream: false }),
        signal: abortRef.current.signal,
      });
      setConversationId(res.conversationId);
      qc.invalidateQueries({ queryKey: ['ai-conversations'] });
      setMessages((prev) => [
        ...prev,
        {
          id: res.message?.id,
          role: 'ASSISTANT',
          content: res.message?.content || '',
          sources: res.sources || [],
          blocked: res.blocked,
        },
      ]);
    } catch (err: any) {
      setMessages((prev) => [
        ...prev,
        {
          role: 'ASSISTANT',
          content: err.name === 'AbortError' ? 'Request cancelled by user.' : `Error: ${err.message}`,
        },
      ]);
    } finally {
      setLoadingChat(false);
    }
  };

  const sendFeedback = async (messageId: string, rating: 1 | -1) => {
    await apiRequest(`/ai/messages/${messageId}/feedback`, {
      method: 'POST',
      body: JSON.stringify({ rating }),
    }).catch(() => {});
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold text-stone-900">PeopleCore AI &amp; Agentic Workforce Ops</h1>
          <p className="text-sm text-stone-600">
            Role-isolated RAG Policy Assistant &amp; Bounded Stateful HR Leave Operations Agent with Human Approval.
          </p>
        </div>
        <div className="inline-flex rounded-lg border border-stone-200 bg-white p-1">
          <button
            onClick={() => setTab('rag')}
            className={`rounded-md px-3.5 py-1.5 text-sm font-medium transition ${
              tab === 'rag' ? 'bg-forest-800 text-white' : 'text-stone-600 hover:text-stone-900'
            }`}
          >
            <Sparkles className="h-4 w-4 inline mr-1.5" />
            HR Policy Assistant
          </button>
          <button
            onClick={() => setTab('agent')}
            className={`rounded-md px-3.5 py-1.5 text-sm font-medium transition ${
              tab === 'agent' ? 'bg-forest-800 text-white' : 'text-stone-600 hover:text-stone-900'
            }`}
          >
            <Bot className="h-4 w-4 inline mr-1.5" />
            Stateful Leave Agent
          </button>
        </div>
      </div>

      {tab === 'rag' ? (
        <div className="grid grid-cols-1 lg:grid-cols-4 gap-4">
          {/* Conversation History Sidebar (F-04) */}
          <div className="card-surface flex flex-col h-[560px] overflow-hidden">
            <div className="border-b border-stone-200 px-4 py-3 flex items-center justify-between bg-stone-50/70">
              <span className="text-xs font-semibold uppercase tracking-wider text-stone-700">History</span>
              <button
                type="button"
                onClick={handleNewConversation}
                className="rounded-md bg-forest-800 px-2.5 py-1 text-[11px] font-medium text-white hover:bg-forest-700"
              >
                + New Chat
              </button>
            </div>
            <div className="flex-1 overflow-y-auto p-2 space-y-1">
              {loadingConversations ? (
                <div className="p-3 text-xs text-stone-500">Loading history...</div>
              ) : conversationsError ? (
                <div className="p-3 text-xs text-red-700 bg-red-50 rounded-lg">
                  Failed to load conversation history.
                </div>
              ) : conversations.length === 0 ? (
                <div className="p-3 text-xs text-stone-500">No previous conversations yet.</div>
              ) : (
                conversations.map((conv: any) => (
                  <button
                    key={conv.id}
                    type="button"
                    onClick={() => handleSelectConversation(conv)}
                    className={`w-full text-left rounded-lg px-3 py-2 text-xs transition ${
                      conversationId === conv.id
                        ? 'bg-forest-50 border border-forest-300 text-forest-900 font-medium'
                        : 'hover:bg-stone-100 text-stone-700'
                    }`}
                  >
                    <div className="truncate">{conv.title || 'Untitled conversation'}</div>
                    <div className="text-[10px] text-stone-500 mt-0.5">
                      {(conv.messages || []).length} messages
                    </div>
                  </button>
                ))
              )}
            </div>
          </div>

          {/* Main Grounded Chat Panel */}
          <div className="card-surface flex flex-col h-[560px] lg:col-span-3">
          <div className="border-b border-stone-200 px-5 py-3 flex items-center justify-between bg-stone-50/70 rounded-t-xl">
            <div className="flex items-center gap-2 text-xs font-medium text-forest-800">
              <ShieldCheck className="h-4 w-4 text-emerald-600" />
              Tenant &amp; RBAC-Isolated RAG · Citations Enforced · Prompt Injection Guard Active
            </div>
            <div className="flex gap-1.5">
              {['Annual leave carry-forward policy?', 'Overnight shift timings?', 'My leave balance?'].map((q) => (
                <button
                  key={q}
                  onClick={() => setPrompt(q)}
                  className="hidden md:inline-block rounded-full border border-stone-200 bg-white px-2.5 py-1 text-[11px] text-stone-600 hover:bg-forest-50"
                >
                  {q}
                </button>
              ))}
            </div>
          </div>

          <div className="flex-1 overflow-y-auto p-5 space-y-4">
            {messages.length === 0 && (
              <div className="text-center py-16 text-sm text-stone-500">
                Ask about HR policies, leave entitlements, overnight shifts, onboarding, or your own leave balance.
              </div>
            )}
            {messages.map((m, idx) => (
              <div key={idx} className={`flex ${m.role === 'USER' ? 'justify-end' : 'justify-start'}`}>
                <div
                  className={`max-w-2xl rounded-xl px-4 py-3 text-sm whitespace-pre-wrap ${
                    m.role === 'USER'
                      ? 'bg-forest-800 text-white'
                      : m.blocked
                        ? 'bg-red-50 border border-red-200 text-red-800'
                        : 'bg-stone-100 text-stone-900'
                  }`}
                >
                  <div>{m.content}</div>
                  {m.sources && m.sources.length > 0 && (
                    <div className="mt-3 pt-2 border-t border-stone-200/80 space-y-1">
                      <div className="text-[11px] font-semibold uppercase text-stone-500 flex items-center gap-1">
                        <BookOpen className="h-3 w-3" /> Grounded Sources
                      </div>
                      {m.sources.map((s: any, sIdx: number) => (
                        <div key={sIdx} className="text-xs text-forest-800 font-mono">
                          • {s.title} ({s.sourceRef}) — relevance {(s.score * 100).toFixed(0)}%
                        </div>
                      ))}
                    </div>
                  )}
                  {m.role === 'ASSISTANT' && m.id && (
                    <div className="mt-2 flex items-center gap-2">
                      <button
                        onClick={() => sendFeedback(m.id!, 1)}
                        className="text-stone-400 hover:text-emerald-600"
                        aria-label="Helpful"
                      >
                        <ThumbsUp className="h-3.5 w-3.5" />
                      </button>
                      <button
                        onClick={() => sendFeedback(m.id!, -1)}
                        className="text-stone-400 hover:text-red-600"
                        aria-label="Not helpful"
                      >
                        <ThumbsDown className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  )}
                </div>
              </div>
            ))}
          </div>

          <form onSubmit={handleSendChat} className="border-t border-stone-200 p-4 flex gap-2.5">
            <input
              value={prompt}
              onChange={(e) => setPrompt(e.target.value)}
              placeholder="Ask PeopleCore Assistant..."
              className="input-field flex-1"
            />
            {loadingChat ? (
              <button
                type="button"
                onClick={() => abortRef.current?.abort()}
                className="btn-secondary text-red-700"
              >
                <StopCircle className="h-4 w-4" /> Cancel
              </button>
            ) : (
              <button type="submit" disabled={!prompt.trim()} className="btn-primary">
                <Send className="h-4 w-4" /> Send
              </button>
            )}
          </form>
          </div>
        </div>
      ) : (
        <div className="space-y-5">
          {!can('agent:run') ? (
            <div className="card-surface p-6 text-sm text-stone-600">
              The Stateful HR Leave Operations Agent requires Manager, HR Officer, or Administrator permissions.
            </div>
          ) : (
            <>
              {agentFeedback && (
                <div className="rounded-lg bg-forest-50 border border-forest-200 px-4 py-2.5 text-sm text-forest-800">
                  {agentFeedback}
                </div>
              )}

              <div className="card-surface p-5 space-y-3">
                <div className="text-sm font-semibold text-stone-900">
                  Run Intelligent HR Leave &amp; Workforce Operations Agent
                </div>
                <textarea
                  value={agentPrompt}
                  onChange={(e) => setAgentPrompt(e.target.value)}
                  rows={2}
                  className="input-field"
                />
                <button onClick={() => runAgentMut.mutate()} disabled={runAgentMut.isPending} className="btn-primary">
                  <Bot className="h-4 w-4" />
                  {runAgentMut.isPending ? 'Executing State Graph...' : 'Analyze Department Leave Impact'}
                </button>
              </div>

              {executions.map((exec: any) => (
                <div key={exec.id} className="card-surface p-5 space-y-4">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <div className="font-semibold text-stone-900">{exec.workflowName}</div>
                      <div className="text-xs font-mono text-stone-500">
                        State: {exec.currentState} · Iterations: {exec.iterationCount}/{exec.maxIterations}
                      </div>
                    </div>
                    <span className="rounded-full bg-forest-50 px-3 py-1 text-xs font-semibold text-forest-800">
                      {exec.status}
                    </span>
                  </div>

                  {/* Checkpoints State Graph Pill Chain */}
                  <div className="flex flex-wrap gap-1.5">
                    {(exec.checkpoints || []).map((cp: any) => (
                      <span
                        key={cp.id}
                        className="rounded-md bg-stone-100 border border-stone-200 px-2 py-0.5 text-[11px] font-mono text-stone-700"
                      >
                        {cp.stepNumber}. {cp.stateName}
                      </span>
                    ))}
                  </div>

                  {exec.stateJson?.recommendation && (
                    <div className="rounded-lg bg-stone-50 border border-stone-200 p-4 text-sm space-y-2">
                      <div className="font-semibold text-forest-900">Agent Recommendation</div>
                      <p className="text-stone-700">{exec.stateJson.recommendation.summary}</p>
                      <ul className="list-disc pl-5 text-xs text-stone-600 space-y-0.5">
                        {(exec.stateJson.recommendation.rationale || []).map((r: string, i: number) => (
                          <li key={i}>{r}</li>
                        ))}
                      </ul>
                    </div>
                  )}

                  {/* Human-in-the-Loop Approval Gate */}
                  {(exec.approvals || []).map((appr: any) => (
                    <div key={appr.id} className="rounded-lg border border-amber-200 bg-amber-50/60 p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                      <div>
                        <div className="text-xs font-semibold uppercase text-amber-800">
                          Human-in-the-Loop Gate ({appr.status})
                        </div>
                        <div className="text-sm text-stone-800 mt-0.5">
                          Proposed write tool: <code className="font-mono">{appr.proposedAction}</code>
                        </div>
                      </div>
                      {appr.status === 'PENDING' && can('agent:approve') && (
                        <div className="flex gap-2">
                          <button
                            onClick={() => hitlMut.mutate({ approvalId: appr.id, decision: 'APPROVED' })}
                            className="inline-flex items-center gap-1 rounded-lg bg-emerald-700 px-3 py-1.5 text-xs font-medium text-white hover:bg-emerald-800"
                          >
                            <CheckCircle2 className="h-3.5 w-3.5" /> Confirm &amp; Execute
                          </button>
                          <button
                            onClick={() => hitlMut.mutate({ approvalId: appr.id, decision: 'REJECTED' })}
                            className="inline-flex items-center gap-1 rounded-lg bg-red-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-red-700"
                          >
                            <XCircle className="h-3.5 w-3.5" /> Reject &amp; Escalate
                          </button>
                        </div>
                      )}
                    </div>
                  ))}
                </div>
              ))}
            </>
          )}
        </div>
      )}
    </div>
  );
}
