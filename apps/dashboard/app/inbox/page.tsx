'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { Bot, Send, MessageCircle, UserRound, Sparkles, ChevronLeft, FlaskConical, RotateCcw, Trash2 } from 'lucide-react';
import Shell from '@/components/Shell';
import { api, sendTestMessage, startAgentTest, deleteTestConversation, sendTestReceipt, injectTestNotification, simulateOwnerReply } from '@/lib/api';
import { connectWs } from '@/lib/ws';
import { cn } from '@/lib/cn';
import { Avatar, Badge, EmptyState } from '@/components/ui/primitives';
import { useToast } from '@/components/ui/Toast';
import { useConfirm } from '@/components/ui/Modal';

interface Conversation {
  id: number; mode: 'ai' | 'human'; unread_count: number; last_message_at: number; is_test?: number;
  /** Set only when the AI stepped aside for the owner — those threads come back on their own. */
  ai_paused_at: number | null;
  contact_id: number; jid: string; phone: string; name: string; last_message: string | null; last_direction: string | null;
}
interface Message { id: number; direction: 'in' | 'out'; text: string; from_ai: number; timestamp: number }

function timeLabel(ts: number) {
  const d = new Date(ts * 1000);
  const today = new Date();
  return d.toDateString() === today.toDateString()
    ? d.toLocaleTimeString('es-PE', { hour: '2-digit', minute: '2-digit' })
    : d.toLocaleDateString('es-PE', { day: '2-digit', month: 'short' });
}

/**
 * How long until the AI takes this thread back.
 *
 * Only auto-paused threads (ai_paused_at set) ever resume; one a person
 * deliberately claimed shows nothing, because nothing is going to happen to it.
 * The window counts from the LAST message, not from the pause, which is what
 * the engine's sweep does too — so an active back-and-forth keeps pushing it out.
 */
function resumeLabel(c: Conversation | undefined, resumeAfterMin: number): string | null {
  if (!c || c.mode !== 'human' || !c.ai_paused_at || resumeAfterMin <= 0) return null;
  const left = Math.ceil((c.last_message_at + resumeAfterMin * 60 - Date.now() / 1000) / 60);
  return left <= 1 ? 'retoma en menos de 1 min' : `retoma en ~${left} min`;
}

export default function InboxPage() {
  const [conversations, setConversations] = useState<Conversation[]>([]);
  const [selectedId, setSelectedId] = useState<number | null>(null);
  const [messages, setMessages] = useState<Message[]>([]);
  const [draft, setDraft] = useState('');
  const [sending, setSending] = useState(false);
  const [threadAgentId, setThreadAgentId] = useState<number | null>(null);
  // Only used to render the countdown on paused threads; the engine's sweep is
  // the one that actually decides, so a stale value here is cosmetic.
  const [resumeAfterMin, setResumeAfterMin] = useState(60);
  const bottomRef = useRef<HTMLDivElement>(null);
  const selectedIdRef = useRef<number | null>(null);
  selectedIdRef.current = selectedId;
  const toast = useToast();
  const confirm = useConfirm();

  const loadConversations = useCallback(() => {
    api<Conversation[]>('/api/conversations').then(setConversations).catch(() => {});
  }, []);

  const loadMessages = useCallback((id: number) => {
    api<{ conversation: { agent_id: number | null } | null; messages: Message[] }>(`/api/conversations/${id}/messages`)
      .then((r) => { setMessages(r.messages); setThreadAgentId(r.conversation?.agent_id ?? null); })
      .catch(() => {});
    api(`/api/conversations/${id}/read`, { method: 'POST' }).catch(() => {});
  }, []);

  useEffect(() => {
    api<Record<string, string>>('/api/settings')
      .then((s) => setResumeAfterMin(Number(s.ai_resume_after_minutes ?? '60') || 0))
      .catch(() => {});
  }, []);

  // Deep link from the Agents page: /inbox?c=<conversationId> opens that thread.
  useEffect(() => {
    const c = Number(new URLSearchParams(window.location.search).get('c'));
    if (c) setSelectedId(c);
  }, []);

  useEffect(() => {
    loadConversations();
    return connectWs((event) => {
      if (event.type === 'conversation.updated') loadConversations();
      if (event.type === 'message.new' && event.conversationId === selectedIdRef.current) {
        setMessages((prev) => [...prev, event.message]);
        api(`/api/conversations/${event.conversationId}/read`, { method: 'POST' }).catch(() => {});
      }
    });
  }, [loadConversations]);

  useEffect(() => { if (selectedId != null) loadMessages(selectedId); }, [selectedId, loadMessages]);
  useEffect(() => { bottomRef.current?.scrollIntoView({ behavior: 'smooth' }); }, [messages]);

  const selected = conversations.find((c) => c.id === selectedId) ?? null;
  const isTest = selected?.is_test === 1;

  async function send(e: React.FormEvent) {
    e.preventDefault();
    if (!draft.trim() || selectedId == null) return;
    const text = draft.trim();
    setSending(true);
    try {
      if (isTest) {
        // Test mode: send AS the customer and let the agent reply. Both the
        // inbound and the AI reply stream back over the websocket.
        setDraft('');
        await sendTestMessage(selectedId, text);
      } else {
        await api(`/api/conversations/${selectedId}/messages`, { method: 'POST', body: JSON.stringify({ text }) });
        setDraft('');
      }
    } catch (err: any) { toast(err.message, 'error'); } finally { setSending(false); }
  }

  // ---- payment test bench --------------------------------------------------
  // Only rendered on test threads. Every button drives the production pipeline,
  // so what the owner sees here is what a real customer would get.
  const receiptInputRef = useRef<HTMLInputElement>(null);
  const [benchAmount, setBenchAmount] = useState('');
  const [benchOp, setBenchOp] = useState('');
  const [benchBusy, setBenchBusy] = useState(false);

  async function uploadTestReceipt(file: File | undefined) {
    if (!file || !selectedId) return;
    setBenchBusy(true);
    try {
      await sendTestReceipt(selectedId, file);
      toast('Comprobante enviado. El verificador está trabajando…', 'info');
    } catch (err: any) { toast(err.message, 'error'); } finally {
      setBenchBusy(false);
      if (receiptInputRef.current) receiptInputRef.current.value = '';
    }
  }

  async function fakeNotification() {
    const amount = Number(benchAmount);
    if (!Number.isFinite(amount) || amount <= 0) { toast('Pon un monto válido', 'error'); return; }
    setBenchBusy(true);
    try {
      await injectTestNotification({ amount, operation_number: benchOp.trim() || undefined, sender_name: 'Cliente de prueba' });
      toast('Notificación simulada registrada', 'success');
    } catch (err: any) { toast(err.message, 'error'); } finally { setBenchBusy(false); }
  }

  async function fakeOwnerReply() {
    if (!selectedId) return;
    setBenchBusy(true);
    try {
      const r = await simulateOwnerReply(selectedId, 'Hola, yo te atiendo desde acá 👋');
      toast(r.paused ? 'La IA se puso en pausa' : 'Este chat ya estaba en modo humano', 'info');
    } catch (err: any) { toast(err.message, 'error'); } finally { setBenchBusy(false); }
  }

  async function toggleMode() {
    if (!selected) return;
    const mode = selected.mode === 'ai' ? 'human' : 'ai';
    await api(`/api/conversations/${selected.id}/mode`, { method: 'POST', body: JSON.stringify({ mode }) });
  }

  // Reset a test thread to empty so a fresh test starts (re-runs startAgentTest,
  // which clears prior messages and re-pins the same agent).
  async function resetTest() {
    if (!selected || !threadAgentId) return;
    try {
      await startAgentTest(threadAgentId);
      loadMessages(selected.id);
      toast('Prueba reiniciada', 'info');
    } catch (err: any) { toast(err.message, 'error'); }
  }

  async function deleteTest() {
    if (!selected) return;
    if (!(await confirm({ title: 'Eliminar prueba', message: 'Se eliminará esta conversación de prueba y sus mensajes.', confirmLabel: 'Eliminar', danger: true }))) return;
    try {
      await deleteTestConversation(selected.id);
      setSelectedId(null);
      loadConversations();
      toast('Prueba eliminada', 'info');
    } catch (err: any) { toast(err.message, 'error'); }
  }

  return (
    <Shell fill>
      <div className="flex h-full">
        {/* conversation list */}
        <div className={cn('w-full shrink-0 flex-col border-r border-border bg-surface/50 lg:flex lg:w-80', selected ? 'hidden' : 'flex')}>
          <div className="border-b border-border px-4 py-3.5">
            <h1 className="font-display text-2xl font-semibold text-fg">Conversaciones</h1>
          </div>
          <div className="flex-1 overflow-y-auto">
            {conversations.length === 0 ? (
              // h-full + page-fill so an empty inbox reaches the bottom of the
              // screen the way every other page's empty state does (PageBody),
              // instead of stopping two-thirds down and leaving the bar floating
              // in blank space. The clearance lives on this box rather than on
              // the scroller: a scroller with display:flex drops its own
              // padding-bottom from the scrollable area (see Shell).
              <div className="page-fill h-full p-4 pb-[var(--nav-clearance)]">
                <EmptyState icon={<MessageCircle size={22} />} title="Sin conversaciones" desc="Cuando alguien escriba a tu WhatsApp aparecerá aquí." tall />
              </div>
            ) : (
            <div className="pb-[var(--nav-clearance)]">
              {conversations.map((c) => (
                <button key={c.id} onClick={() => setSelectedId(c.id)}
                  className={cn('flex w-full items-center gap-3 border-b border-border/60 px-3 py-3 text-left transition',
                    c.id === selectedId ? 'bg-surface-3' : 'hover:bg-surface-2')}>
                  <Avatar name={c.name || c.phone} />
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center justify-between gap-2">
                      <span className="truncate text-sm font-medium text-fg">{c.name || `+${c.phone}`}</span>
                      <span className="shrink-0 text-[10px] text-subtle">{timeLabel(c.last_message_at)}</span>
                    </div>
                    <div className="mt-0.5 flex items-center justify-between gap-2">
                      <span className="truncate text-xs text-muted">{c.last_direction === 'out' ? '↩ ' : ''}{c.last_message ?? ''}</span>
                      <span className="flex shrink-0 items-center gap-1.5">
                        {c.is_test
                          ? <Badge tone="warn" className="!px-1.5 !py-0 text-[10px]">Prueba</Badge>
                          : <Badge tone={c.mode === 'ai' ? 'brand' : 'neutral'} className="!px-1.5 !py-0 text-[10px]">
                              {c.mode === 'ai' ? 'IA' : c.ai_paused_at ? 'Pausa' : 'Humano'}
                            </Badge>}
                        {c.unread_count > 0 && <span className="tabular grid h-4 min-w-4 place-items-center rounded-full bg-brand px-1 text-[10px] font-bold text-white">{c.unread_count}</span>}
                      </span>
                    </div>
                  </div>
                </button>
              ))}
            </div>
            )}
          </div>
        </div>

        {/* thread */}
        <div className={cn('min-w-0 flex-1 flex-col bg-bg-tint lg:flex', selected ? 'flex' : 'hidden lg:flex')}>
          {!selected ? (
            <div className="flex flex-1 flex-col items-center justify-center gap-3 text-subtle">
              <MessageCircle size={40} strokeWidth={1.4} />
              <p className="text-sm">Selecciona una conversación</p>
            </div>
          ) : (
            <>
              <div className="glass flex items-center justify-between border-b border-border px-4 py-3 sm:px-5">
                <div className="flex items-center gap-2 sm:gap-3">
                  <button onClick={() => setSelectedId(null)} className="grid h-8 w-8 place-items-center rounded-lg text-muted hover:bg-surface-2 lg:hidden"><ChevronLeft size={18} /></button>
                  <Avatar name={selected.name || selected.phone} />
                  <div>
                    <div className="flex items-center gap-1.5 text-sm font-semibold text-fg">
                      {selected.name || `+${selected.phone}`}
                      {isTest && <Badge tone="warn" className="!px-1.5 !py-0 text-[10px]"><FlaskConical size={10} /> Prueba</Badge>}
                    </div>
                    <div className="tabular text-xs text-subtle">{isTest ? 'Conversación de prueba' : `+${selected.phone}`}</div>
                  </div>
                </div>
                {isTest ? (
                  <div className="flex shrink-0 items-center gap-1.5">
                    <button onClick={resetTest} title="Reiniciar prueba"
                      className="inline-flex items-center gap-1.5 rounded-xl bg-surface-3 px-2.5 py-1.5 text-xs font-medium text-muted transition hover:text-fg sm:px-3">
                      <RotateCcw size={13} /> <span className="hidden sm:inline">Reiniciar</span>
                    </button>
                    <button onClick={deleteTest} title="Eliminar prueba"
                      className="inline-flex items-center gap-1.5 rounded-xl bg-danger/10 px-2.5 py-1.5 text-xs font-medium text-danger transition hover:bg-danger/16 sm:px-3">
                      <Trash2 size={13} /> <span className="hidden sm:inline">Eliminar</span>
                    </button>
                  </div>
                ) : (
                  <>
                  {resumeLabel(selected, resumeAfterMin) && (
                    <span className="hidden items-center gap-1.5 rounded-full bg-amber-500/10 px-2.5 py-1 text-[11px] font-medium text-amber-600 sm:inline-flex dark:text-amber-400">
                      IA en pausa · {resumeLabel(selected, resumeAfterMin)}
                    </span>
                  )}
                  <button onClick={toggleMode}
                    className={cn('inline-flex shrink-0 items-center gap-1.5 rounded-xl px-2.5 py-1.5 text-xs font-medium transition sm:px-3',
                      selected.mode === 'ai' ? 'bg-brand/12 text-brand hover:bg-brand/20' : 'bg-surface-3 text-muted hover:text-fg')}>
                    {selected.mode === 'ai'
                      ? <><Sparkles size={13} /> <span className="hidden sm:inline">IA activa — pasar a humano</span><span className="sm:hidden">IA</span></>
                      : <><UserRound size={13} /> <span className="hidden sm:inline">Modo humano — reactivar IA</span><span className="sm:hidden">Humano</span></>}
                  </button>
                  </>
                )}
              </div>

              <div className="flex-1 space-y-2 overflow-y-auto p-5">
                {isTest && messages.length === 0 && (
                  <div className="mx-auto max-w-sm rounded-2xl border border-dashed border-warn/40 bg-warn/5 px-4 py-3 text-center text-xs text-muted">
                    <FlaskConical size={16} className="mx-auto mb-1.5 text-warn" />
                    Escribe como si fueras el cliente. El agente responderá aquí mismo — sin usar WhatsApp ni contar en tu plan.
                  </div>
                )}

                {/* Banco de pruebas. Ensaya aquí lo que no quieres descubrir
                    con un cliente al frente: un monto que no cuadra, un N° de
                    operación repetido, la notificación que nunca llega. */}
                {isTest && (
                  <div className="mx-auto max-w-md rounded-2xl border border-border bg-surface-2 p-3.5">
                    <p className="text-xs font-semibold text-fg">Banco de pruebas de cobros</p>
                    <p className="mt-0.5 text-[11px] leading-relaxed text-muted">
                      Simula el flujo completo. Usa el mismo verificador que un cliente real.
                    </p>

                    <div className="mt-3 space-y-2.5">
                      <div>
                        <input ref={receiptInputRef} type="file" accept="image/jpeg,image/png" className="hidden"
                          onChange={(e) => uploadTestReceipt(e.target.files?.[0])} />
                        <button type="button" disabled={benchBusy} onClick={() => receiptInputRef.current?.click()}
                          className="w-full rounded-xl bg-surface-3 px-3 py-2 text-xs font-medium text-fg transition hover:bg-surface disabled:opacity-50">
                          1 · Enviar un comprobante como cliente
                        </button>
                      </div>

                      <div className="flex gap-1.5">
                        <input value={benchAmount} onChange={(e) => setBenchAmount(e.target.value)}
                          inputMode="decimal" placeholder="Monto"
                          className="w-20 rounded-xl border border-border bg-surface px-2.5 py-2 text-xs text-fg placeholder:text-subtle" />
                        <input value={benchOp} onChange={(e) => setBenchOp(e.target.value)}
                          placeholder="N° operación (opcional)"
                          className="min-w-0 flex-1 rounded-xl border border-border bg-surface px-2.5 py-2 text-xs text-fg placeholder:text-subtle" />
                        <button type="button" disabled={benchBusy} onClick={fakeNotification}
                          className="shrink-0 rounded-xl bg-wa/15 px-3 py-2 text-xs font-medium text-success transition hover:bg-wa/25 disabled:opacity-50">
                          2 · Notificación
                        </button>
                      </div>

                      <button type="button" disabled={benchBusy} onClick={fakeOwnerReply}
                        className="w-full rounded-xl bg-surface-3 px-3 py-2 text-xs font-medium text-fg transition hover:bg-surface disabled:opacity-50">
                        3 · Simular que tú contestas desde tu celular
                      </button>
                    </div>

                    <p className="mt-2.5 text-[11px] leading-relaxed text-subtle">
                      Pon un monto <b>distinto</b> al del cobro para ver cómo cae en revisión, o no mandes
                      ninguna notificación para ver la espera y el aviso de &laquo;sin cruce bancario&raquo;.
                    </p>
                  </div>
                )}
                {messages.map((m) => (
                  <div key={m.id} className={cn('flex', m.direction === 'out' ? 'justify-end' : 'justify-start')}>
                    <div className={cn('max-w-[72%] rounded-2xl px-3.5 py-2 text-sm shadow-sm',
                      m.direction === 'out' ? 'rounded-br-md bg-brand text-white' : 'rounded-bl-md border border-border bg-surface text-fg')}>
                      <p className="whitespace-pre-wrap">{m.text}</p>
                      <p className={cn('mt-1 flex items-center justify-end gap-1 text-right text-[10px]', m.direction === 'out' ? 'text-white/70' : 'text-subtle')}>
                        {m.from_ai ? <Bot size={11} /> : null}{timeLabel(m.timestamp)}
                      </p>
                    </div>
                  </div>
                ))}
                <div ref={bottomRef} />
              </div>

              <form onSubmit={send} className="glass flex items-center gap-2 border-t border-border p-3 pb-[max(0.75rem,var(--nav-clearance))]">
                <input value={draft} onChange={(e) => setDraft(e.target.value)}
                  placeholder={isTest ? 'Escribe como cliente para probar al agente…' : 'Escribe una respuesta… (pasa la conversación a modo humano)'}
                  className="flex-1 rounded-full border border-border bg-surface-2 px-4 py-2.5 text-sm text-fg placeholder:text-subtle focus:border-brand/50 focus:outline-none focus:ring-2 focus:ring-[var(--ring)]" />
                <button disabled={sending || !draft.trim()}
                  className="grid h-10 w-10 shrink-0 place-items-center rounded-full brand-gradient text-white shadow-[0_4px_14px_-4px_var(--brand)] transition hover:brightness-110 disabled:opacity-50">
                  <Send size={16} />
                </button>
              </form>
            </>
          )}
        </div>
      </div>
    </Shell>
  );
}
